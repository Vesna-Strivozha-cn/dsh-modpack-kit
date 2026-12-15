/**
 * @file lib/theme.mjs
 * @role 配色：四套预设 + 自定义主色/附属色，把主题算成一组 CSS 变量（只作用于本插件自己的界面）
 * @sub 预设、取色、颜色合法性、CSS 变量、前景色可读性（readableOn）
 * @exports THEME_PRESETS / THEME_IDS / DEFAULT_THEME_ID / THEME_ALIASES / isHexColor / readableOn / themeOf / themeVars / themeCss / themeActive
 * @api 无（由 /status 带出 theme 与 themePresets 给界面）
 * @uses 无
 * @reads 无
 * @writes 无
 * @risk 预设里的 hex 写错会让界面整片变透明；themeOf 必须永远回一份完整可用的颜色，看不懂就落回默认
 * @touch 加预设要同步 client.js 的 --mp-* 用法与 test/run.mjs 的配色用例
 * @since 0.3.0
 */

/**
 * 配色只在本插件自己的界面里生效：客户端把 --mp-* 变量挂在 :root 上，
 * 本插件的样式里用 var(--mp-primary, 原色) 取值——注入失败时自然退回原色。
 *
 * 主色管重点（主按钮、选中胶囊、链接），附属色管强调（筛选胶囊、开关、进度条）。
 *
 * 文字颜色不再写死：--mp-on-primary / --mp-on-accent 由 readableOn() 按底色亮度算出来
 * （深底白字、浅底黑字），--mp-accent-strong 是「浅色底上还能看清」的深一档附属色。
 * 所以新增浅色系预设（琥珀、樱粉、青）时，不需要再手动挑字色。
 */

export const THEME_PRESETS = [
  {
    id: 'forest',
    label: '墨绿 + 琥珀',
    primary: '#2E7D6B',
    accent: '#E0A33E',
    note: '默认。安静的墨绿标题带 + 琥珀点缀，长时间看列表不累',
    swatch: ['#2E7D6B', '#E0A33E', '#F2F7F5'],
  },
  {
    id: 'mist',
    label: '雾蓝（PCL 色系）',
    primary: '#1B7BE8',
    accent: '#16C2C8',
    note: '标题栏蓝 + 青，白卡片、浅蓝渐变底',
    swatch: ['#1B7BE8', '#16C2C8', '#EEF5FF'],
  },
  {
    id: 'dusk',
    label: '暮紫 + 樱粉',
    primary: '#6A5AE0',
    accent: '#F2A0A8',
    note: '夜间观感更柔，暗色下偏蓝紫',
    swatch: ['#6A5AE0', '#F2A0A8', '#F4F2FF'],
  },
  {
    id: 'native',
    label: '跟 DSH 原生（黑 / 白）',
    primary: '',
    accent: '',
    note: '底色是黑是白，跟着系统的夜间 / 白天走；不注入任何颜色',
    swatch: [],
  },
]

export const THEME_IDS = THEME_PRESETS.map((preset) => preset.id)
export const DEFAULT_THEME_ID = 'forest'
// 老配置里可能还存着已下线的主题 id，读的时候当成对应的新预设，别让它退回「不认识」
export const THEME_ALIASES = {}

const HEX_RE = /^#[0-9a-fA-F]{6}$/u

export function isHexColor(value) {
  return typeof value === 'string' && HEX_RE.test(value)
}

/** RGB 三通道都往目标色拉一部分：0 = 原色，1 = 纯白/纯黑 */
function mix(hex, target, weight) {
  const num = Number.parseInt(hex.slice(1), 16)
  const r = (num >> 16) & 255
  const g = (num >> 8) & 255
  const b = num & 255
  const t = target === 'white' ? 255 : 0
  const to = (channel) => Math.round(channel + (t - channel) * weight)
  return '#' + [to(r), to(g), to(b)].map((v) => v.toString(16).padStart(2, '0')).join('')
}

/**
 * 把配置算成一份「永远可用」的主题。
 * 自定义色看不懂就退回预设色；预设 id 不认识就退回默认预设。
 */
/**
 * 在某个底色上该用黑字还是白字：按 sRGB 相对亮度算，阈值 0.55。
 * 这就是「有些主题下文字看不清」的解药——不再一律写死白字。
 */
export function readableOn(hex) {
  if (!isHexColor(hex)) return '#ffffff'
  const channel = (offset) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255
    return value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4)
  }
  const luminance = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
  // 0.35 是个折中：低于它的深色（蓝、绿、紫）继续用白字（观感更稳），
  // 高于它的浅色（琥珀、樱粉、青）改用黑字，避免白字糊在浅底上。
  return luminance > 0.35 ? '#1b1d21' : '#ffffff'
}

/** 两个颜色按权重混：0 = 全 a，1 = 全 b。卡片底色要跟主色微微搭一点，用它算 card-soft */
function blend(a, b, weight) {
  const pa = Number.parseInt(a.slice(1), 16)
  const pb = Number.parseInt(b.slice(1), 16)
  const channel = (shift) => {
    const va = (pa >> shift) & 255
    const vb = (pb >> shift) & 255
    return Math.round(va + (vb - va) * weight)
  }
  return '#' + [channel(16), channel(8), channel(0)].map((v) => v.toString(16).padStart(2, '0')).join('')
}

export function themeOf(config) {
  const raw = String((config && config.themeId) || DEFAULT_THEME_ID)
  const wanted = THEME_ALIASES[raw] || raw
  // 存下来的自定义配色：saved:1 / saved:2 指到 config.customThemes 里那一项
  if (wanted.startsWith('saved:')) {
    const index = Number(wanted.slice(6))
    const list = Array.isArray(config && config.customThemes) ? config.customThemes : []
    const saved = list[index - 1]
    if (saved && isHexColor(saved.primary)) {
      const accent = isHexColor(saved.accent) ? saved.accent : saved.primary
      return {
        id: wanted,
        label: (typeof saved.label === 'string' && saved.label) || '自定义 ' + index,
        primary: saved.primary,
        accent,
        card: isHexColor(saved.card) ? saved.card : '',
        custom: true,
      }
    }
  }
  if (wanted === 'custom') {
    const primary = isHexColor(config && config.themePrimary) ? String(config.themePrimary) : THEME_PRESETS[0].primary
    const accent = isHexColor(config && config.themeAccent) ? String(config.themeAccent) : THEME_PRESETS[0].accent
    return { id: 'custom', label: '自定义', primary, accent, card: isHexColor(config && config.themeCard) ? String(config.themeCard) : '', custom: true }
  }
  const preset = THEME_PRESETS.find((item) => item.id === wanted) || THEME_PRESETS[0]
  return { id: preset.id, label: preset.label, primary: preset.primary, accent: preset.accent, card: isHexColor(config && config.themeCard) ? String(config.themeCard) : '', custom: false }
}

/**
 * 主题 → CSS 变量表。native 返回空对象（客户端据此不注入任何样式）。
 * 颜色之间的关系一次算好，界面里只写 var(--mp-*)。
 */
function rgba(hex, alpha) {
  const num = Number.parseInt(hex.slice(1), 16)
  const r = (num >> 16) & 255
  const g = (num >> 8) & 255
  const b = num & 255
  return 'rgba(' + r + ',' + g + ',' + b + ',' + alpha + ')'
}

/**
 * 主题 → CSS 变量表。native 返回空对象（客户端据此不注入任何样式）。
 * 颜色之间的关系一次算好，界面里只写 var(--mp-*)，换色时整片一起动。
 * 变量分三层：颜色（primary/accent 系）、面（card/page/page-grad/line）、字（text/muted）。
 */
export function themeVars(theme) {
  if (!theme || theme.id === 'native' || !isHexColor(theme.primary)) return {}
  const primary = theme.primary
  const accent = isHexColor(theme.accent) ? theme.accent : primary
  // 卡片底色可以单独定：留空就是白卡 + 主色淡底；定了之后整片（页面底、卡片、渐变、边框、
  // 悬停、文字）都从这张卡片色派生，避免「边缘还是白底、里面却是另一张深色卡」的不同步。
  const hasCard = isHexColor(theme.card)
  const card = hasCard ? theme.card : '#ffffff'
  const onBase = readableOn(card)
  const darkBase = onBase === '#ffffff'
  const page = hasCard ? card : mix(primary, 'white', 0.94)
  const text = hasCard ? onBase : '#2a2e35'
  const muted = hasCard ? blend(text, card, 0.36) : '#77839a'
  const line = hasCard ? blend(card, onBase, darkBase ? 0.24 : 0.14) : mix(primary, 'white', 0.8)
  const lineStrong = hasCard ? blend(card, onBase, darkBase ? 0.36 : 0.24) : mix(primary, 'white', 0.62)
  const hover = hasCard ? blend(card, onBase, darkBase ? 0.10 : 0.06) : mix(primary, 'white', 0.92)
  const paper = hasCard ? card : mix(primary, 'white', 0.97)
  return {
    '--mp-primary': primary,
    '--mp-primary-strong': mix(primary, 'black', 0.18),
    '--mp-primary-soft': hasCard ? blend(card, primary, 0.16) : mix(primary, 'white', 0.88),
    '--mp-on-primary': readableOn(primary),
    '--mp-accent': accent,
    '--mp-accent-strong': mix(accent, 'black', 0.62),
    '--mp-accent-soft': hasCard ? blend(card, accent, 0.16) : mix(accent, 'white', 0.86),
    '--mp-on-accent': readableOn(accent),
    '--mp-on-soft': hasCard ? text : mix(primary, 'black', 0.74),
    '--mp-line': line,
    '--mp-line-strong': lineStrong,
    '--mp-hover': hover,
    '--mp-text': text,
    '--mp-muted': muted,
    '--mp-card': card,
    '--mp-card-soft': hasCard ? blend(card, primary, 0.06) : paper,
    '--mp-page': page,
    '--mp-page-grad': hasCard
      ? 'linear-gradient(180deg,' + card + ' 0%,' + card + ' 100%)'
      : 'linear-gradient(180deg,' + page + ' 0%,#ffffff 78%)',
    '--mp-header': primary,
    '--mp-header-soft': mix(primary, 'white', 0.88),
    '--mp-shadow': '0 2px 12px ' + rgba(primary, 0.1),
    '--mp-shadow-strong': '0 6px 22px ' + rgba(primary, 0.16),
    '--mp-radius': '10px',
    '--mp-focus': '0 0 0 2px ' + rgba(primary, 0.25),
  }
}

/** 这套主题要不要真的上色：native 与 classic 都不上 */
export function themeActive(theme, uiStyle) {
  return uiStyle !== 'classic' && Boolean(theme) && theme.id !== 'native' && isHexColor(theme.primary)
}

export function themeCss(theme) {
  const vars = themeVars(theme)
  const keys = Object.keys(vars)
  if (!keys.length) return ''
  return ':root{' + keys.map((key) => key + ':' + vars[key]).join(';') + '}'
}

/** 设置页用：给界面一份可点的清单 */
export function themeOptions() {
  return THEME_PRESETS.map((preset) => ({
    id: preset.id,
    label: preset.label,
    note: preset.note || '',
    primary: preset.primary,
    accent: preset.accent,
    swatch: Array.isArray(preset.swatch) ? preset.swatch.slice(0, 3) : [],
  }))
}
