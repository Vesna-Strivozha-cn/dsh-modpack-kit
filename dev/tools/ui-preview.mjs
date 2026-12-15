/**
 * @file dev/tools/ui-preview.mjs
 * @role 界面出图工具：把 client.js 里的面板按真实样式渲染成一张 HTML（再用无头浏览器截图），用来肉眼验收配色与排版
 * @sub 界面预览、配色验收、排版回归
 * @exports loadClientModule, renderPanel, renderPage, writePreview
 * @reads client.js 源码；不读 host、不联网
 * @writes 只在 --out 指定的位置写 HTML（默认系统临时目录）
 * @risk 这里的迷你 React 只实现「渲染一次」，没有状态与 effect：别拿它测交互，交互还是看 test/run.mjs 的假 React 与真机
 * @touch client.js 新增顶层依赖（比如用到 useLayoutEffect、Fragment、createContext）时要同步补进来，否则预览会崩
 * @since 0.3.0
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { themeOf, themeVars } from '../../lib/theme.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const CLIENT = path.join(ROOT, 'client.js')

// —— 迷你 React：只要能渲染一次就够了（不跑 effect、不存状态）——
function createElement(type, props, ...children) {
  return { type, props: props || {}, children: children.flat(Infinity).filter((kid) => kid !== null && kid !== undefined && kid !== false) }
}
const react = {
  createElement,
  useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
  useMemo: (fn) => fn(),
  useCallback: (fn) => fn,
  useRef: (initial) => ({ current: initial }),
  useEffect: () => {},
  useLayoutEffect: () => {},
  Fragment: 'fragment',
}

export function loadClientModule() {
  const source = fs.readFileSync(CLIENT, 'utf8')
  let exported = null
  const window = {
    __ModuleLoader__: {
      load(entry) {
        exported = entry.factory((name) => {
          if (name === 'react') return react
          throw new Error('预览不支持这个依赖：' + name)
        })
      },
    },
  }
  // eslint-disable-next-line no-new-func
  new Function('window', source)(window)
  if (!exported) throw new Error('client.js 没有通过 __ModuleLoader__ 导出任何东西')
  return exported
}

const ATTRS = new Set(['type', 'title', 'placeholder', 'value', 'src', 'alt', 'href', 'id', 'name', 'checked', 'disabled', 'min', 'max', 'step', 'rows', 'width', 'height', 'viewBox', 'fill', 'stroke', 'strokeWidth', 'strokeLinecap', 'strokeLinejoin', 'aria-hidden'])

function styleToText(style) {
  if (!style || typeof style !== 'object') return ''
  const out = []
  for (const [key, value] of Object.entries(style)) {
    if (value === null || value === undefined || value === '' || value === false) continue
    const name = key.startsWith('--') ? key : key.replace(/[A-Z]/gu, (char) => '-' + char.toLowerCase())
    out.push(name + ':' + String(value).replace(/;\s*$/u, '') + ';')
  }
  return out.join('')
}

function toHtml(node) {
  if (node === null || node === undefined || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return escapeHtml(String(node))
  if (Array.isArray(node)) return node.map(toHtml).join('')
  const { type, props, children } = node
  if (typeof type === 'function') return toHtml(type(props))
  if (type === 'fragment') return children.map(toHtml).join('')
  const tag = String(type || 'div')
  const attrs = []
  for (const [key, value] of Object.entries(props)) {
    if (key === 'children' || key === 'key' || key === 'style' || value === null || value === undefined || value === false) continue
    if (key === 'onClick' || key.startsWith('on')) continue
    if (key === 'className') {
      if (value) attrs.push('class="' + escapeAttr(String(value)) + '"')
      continue
    }
    if (!ATTRS.has(key) && !key.startsWith('data-')) continue
    const name = key === 'strokeWidth' ? 'stroke-width' : key === 'strokeLinecap' ? 'stroke-linecap' : key === 'strokeLinejoin' ? 'stroke-linejoin' : key
    attrs.push(name + '="' + escapeAttr(value === true ? 'true' : String(value)) + '"')
  }
  const style = styleToText(props.style)
  if (style) attrs.push('style="' + escapeAttr(style) + '"')
  const inner = (props.children ? [props.children] : []).concat(children).map(toHtml).join('')
  if (tag === 'img' || tag === 'input' || tag === 'br') return '<' + tag + (attrs.length ? ' ' + attrs.join(' ') : '') + '>'
  return '<' + tag + (attrs.length ? ' ' + attrs.join(' ') : '') + '>' + inner + '</' + tag + '>'
}

function escapeHtml(text) {
  return text.replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;')
}
function escapeAttr(text) {
  return String(text).replace(/"/gu, '&quot;')
}

function renderPanelWith(mod, name, props) {
  const component = mod[name]
  if (typeof component !== 'function') throw new Error('没有这个界面组件：' + name)
  return toHtml(createElement(component, props))
}

export function renderPanel(name, props) {
  return renderPanelWith(loadClientModule(), name, props)
}

export function renderPage({ panel = 'SettingsPanel', props = {}, themeId = 'mist', uiStyle = 'new', width = 1280, hostDark = false, tab = '', themeCard = '' } = {}) {
  const mod = loadClientModule()
  const theme = themeOf({ themeId, themeCard })
  // 三种界面风格各走各的注入，跟 client.js 的 Page 一致：
  // classic = 撤掉美化的那套朴素变量；native = 指到宿主变量；其余 = 主题变量
  const classicMap = uiStyle === 'classic' ? (mod.CLASSIC_VARS || {}) : null
  const vars = classicMap ? classicMap : themeVars(theme)
  const hostMap = (!classicMap && theme && theme.id === 'native') ? (mod.HOST_VARS || {}) : null
  const merged = hostMap ? { ...hostMap, ...vars } : vars
  const css = ':root{' + Object.entries(merged).map(([key, value]) => key + ':' + value + ';').join('') + '}'
  if (tab && typeof mod.__setPageTab === 'function') mod.__setPageTab(tab) // 主界面是单页签结构，靠这个钩子把初始页签摆到想看的那一页
  const inner = renderPanelWith(mod, panel, props)
  const host = hostDark ? '#1b1c1f' : '#f4f5f7'
  const hostVars = hostDark
    ? '--dsw-alias-bg-base:#121316;--dsw-alias-bg-layer-1:#1b1c1f;--dsw-alias-bg-layer-2:#23252a;--dsw-alias-card-fill:#1f2126;--dsw-alias-label-primary:#e8eaee;--dsw-alias-label-secondary:#b9bec8;--dsw-alias-label-tertiary:#8d939e;--dsw-alias-border-l2:#33363d;--dsw-alias-brand-primary:#4c8dff;--dsw-alias-state-success-primary:#3ddc97;--dsw-alias-bg-layer-3:#2a2d33;'
    : '--dsw-alias-bg-base:#ffffff;--dsw-alias-bg-layer-1:#f7f8fa;--dsw-alias-bg-layer-2:#f1f2f5;--dsw-alias-card-fill:#ffffff;--dsw-alias-label-primary:#2a2e35;--dsw-alias-label-secondary:#4d5460;--dsw-alias-label-tertiary:#77839a;--dsw-alias-border-l2:#e3ebf6;--dsw-alias-brand-primary:#1b7be8;--dsw-alias-state-success-primary:#2bb673;--dsw-alias-bg-layer-3:#eceef2;'
  return `<!doctype html><html><head><meta charset="utf-8"><style>
${css}
:root{${hostVars}}
html,body{margin:0;padding:0;background:${host};font-family:"Microsoft YaHei UI","Microsoft YaHei",system-ui,sans-serif;color:${hostDark ? '#e8eaee' : '#2a2e35'}}
body{padding:16px}
*{box-sizing:border-box}
button,input,select{font-family:inherit}
</style></head><body>${inner}</body></html>`
}

export function writePreview(html, file) {
  const target = file || path.join(os.tmpdir(), 'dsh-modpack-ui-preview.html')
  fs.writeFileSync(target, html)
  return target
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const panel = process.argv[2] || 'SettingsPanel'
  const themeId = process.argv[3] || 'mist'
  const out = process.argv[4] || path.join(os.tmpdir(), 'dsh-modpack-ui-preview.html')
  const props = {
    status: {
      dshVersion: '0.3.0',
      installed: [],
      pluginVersion: '0.3.0',
      testMode: false,
      uiStyle: 'new',
      theme: { ...themeOf({ themeId }), vars: themeVars(themeOf({ themeId })) },
      themePresets: [],
      placements: { sidebar: true, settings: true, plugins: true },
      config: {},
    },
  }
  const file = writePreview(renderPage({ panel, props, themeId }), out)
  console.log(file)
}
