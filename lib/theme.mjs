/**
 * @file lib/theme.mjs
 * @role 配色：四套预设 + 自定义主色/附属色，把主题算成一组 CSS 变量（只作用于本插件自己的界面）
 * @sub 预设、取色、颜色合法性、CSS 变量
 * @exports THEME_PRESETS / THEME_IDS / DEFAULT_THEME_ID / isHexColor / themeOf / themeVars / themeCss / themeActive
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
 * 主色管重点（主按钮、选中胶囊、链接），附属色管强调（选中竖条、开关、进度条）。
 */

export const THEME_PRESETS = [
  {
    id: 'mist',
    label: '雾蓝（PCL 色系）',
    recommended: true,
    primary: '#1B7BE8',
    accent: '#16C2C8',
    note: '标题栏蓝 + 青，白卡片、浅蓝渐变底',
    swatch: ['#1B7BE8', '#16C2C8', '#EEF5FF'],
  },
  {
    id: 'forest',
    label: '墨绿 + 琥珀',
    primary: '#2E7D6B',
    accent: '#E0A33E',
    note: '安静一点，适合长时间看列表',
    swatch: ['#2E7D6B', '#E0A33E', '#F2F7F5'],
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
    label: '跟 DSH 原生（黑白）',
    primary: '',
    accent: '',
    note: '不注入任何颜色，完全跟着宿主主题走',
    swatch: [],
  },
]

export const THEME_IDS = THEME_PRESETS.map((preset) => preset.id)
export const DEFAULT_THEME_ID = 'mist'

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
export function themeOf(config) {
  const wanted = String((config && config.themeId) || DEFAULT_THEME_ID)
  if (wanted === 'custom') {
    const primary = isHexColor(config && config.themePrimary) ? String(config.themePrimary) : '#1B7BE8'
    const accent = isHexColor(config && config.themeAccent) ? String(config.themeAccent) : '#16C2C8'
    return { id: 'custom', label: '自定义', primary, accent, custom: true }
  }
  const preset = THEME_PRESETS.find((item) => item.id === wanted) || THEME_PRESETS[0]
  return { id: preset.id, label: preset.label, primary: preset.primary, accent: preset.accent, custom: false }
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
  const page = mix(primary, 'white', 0.94)
  return {
    '--mp-primary': primary,
    '--mp-primary-strong': mix(primary, 'black', 0.18),
    '--mp-primary-soft': mix(primary, 'white', 0.88),
    '--mp-on-primary': '#ffffff',
    '--mp-accent': accent,
    '--mp-accent-soft': mix(accent, 'white', 0.86),
    '--mp-line': mix(primary, 'white', 0.8),
    '--mp-line-strong': mix(primary, 'white', 0.62),
    '--mp-hover': mix(primary, 'white', 0.92),
    '--mp-text': '#2a2e35',
    '--mp-muted': '#77839a',
    '--mp-card': '#ffffff',
    '--mp-card-soft': mix(primary, 'white', 0.97),
    '--mp-page': page,
    '--mp-page-grad': 'linear-gradient(180deg,' + page + ' 0%,#ffffff 78%)',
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
    recommended: preset.recommended === true,
    swatch: Array.isArray(preset.swatch) ? preset.swatch.slice(0, 3) : [],
  }))
}
