/**
 * @file client.js
 * @role 客户端半边：左侧栏「整合包」的全部界面（单文件 React），页签 打包 / 安装导入 / 社区资源 / 插件管理 / 设置与记录，外加进度悬浮窗与插件树浮层
 * @sub 界面、页签、插件管理面板（计数只算主插件、一键更新、agent 确认、分组管理弹窗与插件市场双向同步）、附属小插件清单、插件树浮层（分层 / 折列 / 钉住前后相关 / 只看有问题 / 红斜线）、进度窗（只数在跑的、完成自动收起）、配色与界面风格（--mp-* 变量）
 * @exports apply / Page / Home / MarketPanel / PluginBrowser / ModpackBrowser / PluginManagerPanel / SubpluginList / PluginTreeOverlay
 * @reads 只读 /dsh-modpack-kit/api/* 的返回；不碰文件、不发第三方请求（市场 AI 搜索除外，转发给插件市场）
 * @writes 不直接写任何东西：所有写操作都是 POST 给 host
 * @risk 整文件在一个大 IIFE 里，组件间靠闭包顺序取值——把某个 const 挪到 useState 之后就会 TDZ 白屏（历史踩过两次）；--check 抓不到这类错，只能靠 test/run.mjs 的假 React 渲染
 * @touch 改界面文案要同步 README/docs/DETAIL.md；加组件要在文件末尾加 exports 并补 test/run.mjs 用例；动进度窗时注意「哪些算进行中」与「清空」是两件事；动插件树时三处一起看：treeLayout（列）、treeFolds（折叠与共享计数）、treeRelated（固定后的前后相关），任何一处改了都要跑 test/run.mjs 里那条「插件树：分层看前后」
 * @since 0.3.0
 */

/**
 * dsh-modpack-kit —— 客户端半边：左侧栏「整合包」。
 *
 * 改之前先看 docs/CODE-MAP.md（功能 → 符号 → grep 示例）。
 *
 * 四个页签：打包（挑插件、策略三选一、检测报告）、安装 / 导入（链接/本机包、预览、落地）、
 * 社区资源（浏览别人传的整合包，下载后交回安装页）、设置与记录（显示位置、市场、目录、历史）。
 * 数据全部来自 /dsh-modpack-kit/api/*（同源 fetch），与 host 端共用同一份状态；这里不碰文件，也不直接发网络请求（市场 AI 搜索除外，它转发给插件市场）。
 *
 * 制作通告：本文件在 DeepSeek Harness（DSH）会话中由 AI 助手与作者 Vesna-Strivozha-cn 协作产出。
 */
window.__ModuleLoader__.load({
  id: "dsh-modpack-kit",
  factory: (require) => {
    const module = { exports: {} }
    const exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" })

    const React = require("react")
    const { createElement: h, useCallback, useEffect, useMemo, useRef, useState } = React

    const API = "/dsh-modpack-kit/api"
    // 排查用：界面这一份代码的构建戳。界面上会显示出来，用来区分「看到的是不是新代码」。
    // 每次改完 client.js 手动改这个值；稳定后可以删。
    const BUILD_STAMP = "2026-12-06T21:45"
    // 配色改完立刻生效：设置页把新的一套（theme + uiStyle）推进来，Page 订阅后重挂 :root 变量，
    // 不必等下一次 /status，也不用刷新页面。value 为 null 时一切照旧取 status 里的那份。
    const liveTheme = { value: null, listeners: new Set() }
    // 换色不经过任何一次渲染：直接把变量写到 <style> 与 <html> 上。
    // 这样不管当前是哪块面板、哪个页面实例在显示，点完立刻变。
    const THEME_STYLE_ID = "dsh-modpack-theme"
    const clearThemeVars = () => {
      if (typeof document === "undefined") return
      const node = document.getElementById(THEME_STYLE_ID)
      if (node && node.parentNode) node.parentNode.removeChild(node)
      const rootStyle = document.documentElement && document.documentElement.style
      if (!rootStyle) return
      for (const name of Array.from(rootStyle)) {
        if (name.indexOf("--mp-") === 0) rootStyle.removeProperty(name)
      }
    }
    // 原生模式：把我们自己的令牌逐个指到宿主变量（名字取自 app.asar 里真实存在的那些）
    const HOST_VARS = {
      "--mp-primary": "var(--dsw-alias-brand-primary)",
      "--mp-primary-strong": "var(--dsw-alias-brand-primary)",
      "--mp-primary-soft": "var(--dsw-alias-bg-layer-2)",
      "--mp-on-primary": "var(--dsw-alias-label-primary-inverted, #ffffff)",
      "--mp-accent": "var(--dsw-alias-brand-primary)",
      "--mp-accent-strong": "var(--dsw-alias-brand-primary)",
      "--mp-accent-soft": "var(--dsw-alias-bg-layer-2)",
      "--mp-on-accent": "var(--dsw-alias-label-primary-inverted, #ffffff)",
      "--mp-on-soft": "var(--dsw-alias-label-primary)",
      "--mp-line": "var(--dsw-alias-border-l2)",
      "--mp-line-strong": "var(--dsw-alias-border-l3)",
      "--mp-hover": "var(--dsw-alias-interactive-bg-hover)",
      "--mp-text": "var(--dsw-alias-label-primary)",
      "--mp-muted": "var(--dsw-alias-label-tertiary)",
      "--mp-card": "var(--dsw-alias-card-fill)",
      "--mp-card-soft": "var(--dsw-alias-bg-layer-1)",
      "--mp-page": "var(--dsw-alias-bg-base)",
      "--mp-page-grad": "none",
      "--mp-header": "var(--dsw-alias-bg-layer-1)",
      "--mp-header-soft": "var(--dsw-alias-bg-layer-2)",
      "--mp-shadow": "none",
      "--mp-shadow-strong": "none",
      "--mp-radius": "8px",
      "--mp-focus": "0 0 0 2px var(--dsw-alias-brand-primary)",
    }
    const hostVarsFor = (theme) => (theme && theme.id === "native" ? HOST_VARS : null)
    // 经典（改版前）：不是「换个颜色」，而是把美化整套撤掉——卡片底透明、方角、无阴影、标题带消失，
    // 按钮退回宿主那种描边样式。这些值依然以 --mp-* 的形式注入，代码里所有 var(--mp-*) 才会一致地变朴素。
    const CLASSIC_VARS = {
      "--mp-card": "transparent",
      "--mp-card-soft": "transparent",
      "--mp-hover": "transparent",
      "--mp-shadow": "none",
      "--mp-shadow-strong": "none",
      "--mp-radius": "0px",
      "--mp-page": "transparent",
      "--mp-page-grad": "none",
      "--mp-header": "transparent",
      "--mp-header-soft": "transparent",
      "--mp-primary": "var(--dsw-alias-bg-layer-2)",
      "--mp-primary-strong": "var(--dsw-alias-label-primary)",
      "--mp-primary-soft": "transparent",
      "--mp-on-primary": "var(--dsw-alias-label-primary)",
      "--mp-accent": "var(--dsw-alias-label-secondary)",
      "--mp-accent-soft": "transparent",
      "--mp-accent-strong": "var(--dsw-alias-label-secondary)",
      "--mp-on-accent": "var(--dsw-alias-label-primary)",
      "--mp-line": "var(--dsw-alias-border-l2)",
      "--mp-line-strong": "var(--dsw-alias-border-l2)",
      "--mp-text": "var(--dsw-alias-label-primary)",
      "--mp-muted": "var(--dsw-alias-label-tertiary)",
      "--mp-on-soft": "var(--dsw-alias-label-primary)",
    }
    // 预览器要用同一张表，别各写一份（主题令牌唯一来源）
    const applyThemeVars = (vars) => {
      if (typeof document === "undefined") return
      const entries = vars && typeof vars === "object" ? Object.entries(vars) : []
      if (!entries.length) { clearThemeVars(); return }
      let node = document.getElementById(THEME_STYLE_ID)
      if (!node) {
        node = document.createElement("style")
        node.id = THEME_STYLE_ID
        ;(document.head || document.documentElement).appendChild(node)
      }
      node.textContent = ":root{" + entries.map(([key, value]) => key + ":" + value).join(";") + "}"
      // 再写一份到 <html> 的行内样式：万一有界面处在 shadow root 里，行内继承也能拿到
      const rootStyle = document.documentElement && document.documentElement.style
      if (rootStyle) for (const [key, value] of entries) rootStyle.setProperty(key, value)
    }
    // 客户端自己算一份主题：正常的宿主会在 /settings 回包里带 theme，
    // 但老版本宿主不带——这时按同一套规则本地算，保证「点一下就变」不依赖宿主版本。
    const THEME_FALLBACK = { mist: ["#1B7BE8", "#16C2C8"], forest: ["#2E7D6B", "#E0A33E"], dusk: ["#6A5AE0", "#F2A0A8"] } // lint-allow-color：取色表 / 示例色，不是界面里直接上色的地方
    const hexOk = (value) => /^#[0-9a-fA-F]{6}$/u.test(String(value || ""))
    const shade = (hex, target, weight) => {
      const num = Number.parseInt(String(hex).slice(1), 16)
      const to = target === "white" ? 255 : 0
      const channel = (part) => Math.round(part + (to - part) * weight)
      return "#" + [channel((num >> 16) & 255), channel((num >> 8) & 255), channel(num & 255)].map((v) => v.toString(16).padStart(2, "0")).join("")
    }
    const alphaOf = (hex, alpha) => {
      const num = Number.parseInt(String(hex).slice(1), 16)
      return "rgba(" + ((num >> 16) & 255) + "," + ((num >> 8) & 255) + "," + (num & 255) + "," + alpha + ")"
    }
    // 两个颜色按权重混：0 = 全 a，1 = 全 b（与 lib/theme.mjs 的 blend 一致）
    const blendHex = (a, b, weight) => {
      const pa = Number.parseInt(String(a).slice(1), 16)
      const pb = Number.parseInt(String(b).slice(1), 16)
      const mixOne = (va, vb, shift) => {
        const ca = (va >> shift) & 255
        const cb = (vb >> shift) & 255
        return Math.round(ca + (cb - ca) * weight)
      }
      return "#" + [16, 8, 0].map((shift) => mixOne(pa, pb, shift).toString(16).padStart(2, "0")).join("")
    }
    // 与 lib/theme.mjs 的 readableOn 同一套算法：底色亮就用黑字，暗就用白字。
    // 之前一律写死 #ffffff，遇到琥珀 / 樱粉 / 青这类浅色底就白字看不见。
    const readableOn = (hex) => {
      if (!hexOk(hex)) return "#ffffff" // lint-allow-color：前景色只有黑 / 白两种，不参与主题变量
      const channel = (offset) => {
        const value = Number.parseInt(String(hex).slice(offset, offset + 2), 16) / 255
        return value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4)
      }
      const luminance = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
      // 0.35 是折中阈值，与 lib/theme.mjs 保持一致：深色底白字、浅色底黑字。
      return luminance > 0.35 ? "#1b1d21" : "#ffffff" // lint-allow-color：同上，按底色亮度二选一
    }
    const localThemeVars = (primary, accent, card) => {
      if (!hexOk(primary)) return {}
      // 卡片底色单独一项：填了就用它，并把页面底、渐变、边框、悬停、文字全部从卡片色派生，
      // 避免边缘还是白底、内部却是深色卡的不同步；留空维持白卡 + 主色淡底。
      const hasCard = hexOk(card)
      const cardColor = hasCard ? card : "#ffffff" // lint-allow-color：取色表 / 示例色，不是界面里直接上色的地方
      const onBase = readableOn(cardColor)
      const darkBase = onBase === "#ffffff" // lint-allow-color：按底色亮度二选一，前景色不参与主题变量
      const page = hasCard ? cardColor : shade(primary, "white", 0.94)
      const text = hasCard ? onBase : "#2a2e35" // lint-allow-color：取色表 / 示例色，不是界面里直接上色的地方
      const muted = hasCard ? blendHex(text, cardColor, 0.36) : "#77839a" // lint-allow-color：取色表 / 示例色，不是界面里直接上色的地方
      const line = hasCard ? blendHex(cardColor, onBase, darkBase ? 0.24 : 0.14) : shade(primary, "white", 0.8)
      const lineStrong = hasCard ? blendHex(cardColor, onBase, darkBase ? 0.36 : 0.24) : shade(primary, "white", 0.62)
      const hover = hasCard ? blendHex(cardColor, onBase, darkBase ? 0.10 : 0.06) : shade(primary, "white", 0.92)
      const accentColor = hexOk(accent) ? accent : primary
      return {
        "--mp-primary": primary,
        "--mp-primary-strong": shade(primary, "black", 0.18),
        "--mp-primary-soft": hasCard ? blendHex(cardColor, primary, 0.16) : shade(primary, "white", 0.88),
        "--mp-on-primary": readableOn(primary),
        "--mp-accent": accentColor,
        "--mp-accent-strong": shade(accentColor, "black", 0.62),
        "--mp-accent-soft": hasCard ? blendHex(cardColor, accentColor, 0.16) : shade(accentColor, "white", 0.86),
        "--mp-on-accent": readableOn(accentColor),
        "--mp-on-soft": hasCard ? text : shade(primary, "black", 0.74),
        "--mp-line": line,
        "--mp-line-strong": lineStrong,
        "--mp-hover": hover,
        "--mp-text": text,
        "--mp-muted": muted,
        "--mp-card": cardColor, // lint-allow-color：取色表 / 示例色，不是界面里直接上色的地方
        "--mp-card-soft": hasCard ? blendHex(cardColor, primary, 0.06) : shade(primary, "white", 0.97),
        "--mp-page": page,
        "--mp-page-grad": hasCard
          ? "linear-gradient(180deg," + cardColor + " 0%," + cardColor + " 100%)"
          : "linear-gradient(180deg," + page + " 0%,#ffffff 78%)", // lint-allow-color：未设置卡片色时的白底兜底
        "--mp-header": primary,
        "--mp-header-soft": shade(primary, "white", 0.88),
        "--mp-shadow": "0 2px 12px " + alphaOf(primary, 0.1),
        "--mp-shadow-strong": "0 6px 22px " + alphaOf(primary, 0.16),
        "--mp-radius": "10px",
        "--mp-focus": "0 0 0 2px " + alphaOf(primary, 0.25),
      }
    }
    const localTheme = (cfg) => {
      const wanted = String((cfg && cfg.themeId) || "forest")
      if (wanted.startsWith("saved:")) {
        const list = Array.isArray(cfg && cfg.customThemes) ? cfg.customThemes : []
        const saved = list[Number(wanted.slice(6)) - 1]
        if (saved && hexOk(saved.primary)) {
          const accent = hexOk(saved.accent) ? saved.accent : saved.primary
          return { id: wanted, label: "自定义 " + wanted.slice(6), primary: saved.primary, accent, card: hexOk(saved.card) ? saved.card : "", vars: localThemeVars(saved.primary, accent, saved.card) }
        }
      }
      if (wanted === "custom") {
        const primary = hexOk(cfg && cfg.themePrimary) ? cfg.themePrimary : "#1B7BE8" // lint-allow-color：取色表 / 示例色，不是界面里直接上色的地方
        const accent = hexOk(cfg && cfg.themeAccent) ? cfg.themeAccent : "#16C2C8" // lint-allow-color：取色表 / 示例色，不是界面里直接上色的地方
        return { id: "custom", label: "自定义", primary, accent, card: hexOk(cfg && cfg.themeCard) ? cfg.themeCard : "", vars: localThemeVars(primary, accent, cfg && cfg.themeCard) }
      }
      const pair = THEME_FALLBACK[wanted]
      if (!pair) return { id: "native", label: "跟 DSH 原生（黑 / 白）", primary: "", accent: "", vars: {} }
      return { id: wanted, label: wanted, primary: pair[0], accent: pair[1], card: hexOk(cfg && cfg.themeCard) ? cfg.themeCard : "", vars: localThemeVars(pair[0], pair[1], cfg && cfg.themeCard) }
    }
    const setLiveTheme = (next) => {
      if (!next || !next.theme) return
      liveTheme.value = { theme: next.theme, uiStyle: next.uiStyle === "classic" ? "classic" : "new" }
      const classic = liveTheme.value.uiStyle === "classic"
      applyThemeVars(classic ? null : (Object.keys(next.theme.vars || {}).length ? next.theme.vars : hostVarsFor(next.theme)))
      for (const fn of liveTheme.listeners) fn(liveTheme.value)
    }

    const box = {
      border: "0.5px solid var(--mp-line, var(--dsw-alias-border-l2))",
      borderRadius: "var(--mp-radius, 8px)",
      padding: "12px 14px",
      background: "var(--mp-card, var(--dsw-alias-card-fill, transparent))",
      boxShadow: "var(--mp-shadow, none)",
    }
    const hint = { color: "var(--mp-muted, var(--dsw-alias-label-tertiary))", fontSize: "11.5px", lineHeight: "17px" }
    const cardSurface = "var(--mp-card, var(--dsw-alias-card-fill, var(--dsw-alias-bg-layer-1, transparent)))"
    // 卡片底色由 --mp-card 决定（主题下调成白/浅色），文字必须跟着走 --mp-text；
    // 不指定的话会继承宿主 label-primary——暗色宿主里就是白字，落在白卡上等于看不见。
    const label = { fontSize: "13px", lineHeight: "19px", color: "var(--mp-text, var(--dsw-alias-label-primary))" }
    const strong = { ...label, fontSize: "13px", fontWeight: 600, lineHeight: "20px" }
    const btn = { height: "28px", padding: "0 12px", fontSize: "12.5px", borderRadius: "6px", cursor: "pointer", border: "1px solid var(--mp-line, var(--dsw-alias-border-l2))", background: "transparent", color: "var(--mp-text, var(--dsw-alias-label-primary))" }
    const btnPrimary = { ...btn, background: "var(--mp-primary, var(--dsw-alias-brand-primary, #3b6cf6))", borderColor: "transparent", color: "var(--mp-on-primary, #fff)", fontWeight: 500 }
    const input = { height: "26px", padding: "0 8px", fontSize: "12.5px", borderRadius: "6px", border: "1px solid var(--mp-line, var(--dsw-alias-border-l2))", background: "var(--mp-card-soft, transparent)", color: "var(--mp-text, var(--dsw-alias-label-primary))", boxSizing: "border-box" }
    const mono = { fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace", fontSize: "11.5px", lineHeight: "17px", color: "var(--mp-text, var(--dsw-alias-label-primary))" }
    const row = { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }
    const chip = { fontSize: "11px", padding: "1px 6px", borderRadius: "999px", border: "0.5px solid var(--mp-line, var(--dsw-alias-border-l2))", color: "var(--mp-muted, var(--dsw-alias-label-secondary))", background: "var(--mp-card-soft, transparent)" }
    const chipBtn = { ...chip, cursor: "pointer", background: "transparent", fontFamily: "inherit" }
    const chipOn = { ...chipBtn, color: "var(--mp-accent-strong, var(--mp-accent, #16C2C8))", borderColor: "var(--mp-accent, #16C2C8)", background: "var(--mp-accent-soft, transparent)", fontWeight: 600 }

    // 通用尺寸适配：不再按「设置页 / 侧边栏 / 插件页签」各写一套像素，外层容器多宽就按容器宽度重排。
    // 用 CSS container query 而不是媒体查询：同一个插件可以同时嵌在插件页签的窄栏、设置页的大栏和侧边栏里，
    // 只看视口宽度会把「窗口很宽、但所在栏很窄」的情况判错。所有面板共用 .mp-root 这个容器。
    const ADAPTIVE_CSS = `
.mp-root, .mp-root *, .mp-root *::before, .mp-root *::after { box-sizing: border-box; }
.mp-root { container-type: inline-size; width: 100%; max-width: 100%; min-width: 0; }
.mp-root .mp-col { min-width: 0; width: 100%; max-width: 100%; }
.mp-root .mp-panel { min-width: 0; max-width: 100%; overflow-wrap: anywhere; }
.mp-root .mp-panel * { box-sizing: border-box; }
.mp-root .mp-tabs { min-width: 0; max-width: 100%; }
.mp-root .mp-tabs > * { flex-shrink: 0; max-width: 100%; }
.mp-root .mp-tabs > span { flex-shrink: 1; min-width: 0; overflow-wrap: anywhere; }
.mp-root .mp-tabs .mp-env { flex: 0 1 auto; min-width: 0; overflow-wrap: anywhere; }
.mp-root .mp-tabs > button { white-space: nowrap; }
.mp-root .mp-market { min-width: 0; }
.mp-root .mp-market-rail { min-width: 0; }
.mp-root .mp-market-main { min-width: 0; }
.mp-root .mp-manager-row { min-width: 0; }
.mp-root .mp-manager-main { min-width: 0; overflow-wrap: anywhere; }
.mp-root .mp-manager-actions { min-width: 0; }
.mp-root .mp-search { min-width: 0; }
.mp-root .mp-search > * { min-width: 0; max-width: 100%; }
.mp-root .mp-code { max-width: 100%; overflow-x: auto; }
@container (max-width: 760px) {
  .mp-root .mp-col { padding-left: 0 !important; padding-right: 0 !important; }
  .mp-root .mp-panel { padding: 10px !important; }
  .mp-root .mp-tabs { gap: 6px !important; }
  .mp-root .mp-tabs > * { order: 2; }
  .mp-root .mp-tabs .mp-env { order: 10; flex: 1 0 100%; margin-left: 0 !important; }
  .mp-root .mp-market { flex-direction: column !important; align-items: stretch !important; gap: 10px !important; }
  .mp-root .mp-market-rail {
    width: 100% !important; flex: 0 0 auto !important; flex-direction: row !important; flex-wrap: wrap;
    border-right: 0 !important; border-bottom: 0.5px solid var(--mp-line, var(--dsw-alias-border-l2));
    padding-right: 0 !important; padding-bottom: 8px !important; position: static !important;
  }
  .mp-root .mp-market-rail > button { width: auto !important; flex: 0 1 auto; }
  .mp-root .mp-search-plugin { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) !important; }
  .mp-root .mp-search-plugin > :last-child { grid-column: 1 / -1; text-align: left !important; }
  .mp-root .mp-search-modpack { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) !important; }
  .mp-root .mp-manager-row { flex-wrap: wrap; }
  .mp-root .mp-manager-actions { justify-content: flex-start !important; max-width: 100% !important; flex: 1 1 100% !important; padding-left: 44px; }
  .mp-root .mp-settings-grid { grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)) !important; }
}
@container (max-width: 520px) {
  .mp-root .mp-panel { padding: 8px !important; }
  .mp-root .mp-tabs > button { font-size: 11.5px !important; padding: 3px 8px !important; }
  .mp-root .mp-tabs > span { font-size: 11px !important; }
  .mp-root .mp-search-plugin, .mp-root .mp-search-modpack { grid-template-columns: minmax(0, 1fr) !important; }
  .mp-root .mp-search-plugin > :last-child { grid-column: auto; }
  .mp-root .mp-manager-actions { padding-left: 0; }
  .mp-root .mp-settings-grid { grid-template-columns: minmax(0, 1fr) !important; }
}
`
    const AdaptiveStyle = () => h("style", { "data-mp-adaptive": "1" }, ADAPTIVE_CSS)

    const LEVEL_COLOR = { high: "var(--mp-danger, #ff6b6b)", error: "var(--mp-danger, #ff6b6b)", medium: "var(--mp-warn, #ffb020)", warn: "var(--mp-warn, #ffb020)", low: "var(--mp-muted, var(--dsw-alias-label-tertiary, #8a8f98))", info: "var(--mp-muted, var(--dsw-alias-label-tertiary, #8a8f98))" }
    const FORMAT_TEXT = { full: "完整版（含插件本体）", lite: "轻量版（联网取包）", hybrid: "混合包（联网取包 + 配置）" }
    // 三种打包策略的介绍：服务端 /pack/plan 会给可用性与不可用原因，这里只做兜底展示
    // ===== [区块] 打包策略与常量：STRATEGY_INFO =====
    const STRATEGY_INFO = [
      { id: "full", title: "完整包（懒人包）", online: false, note: "插件本体一起装进包，不联网也能装。有网时按市场版本装，装完依赖是 ^版本，插件市场认成市场版；离线才退回包内副本（显示本地安装）。可以带自定义配置与数据。" },
      { id: "lite", title: "轻量包（轻量包）", online: true, note: "只记 名字@版本，体积最小。安装时必须联网从市场取包，不带自定义配置与数据，插件市场按版本认成市场版。" },
      { id: "hybrid", title: "混合包（轻量为主 + 必要的完整）", online: true, note: "能按版本装的就只记 名字@版本（安装时联网取包）；没有确定版本、或者要带走本机改动的插件，连本体一起打进来（这部分安装时不用联网）。配置/数据/补丁片段照样带。" },
    ]
    // 分类以插件市场为准：id 与市场目录一致，中文名由 host 从市场目录里带回来。
    const CATEGORY_LABELS = { all: "全部", other: "其它" }
    const categoryOf = (entry) => (entry && entry.category) || "other"

    // 三处显示位（设置内 / 侧边栏 / 插件内页签）：各自独立开关，点一下立刻重挂载，不用重启。
    const PLACEMENT_KEYS = ["settings", "sidebar", "pluginsTab"]
    const placement = { value: { settings: true, sidebar: true, pluginsTab: false }, subs: new Set() }
    function normalizePlacement(raw) {
      const next = { settings: true, sidebar: true, pluginsTab: false }
      if (raw && typeof raw === "object") for (const key of PLACEMENT_KEYS) if (typeof raw[key] === "boolean") next[key] = raw[key]
      // 三处全关就等于把插件藏起来了，host 也拦；这里再兜一层
      if (!next.settings && !next.sidebar && !next.pluginsTab) next.sidebar = true
      return next
    }
    function setPlacement(raw) {
      const next = normalizePlacement(raw)
      const same = PLACEMENT_KEYS.every((key) => placement.value[key] === next[key])
      placement.value = next
      if (same) return
      for (const fn of [...placement.subs]) { try { fn(next) } catch (e) { /* 一个订阅出错不该拖垮别的 */ } }
    }
    function subscribePlacement(fn) {
      placement.subs.add(fn)
      return () => placement.subs.delete(fn)
    }

    // 「社区资源」这一栏开不开：设置里一关，标签要立刻消失，不能等重新拉状态。
    // host 端的 /status 才是权威值，界面上先乐观一次，下次拉状态再对齐。
    const marketVis = { value: true, subs: new Set() }
    function readMarketVisible() { return marketVis.value !== false }
    function setMarketVisible(on) {
      const next = on !== false
      const same = marketVis.value === next
      marketVis.value = next
      if (same) return
      for (const fn of [...marketVis.subs]) { try { fn(next) } catch (e) { /* 一个订阅出错不该拖垮别的 */ } }
    }
    function subscribeMarketVisible(fn) {
      marketVis.subs.add(fn)
      return () => marketVis.subs.delete(fn)
    }

    // 社区资源这一层切页签时会整个卸载：搜索框里的字、分类、页码、已经读到的列表、
    // 打开着的整合包详情，都要留着——回来不该重搜一遍。存在模块里，退出程序前都在。
    // 详情页里每个插件的介绍取自插件市场目录（dsh-plugin-catalog），按名字缓存一份，
    // 同一个插件反复打开详情不必再问一遍。
    const pluginDescCache = new Map()
    function hasPluginDesc(name) {
      return pluginDescCache.has(name)
    }
    function cachedPluginDesc(name) {
      const hit = pluginDescCache.get(name)
      return hit && hit.description ? hit.description : ""
    }
    const marketUi = { value: { kind: "modpack", pack: null, plugin: null } }
    function readMarketUi() {
      return marketUi.value || { kind: "modpack", pack: null, plugin: null }
    }
    function saveMarketUi(slice, next) {
      const cur = readMarketUi()
      marketUi.value = { ...cur, [slice]: { ...(cur[slice] || {}), ...next } }
    }
    function saveMarketKind(kind) {
      marketUi.value = { ...readMarketUi(), kind: kind === "plugin" || kind === "manager" ? kind : "modpack" }
    }

    // 最近一次确认过的配置：设置页来回切时会重新挂载，只读 props.status 会退回旧值
    // （比如关掉「社区资源」再切回来，开关又亮着）。这里存一份，挂载时并上去。
    const liveCfg = { value: null }
    function mergeLiveConfig(next) {
      if (!next || typeof next !== "object") return
      liveCfg.value = { ...(liveCfg.value || {}), ...next }
    }

    // 打包结果（含下载按钮）放在模块里：切页签、关掉面板都不丢，留到退出程序为止。
    const packStore = { value: null, subs: new Set() }
    function readPackValue() {
      return packStore.value
    }
    function setPackValue(value) {
      const same = (packStore.value || null) === (value || null)
      packStore.value = value || null
      if (same) return
      for (const fn of [...packStore.subs]) { try { fn(packStore.value) } catch (e) { /* 一个订阅出错不该拖垮别的 */ } }
    }
    // 打包页草稿：只活在内存里（页面刷新 / DSH 重启即重置），切页签、换入口不丢
    const packDraft = { value: { selected: null, options: null }, subs: new Set() }
    function readPackDraft() {
      return packDraft.value
    }
    function setPackDraft(patch) {
      packDraft.value = { ...packDraft.value, ...patch }
      for (const fn of [...packDraft.subs]) { try { fn(packDraft.value) } catch (e) { /* 一个订阅出错不该拖垮别的 */ } }
    }

    function subscribePack(fn) {
      packStore.subs.add(fn)
      return () => packStore.subs.delete(fn)
    }

    // 页面级快照：离开插件页（切到别的页签、被卸载）再回来，原来选到哪儿、填了什么都在。
    // 只有上传用的 GitHub token 例外——那份按规矩每次重进都要重新填，见 UploadPanel 的卸载清理。
    const pageUi = { tab: "pack", pack: { query: "", category: "all" }, install: { source: null, options: null } }
    function readPageUi() {
      return pageUi
    }
    function setPageUi(slice, value) {
      pageUi[slice] = value
    }
    const PAGE_TABS = ["pack", "install", "settings", "market", "manager"]

    // 拖文件导入只在网页端开放：DSH 本地桌面端是 Electron，渲染层 UA / process 都带 Electron 标识。
    // 客户端不注册拖放监听，也不显示任何拖入提示与识别区。
    function isDesktopClient() {
      try {
        if (typeof navigator !== "undefined" && /Electron\//i.test(navigator.userAgent || "")) return true
        if (typeof window !== "undefined" && window.process && window.process.versions && window.process.versions.electron) return true
      } catch (e) { /* 拿不到环境信息就按网页端处理 */ }
      return false
    }

    // 页外拖进来的 .dshpack：先记在这儿，等「安装 / 导入」面板挂上后取走识别
    const droppedPack = { value: null, subs: new Set() }
    function offerDroppedPack(file) {
      if (!file) return
      droppedPack.value = file
      for (const fn of [...droppedPack.subs]) {
        try { fn(file) } catch (e) { /* 一个订阅出错不影响别的 */ }
      }
    }
    function subscribeDroppedPack(fn) {
      droppedPack.subs.add(fn)
      if (droppedPack.value) {
        const file = droppedPack.value
        droppedPack.value = null
        try { fn(file) } catch (e) { /* 同上 */ }
      }
      return () => droppedPack.subs.delete(fn)
    }

    // 插件市场的 AI 搜索：市场新版本用 POST /dsh-market/ai-search，让「你在 DSH 里配的模型」从目录里挑插件。
    // 我们不重复实现模型调用：旧版市场（或没装）没有这条路由，界面自动退回纯关键词搜索。
    const AI_SEARCH_KEY = "dsh-modpack-kit:ai-search"
    function readAiSearchPref() {
      try { return window.localStorage.getItem(AI_SEARCH_KEY) === "1" } catch (e) { return false }
    }
    function writeAiSearchPref(on) {
      try { window.localStorage.setItem(AI_SEARCH_KEY, on ? "1" : "0") } catch (e) { /* 存不了不影响本场 */ }
    }
    let aiProbe = null
    function marketAiSearchReady() {
      if (!aiProbe) {
        aiProbe = fetch("/dsh-market/ai-search", { method: "GET", credentials: "same-origin" })
          .then((res) => res.status === 405 || res.status === 200)
          .catch(() => false)
      }
      return aiProbe
    }
    async function callMarketAiSearch(query) {
      const res = await fetch("/dsh-market/ai-search", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query }),
      })
      let body = null
      try { body = await res.json() } catch (e) { body = null }
      if (!res.ok || !body || !body.result) {
        const error = new Error((body && body.error) || ("AI 搜索没有返回结果（HTTP " + res.status + "）"))
        error.code = (body && body.code) || (res.status === 409 ? "no-model" : "model-failed")
        throw error
      }
      return body.result
    }

    // 已导入的整合包：可以同时留好几份，各自显示名字 / 作者 / 描述，切页签也还在
    const importStore = { value: [], subs: new Set() }
    function readImports() {
      return importStore.value.slice()
    }
    function setImports(next) {
      importStore.value = Array.isArray(next) ? next.slice(0, 8) : []
      for (const fn of [...importStore.subs]) { try { fn(readImports()) } catch (e) { /* 订阅出错不影响别的 */ } }
    }
    function subscribeImports(fn) {
      importStore.subs.add(fn)
      return () => importStore.subs.delete(fn)
    }
    function importEntry(data, fileName) {
      const manifest = (data && data.manifest) || {}
      return {
        token: data.token,
        fileName: fileName || "",
        name: manifest.name || "(未命名整合包)",
        description: manifest.description || "",
        author: manifest.author || "",
        format: manifest.format || "",
        createdAt: manifest.createdAt || "",
        plugins: Array.isArray(manifest.plugins) ? manifest.plugins.length : 0,
        importedAt: new Date().toISOString(),
      }
    }
    function addImport(entry) {
      if (!entry || !entry.token) return
      const rest = importStore.value.filter((item) => item.token !== entry.token)
      setImports([entry, ...rest])
    }
    function removeImport(token) {
      setImports(importStore.value.filter((item) => item.token !== token))
    }

    // 点了「清空进程」：打包页上的旧报错、旧的失败结果也一起收掉，别留着当幽灵
    const clearSignal = { subs: new Set() }
    function fireClear() {
      for (const fn of [...clearSignal.subs]) { try { fn() } catch (e) { /* 一个订阅出错不该拖垮别的 */ } }
    }
    function subscribeClear(fn) {
      clearSignal.subs.add(fn)
      return () => clearSignal.subs.delete(fn)
    }

    async function api(pathname, body) {
      const init = body === undefined ? { headers: { Accept: "application/json" }, credentials: "same-origin" } : {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(body),
      }
      let res
      try {
        res = await fetch(API + pathname, init)
      } catch (e) {
        throw new Error("连不上 DSH 本体：" + (e && e.message ? e.message : e))
      }
      let data = null
      try { data = await res.json() } catch {
        // 宿主还跑着旧代码时，新接口会返回 404/405 且不是 JSON：把话说清楚，别只丢一句技术错误
        if (res.status === 404 || res.status === 405) {
          throw new Error("这个接口在当前运行的 DSH 里还没加载（HTTP " + res.status + "）：重启一次 DSH 后生效")
        }
        throw new Error("服务端返回了非 JSON（HTTP " + res.status + "）")
      }
      if (!res.ok) {
        // 统一在这里抛：上层只要 try/catch 就能把「为什么失败」显示出来，而不是静默卡住
        const message = (data && (data.error || data.message)) || ("HTTP " + res.status)
        const error = new Error(message)
        error.status = res.status
        error.data = data
        throw error
      }
      return data
    }

    // 服务端在「有 agent 正在运行」时会回 409；这里问一句，确认后带上标记重发。
    // 跟插件市场同一个规矩：不强行打断，先让人知道。所有会替换插件文件的操作共用这一份。
    const withAgentConfirm = async (run, what) => {
      try {
        return await run({})
      } catch (e) {
        const payload = (e && e.data) || null
        if (!e || e.status !== 409 || !payload || payload.agentsBusy !== true) throw e
        const list = (payload.runningAgents || []).join("、") || "有 agent"
        const yes = window.confirm("有 agent 正在运行（" + list + "）。\n" + what + "会替换插件文件，可能打断它。\n\n仍然继续？")
        if (!yes) throw new Error("已取消：等你确认了再" + what)
        return await run({ confirmAgentsRunning: true })
      }
    }

    // 插件市场的侧栏入口（/dsh-market/sidebar-entry）：本条开关就是替市场把 enabled 关掉。
    // 市场那一行是它自己的偏好，存在 profile 的 .dsh-market/state.json 里；我们只写这一个键。
    const MARKET_SIDEBAR_ROUTE = "/dsh-market/sidebar-entry"
    async function readMarketSidebar() {
      try {
        const res = await fetch(MARKET_SIDEBAR_ROUTE, { headers: { Accept: "application/json" }, credentials: "same-origin" })
        if (!res.ok) return null
        const data = await res.json()
        return data && typeof data.enabled === "boolean" ? data : null
      } catch (e) { return null }
    }
    async function writeMarketSidebar(enabled) {
      const res = await fetch(MARKET_SIDEBAR_ROUTE, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ enabled: enabled === true }),
      })
      let data = null
      try { data = await res.json() } catch (e) { data = null }
      if (!res.ok) {
        const error = new Error((data && (data.error || data.message)) || ("插件市场拒绝了这次修改（HTTP " + res.status + "）"))
        error.status = res.status
        throw error
      }
      return data
    }

    // 开机把市场的侧栏入口关一次：插件加载时拉 /status 顺带执行，不必等用户点开某一栏。
    let marketSidebarForced = false
    async function enforceMarketSidebarOff() {
      if (marketSidebarForced) return
      const current = await readMarketSidebar()
      if (!current) return
      if (current.enabled !== true) { marketSidebarForced = true; return }
      try { await writeMarketSidebar(false); marketSidebarForced = true } catch (e) { marketSidebarForced = true }
    }

    // 解除卡顿插件（dsh-unlag）：装了才有按钮。只读它的 /state；按一次要带它要的头。
    const UNLAG_STATE_ROUTE = "/dsh-unlag/state"
    async function detectUnlag() {
      try {
        const res = await fetch(UNLAG_STATE_ROUTE, { headers: { Accept: "application/json" }, credentials: "same-origin" })
        if (!res.ok) return null
        const data = await res.json()
        return data && typeof data.version === "string" ? data : null
      } catch (e) { return null }
    }
    async function pressUnlag() {
      const requestId = "modpack-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8)
      const res = await fetch("/dsh-unlag/reload?requestId=" + encodeURIComponent(requestId), {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-dsh-unlag": "1" },
        credentials: "same-origin",
        body: JSON.stringify({}),
      })
      let data = null
      try { data = await res.json() } catch (e) { data = null }
      if (!res.ok) {
        const error = new Error((data && (data.status || data.message || data.error)) || ("解除卡顿拒绝了这次请求（HTTP " + res.status + "）"))
        error.status = res.status
        throw error
      }
      return data
    }

    // 宿主有没有原生的目录选择器：有就能点「浏览文件夹…」，没有就退回手填
    let pickDirectoryHost = null

    const arrayBufferToBase64 = (buffer) => {
      const view = new Uint8Array(buffer)
      const chunk = 0x8000
      let text = ""
      for (let i = 0; i < view.length; i += chunk) {
        text += String.fromCharCode.apply(null, view.subarray(i, i + chunk))
      }
      return btoa(text)
    }

    // 把 .dshpack 交给宿主读：先按原始字节 POST，环境不允许时退回 base64 JSON
    async function uploadPackFile(file) {
      if (!file) throw new Error("没有拿到文件")
      if (file.size && file.size > 250 * 1024 * 1024) throw new Error("文件太大（超过 250 MB）")
      let firstError = ""
      try {
        const res = await fetch(API + "/pack/drop", {
          method: "POST",
          headers: { "Content-Type": "application/octet-stream" },
          body: file,
        })
        const text = await res.text()
        let data = null
        try { data = JSON.parse(text) } catch {}
        if (res.ok && data && data.ok) return data
        firstError = (data && data.error) || ("HTTP " + res.status + (text ? "：" + text.slice(0, 120) : ""))
      } catch (e) {
        firstError = (e && e.message) || String(e)
      }
      // 退回 base64：有些环境不许 POST 二进制，JSON 一定通
      let buffer
      try { buffer = await file.arrayBuffer() } catch (e) { throw new Error("读文件失败：" + ((e && e.message) || e)) }
      let data
      try {
        data = await api("/pack/drop", { name: file.name || "dropped.dshpack", data: arrayBufferToBase64(buffer) })
      } catch (e) {
        throw new Error(((e && e.message) || String(e)) + "（原始字节也没通：" + firstError + "）")
      }
      if (!data || !data.ok) throw new Error((data && data.error) || ("读取失败：" + firstError))
      return data
    }

    const bytes = (n) => {
      const v = Number(n) || 0
      if (v < 1024) return v + " B"
      if (v < 1024 * 1024) return (v / 1024).toFixed(1) + " KB"
      return (v / 1024 / 1024).toFixed(2) + " MB"
    }
    const when = (iso) => {
      if (!iso) return "—"
      try { return new Date(iso).toLocaleString() } catch { return String(iso) }
    }

    function Switch(props) {
      return h("label", { title: props.title || undefined, style: { display: "inline-flex", gap: "6px", alignItems: "center", fontSize: "12.5px", cursor: props.disabled ? "not-allowed" : "pointer", opacity: props.disabled ? 0.45 : 1 } },
        h("input", { type: "checkbox", checked: !!props.checked, disabled: !!props.disabled, style: { accentColor: "var(--mp-accent, var(--dsw-alias-brand-primary, #16C2C8))", width: "14px", height: "14px" }, onChange: (e) => props.onChange(e.target.checked) }),
        props.label)
    }

    // 一句话闪 5 秒：用于「点了也不给关」的开关。
    function useNag(ms = 5000) {
      const [text, setText] = useState("")
      const timer = useRef(null)
      const fire = useCallback((msg) => {
        setText(msg)
        if (timer.current) clearTimeout(timer.current)
        timer.current = setTimeout(() => setText(""), ms)
      }, [ms])
      useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])
      return [text, fire]
    }

    function NagText(props) {
      if (!props.text) return null
      return h("div", { style: { color: "var(--mp-danger, #ff6b6b)", fontSize: "12px", lineHeight: "18px" } }, props.text)
    }

    // 强制项：开关照常显示（让人知道这项存在），但点不动——点一次弹红字。
    function ForcedSwitch(props) {
      return h("label", {
        style: { display: "inline-flex", gap: "6px", alignItems: "center", fontSize: "12.5px", cursor: "not-allowed", opacity: 0.6 },
        title: "强制性检查，不能关",
        onClick: (e) => { e.preventDefault(); props.onNag() },
      },
        h("input", { type: "checkbox", checked: true, readOnly: true, disabled: true, style: { cursor: "not-allowed" } }),
        props.label)
    }

    function Tag(props) {
      return h("span", { style: { ...chip, color: props.color || chip.color, borderColor: props.color || "var(--mp-line, var(--dsw-alias-border-l2))" } }, props.children)
    }

    function Notice(props) {
      // 没有任何内容就别画空卡片：以前 children 为空时会留一个空边框块
      const kids = Array.isArray(props.children) ? props.children : [props.children]
      const blank = !kids.some((kid) => kid !== null && kid !== undefined && kid !== false && kid !== "")
      if (blank) return null
      const closable = typeof props.onClose === "function"
      return h("div", {
        style: {
          ...box,
          borderColor: props.tone === "warn" ? "var(--mp-warn, #ffb020)" : props.tone === "bad" ? "var(--mp-danger, #ff6b6b)" : "var(--mp-line, var(--dsw-alias-border-l2))",
          background: "var(--mp-hover, var(--dsw-alias-bg-layer-2, transparent))",
          fontSize: "12px",
          lineHeight: "18px",
          display: "flex",
          alignItems: "flex-start",
          gap: "8px",
        },
      },
      h("div", { style: { flex: 1, minWidth: 0 } }, props.children),
      closable
        ? h("button", {
          type: "button",
          title: "关掉这条提示",
          "aria-label": "关掉这条提示",
          onClick: props.onClose,
          style: {
            border: "none",
            background: "transparent",
            color: "var(--mp-muted, var(--dsw-alias-label-tertiary))",
            cursor: "pointer",
            fontSize: "14px",
            lineHeight: "16px",
            padding: "0 2px",
            flex: "none",
          },
        }, "✕")
        : null)
    }

    const ORIGIN_LABEL = { local: "本机", market: "市场", config: "配置", data: "数据", pack: "整合包" }

    // 一整块可以折叠的区域：标题行常驻，点标题或「展开/收起」都行。
    // 默认收起，只有真有问题（高危 / 阻断）才默认摊开。
    // ===== [区块] 通用折叠容器：FoldBox =====
    function FoldBox(props) {
      const [open, setOpen] = useState(props.defaultOpen === true)
      const summary = Array.isArray(props.summary) ? props.summary : [props.summary]
      // 标题行上的操作（比如「清空」）：点它不该顺带把整块展开/收起
      const actions = Array.isArray(props.actions) ? props.actions.filter(Boolean) : []
      return h("div", { style: { display: "flex", flexDirection: "column", gap: "8px", border: "0.5px solid var(--mp-line, var(--dsw-alias-border-l2))", borderRadius: "8px", padding: "8px 10px" } },
        h("div", { style: { ...row, cursor: "pointer" }, onClick: () => setOpen((prev) => !prev) },
          h("div", { style: strong }, props.title),
          ...summary.filter(Boolean),
          actions.length
            ? h("span", { style: { display: "flex", gap: "6px", alignItems: "center", marginLeft: "auto" }, onClick: (event) => event.stopPropagation() }, ...actions,
              h("span", { style: { ...chipBtn, marginLeft: "6px" } }, open ? "收起" : "展开"))
            : h("span", { style: { ...chipBtn, marginLeft: "auto" } }, open ? "收起" : (props.hint || "展开"))),
        open ? props.children : (props.collapsedNote ? h("div", { style: hint }, props.collapsedNote) : null))
    }

    // ===== [区块] 安全检测报告（可折叠）：ScanReport =====
    function ScanReport(props) {
      const scan = props.scan
      const counts = (scan && scan.counts) || { high: 0, medium: 0, low: 0 }
      const findings = scan && Array.isArray(scan.findings) ? scan.findings : []
      const [openGroup, setOpenGroup] = useState({})
      if (!scan) return null
      const groups = Array.isArray(props.groups) && props.groups.length
        ? props.groups
        : (findings.length ? [{ key: "all", label: "全部命中", origin: "", counts, findings }] : [])
      const toggleGroup = (key) => setOpenGroup((prev) => ({ ...prev, [key]: !prev[key] }))
      return h(FoldBox, {
        title: "安全检测",
        defaultOpen: counts.high > 0,
        summary: [
          h(Tag, { color: counts.high ? "var(--mp-danger, #ff6b6b)" : counts.medium ? "var(--mp-warn, #ffb020)" : "var(--mp-ok, var(--dsw-alias-state-success-primary, #2bb673))" }, "高 " + counts.high + " · 中 " + counts.medium + " · 低 " + counts.low),
          h("span", { style: hint }, "扫了 " + (scan.scannedFiles || 0) + " 个文件"),
        ],
        hint: findings.length ? "展开（" + findings.length + " 条）" : "没有命中",
        collapsedNote: findings.length ? "共 " + findings.length + " 条命中，点标题展开看位置与掩码。" : "",
      },
        findings.length === 0
          ? h("div", { style: hint }, "没有命中敏感信息或可疑代码规则。")
          : h("div", { style: { display: "flex", flexDirection: "column", gap: "6px" } },
            groups.map((group) => {
              const expanded = openGroup[group.key] === true
              return h("div", { key: group.key, style: { border: "0.5px solid var(--mp-line, var(--dsw-alias-border-l2))", borderRadius: "6px", overflow: "hidden" } },
                h("div", {
                  style: { display: "flex", alignItems: "center", gap: "8px", padding: "6px 9px", cursor: "pointer", background: "var(--mp-hover, var(--dsw-alias-bg-layer-2, transparent))" },
                  onClick: () => toggleGroup(group.key),
                },
                  h("span", { style: { ...label, fontSize: "12.5px" } }, group.label),
                  group.origin ? h(Tag, null, ORIGIN_LABEL[group.origin] || group.origin) : null,
                  h("span", { style: hint }, "高 " + group.counts.high + " · 中 " + group.counts.medium + " · 低 " + group.counts.low),
                  h("span", { style: { ...hint, marginLeft: "auto" } }, expanded ? "收起" : "展开")),
                expanded
                  ? h("div", { style: { display: "flex", flexDirection: "column", gap: "3px", padding: "0 9px 8px", maxHeight: "220px", overflow: "auto" } },
                    group.findings.map((f, i) => h("div", { key: i, style: { ...mono, color: LEVEL_COLOR[f.severity] || "inherit" } },
                      "[" + String(f.severity || "").toUpperCase() + "] " + (f.label || f.rule) + " · " + f.file + (f.line ? ":" + f.line : "") + " · " + (f.masked || ""))))
                  : null)
            })),
        h("div", { style: hint }, props.footNote || "命中内容只在内存里比对，报告只保留类型、位置与掩码，原文不落盘。"))
    }

    // ===== [区块] 兼容性列表（可折叠）：CompatList =====
    function CompatList(props) {
      const compat = props.compat
      if (!compat) return null
      const findings = compat.findings || []
      return h(FoldBox, {
        title: "兼容性",
        defaultOpen: compat.blocking === true || findings.some((f) => f.level === "error"),
        summary: h("span", { style: hint }, findings.length ? (compat.summary || "") : "没有发现问题"),
        hint: findings.length ? "展开（" + findings.length + " 条）" : "没有发现",
        collapsedNote: findings.length ? "有 " + findings.length + " 条问题或提醒，点标题展开看建议。" : "",
      },
        findings.length === 0
          ? h("div", { style: hint }, "兼容性：没有发现问题。")
          : findings.map((f, i) => h("div", { key: i, style: { borderLeft: "2px solid " + (LEVEL_COLOR[f.level] || "transparent"), paddingLeft: "8px" } },
            h("div", { style: { ...label, color: LEVEL_COLOR[f.level] || "inherit" } }, (f.plugin ? f.plugin + "：" : "") + f.message),
            f.suggestion ? h("div", { style: hint }, "建议：" + f.suggestion) : null)))
    }

    const JOB_KIND_LABEL = { pack: "打包", install: "安装", upload: "上传", reinstall: "重装", remove: "删除插件", update: "更新" }
    const JOB_STATUS_TEXT = { running: "进行中", paused: "等决定", acked: "已确认", done: "完成", failed: "失败", cancelled: "已取消" }

    function useJobs(intervalMs) {
      const [jobs, setJobs] = useState([])
      useEffect(() => {
        let alive = true
        let last = ""
        const load = async () => {
          try {
            const res = await fetch(API + "/jobs")
            if (!res.ok) return
            const data = await res.json()
            if (!alive || !data || !Array.isArray(data.jobs)) return
            // 只有内容真的变了才重渲染：900ms 一次轮询在空闲时不该把整个进度窗带着抖
            const next = JSON.stringify(data.jobs)
            if (next === last) return
            last = next
            setJobs(data.jobs)
          } catch { /* 轮询失败不该打断界面，下一次再试 */ }
        }
        load()
        const timer = setInterval(load, intervalMs || 900)
        // 回到页面时立刻补一次，不用等下一拍
        const onVisible = () => { if (typeof document === "undefined" || document.visibilityState !== "hidden") load() }
        if (typeof document !== "undefined" && document.addEventListener) document.addEventListener("visibilitychange", onVisible)
        return () => {
          alive = false
          clearInterval(timer)
          if (typeof document !== "undefined" && document.removeEventListener) document.removeEventListener("visibilitychange", onVisible)
        }
      }, [intervalMs])
      return jobs
    }

    function ProgressBar(props) {
      const pct = Math.max(0, Math.min(100, Math.round(props.pct || 0)))
      // 自己画底色的地方（比如悬浮窗用附属色打底）可以传 track / tone 覆盖：默认还是主色→附属色的渐变
      const track = props.track || "rgba(127,163,245,.18)"
      const fill = props.tone || "linear-gradient(90deg, var(--mp-primary, var(--dsw-alias-brand-primary, #7FA3F5)) 0%, var(--mp-accent, #16C2C8) 100%)"
      return h("div", { style: { height: "6px", borderRadius: "99px", background: track, overflow: "hidden" } },
        h("div", { style: { width: pct + "%", height: "100%", borderRadius: "99px", transition: "width .25s ease", background: fill } }))
    }

    // 进度窗：可以拖，拖过的位置记在浏览器本地；没有任务时自动收起，只留一枚唤出按钮。
    const DOCK_POS_KEY = "dsh-modpack-kit:dock-pos"
    // localStorage 里只存相对坐标（fx/fy，0~1），换窗口大小时按比例还原一次；
    // 界面上的位置一律用像素，并且不存任何「算出来的高度 / 要不要向上长」这类状态。
    function readDockPos() {
      try {
        const raw = typeof localStorage !== "undefined" ? localStorage.getItem(DOCK_POS_KEY) : null
        if (!raw) return null
        const parsed = JSON.parse(raw)
        if (!parsed || typeof parsed !== "object") return null
        if (Number.isFinite(Number(parsed.fx)) && Number.isFinite(Number(parsed.fy))) {
          return { fx: Math.max(0, Math.min(1, Number(parsed.fx))), fy: Math.max(0, Math.min(1, Number(parsed.fy))) }
        }
        // 老版本存的是像素：按当前视口折算成相对坐标，迁移一次就够了
        if (Number.isFinite(Number(parsed.x)) && Number.isFinite(Number(parsed.y))) {
          const vp = viewportSize()
          return { fx: Math.max(0, Math.min(1, Number(parsed.x) / vp.width)), fy: Math.max(0, Math.min(1, Number(parsed.y) / vp.height)) }
        }
        return null
      } catch { return null }
    }
    function writeDockPos(pos) {
      try {
        if (typeof localStorage === "undefined" || !pos) return
        const vp = viewportSize()
        localStorage.setItem(DOCK_POS_KEY, JSON.stringify({
          fx: Math.max(0, Math.min(1, Number(pos.x) / vp.width)),
          fy: Math.max(0, Math.min(1, Number(pos.y) / vp.height)),
        }))
      } catch { /* 存不了就算了，不影响本场使用 */ }
    }
    // 召回：把存在浏览器里的位置清掉，回到默认的右下角
    function clearDockPos() {
      try {
        if (typeof localStorage !== 'undefined') localStorage.removeItem(DOCK_POS_KEY)
      } catch { /* 清不掉也没关系，下一次拖动会覆盖 */ }
    }
    // DSH 顶栏 / 标签行大约占这么高：窗口别停在那上面，否则会盖住界面的按钮
    const DOCK_TOP_INSET = 56
    const DOCK_MARGIN = 12            // 离视口边缘至少留这么宽
    const DOCK_MIN_LEFT = 4
    const DOCK_W = 300               // 收起、展开同一个宽度，简单可预期
    const DOCK_OPEN_MAX_H = 420      // 展开时最高这么多，再多就在窗里滚动
    const DOCK_HEAD_H = 44           // 标题行的占位高度：夹边只按它算，展开多高由可用空间决定
    const clampNum = (value, min, max) => Math.max(min, Math.min(value, max))
    // 和布局有关的只有这一件事：把像素位置夹回可见区。
    // 没有「自动判定向上/向下」、也没有自动算高度——拖到哪就是哪，超出才夹回来，默认落右下角。
    function clampDockPos(pos, viewport, size) {
      const vw = Math.max(1, Number(viewport && viewport.width) || 0)
      const vh = Math.max(1, Number(viewport && viewport.height) || 0)
      const w = Math.max(1, Number(size && size.w) || DOCK_W)
      const h = Math.max(1, Number(size && size.h) || 44)
      const x = pos && Number.isFinite(Number(pos.x)) ? Number(pos.x) : vw - w - DOCK_MARGIN
      const y = pos && Number.isFinite(Number(pos.y)) ? Number(pos.y) : vh - h - DOCK_MARGIN
      return {
        x: Math.round(clampNum(x, DOCK_MIN_LEFT, Math.max(DOCK_MIN_LEFT, vw - w - DOCK_MIN_LEFT))),
        y: Math.round(clampNum(y, DOCK_TOP_INSET, Math.max(DOCK_TOP_INSET, vh - h - DOCK_MIN_LEFT))),
      }
    }
    // 存下来的相对坐标 -> 像素（窗口大小变了就按比例落回去）
    function dockFromFractions(saved, viewport) {
      if (!saved) return null
      const vw = Math.max(1, Number(viewport && viewport.width) || 0)
      const vh = Math.max(1, Number(viewport && viewport.height) || 0)
      return { x: clampNum(Number(saved.fx) || 0, 0, 1) * vw, y: clampNum(Number(saved.fy) || 0, 0, 1) * vh }
    }
    // 召回：标签行那个显眼按钮通过它把进度窗叫回默认位置
    const dockReset = { subs: new Set() }
    function requestDockReset() {
      for (const fn of Array.from(dockReset.subs)) { try { fn() } catch { /* 某个订阅坏了不该影响别的 */ } }
    }
    function subscribeDockReset(fn) {
      dockReset.subs.add(fn)
      return () => { dockReset.subs.delete(fn) }
    }
    function viewportSize() {
      const width = typeof window !== "undefined" && Number(window.innerWidth) ? Number(window.innerWidth) : 1280
      const height = typeof window !== "undefined" && Number(window.innerHeight) ? Number(window.innerHeight) : 800
      return { width, height }
    }
    // 悬浮窗里的等待计时：只显示秒数（如 220s），
    // 说明文字里服务端写的「（已等 N 秒）」剥掉，避免 300px 窄窗里被省略号裁掉看不全。
    function formatDockTime(totalSeconds) {
      const total = Math.max(0, Math.floor(Number(totalSeconds) || 0))
      return total + "s"
    }
    function stripDockWait(text) {
      return String(text || "")
        .replace(/\s*[（(]\s*已等\s*\d+\s*秒\s*[）)]/gu, "")
        .replace(/\s*已等\s*\d+\s*秒/gu, "")
        .replace(/\s{2,}/g, " ")
        .trim()
    }
    function dockJobSeconds(job, now) {
      if (!job) return 0
      // 计时独立于进度刷新：始终按任务开始时间与本地时钟每秒重算，
      // 不再优先读服务端 notes 里的「已等 N 秒」（那条只在进度/阶段变更时才更新，会跳秒、卡住）。
      const startRaw = job.startedAt || job.createdAt || ""
      const start = startRaw ? Date.parse(startRaw) : NaN
      const endRaw = job.finishedAt || ""
      const end = endRaw ? Date.parse(endRaw) : now
      if (Number.isFinite(start) && start > 0 && Number.isFinite(end) && end >= start) {
        return Math.max(0, Math.floor((end - start) / 1000))
      }
      return 0
    }

    // ===== [区块] 悬浮进度窗（拖动 / 召回 / 终止）：JobDock =====
    function JobDock(props) {
      const given = Array.isArray(props.jobs) ? props.jobs : []
      // 「清空进程」之后，就算服务端还残留一条，也在界面上立刻拿掉
      const [cleared, setCleared] = useState([])
      const jobs = given.filter((job) => !cleared.includes(job.id))
      useEffect(() => {
        setCleared((prev) => (prev.length === 0 ? prev : prev.filter((id) => given.some((job) => job.id === id))))
      }, [given])
      const [pos, setPos] = useState(() => dockFromFractions(readDockPos(), viewportSize()))
      const [pinned, setPinned] = useState(false)     // 手动唤出：没有任务时也显示
      const [hidden, setHidden] = useState(false)     // 手动收起：连进行中的也先藏起来
      const [open, setOpen] = useState(false)
      const [dockMsg, setDockMsg] = useState("")
      const dragRef = useRef(null)
      const boxRef = useRef(null)
      const headerRef = useRef(null)
      const pillRef = useRef(null)
      // 窗口大小变了要重算贴边位置，所以留一个 tick 触发重渲染
      const [, setViewportTick] = useState(0)
      // 标签行的「召回」把窗口叫回右下角默认位置
      useEffect(() => subscribeDockReset(() => {
        // 召回是「兜底入口」：任何一步出错都不能把整个面板带崩，所以逐条 try 住
        try { clearDockPos() } catch { /* 清不掉照样能显示 */ }
        setPos(null)
        setOpen(false)
        setHidden(false)
        setPinned(true)
      }), [])
      const running = jobs.filter((job) => job.status === "running")
      const pausedJobs = jobs.filter((job) => job.status === "paused")
      const liveCount = running.length + pausedJobs.length
      // 有进行中的任务时每秒重渲染一次，纯数字计时才会走；没有就不空转。
      const [, setDockClockTick] = useState(0)
      useEffect(() => {
        if (running.length === 0) return undefined
        const timer = setInterval(() => setDockClockTick((n) => n + 1), 1000)
        return () => clearInterval(timer)
      }, [running.length])
      const dockNow = Date.now()
      // 展开列表按「进行中 → 等决定 → 失败/取消 → 完成」排，新的排前面：活的任务不会被一屏历史记录埋掉
      const jobRank = (job) => ({ running: 0, paused: 1, failed: 2, cancelled: 3, acked: 4, done: 5 }[job.status] ?? 9)
      const jobStamp = (job) => Date.parse(job.finishedAt || job.startedAt || "") || 0
      const orderedJobs = jobs.slice().sort((a, b) => (jobRank(a) - jobRank(b)) || (jobStamp(b) - jobStamp(a)))
      const prevLive = useRef(liveCount)
      useEffect(() => {
        // 只在「刚才还有活的 → 现在都收尾了」这一刻自动收起，
        // 手动点开看历史记录时不会被立刻关掉。
        if (prevLive.current > 0 && liveCount === 0) {
          setOpen(false)
          setPinned(false)
        }
        prevLive.current = liveCount
      }, [liveCount])
      const visible = !hidden && (pinned || liveCount > 0)
      // 悬浮窗整块用「附属色」打底（原生/经典模式跟着宿主或退成中性色），字用 on-accent 保证可读
      const dockBg = "var(--mp-accent, var(--dsw-alias-brand-primary, #16C2C8))"
      const dockLine = "var(--mp-accent-strong, var(--dsw-alias-brand-primary, #0E8F93))"
      const dockInk = "var(--mp-on-accent, #ffffff)"
      const dockSoft = { ...hint, color: dockInk, opacity: 0.88 }
      const dockChip = { ...chipBtn, color: dockInk, borderColor: "currentColor", background: "transparent" }
      const dockRule = { borderTop: "0.5px solid var(--mp-on-accent, #ffffff)", opacity: 0.28 }

      // 有任务开跑就自己冒出来（之前手动收起的也一并放出来）
      useEffect(() => {
        if (liveCount > 0) { setHidden(false) }
      }, [liveCount])

      useEffect(() => {
        if (typeof window === "undefined" || typeof window.addEventListener !== "function") return undefined
        const onResize = () => setViewportTick((n) => n + 1)
        window.addEventListener("resize", onResize)
        return () => { window.removeEventListener("resize", onResize) }
      }, [])
      // 最小化的胶囊自己也是一个按钮，所以这一路要放行：不然 pointer 事件会被当成「按在按钮上」直接丢掉。
      const startDrag = (event, element, allowOnButton) => {
        if (!event || typeof event.clientX !== "number") return
        // 按在按钮上就别当拖动：否则指针捕获会把 click 抢走，按钮点不到，
        // 而且抬手时还会顺带把窗口展开/收起（就是「判定重叠」那个毛病）
        if (!allowOnButton && event.target && typeof event.target.closest === "function" && event.target.closest("button")) return
        const el = element || boxRef.current
        const rect = el && el.getBoundingClientRect ? el.getBoundingClientRect() : { left: 0, top: 0, width: 0, height: 0 }
        dragRef.current = {
          dx: event.clientX - rect.left,
          dy: event.clientY - rect.top,
          width: rect.width,
          height: rect.height,
          startX: rect.left,
          startY: rect.top,
          moved: false,
          last: null,
        }
        if (event.currentTarget && event.currentTarget.setPointerCapture && event.pointerId !== undefined) {
          try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* 某些环境不支持捕获，照样能拖 */ }
        }
      }
      const moveDrag = (event) => {
        const drag = dragRef.current
        if (!drag || !event || typeof event.clientX !== "number") return
        const vp = viewportSize()
        // 就用指针位移 + 起手时的窗口尺寸，别在拖动过程中再引用任何会被自己改掉的布局值
        const size = { w: drag.width || DOCK_W, h: DOCK_HEAD_H }
        const next = clampDockPos({ x: event.clientX - drag.dx, y: event.clientY - drag.dy }, vp, size)
        if (Math.abs(next.x - drag.startX) > 3 || Math.abs(next.y - drag.startY) > 3) drag.moved = true
        drag.last = next
        setPos(next)
      }
      const endDrag = () => {
        const drag = dragRef.current
        if (!drag) return
        dragRef.current = null
        if (drag.moved) {
          if (drag.last) writeDockPos(drag.last)
          return
        }
        // 没拖动就是点了一下标题：展开 / 收起。
        // 不预算任何尺寸与位置：点一下只是开/关，位置永远由 pos + clampDockPos 决定，不会跳。
        setOpen(!open)
      }
      // 胶囊抬手：拖过就记住位置，没拖就是「打开」
      const endPillDrag = () => {
        const drag = dragRef.current
        if (!drag) return
        dragRef.current = null
        if (drag.moved) {
          if (drag.last) writeDockPos(drag.last)
          return
        }
        setPinned(true)
        setHidden(false)
      }

      if (!visible) {
        const vp = viewportSize()
        const pillW = 132
        const pillH = 42
        // 胶囊也用相对坐标现算：换窗口大小它跟着走
        const pillAt = clampDockPos(pos, vp, { w: pillW, h: pillH })
        const pillPos = { left: pillAt.x + "px", top: pillAt.y + "px" }
        const summonStyle = {
          position: "fixed",
          zIndex: 70,
          display: "flex",
          alignItems: "center",
          gap: "6px",
          padding: "7px 11px",
          borderRadius: "999px",
          border: "0.5px solid " + dockLine,
          background: dockBg,
          color: dockInk,
          boxShadow: "var(--mp-shadow-strong, 0 6px 18px rgba(0,0,0,.28))",
          cursor: pos ? "grab" : "pointer",
          fontSize: "12px",
          touchAction: "none",
          userSelect: "none",
          ...pillPos,
        }
        // 胶囊上的数字只表示「还有几个在跑」。完成的任务不累计——那是历史，会让人误以为还在干活。
        const badge = running.length
        return h("button", {
          ref: pillRef,
          style: summonStyle,
          title: liveCount
            ? "打开整合包进度窗（进行中 " + running.length + " 个" + (pausedJobs.length ? "、等决定 " + pausedJobs.length + " 个" : "") + "；按住可以拖到别处）"
            : "打开整合包进度窗（按住可以拖到别处）",
          onPointerDown: (event) => startDrag(event, pillRef.current, true),
          onPointerMove: moveDrag,
          onPointerUp: endPillDrag,
          onPointerCancel: endPillDrag,
        },
          h("span", { style: { width: "7px", height: "7px", borderRadius: "99px", background: dockInk, opacity: running.length ? 1 : 0.45 } }),
          "进度",
          badge ? h("span", { style: { ...dockSoft, marginLeft: "0", fontVariantNumeric: "tabular-nums", fontWeight: 400 } }, String(badge)) : null,
          pausedJobs.length
            ? h("span", { style: { ...dockSoft, marginLeft: "0", fontVariantNumeric: "tabular-nums" }, title: "有任务停在风险确认点" }, "!" + pausedJobs.length)
            : null)
      }

      // 顶端那条只显示「正在跑的 / 停在风险点的」。已完成的不占顶端，
      // 否则会出现「没有进程却显示 完成 100%」——那和历史记录混在一起会误判。
      const current = running[0] || jobs.filter((job) => job.status === "paused")[0] || null
      const headText = current
        ? (running.length
          ? ((running.length > 1 ? running.length + " 个进行中 · " : "") + (stripDockWait(current.note) || "处理中"))
          : (pausedJobs.length > 1 ? pausedJobs.length + " 个等决定 · " : "") + (JOB_STATUS_TEXT[current.status] || "打包记录"))
        : (jobs.length ? "没有正在进行" : "还没有任务")
      const headPct = current ? Math.round(current.status === "done" ? 100 : (current.pct || 0)) : 0
      const headTimer = current && current.status === "running"
        ? formatDockTime(dockJobSeconds(current, dockNow))
        : ""
      const stop = async (id) => {
        try {
          await api("/jobs/cancel", { id })
          // 服务端收到终止就立刻把任务标成「已终止」；这里不再等下一轮进度慢慢刷
          setDockMsg("已终止")
        } catch { /* 已经结束就忽略 */ }
      }
      const ack = async (id) => {
        try { await api("/jobs/ack", { id }) } catch (error) { setDockMsg((error && error.message) || "确认失败") }
      }
      const dismiss = async (id) => {
        try {
          await api("/jobs/dismiss", { id })
          // 删掉一条也算收尾：安装页那条「完成 · 100%」的结论一起收掉
          setCleared((prev) => (prev.includes(id) ? prev : [...prev, id]))
          fireClear()
          if (liveCount === 0) {
            if (running.length === 0) { setOpen(false); setPinned(false) }
          }
        } catch (error) { setDockMsg((error && error.message) || "删除失败") }
      }
      const clearDone = async () => {
        // 只看「收尾」的：正在跑的和停在风险点等你决定的，一律留着、照常显示
        const targets = given.filter((job) => job.status !== "running" && job.status !== "paused")
        if (targets.length === 0) {
          setDockMsg("没有可清空的进程（正在跑的和停在风险点的会留着）")
          return
        }
        // 先摘行：服务端慢一点也能立刻看到效果，不用等下一轮轮询
        setCleared((prev) => [...new Set([...prev, ...targets.map((job) => job.id)])])
        fireClear()
        setDockMsg("已清 " + targets.length + " 条")
        if (liveCount === 0) {
          if (running.length === 0) { setOpen(false); setPinned(false) }
        }
        try {
          await api("/jobs/clear", {})
          return
        } catch (ignored) { /* 老宿主没有这条路由：退回逐条删 */ }
        let bad = 0
        for (const job of targets) {
          try { await api("/jobs/dismiss", { id: job.id }) } catch (error) { bad += 1 }
        }
        if (bad) setDockMsg("有 " + bad + " 条没删掉（可能还在跑），其余已清")
      }
      // 只要有一条不是「在跑」或「停在风险点」，就给清空入口（状态再怪也算收尾）
      const finished = jobs.filter((job) => job.status !== "running" && job.status !== "paused")

      // 一帧算完全部布局：位置、宽度、高度、向上还是向下，全部来自当前视口 + 量出来的尺寸。
      // 夹边永远只按「标题行 + 固定宽度」算，所以展开不会把窗口顶上去（高度自己缩，位置不动）
      const vp = viewportSize()
      const placed = clampDockPos(pos, vp, { w: DOCK_W, h: DOCK_HEAD_H })
      const dockPos = { left: placed.x + "px", top: placed.y + "px" }
      const openMaxH = Math.max(160, Math.min(DOCK_OPEN_MAX_H, vp.height - placed.y - DOCK_MARGIN))
      return h("div", {
        ref: boxRef,
        style: {
          position: "fixed",
          zIndex: 70,
          ...dockPos,
          width: DOCK_W + "px",
          maxHeight: open ? openMaxH + "px" : "none",
          overflow: "auto",
          boxSizing: "border-box",
          padding: "10px 12px",
          borderRadius: "var(--mp-radius, 10px)",
          border: "0.5px solid " + dockLine,
          background: dockBg,
          color: dockInk,
          boxShadow: "var(--mp-shadow-strong, 0 10px 30px rgba(0,0,0,.35))",
          display: "flex",
          flexDirection: "column",
          gap: "7px",
        },
      },
        h("div", {
          ref: headerRef,
          style: { display: "flex", alignItems: "center", gap: "8px", cursor: "grab", userSelect: "none", touchAction: "none" },
          title: "按住可以拖动；点一下展开或收起",
          onPointerDown: startDrag,
          onPointerMove: moveDrag,
          onPointerUp: endDrag,
          onPointerCancel: endDrag,
        },
          h("span", { style: { fontSize: "12px", color: dockInk, opacity: 0.9, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, headText),
          headTimer ? h("span", { style: { fontSize: "12px", fontVariantNumeric: "tabular-nums", color: dockInk, fontWeight: 500, marginLeft: "2ch", flexShrink: 0 }, title: "已经过时间（秒）" }, headTimer) : null,
          h("span", { style: { marginLeft: "auto", display: "flex", alignItems: "center", gap: "6px", flexShrink: 0 } },
            current ? h("span", { style: { fontSize: "12px", fontVariantNumeric: "tabular-nums", color: dockInk, fontWeight: 400 } }, headPct + "%") : null,
            running.length > 1 ? h("span", { style: { ...dockSoft, marginLeft: "0" } }, "+" + (running.length - 1)) : null,
            pausedJobs.length > 1 && running.length === 0 ? h("span", { style: { ...dockSoft, marginLeft: "0" } }, "+" + (pausedJobs.length - 1)) : null),
          finished.length > 0
            ? h("button", {
              type: "button",
              style: { ...dockChip, marginLeft: "2px", padding: "2px 8px", lineHeight: "18px", flexShrink: 0 },
              title: "清掉所有收尾与失败的进程（跑着的和停在风险点的留着）",
              onPointerDown: (event) => { if (event && event.stopPropagation) event.stopPropagation() },
              onClick: (event) => { if (event && event.stopPropagation) event.stopPropagation(); clearDone() },
            }, "清空进程")
            : null,
          h("button", {
            type: "button",
            style: { ...dockChip, marginLeft: "2px", padding: "2px 8px", lineHeight: "18px", flexShrink: 0 },
            title: "收起（有任务时还会再冒出来）",
            onPointerDown: (event) => { if (event && event.stopPropagation) event.stopPropagation() },
            onClick: (event) => { if (event && event.stopPropagation) event.stopPropagation(); setHidden(true); setPinned(false) },
          }, "收起")),
        current ? h(ProgressBar, {
          pct: headPct,
          track: "rgba(255,255,255,.3)",
          tone: current.status === "failed" ? "var(--mp-danger, #ff6b6b)" : current.status === "cancelled" ? "rgba(255,255,255,.55)" : "var(--mp-on-accent, #ffffff)",
        }) : null,
        open
          ? (jobs.length === 0
            ? h("div", { style: dockSoft }, "还没有打包或安装任务。开始一个就会出现在这里。")
            : h("div", { style: { display: "flex", flexDirection: "column", gap: "8px", marginTop: "2px" } },
              h("div", { style: { ...dockSoft, fontSize: "10.5px", display: "flex", flexWrap: "wrap", gap: "6px", alignItems: "center" } },
                h("span", null, "共 " + jobs.length + " 条"),
                running.length ? h("span", null, "进行中 " + running.length) : null,
                pausedJobs.length ? h("span", null, "等决定 " + pausedJobs.length) : null,
                finished.length ? h("span", null, "已收尾 " + finished.length) : null,
                running.length + pausedJobs.length ? h("span", { style: { opacity: 0.85 } }, "按状态排序，新的在前") : null),
              orderedJobs.map((job) => h("div", { key: job.id, style: { display: "flex", flexDirection: "column", gap: "4px", paddingTop: "7px", borderTop: "0.5px solid rgba(255,255,255,.32)" } },
                h("div", { style: row },
                  h("span", { style: { ...label, fontSize: "12.5px", color: dockInk } }, job.label || JOB_KIND_LABEL[job.kind] || "任务"),
                  job.status === "running" ? h("span", { style: { ...dockSoft, marginLeft: "2ch", fontVariantNumeric: "tabular-nums", flexShrink: 0 } }, formatDockTime(dockJobSeconds(job, dockNow))) : null,
                  h("span", { style: { ...dockSoft, marginLeft: "auto", fontVariantNumeric: "tabular-nums" } }, (job.queued ? "排队中" : (JOB_STATUS_TEXT[job.status] || job.status)) + " · " + Math.round(job.pct || 0) + "%")),
                stripDockWait(job.note) ? h("div", { style: dockSoft }, stripDockWait(job.note)) : null,
                // 分步骤的任务（重装插件）把每一步摊开：只加显示，判定与清空逻辑不动
                job.steps && job.steps.length
                  ? h("div", { style: { display: "flex", flexDirection: "column", gap: "1px" } },
                    job.steps.map((step) => {
                      const mark = step.state === "done" ? "✓" : step.state === "running" ? "◐" : step.state === "failed" ? "✗" : step.state === "cancelled" ? "–" : "·"
                      const tone = step.state === "failed" ? "var(--mp-danger, #ff9b9b)" : step.state === "done" ? dockInk : step.state === "running" ? dockInk : "rgba(255,255,255,.72)"
                      return h("div", { key: step.key || step.label, style: { ...hint, fontSize: "11px", color: tone } }, mark + " " + (step.label || "") + (step.note ? "：" + step.note : ""))
                    }))
                  : null,
                job.risk && job.status === "paused"
                  ? h("div", { style: { ...hint, color: "var(--mp-danger, #ff9b9b)", display: "flex", flexDirection: "column", gap: "2px" } },
                    h("div", null, "检测到风险：高 " + (job.risk.high || 0) + " · 中 " + (job.risk.medium || 0) + " · 低 " + (job.risk.low || 0)),
                    h("div", { style: { fontSize: "10.5px" } }, job.risk.message || ""),
                    job.risk.groups && job.risk.groups.length
                      ? h("div", { style: { fontSize: "10.5px" } },
                        job.risk.groups.map((g) => (g.label || "") + "（高 " + ((g.counts && g.counts.high) || 0) + " / 中 " + ((g.counts && g.counts.medium) || 0) + "）").join("　"))
                      : null)
                  : null,
                job.status === "running" || job.status === "paused" ? h(ProgressBar, {
                  pct: job.pct,
                  track: "rgba(255,255,255,.3)",
                  tone: job.status === "failed" || job.status === "paused" ? "var(--mp-danger, #ff6b6b)" : job.status === "cancelled" ? "rgba(255,255,255,.55)" : "var(--mp-on-accent, #ffffff)",
                }) : null,
                h("div", { style: { display: "flex", flexWrap: "wrap", gap: "6px" } },
                  job.status === "running" ? h("button", { style: { ...dockChip }, onClick: () => stop(job.id) }, "终止") : null,
                  job.status === "done" && job.kind === "pack" && job.data && job.data.token
                    ? h("button", {
                      style: { ...dockChip },
                      title: "跳到打包页的下载部分",
                      onClick: () => { if (typeof props.onOpenResult === "function") props.onOpenResult(job) },
                    }, "下载安装包")
                    : null,
                  job.kind === "upload" && job.status === "done" && job.data && job.data.pr && job.data.pr.url
                    ? h("a", {
                      style: { ...dockChip, textDecoration: "none" },
                      href: job.data.pr.url,
                      target: "_blank",
                      rel: "noreferrer",
                      title: "在 GitHub 上打开这个 PR",
                    }, "打开 PR #" + (job.data.pr.number || ""))
                    : null,
                  job.canAck
                    ? h("button", { style: { ...dockChip, fontWeight: 600, borderColor: "var(--mp-danger, #ff6b6b)" }, title: "忽略风险，在同一个任务里接着跑完", onClick: () => ack(job.id) }, "我知道在干什么")
                    : null,
                  job.status !== "running" && job.status !== "paused"
                    ? h("button", { style: { ...dockChip, opacity: 0.85 }, title: "从列表里删掉这条记录", onClick: () => dismiss(job.id) }, job.status === "failed" ? "我已知晓" : "删除该进程")
                    : null,
                  job.error && job.status !== "paused" ? h("span", { style: { ...dockSoft, color: "var(--mp-warn, #ffe08a)" } }, job.error) : null)))))
          : h("div", { style: { ...dockSoft, fontSize: "10.5px" } },
            (running.length ? running.length + " 个任务进行中 · " : "") + (pausedJobs.length && !running.length ? pausedJobs.length + " 个任务等你确认 · " : "") + "按住标题能拖动，点标题展开看详情、也能中途终止"),
        dockMsg
          ? h("div", { style: { ...dockSoft, fontSize: "10.5px", display: "flex", gap: "6px", alignItems: "center" } },
            dockMsg,
            h("button", { style: { ...dockChip, marginLeft: "auto" }, onClick: () => setDockMsg("") }, "知道了"))
          : null)
    }

    // —— 打包 ——
    // ===== [区块] 页签一：打包：PackPanel =====
    // 分类胶囊行：打包页与「社区资源 → 插件」共用，省得两套样式各写一遍。
    function CategoryChips(props) {
      const chips = props.chips || []
      if (chips.length === 0) return null
      return h("div", { style: { ...row, rowGap: "4px", maxHeight: "78px", overflow: "auto" } },
        chips.map((c) => h("button", {
          key: "chip-" + c.id,
          type: "button",
          style: props.value === c.id ? chipOn : chipBtn,
          onClick: () => props.onChange(c.id),
          title: "只看「" + c.label + "」" + (c.count ? "，市场内 " + c.count + " 个" : ""),
        }, c.label + (c.count ? " " + c.count : ""))))
    }

    function PackPanel(props) {
      const status = props.status
      const jobs = Array.isArray(props.jobs) ? props.jobs : []
      const pageSize = (status && status.config && status.config.catalogPageSize) || 20
      const [installed, setInstalled] = useState((status && status.installed) || [])
      const [marketInfo, setMarketInfo] = useState({})   // name -> 市场同名条目（标题/版本/分类）
      const [catalog, setCatalog] = useState((status && status.catalog) || { present: false, categories: [] })
      const [loading, setLoading] = useState(!(status && status.installed))
      const draft = readPackDraft()
      const [selected, setSelected] = useState(() => (draft.selected ? JSON.parse(JSON.stringify(draft.selected)) : {})) // name -> {source, spec, choice}
      const [query, setQuery] = useState("")
      const [category, setCategory] = useState("all")
      const [search, setSearch] = useState({ items: [], total: 0, page: 0, hasMore: false, error: "" })
      const [searching, setSearching] = useState(false)
      const [aiOn, setAiOn] = useState(readAiSearchPref)
      const [aiReady, setAiReady] = useState(null)
      const [aiBusy, setAiBusy] = useState(false)
      const [aiRun, setAiRun] = useState(null)
      const [syncing, setSyncing] = useState("")
      const [options, setOptions] = useState(() => (draft.options ? { ...draft.options } : {
        strategy: "full",
        includeConfig: true,
        scanBeforePack: true,
        confirmLicense: false,
        name: "DSH 整合包",
        description: "",
        author: "",
      }))
      // 三种策略的可选性随所选插件变化（比如只在本机、没有 semver 版本的插件选不了轻量包）
      const [plan, setPlan] = useState(null)
      const [planError, setPlanError] = useState("")
      useEffect(() => {
        const names = Object.keys(selected)
        setPlanError("")
        if (names.length === 0) { setPlan(null); return undefined }
        let alive = true
        api("/pack/plan", { selection: names.map((name) => selected[name]) })
          .then((data) => {
            if (!alive) return
            if (data && data.ok && Array.isArray(data.strategies)) setPlan(data.strategies)
            else { setPlan(null); setPlanError((data && data.error) || "服务端没给出判定") }
          })
          .catch((error) => {
            if (!alive) return
            setPlan(null)
            setPlanError((error && error.message) || String(error))
          })
        return () => { alive = false }
      }, [selected])
      const planEntries = Array.isArray(plan) ? plan : []
      const strategyLabel = (id) => {
        const found = (planEntries.length ? planEntries : STRATEGY_INFO).find((entry) => entry.id === id)
        return found ? found.title : id
      }
      // 先选了一个策略、之后又勾了让它不可用的插件：这里提示并挡住打包，而不是悄悄替你换
      const currentBlocked = (() => {
        if (!planEntries.length) return null
        const found = planEntries.find((entry) => entry.id === options.strategy)
        return found && found.ok === false ? found : null
      })()
      // 草稿只活在内存里：切页签不丢，刷新/重启 DSH 回到默认
      useEffect(() => { setPackDraft({ selected }) }, [selected])
      useEffect(() => { setPackDraft({ options }) }, [options])
      const [busy, setBusy] = useState("")
      // 结果由 Home 保管（模块级缓存），切页签回来仍然在
      const result = props.result === undefined ? null : props.result
      const setResult = typeof props.setResult === "function" ? props.setResult : () => {}
      const [started, setStarted] = useState("")
      const [seenJobs, setSeenJobs] = useState({})
      const [mountAt] = useState(() => Date.now())
      const [error, setError] = useState("")
      const [packNag, firePackNag] = useNag()
      const resultRef = useRef(null)

      const active = query.trim() !== "" || category !== "all"

      // 首屏只读「已装 + 目录摘要 + 每条的相机市场信息」，不整份下发目录
      useEffect(() => {
        let alive = true
        ;(async () => {
          try {
            const st = status && status.installed ? status : await api("/status")
            if (!alive) return
            const list = (st && st.installed) || []
            setInstalled(list)
            setCatalog((st && st.catalog) || { present: false, categories: [] })
            if (st && st.placements) setPlacement(st.placements)
            if (list.length) {
              const look = await api("/catalog/lookup", { names: list.map((p) => p.name) })
              if (alive && look && look.ok) setMarketInfo(look.items || {})
            }
          } catch (e) {
            if (alive) setError(e.message || String(e))
          } finally {
            if (alive) setLoading(false)
          }
        })()
        return () => { alive = false }
      }, [])

      // 搜索/选分类才查市场目录；服务端分页，一次一页，输入停 220ms 再发
      useEffect(() => {
        if (!active) { setSearch({ items: [], total: 0, page: 0, hasMore: false, error: "" }); return }
        let alive = true
        const timer = setTimeout(async () => {
          setSearching(true)
          try {
            const data = await api("/catalog/search", { query, category, page: 1, pageSize })
            if (!alive) return
            setSearch({
              items: data.items || [],
              total: data.total || 0,
              page: data.page || 1,
              hasMore: !!data.hasMore,
              error: data.error || "",
            })
          } catch (e) {
            if (alive) setSearch({ items: [], total: 0, page: 0, hasMore: false, error: e.message || String(e) })
          } finally {
            if (alive) setSearching(false)
          }
        }, 220)
        return () => { alive = false; clearTimeout(timer) }
      }, [query, category, active, pageSize])

      // AI 搜索：开着才探一次路由（旧版插件市场没有这条，就不显示开关）
      useEffect(() => {
        let alive = true
        marketAiSearchReady().then((ok) => { if (alive) setAiReady(ok) })
        return () => { alive = false }
      }, [])

      // 只在按回车或点「AI 来找」时调用：花的是主人自己的 token
      const runAi = async () => {
        const text = query.trim()
        if (!text || aiBusy) return
        setAiBusy(true)
        setAiRun(null)
        try {
          const result = await callMarketAiSearch(text)
          const picks = (Array.isArray(result.picks) ? result.picks : []).filter((item) => item && item.name)
          setAiRun({ query: text, intro: result.intro || "", model: result.model || "", picks, error: "", code: "" })
          if (picks.length) {
            try {
              const look = await api("/catalog/lookup", { names: picks.map((item) => item.name) })
              if (look && look.ok) setMarketInfo((prev) => ({ ...prev, ...(look.items || {}) }))
            } catch (e) { /* 版本信息补不上不影响结果 */ }
          }
        } catch (e) {
          setAiRun({ query: text, intro: "", model: "", picks: [], error: e.message || String(e), code: e.code || "" })
        } finally {
          setAiBusy(false)
        }
      }
      const toggleAi = () => {
        const next = !aiOn
        setAiOn(next)
        writeAiSearchPref(next)
        if (!next) setAiRun(null)
      }

      const loadMore = async () => {
        if (searching || !search.hasMore) return
        setSearching(true)
        try {
          const data = await api("/catalog/search", { query, category, page: (search.page || 1) + 1, pageSize })
          setSearch((prev) => ({
            ...prev,
            items: prev.items.concat(data.items || []),
            page: data.page || prev.page,
            hasMore: !!data.hasMore,
            total: data.total || prev.total,
          }))
        } catch (e) {
          setSearch((prev) => ({ ...prev, error: e.message || String(e) }))
        } finally {
          setSearching(false)
        }
      }

      const buildCatalog = async () => {
        setSyncing("正在从插件市场取目录（5~30 秒，看网络）…")
        try {
          const data = await api("/catalog/sync", { force: true })
          if (data && data.ok) {
            setCatalog((data.catalog) || { present: true })
            setSyncing("目录就绪：" + (data.count || 0) + " 条" + (data.skipped ? "（本来就有）" : ""))
          } else {
            setSyncing((data && data.error) || "目录没取到，稍后再试")
          }
        } catch (e) {
          setSyncing(String((e && e.message) || e))
        }
      }

      const localRows = useMemo(() => installed.map((p) => {
        const m = marketInfo[p.name] || {}
        return {
          name: p.name,
          version: p.version,
          title: m.title || p.name,
          description: m.description || p.description || "",
          category: m.category || p.category || "other",
          marketVersion: m.version || "",
          hasMarket: Boolean(m.version),
          source: "profile",
        }
      }), [installed, marketInfo])

      const rows = active ? search.items : localRows
      const chips = useMemo(() => {
        const list = (catalog && Array.isArray(catalog.categories)) ? catalog.categories : []
        return [{ id: "all", label: "全部", count: (catalog && catalog.count) || 0 }].concat(list.map((c) => ({ id: c.id, label: c.label, count: c.count || 0 })))
      }, [catalog])
      const labelOf = (id) => {
        const hit = chips.find((c) => c.id === id)
        return (hit && hit.label) || CATEGORY_LABELS[id] || id
      }

      const picked = Object.keys(selected)
      // 市场里没装的插件也能打包：走 npm 源（安装时由市场按版本取包）
      // 本机已装、但市场里有同名条目的，默认也走市场版：避免把本地开发版打进包、装到别人机器上
      const entrySource = (entry) => (entry.installed === false || entry.hasMarket ? "npm" : "profile")
      const entrySpec = (entry) => (entry.hasMarket ? entry.marketVersion || entry.version || "" : entry.version || "")
      const toggle = (entry) => {
        setSelected((prev) => {
          const next = { ...prev }
          if (next[entry.name]) delete next[entry.name]
          else next[entry.name] = {
            name: entry.name,
            source: entrySource(entry),
            spec: entrySpec(entry),
            choice: "preset",
          }
          return next
        })
      }
      const setChoice = (name, choice) => setSelected((prev) => ({ ...prev, [name]: { ...prev[name], choice } }))
      // 同名市场版：装出来是上游原版代码 + 插件默认配置
      const switchMarket = (entry, toMarket) => setSelected((prev) => {
        if (!prev[entry.name]) return prev
        return {
          ...prev,
          [entry.name]: toMarket
            ? { name: entry.name, source: "npm", spec: entry.marketVersion || "", choice: "preset" }
            : { name: entry.name, source: "profile", spec: entry.version || "", choice: "preset" },
        }
      })

      const addAllLocal = () => setSelected((prev) => {
        const next = { ...prev }
        for (const entry of localRows) {
          if (!next[entry.name]) next[entry.name] = { name: entry.name, source: entrySource(entry), spec: entrySpec(entry), choice: "preset", group: section.name }
        }
        return next
      })
      const clearSelected = () => setSelected({})

      const groupInfo = (props.status && Array.isArray(props.status.groups)) ? props.status.groups : []
      const [folded, setFolded] = useState({})
      const sections = useMemo(() => {
        if (groupInfo.length === 0) return []
        const byName = new Map(localRows.map((entry) => [entry.name, entry]))
        const used = new Set()
        const out = []
        for (const group of groupInfo) {
          const entries = (group.members || []).map((name) => byName.get(name)).filter(Boolean)
          for (const entry of entries) used.add(entry.name)
          if (entries.length === 0) continue
          out.push({ key: "group:" + group.name, name: group.name, entries, missing: group.missing || [] })
        }
        const rest = localRows.filter((entry) => !used.has(entry.name))
        if (rest.length > 0) out.push({ key: "group:__rest", name: "未分组", entries: rest, missing: [] })
        return out
      }, [localRows, groupInfo])
      const addGroup = (section) => setSelected((prev) => {
        const next = { ...prev }
        for (const entry of section.entries) {
          if (!next[entry.name]) next[entry.name] = { name: entry.name, source: entrySource(entry), spec: entrySpec(entry), choice: "preset" }
        }
        return next
      })
      const removeGroup = (section) => setSelected((prev) => {
        const next = { ...prev }
        for (const entry of section.entries) delete next[entry.name]
        return next
      })
      const renderOne = (entry) => {
              const on = Boolean(selected[entry.name])
              const chosenSource = on ? selected[entry.name].source : (entry.installed === false ? "npm" : "profile")
              const sourceText = on ? (chosenSource === "npm" ? "市场版" : "本机版") : (entry.installed === false ? "市场未装" : "已装")
              const sourceStyle = on
                ? { ...chip, minWidth: "58px", textAlign: "center", fontWeight: 600, color: "var(--mp-text, var(--dsw-alias-label-primary))", borderColor: "var(--mp-line, var(--dsw-alias-border-l2))" }
                : { ...chip, minWidth: "58px", textAlign: "center", color: "var(--mp-muted, var(--dsw-alias-label-tertiary))" }
              return h("div", { key: entry.name, style: { display: "flex", gap: "8px", alignItems: "center", padding: "5px 2px", borderTop: "0.5px solid var(--mp-line, var(--dsw-alias-border-l2))", flexWrap: "wrap" } },
                h("span", {
                  style: sourceStyle,
                  title: on
                    ? (chosenSource === "npm" ? "当前选的是插件市场版：按上游版本取包，装出来和从市场装一样" : "当前选的是本机版：代码、配置条目与数据快照都取本机这份")
                    : "还没勾选；勾上后默认按" + (entry.installed === false ? "市场版" : (entry.hasMarket ? "市场版" : "本机版")) + "打包",
                }, sourceText),
                h("input", { type: "checkbox", checked: on, onChange: () => toggle(entry) }),
                h("div", { style: { flex: "1 1 220px", minWidth: "180px" } },
                  h("div", { style: label }, entry.title || entry.name, " ", h("span", { style: hint }, "@" + (entry.version || "?"))),
                  h("div", { style: hint }, (entry.description || "").slice(0, 110))),
                h("span", { style: { ...chip, color: "var(--mp-muted, var(--dsw-alias-label-tertiary))" } }, labelOf(categoryOf(entry))),
                entry.updateAvailable ? h(Tag, { color: "var(--mp-ok, var(--dsw-alias-state-success-primary, #2bb673))" }, "市场版 " + (entry.marketVersion || entry.version) + " 更新") : null,
                on ? h("span", { style: { ...chip, color: "var(--mp-muted, var(--dsw-alias-label-secondary))", fontWeight: 600 } },
                  "版本 " + (selected[entry.name].source === "npm"
                    ? (entry.marketVersion || (selected[entry.name].spec || "").replace(/^[^@]+@/u, "") || entry.version || "最新")
                    : (entry.version || "本机"))) : null,
                on ? h("div", { style: { display: "flex", gap: "4px" } },
                  h("button", { style: selected[entry.name].choice !== "custom" ? chipOn : chipBtn, onClick: () => setChoice(entry.name, "preset"), title: "只打插件默认配置：不带本机的配置与数据快照（代码按所选来源）" }, "插件预设"),
                  h("button", { style: selected[entry.name].choice === "custom" ? chipOn : chipBtn, onClick: () => setChoice(entry.name, "custom"), title: "带上本机这份插件的配置与数据快照；本机来源的连代码改动一起打" }, "自定义配置")) : null,
                entry.hasMarket && entry.source === "profile" && on ? h("button", {
                  style: { ...chipBtn, border: "none", fontSize: "10.5px", color: "var(--mp-muted, var(--dsw-alias-label-tertiary))" },
                  onClick: () => switchMarket(entry, selected[entry.name].source !== "npm"),
                  title: "改用插件市场发的同名版本（上游原版代码 + 默认配置），装出来和从市场装一样",
                }, selected[entry.name].source === "npm" ? "改为本机版" : "改为市场版") : null)}

      const renderList = () => {
        if (active || sections.length === 0) return rows.map(renderOne)
        const out = []
        for (const section of sections) {
          const onCount = section.entries.filter((entry) => Boolean(selected[entry.name])).length
          const isFolded = folded[section.name] === true
          out.push(h("div", {
            key: section.key,
            style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap", padding: "7px 2px", borderTop: "0.5px solid var(--mp-line, var(--dsw-alias-border-l2))" },
          },
          h("button", {
            style: { ...chipBtn, border: "none", padding: "0 4px", fontSize: "12px", color: "var(--mp-muted, var(--dsw-alias-label-secondary))" },
            onClick: () => setFolded((prev) => ({ ...prev, [section.name]: !isFolded })),
            title: isFolded ? "展开「" + section.name + "」" : "收起「" + section.name + "」",
          }, isFolded ? "▸" : "▾"),
          h("div", { style: { flex: "1 1 200px", minWidth: "160px" } },
            h("div", { style: label }, section.name, " ", h("span", { style: hint }, section.entries.length + " 个" + (onCount > 0 ? " · 已选 " + onCount : ""))),
            section.missing.length > 0 ? h("div", { style: hint }, "有 " + section.missing.length + " 个成员已不在本机") : null),
          h("button", { style: btn, onClick: () => addGroup(section), title: "把这一组的插件都加入选择（默认插件预设，可逐个改）" }, "一键加入"),
          onCount > 0 ? h("button", { style: btn, onClick: () => removeGroup(section) }, "清空本组") : null))
          if (!isFolded) for (const entry of section.entries) out.push(renderOne(entry))
        }
        return out
      }

      const [jobMsg, setJobMsg] = useState("")
      const pausedJobs = (props.jobs || []).filter((job) => job.kind === "pack" && job.status === "paused" && job.risk)

      const ackJob = async (id) => {
        setJobMsg("")
        try {
          const data = await api("/jobs/ack", { id })
          if (!data || !data.ok) setJobMsg((data && data.error) || "确认失败")
        } catch (e) { setJobMsg(String((e && e.message) || e)) }
      }
      // 停在风险点的任务：按插件分栏列出命中项，确认/删除都在这里做
      const pausedRiskNodes = []
      if (pausedJobs.length > 0) {
        pausedRiskNodes.push(h("div", { key: "title", style: { ...strong, color: "var(--mp-danger, #ff6b6b)" } }, `打包停在风险点（${pausedJobs.length} 个任务）`))
        pausedRiskNodes.push(h("div", { key: "hint", style: hint }, "下面是每个插件自己的命中项。确认后原任务从这个检测点接着跑完，不再重复检测。"))
        for (const job of pausedJobs) {
          const groupNodes = (job.risk.groups || []).map((group, index) => {
            const sampleNodes = (group.samples || []).map((sample, i) => h("div", {
              key: i,
              style: { color: LEVEL_COLOR[sample.severity] || "inherit" },
            }, "· " + (sample.label || "") + "　" + (sample.file || "") + (sample.line ? ":" + sample.line : "")))
            return h("div", {
              key: index,
              style: { ...box, padding: "8px 10px", background: "transparent", display: "flex", flexDirection: "column", gap: "4px" },
            },
            h("div", { style: row },
              h(Tag, null, group.plugin || group.label),
              h("span", { style: hint }, ORIGIN_LABEL[group.origin] || group.origin || ""),
              h("span", { style: hint }, "高 " + ((group.counts && group.counts.high) || 0) + " · 中 " + ((group.counts && group.counts.medium) || 0) + " · 低 " + ((group.counts && group.counts.low) || 0))),
            sampleNodes.length > 0
              ? h("div", { style: { ...mono, display: "flex", flexDirection: "column", gap: "2px" } }, sampleNodes)
              : h("div", { style: hint }, "命中详情写进了包内 security/report.txt。"))
          })
          pausedRiskNodes.push(h("div", { key: job.id, style: { display: "flex", flexDirection: "column", gap: "6px" } },
            h("div", { style: { ...row, justifyContent: "space-between" } },
              h("div", { style: strong }, job.label || "打包任务"),
              h("div", { style: row },
                h("button", { style: { ...btn, borderColor: "var(--mp-danger, #ff6b6b)", color: "var(--mp-danger, #ff6b6b)" }, onClick: () => ackJob(job.id) }, "我知道在干什么"),
                h("button", { style: btn, onClick: () => dismissJob(job.id) }, "删除该进程"))),
            groupNodes))
        }
        pausedRiskNodes.push(h("div", { key: "msg", style: hint }, jobMsg))
      }

      const dismissJob = async (id) => {
        setJobMsg("")
        try {
          const data = await api("/jobs/dismiss", { id })
          if (!data || !data.ok) setJobMsg((data && data.error) || "删除失败")
        } catch (e) { setJobMsg(String((e && e.message) || e)) }
      }

      const doPack = async (ack) => {
        setError(""); setStarted(""); setBusy("start")
        try {
          const data = await api("/pack", {
            async: true,
            selection: picked.map((name) => selected[name]),
            options: {
              strategy: options.strategy,
              includeConfig: options.includeConfig,
              acknowledge: ack === true,
              force: false,
              confirmLicense: options.confirmLicense,
              name: options.name,
              description: options.description,
              author: options.author,
            },
          })
          if (!data) { setError("没有响应"); return }
          if (!data.ok) { setError(data.error || "打包请求被拒绝"); return }
          setStarted((data.job && data.job.label) || "打包任务")
        } catch (e) {
          setError(String((e && e.message) || e))
        } finally { setBusy("") }
      }

      // 后台任务完成后，把结果搬回这一页（可以同时打好几个包）
      useEffect(() => {
        const finished = (props.jobs || []).filter((job) => job.kind === "pack" && job.status !== "running" && job.data && Date.parse(job.startedAt) >= mountAt)
        const fresh = finished.filter((job) => !seenJobs[job.id])
        if (fresh.length === 0) return
        const nextSeen = { ...seenJobs }
        for (const job of fresh) nextSeen[job.id] = true
        setSeenJobs(nextSeen)
        const payload = fresh[fresh.length - 1].data
        if (payload && payload.ok) setResult(payload)
        else if (payload && payload.refused) setResult({ refused: true, needsAck: payload.needsAck === true, trustedOnly: payload.trustedOnly === true, error: payload.error, scan: payload.scan, scanGroups: payload.scanGroups })
        else if (payload && payload.cancelled) { setResult(null); setError(payload.error || "已取消") }
        else { setResult(null); setError((payload && payload.error) || "打包失败，详情见左下角") }
      }, [props.jobs])

      // 从进度窗点「下载安装包」跳过来：滚到结果那一块
      useEffect(() => {
        if (!props.focus) return
        const el = resultRef.current
        if (el && typeof el.scrollIntoView === "function") {
          try { el.scrollIntoView({ block: "start", behavior: "smooth" }) } catch { /* 老浏览器不支持行为参数，忽略 */ }
        }
      }, [props.focus])

      // 「清空进程」之后，打包页上的旧报错与失败结果也一起收掉
      useEffect(() => subscribeClear(() => {
        setError("")
        const current = props.result
        if (current && (current.refused || current.error)) setResult(null)
      }), [props.result])

      const downloadPack = async () => {
        if (!result || !result.token) return
        setBusy("download")
        try {
          const res = await fetch(API + "/download", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: result.token, fileName: result.fileName }) })
          if (!res.ok) { setError("下载失败（" + res.status + "）"); return }
          const blob = await res.blob()
          const url = URL.createObjectURL(blob)
          const a = document.createElement("a")
          a.href = url
          a.download = result.fileName || "pack.dshpack"
          document.body.appendChild(a)
          a.click()
          setTimeout(() => { try { a.remove(); URL.revokeObjectURL(url) } catch {} }, 4000)
        } catch (e) {
          setError("下载失败：" + (e && e.message ? e.message : e))
        } finally { setBusy("") }
      }

      const savePack = async () => {
        if (!result || !result.token) return
        setBusy("save")
        try {
          const data = await api("/save", { token: result.token, fileName: result.fileName })
          if (data && data.ok) setResult({ ...result, savedPath: data.path })
          else setError((data && data.error) || "保存失败")
        } catch (e) {
          setError(e.message || String(e))
        } finally { setBusy("") }
      }

      const strategyNotice = currentBlocked
        ? h(Notice, { tone: "warn" },
          h("b", null, "当前选的「" + strategyLabel(options.strategy) + "」现在不适用："),
          currentBlocked.reason || "",
          h("div", { style: { ...row, marginTop: "6px" } },
            ...planEntries
              .filter((entry) => entry.ok !== false && entry.id !== options.strategy)
              .map((entry) => h("button", {
                key: entry.id,
                type: "button",
                style: chipBtn,
                onClick: () => setOptions({ ...options, strategy: entry.id }),
              }, "换成" + entry.title)),
          ))
        : null
      return h("div", { style: { display: "flex", flexDirection: "column", gap: "14px" } },
        h(Notice, null,
          h("b", null, "打包：将所选插件封装为一个 .dshpack 文件"),
          "　三种策略：完整包自带插件本体、不联网也能装；轻量包只记版本、体积最小；混合包带版本与配置片段、体积接近轻量包。完整包与混合包在安装前均不允许修改 profile 内容。",
          status && status.market && status.market.installed
            ? h("div", { style: { ...hint, marginTop: "6px" } }, "已检测到插件市场 v" + status.market.version + "：本插件与其共用目录源与安装链路，但不依赖该插件，移除后打包与安装功能不受影响。")
            : h("div", { style: { ...hint, marginTop: "6px" } }, "未检测到插件市场，功能不受影响：打包、安装与检测均在本地完成。建议先安装 dshmarket 以获得分类、搜索与「切换市场版」入口；未安装时，首次使用请点击「建立目录索引」。"),
          h("div", { style: hint }, "目录中存在同名插件时，该条目末尾提供「（切换市场版）」入口：可将打包源切换为上架市场的上游原版，安装结果与从市场安装一致。")),
        h("div", { style: { ...box, display: "flex", flexDirection: "column", gap: "10px" } },
          h("div", { style: row },
            h("div", { style: strong }, "选择插件"),
            h("input", {
              style: { ...input, flex: "1 1 200px" },
              placeholder: aiOn && aiReady ? "用一句话描述你要的插件（回车让 AI 在目录里挑）" : "搜索插件名 / 描述（在插件市场目录里搜）",
              value: query,
              onChange: (e) => setQuery(e.target.value),
              onKeyDown: (e) => { if (e.key === "Enter" && aiOn && aiReady) { e.preventDefault(); runAi() } },
            }),
            aiReady === true ? h("button", { style: aiOn ? chipOn : btn, onClick: toggleAi, title: "只调用插件市场提供的 AI 搜索接口：真正花的是你在「设置 → 模型」里配的那把 Key——请求由市场发出、扣你的额度，本插件既不读也不存 Key，只发这一次请求" }, aiOn ? "AI 搜索：开" : "AI 搜索：关") : null,
            aiOn && aiReady ? h("button", { style: btn, disabled: aiBusy || query.trim() === "", onClick: runAi }, aiBusy ? "AI 正在挑…" : "AI 来找") : null,
            aiOn && aiReady ? h("div", { style: { ...hint, width: "100%" } }, "AI 搜索的 token 消耗记在插件市场那边：它拿你在「设置 → 模型」里配的模型去问，本插件只把问题转过去、把结果拿回来，不读也不存你的 Key。") : null,
            active ? h("button", { style: btn, onClick: () => { setQuery(""); setCategory("all") } }, "回到已装") : null,
            h("button", { style: btn, onClick: addAllLocal, title: "把本机已装的全部插件加入选择（默认插件预设，可逐个改成自定义配置）" }, "全部加入"),
            h("button", { style: btn, disabled: picked.length === 0, onClick: clearSelected, title: "清空当前选择" }, "清除选择"),
            h("span", { style: hint }, loading ? "读取中…" : active
              ? ("已选 " + picked.length + " · 匹配 " + search.total + " 条" + (searching ? " · 搜索中…" : "") + (search.total > rows.length ? " · 已加载 " + rows.length : ""))
              : ("已选 " + picked.length + " 个 · 本机已装 " + localRows.length + " 个"))),
          !catalog.present
            ? h("div", { style: row },
              h("span", { style: hint }, "还没有插件市场目录——分类和搜索要靠它。"),
              h("button", { style: btn, disabled: !!syncing, onClick: buildCatalog }, syncing || "建立目录索引（5~30 秒）"))
            : null,
          catalog.present && syncing ? h("div", { style: hint }, syncing) : null,
          catalog.present ? h(CategoryChips, { chips, value: category, onChange: setCategory }) : null,
          aiReady === false ? h("div", { style: hint }, "当前装的插件市场没有 AI 搜索（旧版本或未安装）：这里只做关键词搜索。装新版 dshmarket 后开关会自动出现。") : null,
          aiRun ? h("div", { style: { ...box, display: "flex", flexDirection: "column", gap: "6px", borderColor: aiRun.error ? "var(--mp-danger, #ff6b6b)" : "var(--mp-line, var(--dsw-alias-border-l2))" } },
            h("div", { style: row },
              h("div", { style: strong }, aiRun.error ? "AI 搜索没成功" : "AI 挑的插件"),
              h("span", { style: hint }, aiRun.model ? "模型：" + aiRun.model : ""),
              h("button", { style: btn, onClick: () => setAiRun(null) }, "收起")),
            aiRun.error ? h("div", { style: { ...hint, color: "var(--mp-danger, #ff6b6b)" } }, aiRun.error + (aiRun.code === "no-model" ? "　先在「设置 → 模型」里配一个模型再试。" : "")) : null,
            aiRun.intro ? h("div", { style: hint }, aiRun.intro) : null,
            aiRun.picks.length === 0 && !aiRun.error ? h("div", { style: hint }, "这次没挑出合适的插件，换个说法再试。") : null,
            aiRun.picks.map((item) => {
              const meta = marketInfo[item.name] || {}
              const on = Boolean(selected[item.name])
              const entry = { name: item.name, installed: false, hasMarket: true, marketVersion: meta.version || "", version: meta.version || "" }
              return h("div", { key: item.name, style: { display: "flex", gap: "8px", alignItems: "flex-start", padding: "6px 2px", borderTop: "0.5px solid var(--mp-line, var(--dsw-alias-border-l2))" } },
                h("input", { type: "checkbox", checked: on, onChange: () => toggle(entry), style: { marginTop: "3px" } }),
                h("div", { style: { flex: "1 1 auto", minWidth: 0 } },
                  h("div", { style: { ...strong, fontSize: "12.5px" } }, item.name + (meta.version ? " · v" + meta.version : "")),
                  h("div", { style: hint }, item.description || ""),
                  item.why ? h("div", { style: { ...hint, color: "var(--dsw-alias-label-tertiary, var(--mp-muted, var(--dsw-alias-label-tertiary, #8b8f99)))" } }, "为什么：" + item.why) : null))
            })) : null,
          search.error ? h("div", { style: { ...hint, color: "var(--mp-warn, #ffb020)" } }, search.error) : null,
          h("div", { style: { display: "flex", flexDirection: "column", gap: "3px", maxHeight: "320px", overflow: "auto" } },
            rows.length === 0
              ? h("div", { style: hint }, loading ? "读取中…" : active ? (searching ? "搜索中…" : "无匹配条目") : "本机尚未安装插件")
              : renderList()),
          active && search.hasMore ? h("div", { style: row },
            h("button", { style: btn, disabled: searching, onClick: loadMore }, searching ? "加载中…" : ("加载更多（还有 " + Math.max(0, search.total - rows.length) + " 条）"))) : null,
          h("div", { style: hint }, active
            ? "排序：已装的排前面，其余按插件市场的相关度与目录顺序。分类和词条都来自插件市场目录。"
            : "首屏只列本机已装。插件自带的内部组件（随父包一起装的那种）不单独列出" + (props.status && props.status.installedHidden ? "（本次隐藏 " + props.status.installedHidden + " 个）" : "") + "。每行最前面标出当前来源：市场版按上游版本取包，本机版取本机这份。勾选时默认「插件预设」——只打插件默认配置；要带上本机的配置条目与数据快照就改成「自定义配置」（本机版还会连代码改动一起打）。本机已装且市场里有同名条目的，默认按市场版勾选；要打本机这份就点行末「改为本机版」。搜索或点分类才去插件市场目录里查，服务端分页、一次一页。搜索结果里没装的插件也能直接勾选——打包时按版本从插件市场取包，装的时候同样从市场下载。")
        ),
        h("div", { style: { ...box, display: "flex", flexDirection: "column", gap: "8px" } },
          h("div", { style: strong }, "打包策略（必选）"),
          h("div", { style: hint }, "三选一，可不可选按你勾的插件实时判定：灰掉的那张整块变灰，点一下会弹出原因。安全检测在服务端强制进行，不提供关闭；版本号不能手改，只显示所选来源的版本。"),
          h("div", { style: { display: "flex", gap: "8px", flexWrap: "wrap" } },
            (planEntries.length ? planEntries : STRATEGY_INFO.map((item) => ({ ...item, ok: true }))).map((item) => {
              const disabled = item.ok === false
              const chosen = options.strategy === item.id
              const muted = disabled ? "var(--dsw-alias-label-tertiary, var(--mp-muted, var(--dsw-alias-label-tertiary, #8b8f99)))" : "var(--mp-muted, var(--dsw-alias-label-secondary))"
              return h("div", {
                key: item.id,
                role: "button",
                tabIndex: 0,
                "aria-disabled": disabled ? "true" : "false",
                style: {
                  flex: "1 1 210px", minWidth: "190px", padding: "9px 10px", borderRadius: "8px",
                  cursor: disabled ? "not-allowed" : "pointer",
                  border: "1px solid " + (chosen && !disabled ? "var(--mp-primary, #4C7DF0)" : "var(--mp-line, var(--dsw-alias-border-l2))"),
                  borderStyle: disabled ? "dashed" : "solid",
                  background: chosen && !disabled ? "rgba(76,125,240,0.08)" : "transparent",
                  opacity: disabled ? 0.7 : 1,
                },
                onClick: () => {
                  if (disabled) { firePackNag(item.reason || "这个策略现在不能选"); return }
                  setOptions({ ...options, strategy: item.id })
                },
                onKeyDown: (event) => {
                  if (event.key !== "Enter" && event.key !== " ") return
                  event.preventDefault()
                  if (disabled) { firePackNag(item.reason || "这个策略现在不能选"); return }
                  setOptions({ ...options, strategy: item.id })
                },
                title: disabled ? (item.reason || "") : (item.online ? "安装时需要联网" : "不联网也能装"),
              },
                h("div", { style: { display: "flex", gap: "6px", alignItems: "baseline", color: disabled ? muted : "var(--mp-text, var(--dsw-alias-label-primary))" } },
                  h("span", { style: { fontWeight: 600 } }, item.title),
                  h("span", { style: { fontSize: "11px", color: muted } }, item.online ? "需联网" : "不联网"),
                  disabled ? h("span", { style: { ...chip, marginLeft: "auto", color: muted, cursor: "pointer" } }, "不可选") : null),
                h("div", { style: { marginTop: "4px", lineHeight: 1.45, fontSize: "12px", color: muted } },
                  disabled ? (item.reason || "这个策略现在不能选") : (item.note || "")))
            })),
          strategyNotice,
          planEntries.length === 0 && picked.length > 0 ? h("div", { style: hint }, "正在判定…") : null,
          planError ? h("div", { style: hint }, "策略判定失败（打包时会再判一次）：" + planError) : null,
          h(NagText, { text: packNag }),
          h("div", { style: { ...row, rowGap: "6px" } },
            h("input", { style: { ...input, flex: "1 1 200px" }, placeholder: "整合包名", value: options.name, onChange: (e) => setOptions({ ...options, name: e.target.value }) }),
            h("input", { style: { ...input, flex: "1 1 160px" }, placeholder: "作者（可空）", value: options.author, onChange: (e) => setOptions({ ...options, author: e.target.value }) })),
          h("input", { style: { ...input, width: "100%" }, placeholder: "一句话描述（可空）", value: options.description, onChange: (e) => setOptions({ ...options, description: e.target.value }) }),
          h(Switch, { checked: options.confirmLicense, label: "我确认所选插件的许可证允许再分发，或已获得作者授权", onChange: (v) => setOptions({ ...options, confirmLicense: v }) }),
          h("div", { style: row },
            h("button", { style: btnPrimary, disabled: picked.length === 0 || busy === "start" || Boolean(currentBlocked), onClick: doPack }, busy === "start" ? "提交中…" : (currentBlocked ? "先换个可用的策略" : `打包 ${picked.length} 个插件`)),
            started ? h("span", { style: hint }, "已开始：" + started + "（进度在悬浮窗，可以接着选别的再打一个）") : null,
            status ? h("span", { style: hint }, "DSH " + (status.dshVersion || "?") + " · profile " + status.profile) : null)),
        pausedRiskNodes.length ? h("div", { style: { ...box, display: "flex", flexDirection: "column", gap: "10px", borderColor: "var(--mp-danger, #d9534f)" } }, pausedRiskNodes) : null,
        error ? h(Notice, { tone: "bad" }, error) : null,
        result ? h("div", { ref: resultRef, style: { ...box, display: "flex", flexDirection: "column", gap: "10px" } },
          result.refused || result.error
            ? h(Notice, { tone: "warn" },
              h("b", null, "已停止："), result.error || "未通过检查",
              result.needsAck ? h("div", { style: { ...row, marginTop: "8px" } },
                h("button", {
                  style: { ...btn, borderColor: "var(--mp-danger, #ff6b6b)", color: "var(--mp-danger, #ff6b6b)" },
                  disabled: busy === "start",
                  onClick: () => doPack(true),
                }, busy === "start" ? "提交中…" : "我已知晓其中风险，继续打包")) : null)
            : h("div", { style: row },
              h("div", { style: strong }, result.fileName),
              h(Tag, { color: "var(--mp-ok, var(--dsw-alias-state-success-primary, #2bb673))" }, bytes(result.size)),
              h(Tag, null, FORMAT_TEXT[result.manifest && result.manifest.format] || ""),
              h("span", { style: hint }, "包内插件 " + ((result.manifest && result.manifest.plugins) || []).length + " 个")),
          result.scan ? h(ScanReport, { scan: result.scan, groups: result.scanGroups, footNote: "报告已写进包内 security/report.txt（只含类型与掩码）。" }) : null,
          result.manifest && result.manifest.plugins && result.manifest.plugins.length
            ? h("div", { style: { display: "flex", flexDirection: "column", gap: "2px" } },
              result.manifest.plugins.map((p) => h("div", { key: p.name, style: mono },
                "· " + p.name + (p.latest ? "@市场最新" : "@" + p.version) + "　" + (p.size ? bytes(p.size) : "") + ((p.mode === "local" || p.localEdits) ? "　[本地改动]" : "　[基础配置]") + (p.configIncluded ? "　[含配置]" : ""))))
            : null,
          result.compat ? h(CompatList, { compat: result.compat }) : null,
          result.notes && result.notes.length ? h("div", { style: { ...hint, maxHeight: "110px", overflow: "auto" } }, result.notes.map((n, i) => h("div", { key: i }, "· " + n))) : null,
          result.refused || result.error ? null : h("div", { style: row },
            h("button", { style: btnPrimary, disabled: busy !== "", onClick: downloadPack }, busy === "download" ? "准备下载…" : "下载 .dshpack"),
            h("button", { style: btn, disabled: busy !== "", onClick: savePack }, busy === "save" ? "保存中…" : "保存到本机 packs/"),
            result.savedPath ? h("span", { style: hint }, "已存：" + result.savedPath) : null),
          result.refused || result.error ? null : h("div", { style: hint }, "下载后可在「安装 / 导入」页签读回，或将该文件转交他人。"))
          : null)
    }

    // —— 安装 / 导入 ——
    // ===== [区块] 页签二：安装 / 导入：InstallPanel =====
    // 安装页草稿：只活在内存里（刷新 / 重启即重置），离开插件页再回来不丢。
    const installDraft = { source: { kind: "url", url: "", file: "" }, options: null }
    function readInstallDraft() {
      return installDraft
    }

    function InstallPanel(props) {
      const installSaved = readInstallDraft()
      const [source, setSource] = useState(() => (installSaved.source ? { ...installSaved.source } : { kind: "url", url: "", file: "" }))
      const [packs, setPacks] = useState([])
      const [dirInput, setDirInput] = useState((props.status && props.status.paths && props.status.paths.packs) || "")
      const [dirInfo, setDirInfo] = useState({ dir: (props.status && props.status.paths && props.status.paths.packs) || "", error: "" })
      const [preview, setPreview] = useState(null)
      const [busy, setBusy] = useState("")
      const [error, setError] = useState("")
      const [packDirMsg, setPackDirMsg] = useState("")
      const [done, setDone] = useState(null)
      const [options, setOptions] = useState(() => {
        const saved = installSaved.options ? { ...installSaved.options } : { keepLocal: true, applyConfig: true, force: false, preferMarket: !!((props.status && props.status.config && props.status.config.preferMarketOnInstall !== false)), enableBundles: !!((props.status && props.status.config && props.status.config.enableOnInstall) === true) }
        // 演练选项已移除：旧草稿里残留的 dryRun 不能继续带进安装请求
        delete saved.dryRun
        return saved
      })
      useEffect(() => { installDraft.options = options }, [options])
      useEffect(() => { installDraft.source = source }, [source])
      // 安装也走任务队列：进度直接显示在左下角那个窗里，这里留一份给页面内看
      const [progress, setProgress] = useState(null)
      const [deferred, setDeferred] = useState([])
      // 预览里逐个插件勾选要不要装、以及每个插件「包内配置 / 保持本机」
      const [pickedNames, setPickedNames] = useState({})
      const [configChoice, setConfigChoice] = useState({})
      const [askReplace, setAskReplace] = useState(false)
      const [imports, setImportsState] = useState(readImports())

      // 已导入的几份包各自留在列表里：切页签、开关进度窗都不丢
      useEffect(() => subscribeImports((next) => setImportsState(next)), [])

      // 进度窗里点了「清空进程」：安装页上那条「完成 / 失败」的结论也一起收掉，别留着当幽灵
      useEffect(() => subscribeClear(() => {
        setProgress(null)
        setDone(null)
        setDeferred([])
        setAskReplace(false)
        setError("")
      }), [])

      // 从「社区资源」点「下载并安装」过来：包已经在后端取回、校验并换成 token，
      // 这里接住直接读一遍预览，后面的勾选、扫描、兼容提示走的是同一条安装流程。
      useEffect(() => subscribeInstallRequest((payload) => {
        if (!payload || !payload.token) return
        installRequest.value = null
        setSource({ kind: "token", token: payload.token, url: "", file: "" })
        // 下载时服务端会在 packs 目录留一份，列表顺手刷新一下就能在「已下载」里看到
        reloadPacks()
        setError("")
        setDone(null)
        setDeferred([])
        setAskReplace(false)
        setBusy("import")
        api("/inspect", { token: payload.token })
          .then((data) => {
            if (data && data.ok) setPreview(data)
            else { setPreview(null); setError((data && data.error) || "读取失败") }
          })
          .catch((e) => { setPreview(null); setError((e && e.message) || String(e)) })
          .finally(() => setBusy(""))
      }), [])

      // 页面拖入的整合包：无论拖在哪一页，切到安装页后交给同一条 pickFile 识别
      useEffect(() => subscribeDroppedPack((file) => { pickFile(file) }), [busy])

      const fileRef = useRef(null)

      // 用「打开文件」的方式挑一个 .dshpack：字节直接读，不要求你写路径
      const pickFile = async (file) => {
        if (!file) return
        if (busy !== "") { setError("先等当前操作结束，再把整合包拖进来"); return }
        if (!/\.dshpack$/i.test(file.name || "")) { setError("只认 .dshpack 整合包"); return }
        setBusy("upload"); setError(""); setDone(null); setDeferred([]); setAskReplace(false)
        try {
          const data = await uploadPackFile(file)
          setSource({ kind: "token", token: data.token, url: "", file: "" })
          setPreview(data)
          addImport(importEntry(data, file.name))
        } catch (e) {
          setError((e && e.message) || String(e))
        } finally { setBusy("") }
      }

      // 从「已导入的整合包」里挑一份：重新读一遍拿预览（token 过期就提示并去掉这条）
      const pickImport = async (item) => {
        if (!item || !item.token) return
        setBusy("import"); setError(""); setDone(null); setDeferred([]); setAskReplace(false)
        try {
          const data = await api("/inspect", { token: item.token })
          if (!data || data.ok !== true) throw new Error((data && data.error) || "这份导入的包已经过期了，重新导入一次")
          setSource({ kind: "token", token: item.token, url: "", file: "" })
          setPreview(data)
        } catch (e) {
          const message = (e && e.message) || String(e)
          setError(message)
          if (/过期|找不到|expired/iu.test(message)) removeImport(item.token)
        } finally { setBusy("") }
      }

      // 已下载：社区资源里下过的包会留在插件自己的 packs 目录里。
      // 这里只做「读磁盘 + 交给同一条安装流程」，不碰网络。
      const pickDownloaded = async (item) => {
        if (!item || !item.path) return
        setBusy("import"); setError(""); setDone(null); setDeferred([]); setAskReplace(false)
        try {
          const data = await api("/inspect", { file: item.path })
          if (!data || data.ok !== true) throw new Error((data && data.error) || "这个包读不了，可能在下载时被删掉了")
          setSource({ kind: "file", file: item.path, token: "", url: "" })
          setPreview(data)
        } catch (e) {
          setError((e && e.message) || String(e))
        } finally { setBusy("") }
      }

      const removeDownloaded = async (item) => {
        if (!item || !item.name) return
        try {
          const data = await api("/packs/remove", { name: item.name })
          if (data && Array.isArray(data.items)) setPacks(data.items)
          else await reloadPacks()
        } catch (e) {
          setError("删不掉：" + ((e && e.message) || e))
        }
      }

      const openPackFolder = async () => {
        setPackDirMsg("")
        try {
          const data = await api("/packs/open", {})
          if (data && data.ok) setPackDirMsg("已打开：" + (data.dir || dirInfo.dir || ""))
          else setPackDirMsg((data && data.error) || "打不开下载文件夹")
        } catch (e) {
          setPackDirMsg("打不开下载文件夹：" + ((e && e.message) || e))
        }
      }

      // 原生目录选择器：拿到绝对路径就填进去并列出该目录的 .dshpack
      const browseFolder = async () => {
        if (typeof pickDirectoryHost !== "function") {
          setDirInfo({ ...dirInfo, error: "这个环境没有系统目录选择器，直接在上面填路径也能用" })
          return
        }
        setBusy("dir")
        try {
          const picked = await pickDirectoryHost()
          if (picked) {
            setDirInput(picked)
            await reloadPacks(picked)
          }
        } catch (e) {
          setDirInfo({ ...dirInfo, error: "打不开目录选择器：" + ((e && e.message) || e) })
        } finally { setBusy("") }
      }

      // 列目录：不传目录就看插件自己的 packs，传了就看你指定的目录
      const reloadPacks = useCallback(async (dir) => {
        const want = typeof dir === "string" ? dir.trim() : ""
        try {
          const data = want ? await api("/packs", { dir: want }) : await api("/packs")
          if (data && data.items) setPacks(data.items)
          setDirInfo({ dir: (data && data.dir) || want, error: (data && data.error) || "" })
        } catch (e) {
          setDirInfo({ dir: want, error: (e && e.message) || String(e) })
        }
      }, [])
      useEffect(() => { reloadPacks() }, [reloadPacks])

      // 拖进来的包：外面读好了，这里接住直接当预览

      const bodyFor = () => {
        if (source.kind === "url") return { url: source.url.trim() }
        if (source.kind === "token") return { token: source.token }
        return { file: source.file, sourcePackFile: source.file }
      }

      const inspect = async () => {
        setBusy("inspect"); setError(""); setPreview(null); setDone(null)
        try {
          const data = await api("/inspect", { ...bodyFor(), force: options.force })
          if (data && data.ok) setPreview(data)
          else { setPreview(null); setError((data && data.error) || "读取失败") }
        } catch (e) {
          setPreview(null); setError(e.message || String(e))
        } finally { setBusy("") }
      }

      // 等一个任务跑完（安装同样在后台跑，进度窗里能看到）
      const waitJob = async (jobId) => {
        const started = Date.now()
        while (Date.now() - started < 15 * 60 * 1000) {
          const data = await api("/jobs")
          const job = data && data.jobs ? data.jobs.find((item) => item.id === jobId) : null
          if (!job) throw new Error("任务不见了（可能已过期），再试一次")
          setProgress({ pct: job.pct, note: job.note, status: job.status })
          if (job.status !== "running") return job
          await new Promise((resolve) => setTimeout(resolve, 700))
        }
        throw new Error("等了 15 分钟还没结束，去左下角看看是不是卡住了")
      }

      const install = async () => {
        setBusy("install"); setError(""); setDone(null); setDeferred([]); setAskReplace(false); setProgress(null)
        try {
          const allNames = (preview && preview.manifest && preview.manifest.plugins ? preview.manifest.plugins : []).map((p) => p.name)
          const keepNames = allNames.filter((name) => pickedNames[name] !== false)
          const only = keepNames.length === allNames.length || keepNames.length === 0 ? undefined : keepNames
          const installOptions = { ...options, ...(only ? { only } : {}), configChoice, syncGroups: options.syncGroups !== false, ...(typeof options.offline === "boolean" ? { offline: options.offline } : {}) }
          delete installOptions.dryRun
          const data = await withAgentConfirm((extra) => api("/install", { ...bodyFor(), ...installOptions, ...extra, async: true }), "安装整合包")
          if (!data || data.ok !== true || !data.job) {
            // 老宿主不认 async：退回同步调用
            const plain = await withAgentConfirm((extra) => api("/install", { ...bodyFor(), ...installOptions, ...extra }), "安装整合包")
            if (!plain.ok) {
              setDone({ ok: false, error: plain.error, refused: plain.refused, scan: plain.scan, report: plain.report })
              return
            }
            setDone(plain)
            setDeferred(Array.isArray(plain.deferred) ? plain.deferred : [])
            setAskReplace(Array.isArray(plain.deferred) && plain.deferred.length > 0)
            return
          }
          const job = await waitJob(data.job.id)
          const payload = job.data || {}
          // 结果已经拿到页面上了，这条任务就从进度窗里摘掉：不用你再去点一次清空
          try { await api("/jobs/dismiss", { id: job.id }) } catch (ignored) { /* 老宿主没有这条路由就留着 */ }
          if (job.status === "cancelled") { setDone({ ok: false, error: "已取消（没有改动 profile）" }); return }
          if (!payload.ok) {
            setDone({ ok: false, error: payload.error || job.error || "安装失败", refused: Boolean(payload.refused), scan: payload.scan, report: payload.report })
            return
          }
          setDone(payload)
          setDeferred(Array.isArray(payload.deferred) ? payload.deferred : [])
          setAskReplace(Array.isArray(payload.deferred) && payload.deferred.length > 0)
        } catch (e) {
          setDone({ ok: false, error: e.message || String(e), scan: (e.data && e.data.scan) || null, report: (e.data && e.data.report) || "", refused: Boolean(e.data && e.data.refused) })
        } finally { setBusy(""); setProgress(null) }
      }

      // 把刚才跳过的换成包内版本
      const replaceDeferred = async (names) => {
        if (!done || !done.token) { setError("这次安装的上下文过期了，重新读一遍包"); return }
        setBusy("replace"); setError("")
        try {
          const data = await withAgentConfirm((extra) => api("/install/replace", { token: done.token, names, ...extra, async: true }), "替换为包内版本")
          if (!data || data.ok !== true || !data.job) {
            const plain = await withAgentConfirm((extra) => api("/install/replace", { token: done.token, names, ...extra }), "替换为包内版本")
            if (!plain.ok) { setError(plain.error || "替换失败"); return }
            setDone(plain); setDeferred(Array.isArray(plain.deferred) ? plain.deferred : []); setAskReplace(false)
            return
          }
          const job = await waitJob(data.job.id)
          const payload = job.data || {}
          try { await api("/jobs/dismiss", { id: job.id }) } catch (ignored) { /* 同上 */ }
          if (!payload.ok) { setError(payload.error || job.error || "替换失败"); return }
          setDone(payload); setDeferred([]); setAskReplace(false)
        } catch (e) {
          setError(e.message || String(e))
        } finally { setBusy(""); setProgress(null) }
      }

      const previewFindings = preview && preview.compat && Array.isArray(preview.compat.findings) ? preview.compat.findings : []
      const previewProblems = previewFindings.filter((f) => f.level !== "info")
      const previewRows = preview && preview.manifest && Array.isArray(preview.manifest.plugins)
        ? preview.manifest.plugins.map((plugin) => ({ plugin, problems: previewProblems.filter((f) => f.plugin === plugin.name) }))
          .sort((a, b) => (b.problems.length > 0 ? 1 : 0) - (a.problems.length > 0 ? 1 : 0))
        : []
      // 版本来源按整合包实际带没带插件本体来判定：没读包前不知道类型，先全放开；
      // 读完后按 manifest 的 format / 每个插件的 embedded 标记决定哪些模式真的可用。
      // 完整包三种都可用；混合包可用「联网优先 / 只用包内」，但不能整包离线；
      // 轻量包只带版本号，只能联网安装。不可用的选项保留显示，做成灰色半透明且不可点击。
      const previewManifest = preview && preview.manifest ? preview.manifest : null
      const packFormat = previewManifest && previewManifest.format ? previewManifest.format : ""
      const packPlugins = previewManifest && Array.isArray(previewManifest.plugins) ? previewManifest.plugins : []
      const packTotal = packPlugins.length
      const packEmbedded = packPlugins.filter((p) => p.embedded === true || (p.embedded === undefined && packFormat === "full")).length
      const sourceAvailable = !previewManifest || packTotal === 0
        ? { auto: true, pack: true, offline: true }
        : { auto: true, pack: packEmbedded > 0, offline: packEmbedded === packTotal }
      const sourceUnavailableReason = (mode) => {
        if (mode === "pack" && !sourceAvailable.pack) {
          return packFormat === "lite"
            ? "轻量包只记版本、不带插件本体，没有包内版本可用"
            : "这个包里没有自带插件本体，不能只用包内版本"
        }
        if (mode === "offline" && !sourceAvailable.offline) {
          return packFormat === "lite"
            ? "轻量包只记版本、不带插件本体，必须联网安装"
            : "包里有 " + Math.max(1, packTotal - packEmbedded) + " 个插件不带本体，离线装不全；要完全离线请用完整包"
        }
        return ""
      }
      const SOURCE_OPTIONS = [
        { value: "auto", label: "联网优先市场版（查不到用包内）", title: "装整合包时优先用哪份插件代码：联网优先市场版（查不到用包内）" },
        { value: "pack", label: "只用包内版本（缺本体才联网）", title: "只用包里带的本体；混合包缺本体的那几个才联网取" },
        { value: "offline", label: "离线安装（不联网，直接用包里自带的）", title: "完全不联网，只用包里自带的插件本体" },
      ]
      // 选项收拢成三组，避免一排开关里重复表达同一件事：
      // 版本来源 = 原来「优先市场版」「离线安装」两个开关；配置回填 = 原来「保留本地」「回填配置」两个开关。
      const sourceMode = options.offline === true ? "offline" : (options.preferMarket === false ? "pack" : "auto")
      const setSourceMode = (mode) => {
        if (mode === "offline") setOptions((prev) => ({ ...prev, offline: true, preferMarket: false }))
        else if (mode === "pack") setOptions((prev) => ({ ...prev, offline: undefined, preferMarket: false }))
        else setOptions((prev) => ({ ...prev, offline: undefined, preferMarket: true }))
      }
      // 换了包类型后，把之前选中但当前不可用的来源收回到联网优先，避免提交一个不可用的选项。
      useEffect(() => {
        if (sourceMode === "offline" && !sourceAvailable.offline) setSourceMode("auto")
        else if (sourceMode === "pack" && !sourceAvailable.pack) setSourceMode("auto")
      }, [sourceMode, sourceAvailable.pack, sourceAvailable.offline])
      const configMode = options.applyConfig === false ? "none" : (options.keepLocal === false ? "overwrite" : "merge")
      const setConfigMode = (mode) => {
        if (mode === "none") setOptions((prev) => ({ ...prev, applyConfig: false }))
        else if (mode === "overwrite") setOptions((prev) => ({ ...prev, applyConfig: true, keepLocal: false }))
        else setOptions((prev) => ({ ...prev, applyConfig: true, keepLocal: true }))
      }
      return h("div", { style: { display: "flex", flexDirection: "column", gap: "14px" } },
        h(Notice, null,
          h("b", null, "先看清楚，再装"),
          "　读取阶段解压、校验完整性、扫一遍风险，全部在内存里完成；只有你点「安装」才会碰 profile。安装走官方 ",
          h("code", { style: mono }, "dsh plugin add"), "，不手改 node_modules。"),
        imports.length > 0
          ? h("div", { style: { ...box, display: "flex", flexDirection: "column", gap: "8px" } },
            h("div", { style: row },
              h("div", { style: strong }, "已导入的整合包"),
              h("span", { style: hint }, imports.length + " 份 · 可以同时留着，各自显示打包时的名字、作者与描述"),
              h("button", { style: { ...chipBtn, marginLeft: "auto" }, onClick: () => setImports([]) }, "全部移除")),
            h("div", { style: { display: "flex", flexDirection: "column", gap: "8px", maxHeight: "260px", overflow: "auto" } },
              imports.map((item) => h("div", {
                key: item.token,
                style: {
                  display: "flex",
                  flexDirection: "column",
                  gap: "3px",
                  padding: "8px 10px",
                  borderRadius: "8px",
                  border: "0.5px solid " + (source.kind === "token" && source.token === item.token ? "var(--mp-primary, #4C7DF0)" : "var(--mp-line, var(--dsw-alias-border-l2))"),
                },
              },
                h("div", { style: row },
                  h("span", { style: { ...label, fontSize: "13px" } }, item.name),
                  h(Tag, null, FORMAT_TEXT[item.format] || item.format || "整合包"),
                  h("span", { style: hint }, item.plugins + " 个插件"),
                  h("button", {
                    style: { ...chipBtn, marginLeft: "auto" },
                    disabled: busy !== "",
                    onClick: () => pickImport(item),
                  }, source.kind === "token" && source.token === item.token ? "当前选中" : "选择"),
                  h("button", {
                    style: { ...chipBtn, color: "var(--dsw-alias-label-tertiary, var(--mp-muted, var(--dsw-alias-label-tertiary, #8b8f99)))" },
                    onClick: () => {
                      removeImport(item.token)
                      if (source.kind === "token" && source.token === item.token) {
                        setSource({ kind: "url", url: "", file: "" })
                        setPreview(null)
                      }
                    },
                  }, "移除")),
                h("div", { style: { ...hint, fontSize: "10.5px" } },
                  "作者：" + (item.author || "未填写") + "　·　生成于 " + (item.createdAt ? when(item.createdAt) : "未知")),
                item.description ? h("div", { style: { ...hint, fontSize: "11.5px", color: "var(--dsw-alias-label-secondary, var(--mp-muted, var(--dsw-alias-label-tertiary, #b6bac3)))" } }, item.description) : null,
                item.fileName ? h("div", { style: { ...hint, fontSize: "10px" } }, item.fileName) : null))))
          : null,
        h("div", { style: { ...box, display: "flex", flexDirection: "column", gap: "10px" } },
          // 已下载：社区资源里下载的包会留在插件自己的 packs 目录
          h("div", { style: { ...box, display: "flex", flexDirection: "column", gap: "6px" } },
            h("div", { style: row },
              h("div", { style: strong }, "已下载的整合包"),
              h("span", { style: hint }, packs.length > 0 ? "共 " + packs.length + " 份 · " + (dirInfo.dir || "插件自己的 packs 目录") : "还没有"),
              h("button", { style: { ...chipBtn, marginLeft: "auto" }, disabled: busy !== "", onClick: openPackFolder }, "打开整合包下载文件夹"),
              packDirMsg ? h("span", { style: hint }, packDirMsg) : null),
            packs.length === 0
              ? h("div", { style: hint }, "在「社区资源」里点「下载并安装」，包会留一份在插件自己的 packs 目录；重启 DSH 之后也能从这里直接选。")
              : h("div", { style: { display: "flex", flexDirection: "column", gap: "3px", maxHeight: "170px", overflow: "auto" } },
                packs.map((p) => h("div", { key: p.path || p.name, style: row },
                  h("span", { style: { ...label, flex: "1 1 auto" } }, p.name),
                  h("span", { style: hint }, bytes(p.size) + " · " + when(p.mtime)),
                  h("button", { style: btn, disabled: busy !== "", onClick: () => pickDownloaded(p) }, source.kind === "file" && source.file === p.path ? "当前选中" : "选择"),
                  h("button", { style: { ...btn, color: "var(--mp-danger, #ff6b6b)" }, disabled: busy !== "", onClick: () => removeDownloaded(p) }, "删除"))))),
          h("div", { style: row },
            h("button", { style: source.kind === "url" ? btnPrimary : btn, onClick: () => setSource({ ...source, kind: "url" }) }, "从链接读取"),
            h("button", {
              style: source.kind === "file" ? btnPrimary : btn,
              onClick: () => setSource({ ...source, kind: "file" }),
            }, "从本机文件读取"),
            h("input", {
              type: "file",
              accept: ".dshpack",
              ref: fileRef,
              style: { display: "none" },
              onChange: (e) => {
                const picked = e && e.target && e.target.files ? e.target.files[0] : null
                if (picked) pickFile(picked)
                if (e && e.target) e.target.value = ""
              },
            }),
            source.kind === "token"
              ? h("button", { style: btnPrimary, onClick: () => { if (imports.length === 0) setSource({ ...source, kind: "url" }) } }, "已导入的整合包")
              : null),
          source.kind === "url"
            ? h("input", { style: { ...input, width: "100%" }, placeholder: "https://…/xxx.dshpack", value: source.url, onChange: (e) => setSource({ ...source, url: e.target.value }) })
            : h("div", { style: { display: "flex", flexDirection: "column", gap: "8px" } },
              h("div", { style: row },
                h("input", {
                  style: { ...input, flex: "1 1 320px" },
                  placeholder: "整合包所在的目录（默认是插件自己的 packs）",
                  value: dirInput,
                  onChange: (e) => setDirInput(e.target.value),
                  onKeyDown: (e) => { if (e.key === "Enter") reloadPacks(dirInput) },
                }),
                h("button", { style: btn, disabled: busy !== "", onClick: browseFolder }, busy === "dir" ? "选择中…" : "浏览文件夹…"),
                h("button", { style: btn, disabled: busy !== "", onClick: () => { if (fileRef.current) fileRef.current.click() } }, busy === "upload" ? "读取中…" : "选择文件…"),
                h("button", { style: btn, onClick: () => reloadPacks(dirInput) }, "读这个目录"),
                h("button", { style: btn, onClick: () => reloadPacks() }, "回到默认")),
              dirInfo.error ? h("div", { style: { ...hint, color: "var(--mp-danger, #ff6b6b)" } }, dirInfo.error) : null,
              h("div", { style: { display: "flex", flexDirection: "column", gap: "3px", maxHeight: "170px", overflow: "auto" } },
                packs.length === 0 ? h("div", { style: hint }, "这个目录里没有 .dshpack。先去打包页生成一个。" + (isDesktopClient() ? "" : "或者把文件拖到界面上。")) : null,
                packs.map((p) => h("label", { key: p.path || p.name, style: { ...row, gap: "6px", cursor: "pointer" } },
                  h("input", { type: "radio", name: "packfile", checked: source.file === (p.path || p.name), onChange: () => setSource({ ...source, file: p.path || p.name }) }),
                  h("span", { style: label }, p.name),
                  h("span", { style: hint }, bytes(p.size) + " · " + when(p.mtime))))),
              dirInfo.dir ? h("div", { style: { ...hint, fontSize: "10.5px" } }, "当前目录：" + dirInfo.dir) : null),
          h("div", { style: { display: "flex", flexDirection: "column", gap: "8px" } },
            h("div", { style: { ...row, flexWrap: "wrap", gap: "6px 8px" } },
              h("span", { style: hint }, "版本来源"),
              SOURCE_OPTIONS.map((opt) => {
                const disabled = !sourceAvailable[opt.value]
                const active = sourceMode === opt.value && !disabled
                const reason = disabled ? sourceUnavailableReason(opt.value) : opt.title
                return h("button", {
                  key: opt.value,
                  type: "button",
                  style: disabled
                    ? { ...chipBtn, opacity: 0.45, filter: "grayscale(1)", cursor: "not-allowed", color: "var(--mp-muted, var(--dsw-alias-label-tertiary))", background: "var(--mp-card-soft, transparent)" }
                    : (active ? chipOn : chipBtn),
                  disabled,
                  "aria-disabled": disabled ? "true" : undefined,
                  title: reason,
                  onClick: () => { if (!disabled) setSourceMode(opt.value) },
                }, opt.label)
              })),
            previewManifest
              ? h("div", { style: { ...hint, fontSize: "10.5px" } },
                "当前包类型：" + (FORMAT_TEXT[packFormat] || packFormat || "未知") +
                (Object.keys(sourceAvailable).filter((key) => !sourceAvailable[key]).length
                  ? "　·　灰色选项不可用：" + Object.keys(sourceAvailable).filter((key) => !sourceAvailable[key]).map((key) => sourceUnavailableReason(key)).join("；")
                  : "　·　三种版本来源都可用"))
              : null,
            h("div", { style: row },
              h("span", { style: hint }, "配置回填"),
              h("select", {
                style: { ...input, flex: "1 1 220px", maxWidth: "330px" },
                value: configMode,
                onChange: (e) => setConfigMode(e.target.value),
                title: "安装后怎么处理包内带来的配置条目",
              },
                h("option", { value: "none" }, "不回填（不写包内配置）"),
                h("option", { value: "merge" }, "补空缺（保留本机已有）"),
                h("option", { value: "overwrite" }, "用包内覆盖本机"))),
            h(FoldBox, {
              title: "高级选项",
              summary: h("span", { style: hint }, "启用 " + (options.enableBundles ? "开" : "关") + " · 分组同步 " + (options.syncGroups !== false ? "开" : "关") + (options.force ? " · 忽略阻断 开" : "")),
              collapsedNote: "默认不启用、同步市场分组；需要时展开调整。",
            },
              h("div", { style: { ...row, flexWrap: "wrap", gap: "8px 14px" } },
                h(Switch, { checked: options.enableBundles, label: "安装后整体启用（全部登记 bundle，重启后加载）", onChange: (v) => setOptions({ ...options, enableBundles: v }) }),
                h(Switch, { checked: options.syncGroups !== false, label: "安装后同步插件市场分组（包内组名并进同名组）", onChange: (v) => setOptions({ ...options, syncGroups: v }) }),
                h(Switch, { checked: options.force, label: "忽略阻断（我知道自己在干什么）", onChange: (v) => setOptions({ ...options, force: v }) })))),
          h("div", { style: row },
            h("button", { style: btnPrimary, disabled: busy !== "" || (source.kind === "url" ? !source.url.trim() : !source.file), onClick: inspect }, busy === "inspect" ? "检测中…" : "检测这个包"),
            source.kind === "file" && source.file ? h("span", { style: hint }, "选中：" + source.file) : null,
            source.kind === "token" ? h("span", { style: hint }, "这份是导入到列表里的包，已经读过一遍；点上面的「选择」可以换另一份") : null)),
        progress
          ? h("div", { style: { ...box, display: "flex", flexDirection: "column", gap: "8px" } },
            h("div", { style: row },
              h("div", { style: strong }, "正在安装"),
              h("span", { style: hint }, (progress.note || "") + "　" + Math.round(progress.pct || 0) + "%")),
            h(ProgressBar, { pct: progress.pct }))
          : null,
        error ? h(Notice, { tone: "bad" }, error) : null,
        preview ? h("div", { style: { ...box, display: "flex", flexDirection: "column", gap: "10px" } },
          h("div", { style: row },
            h("div", { style: strong }, preview.manifest.name),
            h(Tag, null, FORMAT_TEXT[preview.manifest.format] || preview.manifest.format),
            h(Tag, { color: preview.integrity && preview.integrity.ok ? "var(--mp-ok, var(--dsw-alias-state-success-primary, #2bb673))" : "var(--mp-warn, #ffb020)" }, preview.integrity && preview.integrity.present ? (preview.integrity.ok ? "完整性通过" : "完整性有出入") : "无完整性清单"),
            h("span", { style: hint }, "生成于 " + when(preview.manifest.createdAt) + (preview.manifest.author ? " · " + preview.manifest.author : ""))),
          preview.manifest.description ? h("div", { style: label }, preview.manifest.description) : null,
          preview.blockingReasons && preview.blockingReasons.length
            ? h(Notice, { tone: "bad" }, h("b", null, "阻断：" ), preview.blockingReasons.join("；"), "　（真要装，展开「高级选项」勾选「忽略阻断」）")
            : null,
          h("div", { style: { display: "flex", flexDirection: "column", gap: "4px", maxHeight: "280px", overflow: "auto" } },
            previewProblems.length ? h("div", { style: { ...hint, color: "var(--mp-warn, #ffb020)" } }, "有 " + previewProblems.length + " 条问题/提醒，相关插件已排在最前面") : null,
            previewRows.map((row) => {
              const p = row.plugin
              const checked = pickedNames[p.name] !== false
              return h("div", { key: p.name, style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap", padding: "4px 0", borderTop: "0.5px solid var(--mp-line, var(--dsw-alias-border-l2))" } },
                h("input", { type: "checkbox", checked, onChange: () => setPickedNames((prev) => ({ ...prev, [p.name]: !checked })) }),
                h("div", { style: { flex: "1 1 220px", minWidth: "170px" } },
                  h("div", { style: label }, p.name, " ", h("span", { style: hint }, p.latest ? "@市场最新（装的时候按名字取）" : "@" + (p.version || "?"))),
                  h("div", { style: hint }, [p.localEdits ? "含本机修改" : "", p.configIncluded ? "有配置" : "", p.dataIncluded ? "有数据快照" : ""].filter(Boolean).join(" · ")),
                  row.problems.length ? h("div", { style: { ...hint, color: row.problems.some((f) => f.level === "error") ? "var(--mp-danger, #ff6b6b)" : "var(--mp-warn, #ffb020)" } },
                    row.problems.slice(0, 3).map((f) => "· " + f.message).join("；") + (row.problems.length > 3 ? "（还有 " + (row.problems.length - 3) + " 条）" : "")) : null),
                p.configIncluded && options.applyConfig !== false ? (() => {
                  const explicit = configChoice[p.name]
                  const packActive = explicit === "pack" || (!explicit && configMode === "overwrite")
                  const localActive = explicit === "local"
                  const toggleChoice = (value) => setConfigChoice((prev) => {
                    const next = { ...prev }
                    if (next[p.name] === value) delete next[p.name]
                    else next[p.name] = value
                    return next
                  })
                  return h("div", { style: { display: "flex", gap: "4px", alignItems: "center", flexWrap: "wrap" } },
                    h("button", { style: packActive ? chipOn : chipBtn, onClick: () => toggleChoice("pack"), title: "只用包里的配置条目（覆盖同名本机配置）；再点一次恢复跟随上方配置回填" }, "包内配置"),
                    h("button", { style: localActive ? chipOn : chipBtn, onClick: () => toggleChoice("local"), title: "保留本机这份配置，不用包里的；再点一次恢复跟随上方配置回填" }, "保持本机"),
                    !explicit ? h("span", { style: hint }, configMode === "overwrite" ? "默认覆盖" : "默认补缺") : null)
                })() : null)
            })),
          h(ScanReport, { scan: preview.scan, groups: preview.scanGroups }),
          h(CompatList, { compat: preview.compat }),
          preview.notes && preview.notes.length ? h("div", { style: hint }, preview.notes.map((n, i) => h("div", { key: i }, "· " + n))) : null,
          h("div", { style: row },
            h("button", { style: btnPrimary, disabled: busy !== "", onClick: install }, busy === "install" ? "安装中…" : "安装这个整合包")))
          : null,
        askReplace && deferred.length > 0
          ? h("div", { style: { ...box, display: "flex", flexDirection: "column", gap: "8px" } },
            h("div", { style: { ...label, color: "var(--mp-warn, #ffb020)" } }, "以下 " + deferred.length + " 个插件本机已经装了，这次先跳过没动它们："),
            deferred.map((d) => h("div", { key: d.name, style: mono },
              "· " + d.name + "　本机 " + (d.localVersion || "未知") + " → 包内 " + (d.packVersion || "未知") + (d.sameVersion ? "（版本相同）" : ""))),
            h("div", { style: hint }, "要保留本机版本就直接完成；要换成包内版本点下面这个（会覆盖本机那份）。"),
            h("div", { style: row },
              h("button", { style: btn, disabled: busy !== "", onClick: () => { setAskReplace(false) } }, "直接完成（保留本机版本）"),
              h("button", { style: btnPrimary, disabled: busy !== "", onClick: () => replaceDeferred(deferred.map((d) => d.name)) }, `重新装一下这 ${deferred.length} 个（用包内版本）`)))
          : null,
        done ? h("div", { style: { ...box, display: "flex", flexDirection: "column", gap: "8px" } },
          h("div", { style: row },
            h("div", { style: strong }, done.ok ? "安装完成" : "没有装成"),
            done.needsRestart ? h(Tag, { color: "var(--mp-warn, #ffb020)" }, "需要重启 DSH 生效") : null),
          done.error ? h("div", { style: { ...label, color: "var(--mp-danger, #ff6b6b)" } }, done.error) : null,
          (done.actions || []).map((a, i) => h("div", { key: i, style: { ...mono, color: a.ok ? "inherit" : "var(--mp-danger, #ff6b6b)" } },
            (a.ok ? "✓ " : "✗ ") + a.plugin + " · " + a.action + " · " + a.message)),
          (done.lines || []).length ? h("details", null, h("summary", { style: hint }, "命令输出（" + done.lines.length + " 行）"),
            h("pre", { style: { ...mono, maxHeight: "200px", overflow: "auto", whiteSpace: "pre-wrap" } }, done.lines.join("\n"))) : null,
          done.scan ? h(ScanReport, { scan: done.scan, groups: done.scanGroups }) : null)
          : null)
    }

    // —— 设置与记录 ——
    const REPO_URL = "https://github.com/Vesna-Strivozha-cn/dsh-modpack-kit"

    // 页脚：仓库地址 + 求星。放在页面与设置最底下，不抢功能的位置。
    function RepoFooter(props) {
      return h("div", {
        style: {
          marginTop: "6px",
          paddingTop: "12px",
          borderTop: "1px solid var(--mp-line, var(--dsw-alias-border-l2))",
          display: "flex",
          alignItems: "baseline",
          gap: "8px",
          flexWrap: "wrap",
          fontSize: "12px",
          color: "var(--mp-muted, var(--dsw-alias-label-tertiary))",
        },
      },
        h("span", null, "项目地址："),
        h("a", {
          href: REPO_URL,
          target: "_blank",
          rel: "noreferrer",
          style: { color: "var(--mp-text, var(--dsw-alias-label-primary))", textDecoration: "underline", textUnderlineOffset: "2px" },
        }, "github.com/Vesna-Strivozha-cn/dsh-modpack-kit"),
        h("span", null, "如果这个插件省了时间，顺手点个 Star，能让更多人找到它。"))
    }

    // ===== [区块] 页签四：设置与记录：SettingsPanel =====
    function SettingsPanel(props) {
      const [cfg, setCfg] = useState(() => ({ ...((props.status && props.status.config) || {}), ...(liveCfg.value || {}) }))
      const [saved, setSaved] = useState("")
      const [busy, setBusy] = useState(false)
      const [scanNag, fireScanNag] = useNag()
      // 附属小插件开关保存后，接口会回传最新清单；本地跟着回包更新，设置页不用等整页刷新
      const [subs, setSubs] = useState((((props.status || {}).subplugins) || []).slice())
      useEffect(() => {
        if (props.status && Array.isArray(props.status.subplugins)) setSubs(props.status.subplugins.slice())
      }, [props.status && props.status.subplugins])
      // 记录用本地状态：删一条不用整页重读，删完立刻看到结果
      const [history, setHistory] = useState((((props.status || {}).history) || []).slice())
      const [historyMsg, setHistoryMsg] = useState("")
      const [marketSidebarMsg, setMarketSidebarMsg] = useState("")
      const dropHistory = async (item, all) => {
        setHistoryMsg("")
        try {
          const data = all
            ? await api("/history/clear", {})
            : await api("/history/remove", { at: item && item.at })
          if (data && data.ok) {
            setHistory(Array.isArray(data.items) ? data.items.slice(-12).reverse() : [])
            setHistoryMsg(all ? "已清空最近记录" : "已删掉这一条")
          } else {
            setHistoryMsg((data && data.error) || "没删成")
          }
        } catch (e) {
          setHistoryMsg((e && e.message) || String(e))
        }
      }

      const patch = async (p) => {
        setBusy(true); setSaved("")
        try {
          const data = await api("/settings", { patch: p })
          if (data && data.ok) {
            setCfg(data.config)
            mergeLiveConfig(data.config)
            // 配色 / 界面风格就在这一份回包里：直接换上，不用等人再点一次刷新
            if (data.theme) setLiveTheme({ theme: data.theme, uiStyle: data.uiStyle })
            else if (data.config) setLiveTheme({ theme: localTheme(data.config), uiStyle: data.uiStyle || data.config.uiStyle })
            // 「社区资源」这一栏的开关键在这里：一关，标签立刻消失，不用等重新拉状态
            if (Object.prototype.hasOwnProperty.call(p, "showModpackMarket")) setMarketVisible(data.config.showModpackMarket !== false)
            if (Array.isArray(data.subplugins)) setSubs(data.subplugins.slice())
            setSaved("已保存")
            return true
          }
          setSaved((data && data.error) || "保存失败")
          return false
        } catch (e) {
          setSaved(e.message || String(e))
          return false
        } finally { setBusy(false) }
      }
      const setField = (key, value) => setCfg((prev) => ({ ...(prev || {}), [key]: value }))
      // 附属小插件开关：先按本地意图落界面，成功以服务端回包为准，失败退回。
      // 列表里的启用数、标签可见性也一起按 cfg 推导，避免界面等下一次 status 刷新才变。
      const toggleSub = async (sub, value) => {
        if (!sub || !sub.configKey || busy) return
        const key = sub.configKey
        const prevCfg = cfg
        const prevSubs = subs
        const prevMarket = readMarketVisible()
        setCfg((prev) => ({ ...(prev || {}), [key]: value }))
        setSubs((prev) => prev.map((item) => item.configKey === key ? { ...item, enabled: value } : item))
        if (key === "showModpackMarket") setMarketVisible(value)
        const ok = await patch({ [key]: value })
        if (!ok) {
          setCfg(prevCfg)
          setSubs(prevSubs)
          if (key === "showModpackMarket") setMarketVisible(prevMarket)
        }
      }
      // 打开就替市场把侧栏入口关掉；关掉就还回去。市场没装就只提示，不报错。
      const toggleMarketSidebar = async (on) => {
        setMarketSidebarMsg("")
        setField("forceHideMarketSidebar", on)
        await patch({ forceHideMarketSidebar: on })
        const current = await readMarketSidebar()
        if (!current) { setMarketSidebarMsg("没装插件市场（dshmarket），或者在旧版本上没有这个入口。"); return }
        try {
          await writeMarketSidebar(!on)
          setMarketSidebarMsg(on ? "已关掉：市场侧栏那一行现在不显示。" : "已恢复：市场侧栏那一行按它的设置显示。")
        } catch (e) {
          setMarketSidebarMsg((e && e.message) || String(e))
        }
      }
      // 体积上限按 MB 输：先把输入框里的原始文本存着，点「保存数值」才换算成字节，
      // 这样不会每敲一个数字就四舍五入一次（以前会越打越多，最后存成 25 GB 这种值）。
      const [limitDraft, setLimitDraft] = useState(String(Math.round(((props.status && props.status.config && props.status.config.maxPackBytes) || 256 * 1048576) / 1048576)))
      useEffect(() => {
        if (!cfg) return
        setLimitDraft(String(Math.round((cfg.maxPackBytes || 0) / 1048576)))
      }, [cfg && cfg.maxPackBytes])
      // 显示位：先本地生效（不用等接口回来），再落盘
      const placementOn = {
        showInSettings: !!cfg && cfg.showInSettings !== false,
        showInSidebar: !!cfg && cfg.showInSidebar !== false,
        showInPluginsTab: !!cfg && cfg.showInPluginsTab === true,
      }
      const placementCount = (placementOn.showInSettings ? 1 : 0) + (placementOn.showInSidebar ? 1 : 0) + (placementOn.showInPluginsTab ? 1 : 0)
      // 只剩一处开着时，这一处锁死：点了只会提示，不能让三处全关
      const placementLocked = (key) => placementCount <= 1 && placementOn[key] === true
      const savePlacement = async (key, value) => {
        const next = { ...(cfg || {}), [key]: value }
        const want = {
          settings: next.showInSettings !== false,
          sidebar: next.showInSidebar !== false,
          pluginsTab: next.showInPluginsTab === true,
        }
        if (!want.settings && !want.sidebar && !want.pluginsTab) { setSaved("三处至少留一处，最后剩的那个不能关"); return }
        setCfg(next)
        setPlacement(want)
        setBusy(true)
        try {
          const data = await api("/settings", { patch: { [key]: value } })
          if (data && data.ok) { setCfg(data.config); setSaved("已保存") } else setSaved((data && data.error) || "保存失败")
        } catch (e) {
          setSaved(e.message || String(e))
        } finally { setBusy(false) }
      }
      if (!cfg) return h("div", { style: hint }, "设置读取中…")

      const textList = (key) => (Array.isArray(cfg[key]) ? cfg[key].join("\n") : "")

      // 测试模式：所有会真的下载 / 安装 / 改本机的操作只走流程，进度与弹窗照常（服务端见 lib/testmode.mjs）
      const testModeBox = h("div", {
        style: { ...box, display: "flex", flexDirection: "column", gap: "8px", border: cfg.testMode === true ? "1px solid var(--mp-warn, #ff9a3c)" : "0.5px solid var(--mp-line, var(--dsw-alias-border-l2))" },
      },
        h("div", { style: { ...strong, color: cfg.testMode === true ? "var(--mp-warn, #ff9a3c)" : undefined } }, "测试模式" + (cfg.testMode === true ? "（已开启）" : "")),
        h(Switch, {
          checked: cfg.testMode === true,
          label: "所有操作只走流程，不真下载、不真安装、不改本机",
          title: "开着时：打包不写文件、下载给占位文件、安装只读包不写 profile、一键更新与重装只演步骤、启停不落盘、上传一律按演练走。进度窗与确认弹窗照常出现。",
          onChange: (v) => { setField("testMode", v); patch({ testMode: v }) },
        }),
        h("div", { style: hint }, "方便试流程：打包 / 下载 / 安装 / 一键更新 / 重装 / 启停 / 上传都只演一遍，进度与弹窗照常；真下载、真写 profile、真改插件市场那份状态都不做。装包时的「读包 + 校验 + 扫描」仍是真的（只读），所以检查结果照常能看。"),
        cfg.testMode === true ? h("div", { style: { ...hint, color: "var(--mp-warn, #ff9a3c)" } }, "注意：现在整台机器看到的都是流程，做完测试记得关掉。") : null)
      
      // 设置页的排布：顶部一句说明 + 一排能跳的章节，下面每块都是同一张卡片（左侧一条附属色）。
      // 卡片顺序按「常改的在上」：配色 → 测试模式 → 附属小插件（含社区资源设置） → 显示位置 → 扫描 → 网络 → 信任 → 目录 → 记录。
      const classicUiNow = (((liveTheme.value && liveTheme.value.uiStyle) || (props.status && props.status.uiStyle)) === "classic")
      // classic：卡片回到改版前的朴素样式（没有左侧色条、间距更松），也不显示配色块与章节跳转
      const settingsCard = classicUiNow
        ? { ...box, display: "flex", flexDirection: "column", gap: "8px" }
        : { ...box, display: "flex", flexDirection: "column", gap: "10px" }
      const SETTINGS_NAV = [["theme", "配色"], ["test", "测试模式"], ["sub", "附属小插件"], ["place", "显示位置"], ["scan", "扫描与安装"], ["net", "网络"], ["trust", "信任清单"], ["catalog", "插件目录"], ["history", "记录"]]
      const jumpTo = (id) => {
        try {
          const doc = typeof document === "undefined" ? null : document
          const node = doc && doc.getElementById("mp-set-" + id)
          if (node && node.scrollIntoView) node.scrollIntoView({ behavior: "smooth", block: "start" })
        } catch (err) { /* 没有 document 时（测试里）跳不过去就算了 */ }
      }

      // 配色：预设卡片 + 自定义两个颜色。整套配色只在客户端用 --mp-* 变量取，宿主其它面板不受影响。
      const theme = (liveTheme.value && liveTheme.value.theme) || localTheme(cfg)
      const LOCAL_PRESETS = [
        { id: "forest", label: "墨绿 + 琥珀", primary: "#2E7D6B", accent: "#E0A33E", note: "默认。安静的墨绿标题带 + 琥珀点缀，长时间看列表不累", swatch: ["#2E7D6B", "#E0A33E", "#F2F7F5"] }, // lint-allow-color：预设色板
        { id: "mist", label: "雾蓝（PCL 色系）", primary: "#1B7BE8", accent: "#16C2C8", note: "标题栏蓝 + 青，白卡片、浅蓝渐变底", swatch: ["#1B7BE8", "#16C2C8", "#EEF5FF"] }, // lint-allow-color：预设色板
        { id: "dusk", label: "暮紫 + 樱粉", primary: "#6A5AE0", accent: "#F2A0A8", note: "夜间观感更柔，暗色下偏蓝紫", swatch: ["#6A5AE0", "#F2A0A8", "#F4F2FF"] }, // lint-allow-color：预设色板
        { id: "native", label: "跟 DSH 原生（黑 / 白）", primary: "", accent: "", note: "底色是黑是白，跟着系统的夜间 / 白天走；不注入任何颜色", swatch: [] },
      ] // lint-allow-color：预设色板，就是这几个颜色本身
      const providedPresets = Array.isArray(props.status && props.status.themePresets) ? props.status.themePresets : []
      const presets = providedPresets.length ? providedPresets : LOCAL_PRESETS
      const themeVarsNow = (theme && theme.vars && Object.keys(theme.vars).length)
        ? theme.vars
        : (theme && theme.id === "native" ? HOST_VARS : (classicUiNow ? CLASSIC_VARS : {}))
      // 存下来的配色（最多两套）：themeId 用 saved:1 / saved:2 指过去
      const savedThemes = Array.isArray(cfg.customThemes) ? cfg.customThemes.slice(0, 2) : []
      const removeSaved = (index) => {
        const next = savedThemes.filter((_, i2) => i2 !== index)
        const body = { customThemes: next }
        if (String(cfg.themeId || "") === "saved:" + index) {
          const keep = savedThemes[index - 1] || {}
          body.themeId = "custom"
          body.themePrimary = String(keep.primary || "")
          body.themeAccent = String(keep.accent || "")
          body.themeCard = String(keep.card || "")
        }
        patch(body)
      }
      const saveTheme = () => {
        const entry = {
          primary: String(cfg.themePrimary || theme.primary || ""),
          accent: String(cfg.themeAccent || theme.accent || ""),
          card: String(cfg.themeCard || ""),
        }
        const next = savedThemes.concat([entry]).slice(0, 2)
        patch({ customThemes: next, themeId: "saved:" + next.length, themePrimary: entry.primary, themeAccent: entry.accent, themeCard: entry.card })
      }
      const themeBox = h("div", { style: settingsCard },
        h("div", { style: row },
          h("span", { style: strong }, "配色与外观"),
          h("span", { style: { ...hint, marginLeft: "auto" } }, "只改本插件自己的界面")),
        h("div", { style: { display: "flex", height: "34px", borderRadius: "8px", overflow: "hidden", border: "0.5px solid var(--mp-line, var(--dsw-alias-border-l2))" } },
          h("span", { style: { flex: "2", background: themeVarsNow["--mp-primary"] || "var(--dsw-alias-bg-layer-1, var(--mp-on-primary, #fff))" } }),
          h("span", { style: { flex: "1", background: themeVarsNow["--mp-accent"] || "var(--mp-line, var(--dsw-alias-bg-layer-2, #eee))" } }),
          h("span", { style: { flex: "3", background: themeVarsNow["--mp-page"] || "var(--dsw-alias-bg-layer-1, var(--mp-on-primary, #fff))" } })),
        h("div", { style: hint }, "主色管重点（主按钮、选中页签），附属色管强调（筛选胶囊、开关、进度条）。选「跟 DSH 原生（黑 / 白）」时一个颜色都不注入，底色是黑是白跟着系统的夜间 / 白天走。"),
        (() => {
          // 预设卡和「你存下来的」用同一种卡：点一下套用，颜色同时填到下面三个输入框里
          const cards = presets.map((preset) => ({ ...preset, savedIndex: 0 })).concat(savedThemes.map((saved, index) => ({
            id: "saved:" + (index + 1),
            label: "自定义 " + (index + 1),
            primary: saved.primary,
            accent: saved.accent,
            card: saved.card || "",
            note: "你存下来的这套；点一下套用，右上角可以删",
            swatch: [saved.primary, saved.accent, saved.card].filter((color) => hexOk(color)),
            savedIndex: index + 1,
          })))
          // 等宽网格：四张卡（含存下来的）宽度一致，换行也不会一宽一窄
          return h("div", { className: "mp-settings-grid", style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(178px, 1fr))", gap: "8px" } }, cards.map((preset) => {
            const on = String(cfg.themeId || theme.id || "forest") === preset.id
            return h("div", {
              key: "theme-" + preset.id,
              role: "button",
              title: "套用这套配色，并把颜色填到下面",
              onClick: () => {
                if (busy) return
                patch({ themeId: preset.id, themePrimary: String(preset.primary || ""), themeAccent: String(preset.accent || ""), themeCard: String(preset.card || "") })
              },
              style: {
                position: "relative", textAlign: "left", cursor: busy ? "default" : "pointer", padding: "10px", borderRadius: "10px",
                display: "flex", flexDirection: "column", gap: "6px", minWidth: "0",
                // 用这套配色自己的颜色画边框：不管当前是哪套，卡片上看到的就是点下去的样子
                border: on ? "1.5px solid " + (preset.primary || "var(--mp-muted, var(--dsw-alias-label-tertiary))") : "0.5px solid var(--mp-line, var(--dsw-alias-border-l2))",
                background: cardSurface,
                color: "var(--mp-text, var(--dsw-alias-label-primary))",
              },
            },
              preset.savedIndex
                ? h("button", {
                  type: "button", title: "删掉这套配色",
                  onClick: (event) => { event.stopPropagation(); removeSaved(preset.savedIndex) },
                  style: { position: "absolute", top: "3px", right: "3px", background: "transparent", border: "0", color: "var(--mp-muted, var(--dsw-alias-label-tertiary))", cursor: "pointer", fontSize: "12px", lineHeight: "14px", padding: "2px 4px" },
                }, "✕")
                : null,
              h("span", { style: { ...strong, fontSize: "12.5px", paddingRight: preset.savedIndex ? "12px" : "0", color: "var(--mp-text, var(--dsw-alias-label-primary))" } }, preset.label),
              h("span", { style: { display: "flex", gap: "4px" } },
                (preset.swatch || []).map((color, index) => h("span", {
                  key: "sw-" + preset.id + "-" + index,
                  style: { width: "26px", height: "10px", borderRadius: "3px", background: color, border: "0.5px solid var(--mp-line, var(--dsw-alias-border-l2))" },
                }))),
              h("span", { style: { ...hint, fontSize: "11.5px" } }, preset.note || ""))
          }))
        })(),
        h("div", { style: row },
          h("span", { style: label }, "主色"),
          h("input", { style: { ...input, width: "104px" }, value: String(cfg.themePrimary || ""), placeholder: theme.primary || "#2E7D6B", onChange: (e) => setField("themePrimary", e.target.value) }), // lint-allow-color：取色表 / 示例色，不是界面里直接上色的地方
          h("span", { style: label }, "附属色"),
          h("input", { style: { ...input, width: "104px" }, value: String(cfg.themeAccent || ""), placeholder: theme.accent || "#E0A33E", onChange: (e) => setField("themeAccent", e.target.value) }), // lint-allow-color：取色表 / 示例色，不是界面里直接上色的地方
          h("span", { style: label }, "卡片底色"),
          h("input", { style: { ...input, width: "104px" }, value: String(cfg.themeCard || ""), placeholder: "#FFFFFF", onChange: (e) => setField("themeCard", e.target.value) }), // lint-allow-color：取色表 / 示例色，不是界面里直接上色的地方
          h("button", {
            style: btn, type: "button", disabled: busy || savedThemes.length >= 2,
            title: savedThemes.length >= 2 ? "最多存两套；先删一套再存" : "把上面三个颜色存成一张卡，之后点一下就能用",
            onClick: saveTheme,
          }, "存成自定义（" + savedThemes.length + "/2）"),
          h("button", {
            style: btn, type: "button", disabled: busy,
            onClick: () => patch({ themeId: "custom", themePrimary: String(cfg.themePrimary || ""), themeAccent: String(cfg.themeAccent || ""), themeCard: String(cfg.themeCard || "") }),
          }, "套用自定义"),
          h("button", { style: btn, type: "button", disabled: busy, onClick: () => patch({ themeId: "forest", themePrimary: "", themeAccent: "", themeCard: "" }) }, "恢复默认")),
        h("div", { style: hint }, "点任意一张卡就会把它的颜色填到上面、并立刻套用。改造完想留着，点「存成自定义」——最多存两套，卡片会跟你挑的预设排在一起，右上角能删。三个颜色都要 #RRGGBB；填错会被忽略、退回预设色。"))

      // 界面风格：做成跟「打包策略」一样的三选一卡片；每张卡的配色用的是它自己那套（写死的 hex），
      // 所以不管当前是哪种风格，卡片上看到的就是点下去之后的样子。
      // 新版卡片的色带：上了主题就跟着主题走（所见即所得）；经典 / 原生这两档没有我们的主题色，就用固定的展示色
      const followTheme = !classicUiNow && !(theme && theme.id === "native")
      const UI_CHOICES = [
        { id: "new", title: "新版", note: "分区卡片、章节跳转；卡片、页签、按钮和文字都跟着下面选的主题走。", primary: followTheme ? "var(--mp-primary, #1B7BE8)" : "#1B7BE8", accent: followTheme ? "var(--mp-accent, #16C2C8)" : "#16C2C8", page: followTheme ? "var(--mp-card, #ffffff)" : "#EEF5FF" }, // lint-allow-color：取色表 / 示例色，不是界面里直接上色的地方
        { id: "classic", title: "经典（改版前）", note: "不上美化：方角、无卡片底、无阴影、页签平铺。", primary: "#8A919C", accent: "#C2C8D2", page: "transparent" }, // lint-allow-color：取色表 / 示例色，不是界面里直接上色的地方
      ]
      const styleBox = h("div", { id: "mp-set-style", style: settingsCard },
        h("div", { style: row },
          h("span", { style: strong }, "界面风格"),
          h("span", { style: { ...hint, marginLeft: "auto" } }, classicUiNow ? "现在是改版前的样子" : "现在是新版")),
        h("div", { style: { display: "flex", gap: "8px", flexWrap: "wrap" } },
          UI_CHOICES.map((choice) => {
            const on = choice.id === (classicUiNow ? "classic" : "new")
            const pick = () => { if (!busy) patch({ uiStyle: choice.id }) }
            return h("div", {
              key: "ui-" + choice.id,
              role: "button",
              tabIndex: 0,
              "aria-disabled": busy ? "true" : "false",
              title: on ? "现在用的就是这个" : "点一下换成这个",
              style: {
                flex: "1 1 210px", minWidth: "190px", padding: "9px 10px", borderRadius: "8px",
                cursor: busy ? "default" : "pointer",
                border: on ? "1.5px solid " + choice.primary : "0.5px solid var(--mp-line, var(--dsw-alias-border-l2))",
                background: cardSurface,
                color: "var(--mp-text, var(--dsw-alias-label-primary))",
              },
              onClick: pick,
              onKeyDown: (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); pick() } },
            },
              h("div", { style: { display: "flex", gap: "6px", alignItems: "baseline" } },
                h("span", { style: { fontWeight: 600, fontSize: "12.5px" } }, choice.title),
                on ? h("span", { style: { ...chip, color: choice.primary, borderColor: choice.primary } }, "在用") : null),
              h("div", { style: { display: "flex", height: "18px", borderRadius: "5px", overflow: "hidden", marginTop: "6px", border: "0.5px solid " + choice.page } },
                h("span", { style: { flex: "2", background: choice.primary } }),
                h("span", { style: { flex: "1", background: choice.accent } }),
                h("span", { style: { flex: "3", background: choice.page } })),
              h("div", { style: { ...hint, marginTop: "5px" } }, choice.note))
          })),
        h("div", { style: hint }, "两边随时能换，不影响已存的配置与整合包。"))

      return h("div", { style: { display: "flex", flexDirection: "column", gap: classicUiNow ? "14px" : "12px" } },
        h("div", { style: { ...settingsCard } },
          h("div", { style: { ...strong, fontSize: "15px" } }, "设置"),
          classicUiNow
            ? null
            : h("div", { style: { display: "flex", flexWrap: "wrap", gap: "6px" } },
              SETTINGS_NAV.map(([key, label]) => h("button", {
                key: "snav-" + key, type: "button",
                style: { ...chipBtn, fontSize: "12px", borderColor: "var(--mp-accent-soft, #D7F6F8)", color: "var(--mp-accent-strong, var(--mp-accent, #16C2C8))", background: "var(--mp-accent-soft, #D7F6F8)" },
                onClick: () => jumpTo(key),
              }, label))),
          saved ? h("div", { style: { ...hint, color: "var(--mp-primary, #2f6bf3)" } }, saved) : null),
        styleBox,
        classicUiNow ? null : themeBox,
        h("div", { id: "mp-set-test", style: { display: "flex", flexDirection: "column", gap: "6px" } }, testModeBox),
        h("div", { id: "mp-set-scan", style: settingsCard },
          h("div", { style: strong }, "扫描与安装策略"),
          h("div", { style: row },
            h(ForcedSwitch, { label: "打包前扫描（强制）", onNag: () => fireScanNag("你想干什么") }),
            h(Switch, { checked: cfg.scanBeforeInstall !== false, label: "安装前扫描", onChange: (v) => { setField("scanBeforeInstall", v); patch({ scanBeforeInstall: v }) } }),
            h(Switch, { checked: cfg.blockHighRisk !== false, label: "高风险直接拒绝", onChange: (v) => { setField("blockHighRisk", v); patch({ blockHighRisk: v }) } }),
            h(Switch, { checked: cfg.applyPackedConfig !== false, label: "默认回填配置", onChange: (v) => { setField("applyPackedConfig", v); patch({ applyPackedConfig: v }) } }),
            h(Switch, { checked: cfg.enableOnInstall === true, label: "装完直接启用（默认关）", onChange: (v) => { setField("enableOnInstall", v); patch({ enableOnInstall: v }) } }),
            h(Switch, { checked: cfg.autoClearPack === true, label: "装完自动清除安装包（默认关闭）", title: "只删插件自己 packs 目录里、由社区下载留下的那份 .dshpack；别处的文件不碰", onChange: (v) => { setField("autoClearPack", v); patch({ autoClearPack: v }) } })),
          h(NagText, { text: scanNag }),
          h("div", { style: hint }, "扫描只看代码与文本，不执行任何东西；命中原文不会落盘，也不进日志。自动清包只删插件自己 packs 目录里社区下载留下的 .dshpack，别处文件不碰。"),
          h("div", { style: row },
            h("span", { style: label }, "体积上限（MB）"),
            h("input", {
              style: { ...input, width: "90px" },
              type: "number",
              min: "16",
              max: "4096",
              value: limitDraft,
              onChange: (e) => setLimitDraft(e.target.value),
              onBlur: () => { if (!String(limitDraft).trim()) setLimitDraft(String(Math.round((cfg.maxPackBytes || 0) / 1048576))) },
            }),
            h("button", {
              style: btn,
              disabled: busy,
              onClick: () => {
                const mb = Math.round(Number(limitDraft))
                if (!Number.isFinite(mb) || mb <= 0) { setSaved("请填一个 MB 数字（默认 256）"); return }
                const bytes = Math.min(4096, Math.max(16, mb)) * 1048576
                if (bytes !== mb * 1048576) setSaved("已按范围收到 16~4096 MB")
                setField("maxPackBytes", bytes)
                patch({ maxPackBytes: bytes, maxDownloadBytes: cfg.maxDownloadBytes, maxFileBytes: cfg.maxFileBytes, maxMetadataBytes: cfg.maxMetadataBytes, netTimeoutSeconds: cfg.netTimeoutSeconds, netRetries: cfg.netRetries, curlFallback: cfg.curlFallback !== false, licenseAllow: cfg.licenseAllow, registries: cfg.registries, allowHosts: cfg.allowHosts })
              },
            }, "保存数值"),
            h("span", { style: hint }, "默认 256 MB，可填 16~4096"),
            saved ? h("span", { style: hint }, saved) : null)),
        h("div", { id: "mp-set-net", style: settingsCard },
          h("div", { style: strong }, "网络与请求上限"),
          h("div", { style: row },
            h("span", { style: label }, "网络超时（秒）"),
            h("input", { style: { ...input, width: "70px" }, type: "number", min: "5", max: "120", value: String(cfg.netTimeoutSeconds || 20), onChange: (e) => setField("netTimeoutSeconds", Number(e.target.value)) }),
            h("span", { style: label }, "重试"),
            h("input", { style: { ...input, width: "56px" }, type: "number", min: "0", max: "5", value: String(cfg.netRetries || 0), onChange: (e) => setField("netRetries", Number(e.target.value)) }),
            h("span", { style: label }, "版本清单上限（MB）"),
            h("input", { style: { ...input, width: "70px" }, type: "number", min: "4", max: "512", value: String(cfg.maxMetadataBytes || 64), onChange: (e) => setField("maxMetadataBytes", Number(e.target.value)) }),
            h(Switch, {
              checked: cfg.curlFallback !== false,
              label: "fetch 失败时用系统 curl 兜底",
              onChange: (v) => { setField("curlFallback", v); patch({ curlFallback: v }) },
            })),
          h("div", { style: hint }, "registry 报 fetch failed / 超时，多半是代理或证书链：调大超时、加一次重试，或让 curl 兜底（走系统证书库）。提示「下载超过上限」时是版本清单太大（billion-context 这类包的清单十几 MB）：把「版本清单上限」调大，或改用确定的版本号（插件会直接取单版本清单，体积最小）。保存后立即生效。")),
        h("div", { id: "mp-set-trust", style: settingsCard },
          h("div", { style: strong }, "信任清单"),
          h("div", { style: hint }, "允许的许可证（一行一个，例如 MIT）："),
          h("textarea", { style: { ...input, height: "62px", padding: "6px 8px", width: "100%", resize: "vertical" }, value: textList("licenseAllow"), onChange: (e) => setField("licenseAllow", e.target.value.split("\n")) }),
          h("div", { style: hint }, "允许的下载域名（一行一个，只走 https）："),
          h("textarea", { style: { ...input, height: "62px", padding: "6px 8px", width: "100%", resize: "vertical" }, value: textList("allowHosts"), onChange: (e) => setField("allowHosts", e.target.value.split("\n")) }),
          h("div", { style: hint }, "npm 源（按顺序回退）："),
          h("textarea", { style: { ...input, height: "62px", padding: "6px 8px", width: "100%", resize: "vertical" }, value: textList("registries"), onChange: (e) => setField("registries", e.target.value.split("\n")) }),
          h("div", { style: row },
            h("button", { style: btn, disabled: busy, onClick: () => patch({ licenseAllow: cfg.licenseAllow.filter(Boolean), allowHosts: cfg.allowHosts.filter(Boolean), registries: cfg.registries.filter(Boolean) }) }, "保存清单"))),
        h(FoldBox, {
          title: "最近记录",
          defaultOpen: false,
          summary: h("span", { style: hint }, history.length ? "共 " + history.length + " 条" : "还没有记录"),
          actions: history.length
            ? [h("button", {
              type: "button",
              style: chipBtn,
              title: "清空全部最近记录（只删记录，不动插件与包）",
              onClick: () => dropHistory(null, true),
            }, "清空最近记录")]
            : [],
          hint: "展开（" + history.length + " 条）",
          collapsedNote: history.length ? "打包与安装的历史都记在这里，点开可以逐条删除。" : "",
        },
          history.length === 0
            ? h("div", { style: hint }, "还没有记录。")
            : h("div", { style: { display: "flex", flexDirection: "column", gap: "2px" } },
              history.map((item, i) => h("div", { key: String(item.at || i) + i, style: { ...mono, display: "flex", gap: "8px", alignItems: "baseline", borderTop: "0.5px solid var(--mp-line, var(--dsw-alias-border-l2))", paddingTop: "4px" } },
                h("span", { style: { flex: "1 1 auto" } },
                  "[" + (item.kind || "?") + "] " + (item.name || item.pack || "") + " · " + when(item.at) + (item.size ? " · " + bytes(item.size) : "") + (item.ok === false ? " · 失败" : "")),
                h("button", {
                  type: "button",
                  style: { ...chipBtn, flexShrink: 0 },
                  title: "删掉这一条（只删记录，不动插件与包）",
                  onClick: () => dropHistory(item, false),
                }, "删除"))),
              h("div", { style: row },
                h("button", { type: "button", style: btn, onClick: () => dropHistory(null, true) }, "清空记录"),
                historyMsg ? h("span", { style: hint }, historyMsg) : null))),
        h("div", { id: "mp-set-place", style: settingsCard },
          h("div", { style: strong }, "显示位置"),
          h("div", { style: hint }, "三处互相独立，一点就生效，不用重启。关掉只是不挂载入口，功能与接口都还在。至少留一处：只剩一个时，那个开关会变灰、点不动。"),
          h("div", { style: { display: "flex", flexDirection: "column", gap: "6px" } },
            h(Switch, { checked: cfg.showInSettings !== false, disabled: placementLocked("showInSettings"), label: "在设置里显示（插件设置页内一栏「整合包」）" + (placementLocked("showInSettings") ? "（最后剩这一个，不能关）" : ""), onChange: (v) => savePlacement("showInSettings", v) }),
            h(Switch, { checked: cfg.showInSidebar !== false, disabled: placementLocked("showInSidebar"), label: "在侧边栏显示（左侧栏「整合包」入口）" + (placementLocked("showInSidebar") ? "（最后剩这一个，不能关）" : ""), onChange: (v) => savePlacement("showInSidebar", v) }),
            h(Switch, { checked: cfg.showInPluginsTab === true, disabled: placementLocked("showInPluginsTab"), label: "在插件页内显示（与插件市场同一位置，单开一栏「整合包」）" + (placementLocked("showInPluginsTab") ? "（最后剩这一个，不能关）" : ""), onChange: (v) => savePlacement("showInPluginsTab", v) })),
          h("div", { style: { ...hint, borderTop: "0.5px solid var(--mp-line, var(--dsw-alias-border-l2))", paddingTop: "8px", marginTop: "2px" } }, "插件市场自己那一行（与上面整合包的入口无关）："),
          h(Switch, {
            checked: cfg.forceHideMarketSidebar === true,
            label: "强制关闭侧栏里的插件市场显示",
            title: "每次开机强制显示还关不掉很烦吧",
            onChange: (v) => toggleMarketSidebar(v),
          }),
          h("div", { style: hint }, "只关市场自己的，不动整合包：改的是它存在 .dsh-market/state.json 里的 sidebarEntry，不动它的安装，也不动整合包的入口。"),
          marketSidebarMsg ? h("div", { style: hint }, marketSidebarMsg) : null,
          saved ? h("span", { style: hint }, saved) : null),
        h("div", { id: "mp-set-sub", style: settingsCard },
          h("div", { style: strong }, "附属小插件"),
          h("div", { style: hint }, "「整合包」下面挂着几个能单独关掉的小插件。每个都有自己一层代码和自己的接口清单：关掉只下线它，打包、安装、进度窗都不受影响。下面按「属于 dsh-modpack-kit › 名字」标清谁是谁。"),
          h(SubpluginList, {
            status: props.status,
            subs,
            native: theme.id === "native",
            cfg,
            busy,
            onToggle: (sub, value) => {
              toggleSub(sub, value)
            },
            onOpenTree: props.onOpenTree,
          })),
        h("div", { id: "mp-set-catalog", style: settingsCard },
          h("div", { style: strong }, "插件目录（分类 · 搜索 · 分页）"),
          h("div", { style: hint }, (() => {
            const c = props.status && props.status.catalog
            if (!c || !c.present) return "本地还没有目录索引；要按分类找插件、要搜索时，先在这里或打包页建一次。"
            return "本地索引：" + c.count + " 条 · 来源 " + (c.sourceLabel || c.source || "?") + " · 建于 " + when(c.builtAt) + (c.stale ? "（偏旧了，建议更新）" : "")
          })()),
          h("div", { style: row },
            h("span", { style: label }, "每页条数"),
            h("input", { style: { ...input, width: "78px" }, type: "number", min: "5", max: "100", value: cfg.catalogPageSize || 20, onChange: (e) => setField("catalogPageSize", Number(e.target.value)) }),
            h("span", { style: label }, "自动更新（小时）"),
            h("input", { style: { ...input, width: "78px" }, type: "number", min: "1", max: "168", value: cfg.catalogRefreshHours || 24, onChange: (e) => setField("catalogRefreshHours", Number(e.target.value)) }),
            h("button", { style: btn, disabled: busy, onClick: () => patch({ catalogPageSize: cfg.catalogPageSize, catalogRefreshHours: cfg.catalogRefreshHours }) }, "保存目录设置")),
          h("div", { style: hint }, "目录就是插件市场自己发布的那份 dsh-plugin-catalog：CDN 优先，失败退回 npm 包。分类与词条都照它来，本插件不另造一套。自动更新（小时）同时管插件目录和整合包目录。"),
          h(RepoFooter, null))
      )
    }

    // ===== [区块] 附属小插件：设置里的清单卡（属于谁、几条接口、开关）=====
    // 每个附属小插件都是自己一层代码（community/、plugin-tree/）：卡片只负责把「它属于主体」说清楚，
    // 开关回写的是设置里的 configKey，关掉后 host 那边整层 404（这里不做假隐藏）。
    function subTone(sub, props) {
      const id = String((sub && sub.id) || "")
      // 原生模式下不硬塞自己的颜色：圆点跟宿主次要文字色，卡片本身就吃 HOST_VARS
      if (props && props.native) return "var(--mp-muted, var(--dsw-alias-label-tertiary, #8a8f98))"
      if (id.indexOf("community") >= 0) return "var(--mp-ok, var(--dsw-alias-state-success-primary, #3AA675))"
      return "var(--mp-primary, #4C7DF0)"
    }

    function SubpluginCard(props) {
      const sub = props.sub || {}
      const [open, setOpen] = useState(false)
      const routes = Array.isArray(sub.routes) ? sub.routes : []
      // 开关状态以设置页本地 cfg 为准（切换时先乐观更新）；cfg 里还没有这一项时才退回服务端清单。
      const key = String(sub.configKey || "")
      const hasCfgKey = !!key && props.cfg && Object.prototype.hasOwnProperty.call(props.cfg, key)
      const enabled = hasCfgKey ? props.cfg[key] !== false : sub.enabled !== false
      return h("div", { style: { ...box, display: "flex", flexDirection: "column", gap: "6px" } },
        h("div", { style: row },
          h("span", { style: { width: "8px", height: "8px", borderRadius: "999px", flex: "0 0 auto", background: subTone(sub, props) } }),
          h("span", { style: strong }, sub.label || sub.id || "附属小插件"),
          h("span", { style: { ...mono, color: "var(--mp-muted, var(--dsw-alias-label-tertiary))" } }, sub.id || ""),
          h("span", { style: { ...hint, marginLeft: "auto" } }, "属于 dsh-modpack-kit › " + (sub.label || sub.id || "")),
          sub.configKey
            ? h(Switch, {
              checked: enabled,
              disabled: props.busy === true,
              label: enabled ? "已启用" : "已关闭",
              title: "关掉只下线这一个附属小插件的接口与界面，打包/安装/进度窗照常",
              onChange: (v) => props.onToggle(v),
            })
            : h("span", { style: hint }, "常开（不单独给开关）")),
        sub.note ? h("div", { style: hint }, sub.note) : null,
        h("div", { style: row },
          h("span", { style: chip }, "apiVersion " + (sub.apiVersion || 1)),
          h("span", { style: chip }, sub.mode === "external" ? "外部实现" : "内置"),
          h("span", { style: chip }, sub.standalone ? "可独立运行" : "随主体运行"),
          h("span", { style: chip }, routes.length + " 条接口"),
          routes.length ? h("button", { type: "button", style: chipBtn, onClick: () => setOpen(!open) }, open ? "收起接口" : "看 " + routes.length + " 条接口") : null,
          sub.id === "dsh-modpack-plugin-tree" ? h("button", { type: "button", style: chipBtn, onClick: props.onOpenTree }, "打开插件树") : null),
        open && routes.length
          ? h("div", { style: { display: "flex", flexDirection: "column", gap: "2px" } },
            routes.map((r) => h("div", { key: r, style: { ...mono, color: "var(--mp-muted, var(--dsw-alias-label-secondary))" } }, String(r))))
          : null)
    }

    function SubpluginList(props) {
      const subs = Array.isArray(props.subs)
        ? props.subs
        : ((props.status && Array.isArray(props.status.subplugins)) ? props.status.subplugins : [])
      if (!subs.length) return h("div", { style: hint }, "当前运行的 DSH 还没加载附属小插件清单（重启一次 DSH 后再看）。")
      const isOn = (sub) => {
        const key = String((sub && sub.configKey) || "")
        if (key && props.cfg && Object.prototype.hasOwnProperty.call(props.cfg, key)) return props.cfg[key] !== false
        return sub.enabled !== false
      }
      const enabled = subs.filter(isOn).length
      // 清单默认折叠：设置页不用一进来就被几张卡片撑长；点标题或「展开」再看每个附属件的归属、接口和开关。
      return h(FoldBox, {
        title: "附属小插件清单",
        defaultOpen: false,
        summary: [
          h(Tag, null, subs.length + " 个 · 启用 " + enabled),
          h("span", { style: hint }, "属于 dsh-modpack-kit"),
        ],
        hint: "展开（" + subs.length + " 个）",
        collapsedNote: "有 " + subs.length + " 个附属小插件（启用 " + enabled + " 个）。点标题或「展开」查看每个的归属、接口与开关。",
      },
      h("div", { style: { display: "flex", flexDirection: "column", gap: "8px" } },
        subs.map((sub) => h(SubpluginCard, {
          key: sub.id, sub, native: props.native === true,
          cfg: props.cfg, busy: props.busy,
          onToggle: (v) => props.onToggle(sub, v), onOpenTree: props.onOpenTree,
        }))))
    }

    // 插件树：根不是「整合包」，而是你自己勾的那些插件——看它们的依赖、被依赖、peers 与兼容判定。
    // 布局照 AE2 的配方树：SVG 分列、滚轮围绕鼠标缩放、按住空白拖动，点节点看详情。
    const TREE_NODE_W = 208
    const TREE_NODE_H = 56
    // 行距必须 > 节点高，否则上下两行会压住；列距必须 > 节点宽，同理。
    // 所有坐标都由「节点高 + 行距」「节点宽 + 列距」这两个累加器推出来（见 treeLayout），
    // 不再为「这次节点多了几个」做特殊偏移，所以数据量再大也不会叠。
    const TREE_ROW = TREE_NODE_H + 30
    const TREE_GAP_X = 56
    // 一列超过 TREE_WRAP 个就折成并排的第二个竖条，避免一条几百像素的竖线。
    const TREE_WRAP = 9
    // 同一语义列折出来的两条竖条靠得更近（236 = 208 + 28），并且第二条整体下移半个行距，
    // 看起来是「穿插着排」。两种偏移都小于一个节点宽/高的一半，横向仍隔 28px、纵向仍隔 56px 以上，不会叠。
    const TREE_WRAP_GAP = 28
    const TREE_WRAP_STAGGER = 30
    const TREE_KIND_COLOR = { plugin: "var(--mp-primary, #4C7DF0)", dep: "var(--mp-warn, #B08900)", peer: "var(--mp-accent, #8B5CF6)", user: "var(--mp-ok, var(--dsw-alias-state-success-primary, #3AA675))", subplugin: "var(--mp-accent, #8B5CF6)", main: "var(--mp-primary, #4C7DF0)", ok: "var(--mp-ok, var(--dsw-alias-state-success-primary, #3AA675))", warn: "var(--mp-warn, #E0771B)", unknown: "var(--mp-muted, var(--dsw-alias-label-tertiary, #8a8f98))" }
    const TREE_KIND_TEXT = { plugin: "插件", dep: "依赖", peer: "版本要求", user: "被谁用", subplugin: "附属小插件" }
    const TREE_VERDICT_TEXT = { ok: "兼容", warn: "可能不兼容", unknown: "看不出来" }

    /**
     * 从勾中的插件往外走，算三件事：谁可见、谁是共享节点、以及每个节点的邻居。
     * 折叠功能已经去掉（调用时 expanded 传 null，等于全可见），保留这个函数是为了
     * 「共享 ×N」与「钉住后只看前后」这两块逻辑有单一出处。
     */
    function treeFolds(nodes, edges, roots, expanded) {
      const list = Array.isArray(nodes) ? nodes : []
      const link = Array.isArray(edges) ? edges : []
      const rootIds = Array.isArray(roots) ? roots.filter((id) => list.some((node) => node.id === id)) : []
      const neighbors = new Map()
      // 「共享 ×N」按「有几个不同的来源要它」算，不是数边——一个插件要 15 个前置，
      // 是它自己有 15 个前置，不是这 15 个都被共享了。
      const sources = new Map()
      for (const edge of link) {
        if (!neighbors.has(edge.from)) neighbors.set(edge.from, [])
        neighbors.get(edge.from).push(edge.to)
        if (!neighbors.has(edge.to)) neighbors.set(edge.to, [])
        neighbors.get(edge.to).push(edge.from)
        if (!sources.has(edge.to)) sources.set(edge.to, new Set())
        sources.get(edge.to).add(edge.from)
      }
      const shareCount = new Map()
      for (const [id, set] of sources) if (set.size > 1) shareCount.set(id, set.size)
      const ring = new Map(rootIds.map((id) => [id, 0]))
      const queue = rootIds.slice()
      while (queue.length) {
        const id = queue.shift()
        for (const next of neighbors.get(id) || []) {
          if (ring.has(next)) continue
          ring.set(next, (ring.get(id) || 0) + 1)
          queue.push(next)
        }
      }
      const visible = new Set(rootIds)
      const expandQueue = rootIds.slice()
      while (expandQueue.length) {
        const id = expandQueue.shift()
        if ((ring.get(id) || 0) >= 1 && (!expanded || expanded[id] !== true)) continue
        for (const next of neighbors.get(id) || []) {
          if (visible.has(next)) continue
          visible.add(next)
          expandQueue.push(next)
        }
      }
      return { visible, ring, shareCount, neighbors, rootIds }
    }

    // 固定某些节点后，只保留「它们 + 全部祖先 + 全部后代」这条线
    // 同一个节点出去的线用同一种颜色：把 id 折成 0~359 的色相，稳定、可复现，不依赖遍历顺序。
    // 两套独立配色（白天 / 夜间）。测试会拿这两套各算一次对比度，
    // 免得再出现「暗底暗字」「白底白字」这类看不清的问题。
    // 这是调色板本身（颜色的唯一来源），不参与「写死颜色」的检查
    // lint-allow-color：两套配色集中在这里定义，界面里一律引用 palette 字段
    function treePalette(night) {
      return night
        ? { ink: "#F2F4F8", inkSoft: "rgba(242,244,248,0.72)", nodeFill: "#1D2126", canvasBg: "#14171B", grid: "rgba(255,255,255,0.08)", panelBg: "#14171B", line: "rgba(255,255,255,0.16)", soft: "rgba(255,255,255,0.06)" } // lint-allow-color
        : { ink: "#1F2329", inkSoft: "rgba(31,35,41,0.68)", nodeFill: "#FFFFFF", canvasBg: "#F7F8FA", grid: "rgba(31,35,41,0.12)", panelBg: "#FFFFFF", line: "rgba(31,35,41,0.14)", soft: "rgba(31,35,41,0.05)" } // lint-allow-color
    }

    function treeHue(text) {
      const value = String(text === undefined || text === null ? "" : text)
      let hash = 0
      for (let i = 0; i < value.length; i += 1) hash = (hash * 31 + value.charCodeAt(i)) % 100003
      return hash % 360
    }

    // 只做哈希不行：两个 id 可能折到相近的色相（比如 355 和 331 都是红的），看起来像同一条线。
    // 所以先把「要它的节点」排序，再用黄金角均匀铺色——同样一组节点，配色每次都一样，但彼此拉得开。
    function treeLinkColors(edges, night) {
      const owners = [...new Set((Array.isArray(edges) ? edges : []).map((edge) => String(edge.from || "")))].filter(Boolean).sort()
      const map = new Map()
      owners.forEach((owner, index) => {
        const hue = Math.round((index * 137.508) % 360)
        map.set(owner, "hsl(" + hue + ", " + (night ? 56 : 58) + "%, " + (night ? 64 : 42) + "%)")
      })
      return map
    }

    function treeRelated(edges, pinned) {
      const link = Array.isArray(edges) ? edges : []
      const picks = Array.isArray(pinned) ? pinned : []
      const byFrom = new Map()
      const byTo = new Map()
      for (const edge of link) {
        if (!byFrom.has(edge.from)) byFrom.set(edge.from, [])
        byFrom.get(edge.from).push(edge.to)
        if (!byTo.has(edge.to)) byTo.set(edge.to, [])
        byTo.get(edge.to).push(edge.from)
      }
      const related = new Set()
      const climb = (start, map) => {
        const stack = (map.get(start) || []).slice()
        while (stack.length) {
          const id = stack.pop()
          if (related.has(id)) continue
          related.add(id)
          for (const next of map.get(id) || []) stack.push(next)
        }
      }
      for (const id of picks) {
        related.add(id)
        climb(id, byTo)
        climb(id, byFrom)
      }
      return related
    }

    // 布局按「关系方向」分列，而不是按离根几步：
    //   第 0 列 = 它自己要的东西（依赖 / 版本要求），第 1 列 = 勾中的插件，第 2 列 = 要它的（插件 / 接口）。
    // 同一列里先按「父节点排到第几行」取平均，再把没算出来的按名字补在末尾，保证勾选变化时顺序不乱跳。
    const TREE_COL_OF_KIND = { dep: 0, peer: 0, plugin: 1, main: 1, user: 2, subplugin: 3 }

    /**
     * 插件树布局：把节点摆成「前置 ← 勾中的 → 被用 → 附属」几列。
     *
     * 只有一条硬约束：**同一列里第 i 个节点的 y = i ×（节点高 + 固定行距），第 k 个横向分组的
     * x = 上一列右边缘 + 固定列距**。所有坐标都从这两个累加器推出来，不再为「这次多了几个」
     * 做特殊处理，所以任何数据量下都不会叠在一起。
     */
    function treeLayout(nodes, edges, roots) {
      const list = Array.isArray(nodes) ? nodes : []
      const link = Array.isArray(edges) ? edges.filter((edge) => list.some((n) => n.id === edge.from) && list.some((n) => n.id === edge.to)) : []
      const rootIds = Array.isArray(roots) && roots.length ? roots : list.filter((node) => node.kind === "plugin" || node.kind === "main").map((node) => node.id)

      // 第 1 步：定语义列。勾中的在中间，左边是它要的，右边是要它的，附属再往右一格。
      const colOf = new Map()
      for (const node of list) {
        if (rootIds.includes(node.id)) { colOf.set(node.id, 1); continue }
        const fallback = TREE_COL_OF_KIND[node.kind]
        colOf.set(node.id, Number.isFinite(fallback) ? fallback : 1)
      }
      const buckets = new Map()
      for (const node of list) {
        const key = Math.max(0, Math.min(3, colOf.get(node.id)))
        if (!buckets.has(key)) buckets.set(key, [])
        buckets.get(key).push(node)
      }

      // 第 2 步：列内排序。用「与它相连的节点当前平均 y」做重心，让线少交叉；
      // 没有邻居的（比如孤立的勾选插件）排到最上面。
      const yDraft = new Map()
      for (const key of [...buckets.keys()].sort((a, b) => a - b)) {
        const items = buckets.get(key)
        const bary = new Map()
        for (const node of items) {
          const around = link.filter((edge) => edge.to === node.id || edge.from === node.id)
            .map((edge) => yDraft.get(edge.to === node.id ? edge.from : edge.to))
            .filter((value) => typeof value === "number")
          bary.set(node.id, around.length ? around.reduce((sum, v) => sum + v, 0) / around.length : -1)
        }
        items.sort((a, b) => {
          const delta = (bary.get(a.id) || 0) - (bary.get(b.id) || 0)
          if (Math.abs(delta) > 0.5) return delta
          return String(a.label || a.id).localeCompare(String(b.label || b.id), "zh")
        })
        items.forEach((node, index) => yDraft.set(node.id, index))
      }

      // 第 3 步：一列太长就折成若干「竖条」，每个竖条最多 TREE_WRAP 个节点。
      // 竖条按语义列从左到右排（前置 → 勾中的 → 被用 → 附属），x 用累加器推，绝不重叠。
      const chunks = []
      for (const key of [...buckets.keys()].sort((a, b) => a - b)) {
        const items = buckets.get(key)
        for (let from = 0; from < items.length; from += TREE_WRAP) {
          chunks.push({ col: key, items: items.slice(from, from + TREE_WRAP) })
        }
      }
      const placed = new Map()
      let x = 24
      // 同一个语义列的折列：间距小、逐条错开半个行距（穿插）；换语义列时才用正常列距。
      let lastCol = null
      let inCol = 0
      for (const chunk of chunks) {
        if (chunk.col !== lastCol) {
          if (lastCol !== null) x += TREE_GAP_X
          lastCol = chunk.col
          inCol = 0
        } else {
          x += TREE_WRAP_GAP
        }
        const offsetY = inCol * TREE_WRAP_STAGGER
        chunk.items.forEach((node, index) => {
          placed.set(node.id, { node, c: chunk.col, x, y: 24 + offsetY + index * TREE_ROW })
        })
        inCol += 1
        x += TREE_NODE_W
      }
      return { placed, roots: rootIds, width: x, height: 24 + Math.max(0, ...chunks.map((chunk) => chunk.items.length)) * TREE_ROW + TREE_WRAP_STAGGER * 2 }
    }

    // 名字用「中间省略」：长名字前面几个字都一样（dsh-plugin-wallpaper-…）时，
    // 砍尾巴会砍成一排相同的盒子，留头留尾才分得清是哪个。
    /**
     * 名字太长时中间省略：长名字全是同一前缀时（dsh-plugin-wallpaper-engine-*），
     * 只砍尾巴会得到一排「dsh-plugin-wallpa…」，分不出谁是谁。
     */
    function treeEllipsis(text, max) {
      const value = String(text === undefined || text === null ? "" : text)
      const chars = Array.from(value)
      if (chars.length <= max) return value
      const keep = Math.max(2, max - 1)
      const head = Math.ceil(keep / 2)
      const tail = Math.floor(keep / 2)
      return chars.slice(0, head).join("") + "…" + chars.slice(chars.length - tail).join("")
    }

    function treeCut(text, max) {
      const value = String(text === undefined || text === null ? "" : text)
      const chars = Array.from(value)
      return chars.length > max ? chars.slice(0, max - 1).join("") + "…" : value
    }

    // 勾选哪些插件要看哪棵树：勾选结果留在 managerUi 里，关掉浮层再打开还在
    const treeUi = { value: { picked: [], query: "", pinned: [], onlyIssues: false, linesOnTop: false } }

    function PluginTreeOverlay(
      // 夜间模式把整块浮层换成深色那套：这里的 H / chipN / chipOnN 是「本地覆盖」，
      // 不改进全局的 hint / chipBtn（别处还在用白底那套）。
      props) {
      const initial = treeUi.value || { picked: [], query: "", view: "plugin" }
      const [picked, setPicked] = useState(Array.isArray(initial.picked) ? initial.picked : [])
      const [pickQuery, setPickQuery] = useState(initial.query || "")
      const [candidates, setCandidates] = useState(null)
      const [data, setData] = useState(null)
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState("")
      const [view, setView] = useState({ x: 150, y: 320, k: 1 })
      const [active, setActive] = useState("")
      const [showUsers, setShowUsers] = useState(true) // 默认就把「谁把它当前置」摆出来：主人明确要能看见后置关系
      const [pinned, setPinned] = useState(Array.isArray(initial.pinned) ? initial.pinned : [])
      const [onlyIssues, setOnlyIssues] = useState(initial.onlyIssues === true)
      const [linesOnTop, setLinesOnTop] = useState(initial.linesOnTop === true)
      // 夜间开关交给主人：两套配色都按对比度 ≥ 7 校过（见 test/run.mjs 的 treePalette 用例），
      // 默认开夜间，白天模式也别再出现「看不清」。
      const [night, setNight] = useState(initial.night !== false)
      const [query, setQuery] = useState("")
      const holder = useRef(null)
      const drag = useRef(null)

      useEffect(() => { treeUi.value = { picked, query: pickQuery, pinned, onlyIssues, linesOnTop, night } }, [picked, pickQuery, pinned, onlyIssues, linesOnTop, night])

      // 先拿候选：已装的 + 市场里支持的（都是只读声明，不联网）
      useEffect(() => {
        let alive = true
        ;(async () => {
          try {
            const next = await api("/tree/plugins")
            if (!alive) return
            setCandidates(next)
            if (!picked.length) {
              const self = (next.items || []).find((item) => item.self) || (next.items || [])[0]
              if (self) setPicked([self.name])
            }
          } catch (e) {
            if (alive) setError(String((e && e.message) || e))
          }
        })()
        return () => { alive = false }
      }, [])

      const load = useCallback(async (names) => {
        if (!names || !names.length) { setData(null); return }
        setBusy(true); setError("")
        try {
          const path = "/tree/plugin?names=" + encodeURIComponent(names.join(","))
          const next = await api(path)
          setData(next)
          setActive("")
        } catch (e) {
          setError(e && e.message ? e.message : String(e))
        } finally {
          setBusy(false)
        }
      }, [])

      useEffect(() => { load(picked) }, [picked, load])

      // wheel 要 preventDefault 才能拦住页面滚动，React 的 onWheel 是 passive，只能自己挂
      useEffect(() => {
        const node = holder.current
        if (!node) return undefined
        const onWheel = (event) => {
          event.preventDefault()
          const rect = node.getBoundingClientRect()
          setView((prev) => {
            const factor = Math.exp(-event.deltaY * 0.0015)
            const k = Math.min(2.5, Math.max(0.35, prev.k * factor))
            const px = event.clientX - rect.left
            const py = event.clientY - rect.top
            const ratio = k / prev.k
            return { k, x: px - (px - prev.x) * ratio, y: py - (py - prev.y) * ratio }
          })
        }
        node.addEventListener("wheel", onWheel, { passive: false })
        return () => node.removeEventListener("wheel", onWheel)
      }, [])

      const zoom = (factor) => setView((prev) => {
        const k = Math.min(2.5, Math.max(0.35, prev.k * factor))
        const ratio = k / prev.k
        const px = 460
        const py = 300
        return { k, x: px - (px - prev.x) * ratio, y: py - (py - prev.y) * ratio }
      })

      const onPointerDown = (event) => {
        if (event.button !== 0) return
        drag.current = { sx: event.clientX, sy: event.clientY, vx: view.x, vy: view.y, moved: false }
        if (event.target && event.target.setPointerCapture) { try { event.target.setPointerCapture(event.pointerId) } catch (e) { /* 捕获失败不影响拖动 */ } }
      }
      const onPointerMove = (event) => {
        const state = drag.current
        if (!state) return
        const dx = event.clientX - state.sx
        const dy = event.clientY - state.sy
        if (Math.abs(dx) + Math.abs(dy) > 3) state.moved = true
        setView((prev) => ({ ...prev, x: state.vx + dx, y: state.vy + dy }))
      }
      const onPointerUp = () => { drag.current = null }

      // 勾选上限：超过这个数量树就没法看了，所以写死在这里并在界面上明确标出来
      const PICK_LIMIT = 12
      const pickFull = picked.length >= PICK_LIMIT
      const togglePick = (name) => {
        setPicked((prev) => {
          if (prev.includes(name)) return prev.filter((item) => item !== name)
          if (prev.length >= PICK_LIMIT) return prev
          return prev.concat([name])
        })
      }

      // 相关性视图只留「插件 / 依赖 / 版本要求 / 被谁用」；接口那 13 个节点默认收起来，
      // 否则一屏全是 /api/…，真正想知道的前置条件被挤到看不见。
      const rawNodes = (data && Array.isArray(data.nodes)) ? data.nodes : []
      const rawEdges = (data && Array.isArray(data.edges)) ? data.edges : []
      const hideUsers = !showUsers && !query.trim()
      const nodes = rawNodes.filter((node) => {
        if (hideUsers && node.kind === "user") return false
        return true
      })
      const kept = new Set(nodes.map((node) => node.id))
      const edges = rawEdges.filter((edge) => kept.has(edge.from) && kept.has(edge.to))
      const rootIds = (data && Array.isArray(data.roots)) ? data.roots : []
      // 不做「一层一层展开」了：主人判定那套按钮没用，全部节点一次性铺开
      const folds = treeFolds(nodes, edges, rootIds, null)
      const visible = folds.visible
      const ring = folds.ring
      const shareCount = folds.shareCount
      const shownNodes = ring.size ? nodes.filter((node) => visible.has(node.id)) : nodes
      const shownIds = new Set(shownNodes.map((node) => node.id))
      const shownEdges = edges.filter((edge) => shownIds.has(edge.from) && shownIds.has(edge.to))
      const related = treeRelated(edges, pinned)
      const linkColors = treeLinkColors(edges, night)
      // 夜间模式只影响这棵树自己的画布，不碰别处：底色、节点底、字色、网格、连线各自一套
      const palette = treePalette(night)
      const ink = palette.ink
      const inkSoft = palette.inkSoft
      const nodeFill = palette.nodeFill
      const gridColor = palette.grid
      const canvasBg = palette.canvasBg
      const layout = treeLayout(shownNodes, shownEdges, rootIds)

      // 一屏装下整棵树：算外框再按画布大小缩放平移。之前默认 { x: 150, y: 320, k: 1 }，
      // 树一大就只看到右半边，左边的线全被画布边缘切掉，看着像「缺线」。
      const fitView = () => {
        const node = holder.current
        const points = [...layout.placed.values()]
        if (!node || !points.length) return
        const w = node.clientWidth || 900
        const h = node.clientHeight || 600
        const minX = Math.min(...points.map((point) => point.x))
        const maxX = Math.max(...points.map((point) => point.x + TREE_NODE_W))
        const minY = Math.min(...points.map((point) => point.y))
        const maxY = Math.max(...points.map((point) => point.y + TREE_NODE_H))
        const pad = 48
        const k = Math.min(1, Math.max(0.35, Math.min((w - pad * 2) / Math.max(1, maxX - minX), (h - pad * 2) / Math.max(1, maxY - minY))))
        setView({ k, x: (w - (maxX - minX) * k) / 2 - minX * k, y: (h - (maxY - minY) * k) / 2 - minY * k })
      }
      // 数据或勾选一变就重新装一次；不放进 setView 里比较，避免和拖动打架
      useEffect(() => { fitView() }, [picked.join(","), shownNodes.length])

      const needle = query.trim().toLowerCase()
      const hit = (node) => !needle || String(node.label || "").toLowerCase().indexOf(needle) >= 0 || String(node.id || "").toLowerCase().indexOf(needle) >= 0
      const activeNode = active ? (layout.placed.get(active) || {}).node : null
      const counts = (data && data.counts) || {}
      const all = (candidates && Array.isArray(candidates.items)) ? candidates.items : []
      const keyword = pickQuery.trim().toLowerCase()
      const listHit = (item) => !keyword || (item.name + " " + (item.title || "") + " " + (item.category || "")).toLowerCase().includes(keyword)

      const pickRow = (item) => {
        const on = picked.includes(item.name)
        const blocked = !on && pickFull
        return h("label", {
          key: "pick-" + item.name,
          title: blocked ? "已到上限 " + PICK_LIMIT + " 个，先取消一个再勾" : undefined,
          style: { display: "flex", gap: "6px", alignItems: "flex-start", padding: "4px 2px", cursor: blocked ? "not-allowed" : "pointer", opacity: blocked ? 0.45 : 1, borderRadius: "6px", background: on ? "rgba(76,125,240,0.10)" : "transparent" },
        },
        h("input", { type: "checkbox", checked: on, disabled: blocked, onChange: () => togglePick(item.name), style: { marginTop: "2px" } }),
        h("span", { style: { flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: "1px" } },
          h("span", { style: { fontSize: "12.5px", wordBreak: "break-all" } }, item.title || item.name),
          h("span", { style: { ...H, fontSize: "11px" } },
            (item.self ? "本插件 · " : item.installed ? "已装 · " : "市场 · ") + (item.version || "?") + (item.category ? " · " + item.category : ""),
            item.installed && item.requires
              ? h("span", { style: { marginLeft: "6px", color: item.missing ? "var(--mp-warn, #E0771B)" : "var(--mp-ok, #2bb673)" } },
                "前置 " + item.requires + (item.missing ? " · 缺 " + item.missing : " · 齐"))
              : null,
            blocked ? h("span", { style: { marginLeft: "6px", color: "var(--mp-muted, #8a8f98)" } }, "已满") : null)))
      }

      // 边的层级可以切到节点上面：同一个列表画两遍，靠 display 互斥，避免重排 SVG 子节点
      const edgeNode = (edge, index) => {
        const a = layout.placed.get(edge.from)
        const b = layout.placed.get(edge.to)
        if (!a || !b) return null
        // 一律「左边节点的右边 → 右边节点的左边」：依赖在左、勾中的在右时不绕到背后
        const left = a.x <= b.x ? a : b
        const right = a.x <= b.x ? b : a
        const x1 = left.x + TREE_NODE_W
        const y1 = left.y + TREE_NODE_H / 2
        const x2 = right.x
        const y2 = right.y + TREE_NODE_H / 2
        const mid = (x1 + x2) / 2
        const bad = edge.label === "不满足"
        // 钉住节点时，只有「两头都在相关集合里」的线才是亮的，其余连同线一起虚化
        const linkOn = !pinned.length || (related.has(edge.from) && related.has(edge.to))
        const linkColor = linkColors.get(String(edge.from)) || "rgba(128,128,128,0.55)" // from = 要求方，它的前置线同一色
        return h("path", {
          key: "e" + index,
          d: "M" + x1 + "," + y1 + " C" + mid + "," + y1 + " " + mid + "," + y2 + " " + x2 + "," + y2,
          fill: "none",
          stroke: bad ? "var(--mp-warn, #E0771B)" : linkColor,
          strokeWidth: bad ? 2 : 1.4,
          strokeDasharray: edge.kind === "requires" || edge.kind === "uses" ? "5 4" : undefined,
          strokeOpacity: linkOn ? 1 : 0.2, // 不相关的线压到 20%，跟不相关的节点一个力度（不是藏起来）
        })
                    
      }
      const nodeNode = (node) => {
        const spot = layout.placed.get(node.id)
        if (!spot) return null
        const color = TREE_KIND_COLOR[node.kind] || "var(--mp-muted, var(--dsw-alias-label-tertiary, #8a8f98))"
        const isPinned = pinned.includes(node.id)
        const keep = !pinned.length || related.has(node.id)
        const issueDim = onlyIssues && node.compat === "ok" ? 0.3 : 1
        const dim = (hit(node) ? 1 : 0.25) * (keep ? 1 : 0.2) * issueDim
        const chosen = active === node.id
        return h("g", {
          key: node.id,
          transform: "translate(" + spot.x + "," + spot.y + ")",
          style: { cursor: "pointer", opacity: dim },
          onPointerDown: (event) => event.stopPropagation(),
          onClick: () => setActive(chosen ? "" : node.id),
        },
        h("rect", { width: TREE_NODE_W, height: TREE_NODE_H, rx: 9, fill: nodeFill, stroke: chosen ? color : color, strokeWidth: chosen ? 2.6 : 1.4 }),
        // 版本要求对不上：一条红斜线压过整块 + 悬停说明原因（不再单独开兼容性视图）
        node.compat === "warn"
          ? h("g", { style: { pointerEvents: "none" } },
            h("line", { x1: 6, y1: TREE_NODE_H - 6, x2: TREE_NODE_W - 6, y2: 6, stroke: "var(--mp-danger, #E2554F)", strokeWidth: 2.4, strokeLinecap: "round" }),
            h("title", null, "版本要求对不上：" + (node.sub || node.label)))
          : null,
        h("rect", { width: 4, height: TREE_NODE_H, rx: 2, fill: color }),
        h("text", { x: 12, y: 21, fontSize: 12.5, fontWeight: 600, fill: ink }, treeEllipsis(node.label, 24)),
        h("text", { x: 12, y: 38, fontSize: 10, fill: inkSoft }, treeEllipsis(node.sub || TREE_KIND_TEXT[node.kind] || node.kind, 28)),
        h("text", { x: 12, y: 50, fontSize: 9, fill: color },
          treeEllipsis((TREE_KIND_TEXT[node.kind] || node.kind)
            + ((shareCount.get(node.id) || 0) > 1 ? " · 共享 ×" + shareCount.get(node.id) : ""), 26)),
        h("g", {
          style: { cursor: "pointer" },
          onPointerDown: (event) => event.stopPropagation(),
          onClick: (event) => {
            event.stopPropagation()
            setPinned((prev) => (prev.includes(node.id) ? prev.filter((item) => item !== node.id) : prev.concat([node.id])))
          },
        },
          h("circle", {
            cx: TREE_NODE_W - 13,
            cy: TREE_NODE_H - 13,
            r: 7,
            fill: isPinned ? "var(--mp-primary, #4C7DF0)" : "transparent",
            stroke: isPinned ? "var(--mp-primary, #4C7DF0)" : "rgba(128,128,128,0.55)",
            strokeWidth: 1.2,
          }),
          h("title", {}, isPinned ? "取消固定" : "固定它：只高亮这条线的前后关系"),
          isPinned ? h("circle", { cx: TREE_NODE_W - 13, cy: TREE_NODE_H - 13, r: 2.6, fill: "var(--mp-on-primary, #fff)" }) : null),
        node.compat && node.compat !== "ok"
          ? h("circle", { cx: TREE_NODE_W - 12, cy: 12, r: 4.5, fill: TREE_KIND_COLOR[node.compat] || "var(--mp-muted, var(--dsw-alias-label-tertiary, #8a8f98))" })
          : null)
                    
      }

      const H = night ? { ...hint, color: inkSoft } : hint // lint-allow-color
      const chipN = night ? { ...chipBtn, color: ink, borderColor: "rgba(255,255,255,0.26)" } : chipBtn // lint-allow-color
      const chipOnN = night ? { ...chipOn, color: ink, borderColor: "rgba(255,255,255,0.4)", background: "rgba(255,255,255,0.1)" } : chipOn // lint-allow-color
      return h("div", { style: { position: "fixed", inset: 0, zIndex: 9999, background: "rgba(8, 10, 16, 0.55)", display: "flex", alignItems: "center", justifyContent: "center", padding: "24px" } },
        h("div", { style: { position: "relative", width: "min(1320px, 97vw)", height: "min(800px, 93vh)", background: night ? "#14171B" : "#FFFFFF", color: ink, borderRadius: "12px", border: "0.5px solid " + (night ? "rgba(255,255,255,0.14)" : "rgba(31,35,41,0.14)"), display: "flex", flexDirection: "column", overflow: "hidden" } }, // lint-allow-color
          h("div", { style: { display: "flex", alignItems: "center", gap: "10px", padding: "12px 14px", borderBottom: "0.5px solid " + palette.line, flexWrap: "wrap" } },
            h("span", { style: { fontSize: "14px", fontWeight: 600 } }, "插件树"),
            h("span", { style: H }, "勾插件看它的相关性 · 点节点看详情 · 滚轮缩放 · 按住空白拖动"),
            h("span", { style: { ...H, fontSize: "11px" } }, "左列=它要的、中间=勾中的、右列=要它的；蓝=插件、黄=依赖、紫=版本要求、绿=被谁用；线按「要求方」上色（同一节点的前置线同色）；版本要求对不上的节点画红斜线并写明原因，看不出来的画灰点；右下角小圆钉住它只看这条线"),
            h("button", { type: "button", style: showUsers ? chipOn : chipBtn, title: "显示「哪些插件把它当前置条件」（后置关系）", onClick: () => setShowUsers(!showUsers) }, showUsers ? "显示后置 ✓" : "显示后置"),
            h("button", { type: "button", style: onlyIssues ? chipOn : chipBtn, title: "把完全兼容的节点压淡，只留下要注意的", onClick: () => setOnlyIssues(!onlyIssues) }, onlyIssues ? "只看有问题 ✓" : "只看有问题"),
            pinned.length ? h("button", { type: "button", style: chipN, onClick: () => setPinned([]) }, "清空固定 (" + pinned.length + ")") : null,
            h("input", { style: { ...input, width: "170px", marginLeft: "auto", color: ink, background: "transparent", borderColor: palette.line }, placeholder: "搜节点名或 id", value: query, onChange: (e) => setQuery(e.target.value) }),
            h("button", { type: "button", style: chipN, onClick: fitView }, "居中"),
            h("button", { type: "button", style: chipN, onClick: () => zoom(1.2) }, "放大"),
            h("button", { type: "button", style: chipN, onClick: () => zoom(0.8) }, "缩小"),
            h("button", { type: "button", style: chipN, disabled: busy, onClick: () => load(picked) }, busy ? "刷新中…" : "刷新"),
            h("button", { type: "button", style: linesOnTop ? chipOn : chipBtn, title: "连线压在节点上面更清楚，压在下面不挡字", onClick: () => setLinesOnTop(!linesOnTop) }, linesOnTop ? "连线在上" : "连线在下"),
            h("button", { type: "button", style: night ? chipOnN : chipN, title: "深色画布上连线更清楚；浅色适合截图，两套文字对比度都过 7:1", onClick: () => setNight(!night) }, night ? "夜间模式：开" : "夜间模式：关"),
            h("button", { type: "button", style: { ...chipN, borderColor: palette.line, color: ink, fontWeight: 600 }, onClick: props.onClose }, "关闭")),
          h("div", { style: { flex: 1, display: "flex", minHeight: 0 } },
            h("div", { style: { width: "272px", flexShrink: 0, borderRight: "0.5px solid " + palette.line, display: "flex", flexDirection: "column", gap: "6px", padding: "10px" } },
              h("div", { style: { display: "flex", alignItems: "center", gap: "6px" } },
                h("span", { style: { ...strong, color: ink } }, "要看的插件"),
                h("span", { style: { ...H, color: pickFull ? "var(--mp-warn, #E0771B)" : inkSoft } }, "已勾 " + picked.length + " / 上限 " + PICK_LIMIT + (pickFull ? "（已满）" : "")),
                candidates ? h("span", { style: H }, "共 " + all.length) : null),
              h("input", { type: "search", style: { ...input, width: "100%" }, placeholder: "搜插件名 / 分类", value: pickQuery, onChange: (e) => setPickQuery(e.target.value || "") }),
              h("div", { style: { display: "flex", gap: "4px", flexWrap: "wrap" } },
                h("button", { type: "button", style: chipN, onClick: () => setPicked(all.filter((item) => item.installed).slice(0, PICK_LIMIT).map((item) => item.name)) }, "勾已装（上限 " + PICK_LIMIT + "）"),
                h("button", { type: "button", style: chipN, onClick: () => setPicked([]) }, "清空")),
              h("div", { style: { flex: 1, minHeight: 0, overflowY: "auto", display: "flex", flexDirection: "column", gap: "1px" } },
                !candidates
                  ? h("div", { style: H }, "读取候选…")
                  : all.filter(listHit).slice(0, 300).map(pickRow)),
              h("div", { style: { ...H, fontSize: "11px" } }, "列表 = 本机已装的插件 + 插件市场目录里支持的插件（没装的只有声明可看，兼容判定会标「看不出来」）。")),
            h("div", {
              ref: holder,
              style: { flex: 1, minWidth: 0, cursor: "grab", touchAction: "none", background: canvasBg, backgroundImage: "radial-gradient(circle, " + gridColor + " 1px, transparent 1px)", backgroundSize: "22px 22px" },
              onPointerDown,
              onPointerMove,
              onPointerUp,
              onPointerLeave: onPointerUp,
            },
            error
              ? h("div", { style: { padding: "16px", color: "var(--mp-danger, #ff6b6b)", ...mono } }, error)
              : !picked.length
                ? h("div", { style: { padding: "18px", ...hint } }, "左边勾一个插件，这里就会出现它跟别人的关系。")
                : h("svg", { style: { width: "100%", height: "100%", display: "block" } },
                  h("g", { transform: "translate(" + view.x + "," + view.y + ") scale(" + view.k + ")" },
                    h("g", { key: "edges-under", style: { display: linesOnTop ? "none" : "inline" } }, edges.map(edgeNode)),
                    nodes.map(nodeNode),
                    h("g", { key: "edges-over", style: { display: linesOnTop ? "inline" : "none" } }, edges.map(edgeNode)))),),
            activeNode
              ? h("div", { style: { width: "268px", borderLeft: "0.5px solid " + palette.line, padding: "12px", display: "flex", flexDirection: "column", gap: "6px", overflowY: "auto" } },
                h("div", { style: { display: "flex", alignItems: "flex-start", gap: "6px" } },
                  h("div", { style: { ...strong, color: ink, fontSize: "13.5px", flex: 1, wordBreak: "break-all" } }, activeNode.label || activeNode.id),
                  h("button", {
                    type: "button",
                    title: "关掉这块详情",
                    "aria-label": "关掉详情",
                    style: { ...chipN, padding: "0 7px", lineHeight: "20px", fontSize: "14px", color: ink, borderColor: palette.line },
                    onClick: (event) => { event.stopPropagation(); setActive(null) },
                  }, "✕")),
                h("div", { style: { ...mono, color: inkSoft, wordBreak: "break-all" } }, activeNode.id || ""),
                h("div", { style: row },
                  h("span", { style: chip }, TREE_KIND_TEXT[activeNode.kind] || activeNode.kind || "节点"),
                  activeNode.compat ? h("span", { style: { ...chip, borderColor: TREE_KIND_COLOR[activeNode.compat] || "var(--mp-muted, var(--dsw-alias-label-tertiary, #8a8f98))", color: TREE_KIND_COLOR[activeNode.compat] || "var(--mp-muted, var(--dsw-alias-label-tertiary, #8a8f98))" } }, TREE_VERDICT_TEXT[activeNode.compat] || activeNode.compat) : null,
                  activeNode.version ? h("span", { style: chip }, String(activeNode.version)) : null),
                // 右侧按「谁要什么 → 本机有没有 → 从哪条线过来」排：
                // 前五行是读一条关系必须看到的，后面（简介 / 目录 / 判定…）算补充，压淡。
                (() => {
                  const detail = activeNode.detail || {}
                  const keyOrder = ["版本要求", "要求方", "已装版本", "树来源", "是否安装"]
                  const keyRows = keyOrder.filter((key) => detail[key] !== undefined).map((key) => {
                    const value = String(detail[key])
                    const okColor = night ? "#5FD08B" : "var(--mp-ok, var(--dsw-alias-state-success-primary, #2bb673))" // lint-allow-color
                    const keyColor = night ? "#8FB6FF" : "var(--mp-primary, #4C7DF0)" // lint-allow-color
                    const color = key === "是否安装" ? (value === "是" ? okColor : inkSoft) : key === "版本要求" && value !== "无来源" ? keyColor : key === "已装版本" ? ink : undefined
                    return h("div", { key: "k-" + key, style: { display: "flex", gap: "8px", alignItems: "baseline", lineHeight: "18px" } },
                      h("span", { style: { ...H, color: inkSoft, minWidth: "58px", flexShrink: 0 } }, key),
                      h("span", { style: { fontSize: "12px", fontWeight: key === "是否安装" || key === "已装版本" ? 600 : 500, color: color || ink, wordBreak: "break-all" } }, value))
                  })
                  const others = Object.entries(detail).filter(([key, value]) => !keyOrder.includes(key) && value !== "" && value !== null && value !== undefined)
                  return [
                    keyRows.length ? h("div", { key: "keyrows", style: { display: "flex", flexDirection: "column", gap: "3px", padding: "8px 9px", borderRadius: "8px", border: "0.5px solid " + palette.line, background: palette.soft } }, keyRows) : null,
                    others.length
                      ? h("div", { key: "others", style: { display: "flex", flexDirection: "column", gap: "3px" } },
                        others.map(([key, value]) => h("div", { key: "d-" + key, style: { display: "flex", gap: "6px", alignItems: "baseline" } },
                          h("span", { style: { ...H, minWidth: "58px", flexShrink: 0 } }, key),
                          h("span", { style: { fontSize: "11.5px", color: inkSoft, wordBreak: "break-all" } }, String(value)))))
                      : null,
                  ]
                })(),
                h("div", { style: { ...H, borderTop: "0.5px solid " + palette.line, paddingTop: "6px" } },
                  "连出去 " + edges.filter((edge) => edge.from === activeNode.id).length + " 条 · 连进来 " + edges.filter((edge) => edge.to === activeNode.id).length + " 条"))
              : null),
          h("div", { style: { display: "flex", alignItems: "center", gap: "12px", padding: "8px 14px", borderTop: "0.5px solid " + palette.line, flexWrap: "wrap" } },
            h("span", { style: H }, "插件 " + Number(counts.plugins || picked.length) + " · 节点 " + nodes.length + " · 边 " + edges.length),
            h("span", { style: H }, "缩放 " + Math.round(view.k * 100) + "%"),
            ["plugin", "dep", "peer", "user", "subplugin"].map((key) => h("span", { key: "lg-" + key, style: { ...H, display: "inline-flex", alignItems: "center", gap: "5px" } },
              h("span", { style: { width: "9px", height: "9px", borderRadius: "3px", background: TREE_KIND_COLOR[key], display: "inline-block" } }),
              TREE_KIND_TEXT[key])),
            Number(counts.warn || 0) > 0 ? h("span", { style: { ...H, color: "var(--mp-danger, #E2554F)" } }, "红斜线 " + counts.warn + " 个：版本要求对不上（点节点看原因）") : null,
            h("span", { style: { ...H, marginLeft: "auto" } }, "来源：插件的 package.json 声明（依赖、peerDependencies、engines 与 dsh 清单）"))))
    }

    // —— 社区资源 ——
    // 「从市场下载」到「安装页」之间只有一次交接：市场负责下载、校验、把 token 递过去，
    // 识别 / 扫描 / 兼容 / 许可证 / 安装这些仍然由安装页那条老路做，不另起一套。
    const installRequest = { value: null, subs: new Set() }
    const requestInstall = (payload) => {
      installRequest.value = payload || null
      for (const fn of [...installRequest.subs]) {
        try { fn(installRequest.value) } catch (e) { }
      }
    }
    const subscribeInstallRequest = (fn) => {
      installRequest.subs.add(fn)
      if (installRequest.value) {
        try { fn(installRequest.value) } catch (e) { }
      }
      return () => { installRequest.subs.delete(fn) }
    }

    const MARKET_SORTS = [["new", "最新"], ["downloads", "下载量"], ["size", "体积"], ["name", "名称"]]
    const MARKET_RULES = [
      "两条提交方式，内容一样：插件里一键上传（不用命令行），或者自己 fork 提 PR。",
      "只收两种包：轻量包（lite，只记版本、十几 KB，装的人联网按版本取）与混合包（hybrid，部分插件连本体一起带走，常见几十 MB）。完整包（full）不收，请自己放发布页。",
      "清单里的 customization 是必填项：轻量包写 none（词条「无修改」），混合包写 custom（词条「有自定义」）。填的和包里的 format 对不上，构建会挡下。",
      "方式一·第 1 步：社区资源 → 整合包 → 上传我的整合包，填一次自己的 GitHub token（classic 勾 repo；fine-grained 给 contents 与 pull requests 读写）。凭据只在内存里，离开上传页或上传结束就清掉，下次重填。",
      "方式一·第 2 步：选包（选择文件… 或 浏览文件夹…）；可以顺手改名称 / 作者 / 简介 / 主页——改了会写回包内清单并重算 sha256。",
      "方式一·第 3 步：封面可选。选图后在框里拖动、缩放，挑出要的那块；输出 256×256 或 512×512，只上传框里那一块（PNG，300 KB 以内），存成 covers/<id>.png。",
      "方式一·第 4 步：选放哪——放进目录仓库（插件算 sha256、写条目、fork 本仓库、开 PR，一次带包 + 条目 + 可选封面）；或者放进我的 Release（包传到你自己的 Release 资产，条目写 host: release、repo、tag，目录读资产的 download_count，列表能显示真实下载量）。",
      "方式一·第 5 步：提交是后台任务，进度在左下角悬浮窗；完成给「打开 PR #N」，出错给「我已知晓」。合并后每天一轮或手动 Run workflow。",
      "方式二·手动：打包页出包 → 算 sha256（Windows：certutil -hashfile 名字.dshpack SHA256；macOS/Linux：shasum -a 256）与字节数（≤ 64 MB）→ fork 本仓库、切分支 → 把包放 packs/、写 data/packs/<id>.json、封面放 covers/ → 本地 node scripts/build.mjs → 提 PR；合并后每天 03:17 UTC 自动重建，也可以在 Actions 里 Run workflow 立刻扫一轮。",
      "条目只写定位：id、category、customization、file、sha256、size、createdAt、updatedAt、homepage，可选 cover、repo、host、tag。条目里不要写介绍、名称、作者、插件清单——目录直接显示包内 dsh-modpack.json（打包那一刻填的内容），写了两边会不一致，构建会挡下。",
      "封面可选：png/jpg，≤ 300 KB，建议正方形；没有封面时列表显示分类色块 + 名字前两字。",
      "分类按使用场景：工作办公、性能优化、界面美化、实用功能、开发调试、娱乐休闲、学习资料、水槽（插件横跨三类以上会自动归这里）、其它。",
      "下载量指的是这个 .dshpack 安装文件本身被下载的次数，不是包里插件的 npm 下载量。放 Git 仓库没有逐文件计数，显示「下载量未统计」；想要真实计数就放 Release 并写 host/tag。",
      "收录门槛：存放包文件的仓库（默认本目录仓库，写了 repo 就查那个）必须建满 24 小时，跟插件市场同一条，挡当天开号刷包。",
      "混合包请在包里写清楚哪些插件带本体（离线能装）、哪些只记版本（要联网），装的人才不会拔了网才发现缺东西。",
      "只提交你自己打的包，或者你有权再分发的插件组合；作者没写许可证的组合请先问作者。",
    ]


    // 附属件（apiVersion 1）：接口全在 /market 与 /upload 下，关掉就整层下线，主体不受影响
    // 两层：外层管左侧「插件 / 整合包」两个大类，里层各自是独立的浏览面板。
    // 整合包这层就是原来的整包浏览（列表 / 详情 / 上传规则）。
    // ===== [区块] 社区资源小插件：MarketPanel =====
    // ===== [区块] 插件管理：本机已装插件的列表 / 启用禁用 / 更新 / 重装 =====
    // 数据是「已装插件 + 插件市场那份状态」：装了市场就与市场同步（停用名单是同一份），
    // 没装市场也能开关（退回配置层的 disabled）。只在下一启动生效，不做热挂载。
    const managerUi = { value: { loaded: false, at: 0, tab: "all", query: "", data: null, collapsed: {} } }
    // 行首图标按插件名缓存：name -> dataUrl（null = 这个包里没有图，别再问第二次）
    const pluginIcons = { value: new Map() }
    const MANAGER_TABS = [
      { id: "all", label: "全部" },
      { id: "enabled", label: "启用" },
      { id: "disabled", label: "禁用" },
      { id: "update", label: "可更新" },
    ]

    function pluginInitial(item) {
      const text = String((item && (item.title || item.name)) || "?").trim()
      const char = text.slice(0, 1).toUpperCase()
      return /[A-Z0-9\u4e00-\u9fff]/u.test(char) ? char : "•"
    }

    // 更新提醒只提醒默认会受理更新的插件：已禁用、按路径安装的不弹提醒；
    // 它们仍留在「可更新」栏里可手动查看，只是不主动打扰。
    function updateReminderTargets(found, items) {
      const list = Array.isArray(found) ? found.filter(Boolean) : []
      const rows = new Map((Array.isArray(items) ? items : []).filter(Boolean).map((it) => [it.name, it]))
      const remind = []
      let silent = 0
      for (const it of list) {
        const row = rows.get(it.name)
        const enabled = row ? row.enabled !== false : it.enabled !== false
        const pathInstalled = row ? Boolean(row.installSpec) : false
        if (enabled && !pathInstalled) remind.push(it)
        else silent += 1
      }
      return { remind, silent, total: list.length }
    }

    function PluginManagerPanel(props) {
      const compact = props && props.compact === true
      const cached = managerUi.value
      // props.initialTab：给测试与深链用（默认回到上次那一栏）
      const [tab, setTab] = useState((props && props.initialTab) || cached.tab || "all")
      // 子包折叠：{ 父插件名: true } 表示这组子包收起不画
      const [subFold, setSubFold] = useState(() => ({ ...(cached.subFold || {}) }) )
      // 按组记录批量开关进度：不同组可以同时进行，不再用一个全局对象互斥
      const [bulk, setBulk] = useState({})
      const [checking, setChecking] = useState(false)
      useEffect(() => {
        // 检查更新只在「启动后自动跑一次」（服务端 8 秒后自己发起）或用户手点时发生。
        // 页面挂载时不再自己发请求——那会和启动那次撞成两个任务，悬浮窗与页面各显示一个进度。
        // 这里只做一件事：如果已经有一个「检查插件更新」在跑，接上它（让悬浮窗显示进度）。
        let alive = true
        fetch(API + "/jobs")
          .then((res) => res.json())
          .then((data) => {
            if (!alive) return
            const running = (data.jobs || []).some((job) => job.kind === "update" && job.status === "running")
            if (running) setWatching(true)
          })
          .catch(() => {})
        return () => { alive = false }
      }, [])
      useEffect(() => { cached.subFold = { ...subFold } }, [subFold])
      // 切页签 / 从 DSH 的插件页或市场改了启停回来后，立刻重读一次，不等 8 秒轮询。
      useEffect(() => { try { load(true) } catch {} }, [tab])
      const [query, setQuery] = useState(cached.query || "")
      // props.snapshot 可以直接塞一份列表进来（测试 / 预渲染用）；平时走 /plugins
      const [data, setData] = useState(cached.data || (props && props.snapshot) || null)
      const [collapsed, setCollapsed] = useState(cached.collapsed || {})
      const [busy, setBusy] = useState("")
      // 按动作/插件名分别记「进行中」：禁用/启用、更新、重装互不排队；
      // 只有同一张卡片上的同一个动作在请求返回前重复点击会被拦住。
      const [pending, setPending] = useState(() => ({}))
      const markPending = (key, on) => setPending((prev) => {
        const next = { ...prev }
        if (on) next[key] = true
        else delete next[key]
        return next
      })
      const [error, setError] = useState("")
      const [msg, setMsg] = useState("")
      // 重装前的那次确认：{ item, mode: "latest"|"current", keepConfig }
      const [ask, setAsk] = useState(null)
      // 一键更新前的那次确认：{ names: [...] }
      const [askBulk, setAskBulk] = useState(null)
      // 点图标看大图：{ name, dataUrl }
      const [zoomIcon, setZoomIcon] = useState(null)
      const [icons, setIcons] = useState(() => new Map(pluginIcons.value))
      // 插件问题详情：{ loading, plugins:[{name,title,version,problems,...}], totals, notes }
      const [depInfo, setDepInfo] = useState(null)
      const [depBusy, setDepBusy] = useState("")
      const [depError, setDepError] = useState("")
      // 分组管理弹窗（与插件市场共用 .dsh-market/state.json 里的 groups/groupOrder）
      const [groupMgr, setGroupMgr] = useState(false)
      const [groupBusy, setGroupBusy] = useState("")
      const [groupErr, setGroupErr] = useState("")
      const [groupNotice, setGroupNotice] = useState("")
      const [newGroup, setNewGroup] = useState("")
      const [renaming, setRenaming] = useState("")
      const [renameText, setRenameText] = useState("")
      const [activeGroup, setActiveGroup] = useState("")
      const [addChoice, setAddChoice] = useState("")

      // 切页签会把面板整个卸载，列表和页签选择留在模块里，回来不用重拉
      useEffect(() => { managerUi.value = { ...managerUi.value, tab, query, data, collapsed } }, [tab, query, data, collapsed])

      const load = async (silent) => {
        if (!silent) setBusy("load")
        try {
          const next = await api("/plugins")
          setData(next)
          managerUi.value = { ...managerUi.value, data: next, at: Date.now(), loaded: true }
          return next
        } catch (e) {
          setError(String((e && e.message) || e))
          return null
        } finally {
          if (!silent) setBusy("")
        }
      }

      // 汇总每个有问题插件自己的问题（健康/兼容问题 + 缺失前置），供详情弹窗按插件展示
      const problemPluginsOf = (info, sourceData) => {
        const map = new Map()
        const itemByName = new Map()
        for (const item of (sourceData && Array.isArray(sourceData.items) ? sourceData.items : [])) itemByName.set(item.name, item)
        for (const item of itemByName.values()) {
          if (item.isDirect === false || item.enabled === false) continue
          const issues = (Array.isArray(item.issues) ? item.issues : []).filter(Boolean).map((issue) => ({
            kind: "health",
            code: issue.code || "",
            label: issue.label || issue.code || "插件问题",
            text: issue.message || "",
            severity: issue.severity || "error",
          }))
          if (issues.length > 0) map.set(item.name, { name: item.name, title: item.title || item.name, version: item.version || "", enabled: true, issues })
        }
        for (const plugin of (info && Array.isArray(info.plugins) ? info.plugins : [])) {
          const item = itemByName.get(plugin.name)
          if (item && item.enabled === false) continue
          const depIssues = (plugin.problems || []).map((problem) => {
            const isMismatch = problem.status === "version-mismatch"
            return {
              kind: "dep",
              code: isMismatch ? "peer-conflict" : "peer-missing",
              label: isMismatch ? "版本不足" : "缺少依赖",
              text: problem.peer + " 需要 " + (problem.range || "任意版本")
                + (isMismatch ? "（本机 " + (problem.installedVersion || "?") + "）" : "（本机未安装）"),
              severity: isMismatch ? "warn" : "error",
            }
          })
          if (depIssues.length === 0) continue
          const row = map.get(plugin.name) || {
            name: plugin.name,
            title: plugin.title || (item && item.title) || plugin.name,
            version: plugin.version || (item && item.version) || "",
            enabled: item ? item.enabled !== false : true,
            issues: [],
          }
          row.issues = [...depIssues, ...row.issues.filter((issue) => !(issue.kind === "health" && String(issue.code || "").startsWith("peer-")))]
          map.set(plugin.name, row)
        }
        return Array.from(map.values()).filter((plugin) => plugin.enabled !== false && plugin.issues.length > 0)
      }
      // 打开「查看详情」：按有问题插件展示该插件自己的问题
      const openDeps = async () => {
        setDepError("")
        setDepBusy("load")
        setDepInfo({ loading: true, plugins: [] })
        try {
          const res = await api("/plugins/dependencies", { plugins: [] })
          setDepInfo(res)
        } catch (e) {
          setDepInfo(null)
          setDepError(String((e && e.message) || e))
        } finally {
          setDepBusy("")
        }
      }
      // 立即禁用指定问题插件；closeAfter=true 时全部成功后关闭弹窗
      const disableProblemPlugins = async (names, closeAfter) => {
        const list = Array.from(new Set((names || []).filter(Boolean)))
        if (list.length === 0) return
        setDepBusy("disable")
        setDepError("")
        const failed = []
        for (const name of list) {
          try {
            const res = await api("/plugins/toggle", { name, enabled: false })
            if (res && res.ok === false) {
              const reason = (Array.isArray(res.errors) && res.errors.length ? res.errors.join("；") : (res.error || (Array.isArray(res.notes) ? res.notes.join("；") : ""))) || "失败"
              failed.push(name + "：" + reason)
            }
          } catch (e) {
            failed.push(name + "（" + String((e && e.message) || e) + "）")
          }
        }
        const latest = await load(true)
        let refreshed = null
        try {
          refreshed = await api("/plugins/dependencies", { plugins: [] })
          setDepInfo(refreshed)
        } catch (e) {
          setDepInfo((prev) => (prev ? { ...prev } : prev))
        }
        if (failed.length > 0) {
          setDepError("禁用失败：" + failed.join("；"))
        } else {
          setMsg("已禁用 " + list.length + " 个插件 · 重启 DSH 后生效")
          const remaining = problemPluginsOf(refreshed || depInfo, latest || data).length
          if (closeAfter || remaining === 0) {
            setDepInfo(null)
            setDepError("")
          }
        }
        setDepBusy("")
      }
      const depProblemPlugins = problemPluginsOf(depInfo, data)
      const depAllNames = depProblemPlugins.map((plugin) => plugin.name)
      const depDisableLabel = depAllNames.length > 1 ? "全部禁用" : "禁用"

      useEffect(() => {
        // 刚看过（20 秒内）就直接用缓存，避免每次切回来都打一次请求
        if (!managerUi.value.loaded || Date.now() - (managerUi.value.at || 0) > 20000) load()
      }, [])

      // 图标：先查缓存，再一个个问（每个插件最多问一次；宿主没这个接口时整批静默跳过）
      useEffect(() => {
        const list = data && Array.isArray(data.items) ? data.items : []
        if (!list.length) return undefined
        let alive = true
        ;(async () => {
          for (const item of list.slice(0, 200)) {
            if (pluginIcons.value.has(item.name)) continue
            if (!alive) return
            try {
              const res = await api("/plugins/icon?name=" + encodeURIComponent(item.name))
              pluginIcons.value.set(item.name, res && res.dataUrl ? res.dataUrl : null)
            } catch (e) {
              pluginIcons.value.set(item.name, null)
            }
          }
          if (alive) setIcons(new Map(pluginIcons.value))
        })()
        return () => { alive = false }
      }, [data])

      // 装 / 更新 / 重装都在后台任务里跑：跑完自动重读列表，
      // 否则「可更新」还是旧数字，非得手动点一下刷新才变——这就是「点完要刷新才更新按钮状态」的根源。
      const [watching, setWatching] = useState(false)
      useEffect(() => {
        if (!watching) return undefined
        let alive = true
        const timer = setInterval(async () => {
          try {
            const res = await fetch(API + "/jobs")
            if (!res.ok) return
            const body = await res.json()
            const list = body && Array.isArray(body.jobs) ? body.jobs : []
            const running = list.some((job) => job && job.status === "running" && ["install", "update", "reinstall", "remove", "backup"].includes(job.kind))
            if (alive && !running) {
              // 任务刚结束：先按磁盘上的真实版本重读一次，再判断「哪些是真更新了、哪些还留在可更新里」
              setWatching(false)
              const done = list.filter((job) => job && job.kind === "update" && job.status === "done" && job.data).slice(-1)[0]
              const verified = done && Array.isArray(done.data.verifiedNames) ? done.data.verifiedNames : []
              const unverified = done && Array.isArray(done.data.unverifiedNames) ? done.data.unverifiedNames : []
              const failedNames = done && Array.isArray(done.data.results) ? done.data.results.filter((row) => row && row.ok === false).map((row) => row.name) : []
              const checkDone = list.filter((job) => job && job.kind === "update" && job.status === "done" && job.data && Array.isArray(job.data.updates)).slice(-1)[0]
              const checkStopped = list.filter((job) => job && job.kind === "update" && job.status === "cancelled").slice(-1)[0]
              // 先把「已核对更新」的那几行就地摘掉：不靠整表重读也能立刻看到结果。
              // 万一之后重读回来版本又对不上，下一轮刷新还会把它们放回「可更新」。
              if (verified.length) {
                const verifiedSet = new Set(verified)
                const installedOf = new Map((done && Array.isArray(done.data.results) ? done.data.results : []).map((row) => [row && row.name, row && row.installed]))
                setData((prev) => {
                  if (!prev || !Array.isArray(prev.items)) return prev
                  const items = prev.items.map((item) => (verifiedSet.has(item.name)
                    ? { ...item, hasUpdate: false, version: installedOf.get(item.name) || item.version }
                    : item))
                  const updatable = items.filter((item) => item.hasUpdate && !item.installSpec && item.enabled !== false).length
                  return { ...prev, items, counts: { ...(prev.counts || {}), updatable } }
                })
              }
              const fresh = await load(true)
              if (checkDone) {
                const found = checkDone.data.updates
                const autoCheck = checkDone.data.auto === true
                const target = updateReminderTargets(found, fresh && Array.isArray(fresh.items) ? fresh.items : (data && data.items))
                if (target.remind.length) {
                  const srcNote = checkDone.data.registry ? "（更新来源：插件市场目录 + npm registry）" : ""
                  const skipped = !autoCheck && target.silent ? "（另有 " + target.silent + " 个已禁用或按路径装的插件未提醒）" : ""
                  setMsg("查到 " + target.remind.length + " 个可更新：" + target.remind.slice(0, 4).map((it) => it.name + " → " + it.latestVersion).join("、") + (target.remind.length > 4 ? " 等" : "") + skipped + srcNote)
                  // 查到更新也只更新提示与栏上的数字，不自动跳到「可更新」栏，由用户自己决定什么时候看
                } else if (target.total > 0 && !autoCheck) {
                  setMsg("查完了：" + target.silent + " 个可更新项属于已禁用或按路径安装的插件")
                } else {
                  if (!(target.total > 0 && autoCheck)) setMsg("查完了，都是最新版")
                }
                setChecking(false)
              } else if (checkStopped && checking) {
                setMsg("检查更新已终止（目录没同步完，没动任何插件）")
                setChecking(false)
              }
              if (verified.length || unverified.length || failedNames.length) {
                const bits = []
                if (verified.length) bits.push("已更新并核对 " + verified.length + " 个")
                if (unverified.length) bits.push(unverified.length + " 个版本没变、仍留在可更新里（" + unverified.slice(0, 3).join("、") + (unverified.length > 3 ? " 等" : "") + "）")
                if (failedNames.length) bits.push(failedNames.length + " 个失败（" + failedNames.slice(0, 3).join("、") + (failedNames.length > 3 ? " 等" : "") + "）")
                setMsg(bits.join(" · "))
              }
            }
          } catch { /* 轮询失败下次再试 */ }
        }, 1200)
        return () => { alive = false; clearInterval(timer) }
      }, [watching])

      // 刚进这个页面时如果已经在装 / 在更新，也要盯上，装完同样自动重读
      useEffect(() => {
        let alive = true
        ;(async () => {
          try {
            const res = await fetch(API + "/jobs")
            if (!res.ok) return
            const body = await res.json()
            const list = body && Array.isArray(body.jobs) ? body.jobs : []
            const running = list.some((job) => job && job.status === "running" && ["install", "update", "reinstall", "remove", "backup"].includes(job.kind))
            if (alive && running) setWatching(true)
          } catch { /* 读不到就算了，不影响列表 */ }
        })()
        return () => { alive = false }
      }, [])

      // 插件市场自己也能改启用状态（热挂载）：这里静默跟一次，别让两页对不上
      useEffect(() => {
        let alive = true
        const timer = setInterval(async () => {
          if (!alive) return
          if (props.status && props.status.testMode === true) return
          try {
            const body = await api("/plugins")
            if (alive && body && Array.isArray(body.items)) setData(body)
          } catch { /* 读不到就等下一轮 */ }
        }, 8000)
        return () => { alive = false; clearInterval(timer) }
      }, [])

      const toggle = async (item) => {
        const pendingKey = "toggle:" + item.name
        if (pending[pendingKey]) return
        markPending(pendingKey, true)
        setError("")
        setMsg("")
        const want = !item.enabled
        try {
          // 启停只走后端这一条路：先同步宿主插件管理（不兼容/受保护的会被拒绝），再写配置层与停用名单。
          // 不再先调插件市场的 /dsh-market/toggle，避免市场已经热挂载、后端却拒绝时两处状态对不上。
          const saved = await api("/plugins/toggle", { name: item.name, enabled: want })
          const notes = Array.isArray(saved.notes) && saved.notes.length ? "（" + saved.notes.join("；") + "）" : ""
          const hostNote = saved.hostSynced ? " · 已同步宿主插件状态" : ""
          const restartNote = saved.restartRequired ? " · 重启 DSH 后生效" : ""
          const healthNote = want && saved.health && Array.isArray(saved.health.issues) && saved.health.issues.length
            ? " · 检测到兼容问题：" + saved.health.issues.map((issue) => issue.label || issue.code || "未知问题").join("、")
            : ""
          setMsg(item.name + " 已" + (want ? "启用" : "停用") + hostNote + notes + restartNote + healthNote)
          await load(true)
        } catch (e) {
          setError(String((e && e.message) || e))
        } finally {
          markPending(pendingKey, false)
        }
      }

      const removeItem = async (item) => {
        if (item.isDirect === false) {
          setError(item.name + " 是别的插件的子包，要删请删除父插件")
          return
        }
        const pendingKey = "remove:" + item.name
        if (pending[pendingKey]) return
        const yes = typeof window !== "undefined" && typeof window.confirm === "function"
          ? window.confirm("确定删除插件「" + (item.title || item.name) + "」？\n\n" + item.name + " 会从本机卸载并清理它的配置条目，重启 DSH 后生效。")
          : true
        if (!yes) return
        markPending(pendingKey, true)
        setError("")
        setMsg("")
        try {
          const res = await withAgentConfirm((extra) => api("/plugins/remove", { name: item.name, ...extra }), "删除插件")
          setMsg("已开始删除 " + item.name + "：进度在悬浮窗里，删完要重启 DSH 生效")
          if (res && res.job) setWatching(true)
          await load(true)
        } catch (e) {
          setError(String((e && e.message) || e))
        } finally {
          markPending(pendingKey, false)
        }
      }

      const openAsk = (item, mode) => {
        // 按路径装的插件没有「最新版」可选，默认就是当前版本重装
        const hasLatest = Boolean(item.latestVersion) && !item.installSpec
        setAsk({
          item,
          // 默认：有新版就装新版，没新版就原版本再装一遍
          mode: item.installSpec ? "current" : mode || (hasLatest ? "latest" : "current"),
          keepConfig: true,
        })
      }

      const startBulk = async () => {
        if (!askBulk) return
        if (pending.bulk) return
        markPending("bulk", true)
        setError("")
        setMsg("")
        try {
          const res = await withAgentConfirm((extra) => api("/plugins/update-all", { names: askBulk.names, ...extra }), "批量更新")
          setMsg("已开始一键更新 " + ((res.names || []).length) + " 个插件：进度在悬浮窗里，装完要重启 DSH 生效")
          setAskBulk(null)
          if (res.job) setWatching(true)
          await load(true)
        } catch (e) {
          setError(String((e && e.message) || e))
        } finally {
          markPending("bulk", false)
        }
      }

      // 单个插件的「更新」：和批量更新走同一条后端通道（不卸载、保留配置与启停状态），
      // 停用的插件也能单独更新，不会再落进「重装」弹窗。
      const startUpdateOne = async (item) => {
        const pendingKey = "update:" + item.name
        if (pending[pendingKey]) return
        markPending(pendingKey, true)
        setError("")
        setMsg("")
        try {
          const res = await withAgentConfirm((extra) => api("/plugins/update-all", { names: [item.name], ...extra }), "更新")
          setMsg("已开始更新 " + item.name + (item.latestVersion ? " → " + item.latestVersion : "") + "：进度在悬浮窗里，不卸载、保留配置与当前启停状态，装完重启 DSH 生效")
          if (res.job) setWatching(true)
          await load(true)
        } catch (e) {
          setError(String((e && e.message) || e))
        } finally {
          markPending(pendingKey, false)
        }
      }

      // 分组级批量：同一组里的直接依赖一起开关，逐个走上面那条通道
      // 检查更新：可更新那一栏手动点，或页面第一次打开自动跑一次（不退出 DSH 也能发现新版本）
      const checkUpdates = async (manual) => {
        if (checking) return
        setChecking(true)
        setMsg("正在查插件市场目录和 npm registry 里的新版本…")
        try {
          const res = await api("/plugins/check-updates", { auto: !manual })
          if (res && res.job) {
            // 服务端把「同步市场目录」放后台跑了：结果等 /jobs 里这个任务结束再说话，别在这儿干等
            setWatching(true)
            setChecking(false)
            return
          }
          if (res && res.skipped) {
            // 自动那一趟被服务端挡下（这次启动已经同步过）就不用再说了，免得每次进页面都弹一句
            if (manual) setMsg("本次启动已经自动同步过目录了，之后不再自动查；要再查点「检查更新」")
            return
          }
          const found = Array.isArray(res.updates) ? res.updates : []
          const fresh = await load(true)
          const target = updateReminderTargets(found, fresh && Array.isArray(fresh.items) ? fresh.items : (data && data.items))
          if (target.remind.length) {
            const skipped = target.silent ? "（另有 " + target.silent + " 个已禁用或按路径装的插件未提醒）" : ""
            setMsg("查到 " + target.remind.length + " 个可更新：" + target.remind.slice(0, 4).map((it) => it.name + " → " + it.latestVersion).join("、") + (target.remind.length > 4 ? " 等" : "") + skipped + " · 到「可更新」那一栏查看")
          } else if (target.total > 0) {
            if (manual) setMsg("查完了：" + target.silent + " 个可更新项属于已禁用或按路径安装的插件")
          } else {
            setMsg(manual ? "查完了，都是最新版" : "已自动检查：都是最新版")
          }
        } catch (e) {
          setMsg("检查更新失败：" + String((e && e.message) || e))
        } finally {
          setChecking(false)
        }
      }

      const bulkGroup = async (group, enabled) => {
        const key = group || ""
        const pendingKey = "group:" + key
        if (pending[pendingKey]) return
        const targets = data.items.filter((item) => (item.group || "") === key && item.isDirect !== false && item.enabled !== enabled)
        if (!targets.length) {
          setMsg("「" + (group || "未分组") + "」里没有需要" + (enabled ? "启用" : "停用") + "的插件")
          return
        }
        markPending(pendingKey, true)
        setBulk((prev) => ({ ...prev, [key]: { group, enabled, total: targets.length, done: 0 } }))
        const failed = []
        try {
          for (const item of targets) {
            try {
              const saved = await api("/plugins/toggle", { name: item.name, enabled })
              if (saved && saved.ok === false) failed.push(item.name)
            } catch (e) {
              failed.push(item.name + "（" + String((e && e.message) || e) + "）")
            }
            setBulk((prev) => {
              const row = prev[key]
              return row ? { ...prev, [key]: { ...row, done: row.done + 1 } } : prev
            })
          }
          setMsg("「" + (group || "未分组") + "」已" + (enabled ? "启用" : "停用") + " " + (targets.length - failed.length) + " 个" + (failed.length ? "，失败 " + failed.length + " 个：" + failed.slice(0, 3).join("、") : "") + " · 重启 DSH 后全部生效")
          await load(true)
        } finally {
          markPending(pendingKey, false)
          setBulk((prev) => {
            const next = { ...prev }
            delete next[key]
            return next
          })
        }
      }

      // 分组写操作：市场在跑时优先走市场自己的 /dsh-market/groups（同步它内存里的
      // groups/groupOrder，不然下次市场写盘会把我们的修改覆盖掉）；市场没装或
      // 旧版没有这个接口（404/非 JSON）时，退回整合包自己的 /plugins/groups。
      const groupApi = async (payload) => {
        let marketRes = null
        try {
          marketRes = await fetch("/dsh-market/groups", {
            method: "POST",
            credentials: "same-origin",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(payload),
          })
        } catch { marketRes = null }
        if (marketRes && marketRes.status !== 404 && marketRes.status !== 405) {
          const type = String(marketRes.headers.get("content-type") || "")
          if (type.includes("application/json")) {
            const body = await marketRes.json().catch(() => ({}))
            if (!marketRes.ok || body.ok === false) throw new Error(body.error || ("插件市场分组操作失败（" + marketRes.status + "）"))
            return body
          }
        }
        const body = await api("/plugins/groups", payload)
        if (body && body.ok === false) throw new Error(body.error || "分组操作失败")
        return body
      }

      const runGroupCmd = async (payload, okText) => {
        if (groupBusy) return
        setGroupBusy(payload.action + ":" + (payload.name || ""))
        setGroupErr("")
        setGroupNotice("")
        try {
          await groupApi(payload)
          await load(true)
          setGroupNotice(okText || "分组已保存")
          if (payload.action === "rename") {
            setRenaming("")
            if (activeGroup === payload.name) setActiveGroup(payload.newName)
          }
          if (payload.action === "delete" && activeGroup === payload.name) setActiveGroup("")
          return true
        } catch (e) {
          setGroupErr(String((e && e.message) || e))
          return false
        } finally {
          setGroupBusy("")
        }
      }

      // 分组弹窗打开期间每 5 秒重读一次 /plugins，把插件市场那边的改动同步过来
      useEffect(() => {
        if (!groupMgr) return undefined
        const timer = setInterval(() => { load(true) }, 5000)
        return () => clearInterval(timer)
      }, [groupMgr])

      const startReinstall = async () => {
        if (!ask) return
        const item = ask.item
        // 按路径装的插件没有「市场版」这一说：重装就是重读那份目录
        const version = item.installSpec ? "" : ask.mode === "current" ? item.version : (item.latestVersion || item.version)
        const pendingKey = "reinstall:" + item.name
        if (pending[pendingKey]) return
        markPending(pendingKey, true)
        setError("")
        setMsg("")
        try {
          const res = await withAgentConfirm((extra) => api("/plugins/reinstall", { name: item.name, version: version || undefined, keepConfig: ask.keepConfig, ...extra }), "重装")
          const label = (res.job && res.job.label) || ("重装 " + item.name)
          setMsg("已开始" + label + "：进度在悬浮窗里，装完要重启 DSH 生效")
          setAsk(null)
          if (res.job) setWatching(true)
          await load(true)
        } catch (e) {
          setError(String((e && e.message) || e))
        } finally {
          markPending(pendingKey, false)
        }
      }

      const items = data && Array.isArray(data.items) ? data.items : []
      // 计数只算主插件：子包是父插件带来的依赖，算进去数字就对不上宿主/市场那边了。
      // 服务端已经这么算（counts.subPackages 单独报），这里再兜一次旧服务端：
      // 拿不到 counts 时按 items 里 isDirect === false 过滤后再算。
      const directItems = items.filter((item) => item.isDirect !== false)
      const counts = (data && data.counts) || {
        all: directItems.length,
        enabled: directItems.filter((item) => item.enabled).length,
        disabled: directItems.filter((item) => !item.enabled).length,
        updatable: directItems.filter((item) => item.hasUpdate).length,
        subPackages: items.length - directItems.length,
        problems: directItems.filter((item) => Array.isArray(item.issues) && item.issues.length > 0).length,
      }
      const tabCount = (id) => (id === "all" ? counts.all : id === "enabled" ? counts.enabled : id === "disabled" ? counts.disabled : counts.updatable)
      const keyword = query.trim().toLowerCase()
      const matches = (item) => !keyword || (item.name + " " + (item.title || "") + " " + (item.description || "") + " " + (item.group || "")).toLowerCase().includes(keyword)
      const byTab = (item) => (tab === "all" ? true : tab === "enabled" ? item.enabled : tab === "disabled" ? !item.enabled : item.hasUpdate)

      // 子包不单独进分组列表：只挂在父项下面那层可折叠区里。默认收起，点父项的「▸ 子包 N」才展开。
      // 父项自己没命中筛选、但名下有子包命中时，父项也留着当壳，否则在「可更新 / 停用」栏里就看不到它们。
      // 折叠状态存 session 级缓存，切页签回来还保持。
      const childrenOf = (name) => items.filter((item) => item.transitiveOf === name)
      const childShown = (item) => byTab(item) && matches(item)
      const parentShown = (item) => !item.transitiveOf && ((byTab(item) && matches(item)) || childrenOf(item.name).some(childShown))
      const ordered = items.filter(parentShown).sort((a, b) => (a.hasUpdate === b.hasUpdate ? String(a.name).localeCompare(String(b.name)) : a.hasUpdate ? -1 : 1))
      // 一键更新只动「可更新 + 启用中 + 不是按路径装」的：停用的插件不该被批量改。
      // 另外再兜一次「可更新栏里看得见的那些行」：万一某台机器上的字段和计数不同步
      // （比如缓存里的 data 是旧结构），只要行在栏里，按钮就该在，不能凭空消失。
      const eligible = (item) => Boolean(item.hasUpdate) && item.enabled !== false && !item.installSpec
      const byName = new Map()
      for (const item of items.filter(eligible)) byName.set(item.name, item)
      if (tab === "update") {
        for (const item of ordered.filter(eligible)) if (!byName.has(item.name)) byName.set(item.name, item)
      }
      const bulkReady = [...byName.values()]
      const bulkSkipped = items.filter((item) => item.hasUpdate && (item.enabled === false || Boolean(item.installSpec)))
      // 兜第三层：进「可更新」栏时如果服务端说有可更新、我们手上的行却全都不合格，
      // 说明手上这份 data 是旧的（缓存或上一次请求的中间态），重读一次，别让按钮凭空空掉。
      useEffect(() => {
        if (tab !== "update" || !data) return
        const declared = Number(counts && counts.updatable) || 0
        if (declared > 0 && bulkReady.length === 0 && busy !== "load") {
          load(true)
        }
      }, [tab, data, counts && counts.updatable, bulkReady.length, busy])
      const groupNames = data && Array.isArray(data.groups) ? data.groups : []
      const sections = []
      if (tab === "all" && !keyword && groupNames.length) {
        for (const name of groupNames) {
          const rows = ordered.filter((item) => item.group === name)
          if (rows.length) sections.push({ key: name, label: name, rows })
        }
        const rest = ordered.filter((item) => !item.group)
        if (rest.length) sections.push({ key: "__ungrouped", label: "未分组", rows: rest })
      } else {
        sections.push({ key: "__all", label: "", rows: ordered })
      }

      const actionBtn = (text, onClick, opts) => h("button", {
        type: "button",
        style: {
          ...chipBtn,
          padding: "2px 8px",
          ...(opts && opts.primary ? { color: "var(--mp-primary, #4C7DF0)", borderColor: "var(--mp-primary, #4C7DF0)" } : null),
          ...(opts && opts.danger ? { color: "var(--mp-danger, #ff6b6b)", borderColor: "var(--mp-danger, #ff6b6b)" } : null),
        },
        title: (opts && opts.title) || "",
        disabled: Boolean(opts && opts.disabled),
        onClick,
      }, text)
      const chipTag = (text, color) => h("span", { style: { ...chip, ...(color ? { color, borderColor: color } : null) } }, text)
      // 组头的「全部启用 / 全部禁用」：只在真有该做的事时出现（全启用就没有「全部启用」），
      // 数字标在括号里，样式压到最小——它是个批量动作，不该跟分组标题抢视线。
      const groupAction = (text, count, onClick, opts) => h("button", {
        type: "button",
        style: {
          height: "20px",
          padding: "0 7px",
          borderRadius: "999px",
          border: "0.5px solid var(--mp-line, var(--dsw-alias-border-l2))",
          background: "transparent",
          color: opts && opts.danger ? "var(--mp-muted, var(--dsw-alias-label-secondary))" : "var(--mp-muted, var(--dsw-alias-label-secondary))",
          fontSize: "11px",
          lineHeight: "18px",
          fontFamily: "inherit",
          cursor: (opts && opts.disabled) ? "default" : "pointer",
          opacity: (opts && opts.disabled) ? 0.45 : 1,
        },
        title: (opts && opts.title) || "",
        disabled: Boolean(opts && opts.disabled),
        onClick,
      }, text + " (" + count + ")")

      const managerRow = (item, nested) => h("div", {
        key: (nested ? "sub-" : "row-") + item.name,
        className: "mp-manager-row",
        style: {
          display: "flex", gap: "10px", alignItems: "flex-start",
          padding: "7px 2px 7px " + (nested ? "9px" : "2px"),
          borderTop: nested ? "0.5px dashed var(--mp-line, var(--dsw-alias-border-l2))" : "0.5px solid var(--mp-line, var(--dsw-alias-border-l2))",
          opacity: item.enabled ? 1 : 0.62,
        },
      },
        icons.get(item.name)
          ? h("img", {
            src: icons.get(item.name),
            alt: item.title || item.name,
            title: "点一下看大图",
            onClick: () => setZoomIcon({ name: item.title || item.name, dataUrl: icons.get(item.name) }),
            style: { width: "34px", height: "34px", borderRadius: "8px", flexShrink: 0, objectFit: "cover", cursor: "zoom-in", background: "rgba(128,128,128,0.10)", opacity: item.enabled ? 1 : 0.62 },
          })
          : h("div", {
            style: {
              width: "34px", height: "34px", borderRadius: "8px", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center",
              fontSize: "15px", fontWeight: 600, color: "var(--mp-on-primary, #fff)",
              background: item.hasUpdate ? "linear-gradient(135deg,var(--mp-warn, #ffb36b),var(--mp-warn, #ff7a59))" : item.enabled ? "linear-gradient(135deg,var(--mp-primary, var(--dsw-alias-brand-primary, #7FA3F5)),var(--mp-primary, #4C7DF0))" : "linear-gradient(135deg,var(--mp-muted, #b9bec9),var(--mp-muted, var(--dsw-alias-label-tertiary, #8b8f99)))",
            },
          }, pluginInitial(item)),
        h("div", { className: "mp-manager-main", style: { flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: "2px" } },
          h("div", { style: { display: "flex", gap: "6px", alignItems: "baseline", flexWrap: "wrap" } },
            h("span", { style: { ...strong, fontSize: "13.5px" } }, item.title || item.name),
            item.title ? h("span", { style: hint }, "| " + item.name) : null,
            h("span", { style: { ...mono, color: item.hasUpdate ? "var(--mp-warn, #ff9b52)" : "var(--mp-muted, var(--dsw-alias-label-tertiary))" } }, item.version || "?"),
            item.hasUpdate ? h("span", { style: { color: "var(--mp-warn, #ff9b52)", fontSize: "12px" }, title: "插件市场目录里的最新版" }, "↑ " + item.latestVersion) : null,
            Array.isArray(item.issues) && item.issues.length > 0
              ? item.issues.map((issue) => h("span", {
                key: "issue-" + item.name + "-" + issue.code + "-" + ((issue.dependency && issue.dependency.peer) || ""),
                style: {
                  fontSize: "11px", lineHeight: "18px", padding: "0 7px", borderRadius: "999px",
                  color: "var(--mp-on-danger, #fff)", background: "var(--mp-danger, #e5484d)", border: "1px solid var(--mp-danger, #e5484d)",
                  whiteSpace: "normal", wordBreak: "break-word",
                },
                title: (issue.message || "") + (issue.suggestion ? "\n建议：" + issue.suggestion : ""),
              }, "⚠ " + (issue.label || issue.code))) : null,
            // 停用的插件照样出现在「可更新」里，但默认不参与一键更新：行上直接标出来，
            // 免得用户以为它被藏了，或者反过来以为一键更新会动它。
            item.hasUpdate && item.enabled === false
              ? h("span", { style: { color: "var(--mp-muted, var(--dsw-alias-label-tertiary))", fontSize: "11px" }, title: "停用的插件不参与一键更新；要升它就在这一行点「更新」" }, "· 不参与批量")
              : null,
            childrenOf(item.name).length
              ? h("button", {
                type: "button",
                title: subFold[item.name] ? "收起这 " + childrenOf(item.name).length + " 个子包（它们只是随父包装进来的内部组件）" : "展开这 " + childrenOf(item.name).length + " 个子包（它们只是随父包装进来的内部组件）",
                onClick: () => setSubFold({ ...subFold, [item.name]: !subFold[item.name] }),
                style: { ...chipBtn, padding: "0 6px", fontSize: "11.5px", color: "var(--mp-primary, #4C7DF0)", borderColor: "var(--mp-line, var(--mp-line, var(--dsw-alias-border-l2)))" },
              }, (subFold[item.name] ? "▾ " : "▸ ") + "子包 " + childrenOf(item.name).length)
              : null),
          h("div", { style: { display: "flex", gap: "5px", flexWrap: "wrap", alignItems: "center" } },
            h("span", {
              // 停用要说清是哪一层关的：市场名单 / 配置层 cordis.patch.yml，排查时省得猜
              title: item.enabled ? (item.hostManaged ? "宿主插件管理：已启用" : "") : item.bundleDisabled ? "停用原因：不在 dsh.profile.bundles 里（宿主不会加载它）" : item.configDisabled ? "停用原因：配置层 cordis.patch.yml 的 disabled: true" : "停用原因：插件市场的停用名单",
            }, chipTag(item.enabled ? "启用" : "禁用", item.enabled ? "var(--mp-ok, var(--dsw-alias-state-success-primary, #2bb673))" : "var(--mp-muted, var(--dsw-alias-label-tertiary, #8b8f99))")),
            item.source === "market"
              ? chipTag("市场", "var(--mp-primary, #4C7DF0)")
              : item.source === "npm"
                ? h("span", { title: "npm 上装的，但插件市场没有记录这条（不会跟着市场更新）" }, chipTag("npm", "var(--mp-muted, var(--dsw-alias-label-tertiary, #8b8f99))"))
                : item.source === "git"
                  ? h("span", { title: "git 装的（" + (item.installSpec || "") + "）：不按市场版本更新，要用 git 那套拉新" }, chipTag("Git", "var(--mp-muted, var(--dsw-alias-label-tertiary, #8b8f99))"))
                  : h("span", { title: "本地/压缩包装的（" + (item.installSpec || "file:/link:") + "），不会跟着市场更新" }, chipTag("本地", "var(--mp-muted, var(--dsw-alias-label-tertiary, #8b8f99))")),
            item.isDirect === false ? chipTag("子包 · 跟随 " + (item.transitiveOf || "父插件"), "var(--mp-warn, #ffb020)") : null,
            item.isOrphan ? chipTag("残留包", "var(--mp-warn, #ffb020)") : null,
            item.hasConfig ? chipTag("有配置", "") : null),
          item.description ? h("div", { style: { ...hint, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, item.description) : null),
        h("div", { className: "mp-manager-actions", style: { display: "flex", gap: "4px", flexWrap: "wrap", justifyContent: "flex-end", maxWidth: compact ? "150px" : "240px" } },
          item.followParent === true
            ? h("span", { style: { ...hint, alignSelf: "center" } }, item.staleVersion ? "随主包更新（有新版 " + item.latestVersion + "）" : "随主包更新")
            : null,
        item.followParent === true ? null : (item.hasUpdate ? actionBtn("更新", () => startUpdateOne(item), { primary: true, disabled: Boolean(pending["update:" + item.name]), title: "更新到插件市场最新版本 " + item.latestVersion + "（不卸载、保留配置与当前启停状态）" }) : null),
        item.followParent === true ? null : actionBtn("重装", () => openAsk(item, item.latestVersion && item.hasUpdate ? "latest" : "current"), { disabled: Boolean(pending["reinstall:" + item.name]), title: "先卸载再安装；可以选要不要保留本机配置" }),
        item.isDirect === false ? null : actionBtn(item.enabled ? "禁用" : "启用", () => toggle(item), { disabled: Boolean(pending["toggle:" + item.name]), danger: item.enabled, title: "同步宿主插件管理状态，并写入配置层与停用名单" }),
        item.isDirect === false ? null : actionBtn("删除", () => removeItem(item), { danger: true, disabled: Boolean(pending["remove:" + item.name]), title: "卸载并删除这个插件（含清理本机配置条目）；子包请删除父插件" })))

      // 父项 + 它名下的子包：子包永远缩进在父项下面这一条虚线框里，收起时整组不画。
      const managerBlock = (item) => {
        const kids = childrenOf(item.name).filter(childShown)
        const open = Boolean(subFold[item.name]) && kids.length > 0
        return h("div", { key: "blk-" + item.name, style: { display: "flex", flexDirection: "column" } },
          managerRow(item),
          open
            ? h("div", { style: { display: "flex", flexDirection: "column", paddingLeft: "12px", marginLeft: "24px", borderLeft: "2px solid var(--mp-line, rgba(128,128,128,0.25))" } },
              kids.map((child) => managerRow(child, true)))
            : null)
      }

      const bulkBox = askBulk ? h("div", {
        style: { position: "fixed", inset: 0, background: "rgba(0,0,0,0.38)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 4000 },
        onClick: (event) => { if (event && event.target === event.currentTarget) setAskBulk(null) },
      },
        h("div", { style: { width: "min(460px, 92vw)", background: "var(--mp-card, var(--dsw-alias-bg-layer-1, #fff))", color: "var(--mp-text, var(--dsw-alias-label-primary))", border: "0.5px solid var(--mp-line, var(--dsw-alias-border-l2))", borderRadius: "10px", padding: "16px", display: "flex", flexDirection: "column", gap: "10px", boxShadow: "0 12px 32px rgba(0,0,0,0.22)" } },
          h("div", { style: strong }, "一键更新 " + askBulk.names.length + " 个插件"),
          h("div", { style: hint }, "只更新启用中且能按市场版本装的那几个；不卸载、不动配置，装完要重启 DSH 才生效。"),
          h("div", { style: { display: "flex", flexDirection: "column", gap: "2px", maxHeight: "220px", overflowY: "auto" } },
            items.filter((item) => askBulk.names.includes(item.name)).map((item) => h("div", { key: "bulk-" + item.name, style: { display: "flex", gap: "8px", alignItems: "baseline", fontSize: "12px" } },
              h("span", { style: { ...mono, flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" } }, item.name),
              h("span", { style: { ...hint, color: "var(--mp-warn, #ff9b52)" } }, (item.version || "?") + " → " + (item.latestVersion || "最新"))))),
          bulkSkipped.length
            ? h("div", { style: hint }, "这次不动：" + bulkSkipped.map((item) => item.name + (item.installSpec ? "（按路径装）" : "（已停用）")).join("、"))
            : null,
          h("div", { style: { ...row, justifyContent: "flex-end" } },
            actionBtn("取消", () => setAskBulk(null)),
        actionBtn("开始更新", startBulk, { primary: true, disabled: Boolean(pending.bulk) }))))
        : null

      const zoomBox = zoomIcon ? h("div", {
        style: { position: "fixed", inset: 0, background: "rgba(0,0,0,0.62)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 5000 },
        onClick: () => setZoomIcon(null),
      },
        h("div", { style: { display: "flex", flexDirection: "column", gap: "8px", alignItems: "center" } },
          h("img", { src: zoomIcon.dataUrl, alt: zoomIcon.name, style: { maxWidth: "min(70vw, 560px)", maxHeight: "70vh", borderRadius: "12px", background: "var(--mp-card, var(--dsw-alias-bg-base, #fff))", padding: "8px" } }),
          h("span", { style: { color: "var(--mp-on-primary, #fff)", fontSize: "12.5px" } }, zoomIcon.name + " · 点任意处关闭")))
        : null

      // 插件问题详情弹窗：按有问题插件展示该插件自身的问题，每项右侧可立即禁用
      const depsBox = (depInfo || depError) ? h("div", {
        style: { position: "fixed", inset: 0, background: "rgba(0,0,0,0.42)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 4200 },
        onClick: (event) => { if (event && event.target === event.currentTarget) { setDepInfo(null); setDepError("") } },
      },
        h("div", {
          style: {
            width: "min(600px, 94vw)", maxHeight: "86vh", background: "var(--mp-card, var(--dsw-alias-bg-layer-1, #fff))",
            color: "var(--mp-text, var(--dsw-alias-label-primary))", border: "0.5px solid var(--mp-line, var(--dsw-alias-border-l2))",
            borderRadius: "10px", padding: "16px", display: "flex", flexDirection: "column", gap: "10px", boxShadow: "0 12px 32px rgba(0,0,0,0.26)", minHeight: 0,
          },
        },
          h("div", { style: { ...row, justifyContent: "space-between" } },
            h("div", { style: strong }, "插件问题详情"),
            h("button", {
              type: "button",
              style: { ...chipBtn, padding: "2px 9px" },
              onClick: () => { setDepInfo(null); setDepError("") },
            }, "关闭")),
          depError ? h(Notice, { tone: "bad" }, depError) : null,
          depProblemPlugins.length > 0
            ? h("div", { style: { display: "flex", flexDirection: "column", gap: "8px", overflowY: "auto", minHeight: 0, paddingRight: "2px" } },
              depProblemPlugins.map((plugin) => {
                const disabling = depBusy === "disable"
                return h("div", {
                  key: "dep-" + plugin.name,
                  style: {
                    border: "1px solid var(--mp-line, var(--dsw-alias-border-l2))", borderRadius: "8px", padding: "9px 10px",
                    display: "flex", gap: "8px", alignItems: "flex-start", justifyContent: "space-between",
                  },
                },
                  h("div", { style: { display: "flex", flexDirection: "column", gap: "5px", minWidth: 0, flex: 1 } },
                    h("div", { style: { display: "flex", gap: "6px", alignItems: "baseline", flexWrap: "wrap" } },
                      h("span", { style: { ...strong, fontSize: "13px" } }, plugin.title || plugin.name),
                      plugin.title && plugin.title !== plugin.name ? h("span", { style: hint }, "| " + plugin.name) : null,
                      h("span", { style: mono }, plugin.version || "")),
                    plugin.issues.map((issue, index) => {
                      const color = issue.severity === "warn" ? "var(--mp-warn, #b45309)" : "var(--mp-danger, #e5484d)"
                      return h("div", {
                        key: plugin.name + "-issue-" + index,
                        style: { display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap", fontSize: "12px" },
                      },
                        h("span", {
                          style: {
                            fontSize: "11px", lineHeight: "18px", padding: "0 7px", borderRadius: "999px",
                            color: "var(--mp-on-danger, #fff)", background: color, whiteSpace: "nowrap",
                          },
                        }, issue.label),
                        issue.text ? h("span", { style: { wordBreak: "break-word" } }, issue.text) : null)
                    })),
                  actionBtn(disabling ? "正在禁用…" : "立即禁用", () => disableProblemPlugins([plugin.name], false), { danger: true, disabled: depBusy !== "", title: "立即禁用 " + plugin.name })
                )
              }))
            : null,
          h("div", { style: { ...row, justifyContent: "flex-end", flexWrap: "wrap" } },
            actionBtn(depBusy === "disable" ? "正在禁用…" : depDisableLabel, () => disableProblemPlugins(depAllNames, true), { primary: true, danger: true, disabled: depBusy !== "" || depAllNames.length === 0 }))))
        : null

      const askBox = ask ? h("div", {
        style: { position: "fixed", inset: 0, background: "rgba(0,0,0,0.38)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 4000 },
        onClick: (event) => { if (event && event.target === event.currentTarget) setAsk(null) },
      },
        h("div", { style: { width: "min(440px, 92vw)", background: "var(--mp-card, var(--dsw-alias-bg-layer-1, #fff))", color: "var(--mp-text, var(--dsw-alias-label-primary))", border: "0.5px solid var(--mp-line, var(--dsw-alias-border-l2))", borderRadius: "10px", padding: "16px", display: "flex", flexDirection: "column", gap: "10px", boxShadow: "0 12px 32px rgba(0,0,0,0.22)" } },
          h("div", { style: strong }, "重装 " + (ask.item.title || ask.item.name)),
          h("div", { style: hint }, "会先卸载再安装（和插件市场装的是同一条路），做完要重启 DSH 才生效。"),
          h("div", { style: row },
            h("span", { style: label }, "装哪个版本"),
            actionBtn("最新版 " + (ask.item.latestVersion || "（目录里没有）"), () => setAsk({ ...ask, mode: "latest" }), { primary: ask.mode === "latest", disabled: Boolean(ask.item.installSpec) || !ask.item.latestVersion, title: "插件市场目录里的最新版" }),
            actionBtn("当前版本 " + (ask.item.version || "?"), () => setAsk({ ...ask, mode: "current" }), { primary: ask.mode === "current" })),
          ask.item.installSpec
            ? h("div", { style: hint }, "这个插件是按路径装的（" + ask.item.installSpec + "），重装只会重读这份目录，不会换成市场版。")
            : null,
          h("div", { style: row },
            h("span", { style: label }, "本机配置"),
            actionBtn("保留本机配置", () => setAsk({ ...ask, keepConfig: true }), { primary: ask.keepConfig, title: "重装后照旧用你现在这份设置" }),
            actionBtn("清掉配置，用默认值", () => setAsk({ ...ask, keepConfig: false }), { primary: !ask.keepConfig, danger: !ask.keepConfig, title: "把 cordis.patch.yml 里这个插件的条目一起删掉" })),
          h("div", { style: hint }, ask.keepConfig ? "保留配置：只换插件本体，设置不动。" : "不保留配置：插件在 cordis.patch.yml 里的条目会被删掉，回到默认设置。"),
          h("div", { style: { ...row, justifyContent: "flex-end" } },
            actionBtn("取消", () => setAsk(null)),
        actionBtn("开始重装", startReinstall, { primary: true, disabled: Boolean(pending["reinstall:" + (ask && ask.item ? ask.item.name : "")]) }))))
        : null

      const groupMembersOf = (name) => {
        const fromServer = data && data.groupMembers && Array.isArray(data.groupMembers[name]) ? data.groupMembers[name] : null
        if (fromServer) return fromServer
        return directItems.filter((item) => item.group === name).map((item) => item.name)
      }
      const groupsBox = groupMgr ? (() => {
        const names = data && Array.isArray(data.groups) ? data.groups : []
        const current = activeGroup && names.includes(activeGroup) ? activeGroup : (names[0] || "")
        const byItemName = new Map(directItems.map((item) => [item.name, item]))
        const members = current ? groupMembersOf(current) : []
        const missing = data && data.groupMissing && Array.isArray(data.groupMissing[current]) ? data.groupMissing[current] : []
        const available = directItems.filter((item) => !members.includes(item.name)).sort((a, b) => String(a.name).localeCompare(String(b.name)))
        return h("div", {
          style: { position: "fixed", inset: 0, background: "rgba(0,0,0,0.42)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 4300 },
          onClick: (event) => { if (event && event.target === event.currentTarget) setGroupMgr(false) },
        },
          h("div", {
            style: {
              width: "min(680px, 95vw)", maxHeight: "88vh", background: "var(--mp-card, var(--dsw-alias-bg-layer-1, #fff))",
              color: "var(--mp-text, var(--dsw-alias-label-primary))", border: "0.5px solid var(--mp-line, var(--dsw-alias-border-l2))",
              borderRadius: "10px", padding: "16px", display: "flex", flexDirection: "column", gap: "10px",
              boxShadow: "0 12px 32px rgba(0,0,0,0.26)", minHeight: 0,
            },
          },
            h("div", { style: { ...row, justifyContent: "space-between" } },
              h("div", { style: { display: "flex", gap: "8px", alignItems: "baseline", flexWrap: "wrap" } },
                h("span", { style: strong }, "分组管理"),
                h("span", { style: hint }, "与插件市场共用同一份分组；市场里改这边会自动同步，这边改也会写回市场")),
              h("button", { type: "button", style: { ...chipBtn, padding: "2px 9px" }, onClick: () => setGroupMgr(false) }, "关闭")),
            h("div", { style: { display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" } },
              h("input", {
                type: "text",
                style: { ...input, flex: 1, minWidth: "160px" },
                placeholder: "新分组名称（中英文 / 数字 / 空格 / _ / -，1-40 字）",
                value: newGroup,
                onChange: (event) => setNewGroup(event.target.value || ""),
              }),
              actionBtn(groupBusy === "create:" ? "创建中…" : "新建分组", () => {
                const name = newGroup
                if (!name) { setGroupErr("先填分组名称"); return }
                runGroupCmd({ action: "create", name }, "已新建分组「" + name + "」").then((ok) => {
                  if (ok) { setNewGroup(""); setActiveGroup(name) }
                })
              }, { primary: true, disabled: Boolean(groupBusy) }),
            ),
            groupErr ? h(Notice, { tone: "bad", onClose: () => setGroupErr("") }, groupErr) : null,
            groupNotice ? h(Notice, { tone: "ok", onClose: () => setGroupNotice("") }, groupNotice) : null,
            names.length === 0
              ? h("div", { style: hint }, "还没有分组。新建一个分组后，把插件加进去就能在列表里按组显示和批量开关。")
              : h("div", { style: { display: "flex", gap: "10px", minHeight: 0, flex: 1, flexWrap: "wrap" } },
                h("div", { style: { width: "180px", flexShrink: 0, display: "flex", flexDirection: "column", gap: "4px", maxHeight: "46vh", overflowY: "auto" } },
                  names.map((name) => {
                    const active = name === current
                    const count = groupMembersOf(name).length
                    return h("button", {
                      type: "button",
                      key: "gsel-" + name,
                      onClick: () => { setActiveGroup(name); setAddChoice(""); setRenaming(""); setGroupErr("") },
                      style: {
                        textAlign: "left", padding: "6px 8px", borderRadius: "7px", cursor: "pointer", fontFamily: "inherit", fontSize: "12.5px",
                        border: active ? "1px solid var(--mp-primary, #4C7DF0)" : "0.5px solid var(--mp-line, var(--dsw-alias-border-l2))",
                        background: active ? "color-mix(in srgb, var(--mp-primary, #4C7DF0) 12%, transparent)" : "transparent",
                        color: "var(--mp-text, var(--dsw-alias-label-primary))",
                      },
                    }, name + " · " + count)
                  }))
                ,
                h("div", { style: { flex: 1, minWidth: "260px", display: "flex", flexDirection: "column", gap: "8px", maxHeight: "56vh", overflowY: "auto", paddingRight: "2px" } },
                  current
                    ? h("div", { style: { display: "flex", flexDirection: "column", gap: "8px" } },
                      h("div", { style: { ...row, justifyContent: "space-between", gap: "6px", flexWrap: "wrap" } },
                        h("span", { style: strong }, "分组「" + current + "」"),
                        h("div", { style: { display: "flex", gap: "4px", flexWrap: "wrap" } },
                          actionBtn("启用整组", () => bulkGroup(current, true), { title: "启用这一组里所有停用的插件", disabled: Boolean(groupBusy) || Boolean(pending["group:" + current]) }),
                          actionBtn("禁用整组", () => bulkGroup(current, false), { danger: true, title: "禁用这一组里所有启用的插件", disabled: Boolean(groupBusy) || Boolean(pending["group:" + current]) }),
                          actionBtn("重命名", () => { setRenaming(current); setRenameText(current) }, { disabled: Boolean(groupBusy) }),
                          actionBtn("删除分组", () => {
                            if (window.confirm("确定删除分组「" + current + "」？插件本身不会被删除，只会取消分组关系。")) {
                              runGroupCmd({ action: "delete", name: current }, "已删除分组「" + current + "」")
                            }
                          }, { danger: true, disabled: Boolean(groupBusy) }),
                        )),
                      renaming === current
                        ? h("div", { style: { ...row, gap: "6px", flexWrap: "wrap" } },
                          h("input", {
                            type: "text", style: { ...input, flex: 1, minWidth: "140px" }, value: renameText,
                            onChange: (event) => setRenameText(event.target.value || ""),
                          }),
                          actionBtn(groupBusy === "rename:" + current ? "保存中…" : "保存名称", () => runGroupCmd({ action: "rename", name: current, newName: renameText }, "已重命名为「" + renameText + "」"), { primary: true, disabled: Boolean(groupBusy) }),
                          actionBtn("取消", () => setRenaming(""), {}))
                        : null,
                      h("div", { style: hint }, "成员（" + members.length + "）"),
                      members.length === 0
                        ? h("div", { style: hint }, "这个组还没有成员，从下面选一个插件加进来。")
                        : h("div", { style: { display: "flex", gap: "5px", flexWrap: "wrap" } },
                          members.map((member) => {
                            const item = byItemName.get(member)
                            return h("span", { key: "gm-" + current + "-" + member, style: { ...chip, display: "inline-flex", gap: "5px", alignItems: "center" } },
                              h("span", { title: member }, (item && (item.title || item.name)) || member),
                              h("button", {
                                type: "button",
                                title: "从「" + current + "」移出",
                                disabled: Boolean(groupBusy),
                                onClick: () => runGroupCmd({ action: "set-members", name: current, members: members.filter((name) => name !== member) }, "已把 " + member + " 移出「" + current + "」"),
                                style: { border: "none", background: "transparent", cursor: "pointer", padding: "0 1px", color: "var(--mp-danger, #e5484d)", fontFamily: "inherit", fontSize: "12px" },
                              }, "×"))
                          })),
                      missing.length
                        ? h("div", { style: hint }, "已不在本机（保存成员时会被自动清掉）：" + missing.join("、"))
                        : null,
                      h("div", { style: { ...row, gap: "6px", flexWrap: "wrap" } },
                        h("select", {
                          style: { ...input, flex: 1, minWidth: "160px" },
                          value: addChoice,
                          onChange: (event) => setAddChoice(event.target.value || ""),
                        },
                          h("option", { value: "" }, "选择插件添加到「" + current + "」…"),
                          available.map((item) => h("option", { key: "gadd-" + item.name, value: item.name }, (item.title || item.name) + " (" + item.name + ")" + (item.group ? " · 已在「" + item.group + "」" : "")))),
                        actionBtn("添加成员", () => {
                          if (!addChoice) { setGroupErr("先选一个插件"); return }
                          runGroupCmd({ action: "set-members", name: current, members: [...members, addChoice] }, "已把 " + addChoice + " 加入「" + current + "」").then((ok) => { if (ok) setAddChoice("") })
                        }, { primary: true, disabled: Boolean(groupBusy) || !addChoice }),
                      ),
                      available.length === 0 ? h("div", { style: hint }, "本机所有主插件都已经在这个组里了。") : null,
                    )
                    : null,
                )))
          )
      })() : null

      return h("div", { style: { display: "flex", flexDirection: "column", gap: "8px" } },
        h("div", { style: row },
          h("div", { style: { ...strong, fontSize: compact ? "13px" : "14px" } }, "插件管理"),
          data ? h("span", { style: hint }, (data.marketPresent ? "与插件市场同一份停用名单 · 共 " : "没装插件市场：停用写配置层 · 共 ") + counts.all + " 个" + (Number(counts.subPackages || 0) > 0 ? "（另有 " + counts.subPackages + " 个子包随主插件，不计入）" : "")) : h("span", { style: hint }, "读取中…")),
        h("input", {
          type: "search",
          style: { ...input, width: "100%" },
          placeholder: "搜索插件名称 / 描述 / 分组",
          value: query,
          onChange: (event) => setQuery(event.target.value || ""),
        }),
        // 诊断行：界面构建戳 + 当前栏 + 服务端计数 + 本地算出来的可批量数。
        // 只占一行灰字，用来在真机上确认「代码是哪一份、数字对不对」。
        h("div", { style: { ...hint, fontSize: "11.5px" } },
          "界面版本 " + BUILD_STAMP + " · 栏 " + tab + " · 服务端可更新 " + (data && data.counts ? String(data.counts.updatable) : "-") + " · 列表 " + items.length + " · 可批量 " + bulkReady.length),
        h("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center" } },
          MANAGER_TABS.map((entry) => h("button", {
            type: "button",
            key: "mtab-" + entry.id,
            onClick: () => setTab(entry.id),
            style: {
              height: "26px", padding: "0 12px", borderRadius: "999px", cursor: "pointer", fontFamily: "inherit", fontSize: "12.5px",
              border: tab === entry.id ? "1px solid transparent" : "0.5px solid var(--mp-line, var(--dsw-alias-border-l2))",
              background: tab === entry.id ? "var(--mp-primary, #2f6bf3)" : "transparent",
              color: tab === entry.id ? "var(--mp-on-primary, #fff)" : "var(--mp-muted, var(--dsw-alias-label-secondary))",
              fontWeight: tab === entry.id ? 600 : 400,
            },
          }, entry.label + " (" + tabCount(entry.id) + ")")),
          h("button", {
            type: "button",
            style: {
              height: "26px", padding: "0 10px", borderRadius: "999px", cursor: "pointer", fontFamily: "inherit", fontSize: "12.5px",
              color: "var(--mp-primary, #2f6bf3)", border: "1px solid var(--mp-primary, #2f6bf3)", background: groupMgr ? "color-mix(in srgb, var(--mp-primary, #2f6bf3) 12%, transparent)" : "transparent",
            },
            title: "新建 / 重命名 / 删除分组，调整成员；与插件市场的分组双向同步",
            onClick: () => { setGroupMgr((prev) => !prev); setGroupErr(""); setGroupNotice(""); load(true) },
          }, "分组管理"),
          data && tab === "update"
            ? h("div", { style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" } },
              h("button", {
                type: "button",
                style: {
                  height: "26px", padding: "0 10px", borderRadius: "999px", cursor: checking ? "default" : "pointer",
                  fontFamily: "inherit", fontSize: "12.5px", color: "var(--mp-primary, #2f6bf3)",
                  border: "1px solid var(--mp-primary, #2f6bf3)", background: "transparent",
                },
                disabled: checking,
                title: "让插件市场目录重新对一次版本（页面第一次打开时也会自动查一次）",
                onClick: () => checkUpdates(true),
              }, checking ? "正在检查…" : "检查更新"),
              bulkReady.length > 0
                ? h("button", {
                  type: "button",
                  style: {
                    height: "26px", padding: "0 12px", borderRadius: "999px", cursor: pending.bulk ? "default" : "pointer",
                    fontFamily: "inherit", fontSize: "12.5px", fontWeight: 600,
                    border: "1px solid var(--mp-primary, #2f6bf3)", background: "var(--mp-primary, #2f6bf3)", color: "var(--mp-on-primary, #fff)",
                  },
                  disabled: Boolean(pending.bulk),
                  title: "更新这 " + bulkReady.length + " 个插件（停用的、按路径装的不在内）",
                  onClick: () => setAskBulk({ names: bulkReady.map((item) => item.name) }),
                }, "一键更新 (" + bulkReady.length + ")")
                : null)
            : null,
          (data && data.marketPresent === false) || props.dirBtn
            ? h("div", { style: { marginLeft: "auto", display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" } },
              data && data.marketPresent === false ? h("span", { style: hint }, "没装插件市场也能开关，只是停用写进配置层") : null,
              props.dirBtn || null)
            : null,
          ),
        error ? h(Notice, { tone: "bad" }, error) : null,
        msg ? h(Notice, { tone: "ok", onClose: () => setMsg("") }, msg) : null,
        // 插件健康与兼容性：同类型问题合并成一条红色建议，列出受影响的插件
        Array.isArray(data && data.healthGroups) && data.healthGroups.length > 0
          ? h("div", {
            style: {
              display: "flex", flexDirection: "column", gap: "6px", padding: "8px 10px",
              borderRadius: "8px", border: "1px solid var(--mp-danger, #e5484d)",
              background: "color-mix(in srgb, var(--mp-danger, #e5484d) 10%, var(--mp-card, transparent))",
            },
          },
            h("div", { style: { fontSize: "12.5px", fontWeight: 600, color: "var(--mp-danger, #e5484d)" } },
              "发现 " + (Number(counts.problems || 0) || data.healthGroups.reduce((sum, g) => sum + (g.names ? g.names.length : 0), 0)) + " 个插件有兼容/健康问题"),
            data.healthGroups.map((group) => h("div", { key: "hgroup-" + (group.key || group.code), style: { display: "flex", gap: "6px", alignItems: "baseline", flexWrap: "wrap", fontSize: "12px" } },
              h("span", {
                style: {
                  padding: "0 7px", borderRadius: "999px", color: "var(--mp-on-danger, #fff)",
                  background: group.severity === "warn" ? "var(--mp-warn-bg, #b45309)" : "var(--mp-danger, #e5484d)",
                  whiteSpace: "normal",
                },
              }, group.label + " × " + (group.names ? group.names.length : 0)),
              h("span", { style: { ...hint, wordBreak: "break-word" } },
                (group.names || []).join("、") + (group.suggestion ? " —— 建议：" + group.suggestion : "")),
              String(group.code || "").startsWith("peer-") || Array.isArray(group.dependencies)
                ? h("button", {
                  type: "button",
                  style: {
                    fontFamily: "inherit", fontSize: "11.5px", lineHeight: "18px", padding: "0 8px", borderRadius: "999px", cursor: "pointer",
                    color: "var(--mp-danger, #e5484d)", border: "1px solid var(--mp-danger, #e5484d)", background: "transparent",
                  },
                  title: "查看这些插件具体缺哪些前置依赖，以及本机是没装还是版本不够高",
                  onClick: () => openDeps(),
                }, "查看详情")
                : null)),
          )
          : null,
        !data
          ? h("div", { style: hint }, busy === "load" ? "正在读取本机插件…" : "还没读到插件列表。用页签行的「刷新」重来一次。")
          : ordered.length === 0
            ? h("div", { style: hint }, items.length === 0 ? "这个 profile 里还没有装任何插件。" : "没有符合当前筛选的插件。")
            : h("div", { style: { display: "flex", flexDirection: "column", gap: "2px", maxHeight: compact ? "340px" : "none", overflow: compact ? "auto" : "visible" } },
              sections.map((section) => h("div", { key: "sec-" + section.key, style: { display: "flex", flexDirection: "column", gap: "2px", marginTop: section.label ? "6px" : 0 } },
                section.label
                  ? h("div", { style: { display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" } },
                    h("button", {
                      type: "button",
                      style: { display: "flex", gap: "6px", alignItems: "center", background: "transparent", border: "none", padding: "2px 0", cursor: "pointer", color: "var(--mp-text, var(--dsw-alias-label-primary))", fontSize: "12px", fontWeight: 600, fontFamily: "inherit" },
                      onClick: () => setCollapsed({ ...collapsed, [section.key]: !collapsed[section.key] }),
                    }, (collapsed[section.key] ? "▸ " : "▾ ") + section.label + "（" + section.rows.length + "）"),
                    h("span", { style: { flex: 1 } }),
                    (() => {
                      // 子包不单独开关：只数主插件（transitiveOf 为空），跟批量动作的口径保持一致
                      const heads = section.rows.filter((item) => !item.transitiveOf)
                      const canEnable = heads.filter((item) => item.enabled === false).length
                      const canDisable = heads.filter((item) => item.enabled !== false).length
                      const key = section.key === "__ungrouped" ? "" : section.key
                      return h("div", { style: { display: "flex", gap: "4px", alignItems: "center" } },
                        canEnable > 0
                          ? groupAction("全部启用", canEnable, () => bulkGroup(key, true), {
                            title: "把这一组里还没启用的 " + canEnable + " 个插件打开；子包跟着父插件走，不单独开关",
                            disabled: Boolean(pending["group:" + key]),
                          })
                          : null,
                        canDisable > 0
                          ? groupAction("全部禁用", canDisable, () => bulkGroup(key, false), {
                            title: "把这一组里已启用的 " + canDisable + " 个插件关掉；子包跟着父插件走，不单独开关",
                            danger: true,
                            disabled: Boolean(pending["group:" + key]),
                          })
                          : null)
                    })(),
                    bulk[section.key === "__ungrouped" ? "" : section.key]
                      ? h("span", { style: hint }, "进行中 " + bulk[section.key === "__ungrouped" ? "" : section.key].done + "/" + bulk[section.key === "__ungrouped" ? "" : section.key].total)
                      : null)
                  : null,
                section.label && collapsed[section.key] ? null : section.rows.map(managerBlock)))),
        askBox,
        bulkBox,
        depsBox,
        groupsBox,
        zoomBox)
    }

    function MarketPanel(props) {
      const [kind, setKind] = useState(() => {
        const saved = readMarketUi().kind
        return saved === "plugin" ? saved : "modpack"
      })
      useEffect(() => { saveMarketKind(kind) }, [kind])
      const market = (props.status && props.status.market) || null
      const installed = Boolean(market && market.installed)
      const railBtn = (id, text, note) => h("button", {
        type: "button",
        key: "rail-" + id,
        onClick: () => setKind(id),
        style: {
          display: "flex",
          flexDirection: "column",
          alignItems: "flex-start",
          gap: "2px",
          width: "100%",
          padding: "9px 10px",
          borderRadius: "8px",
          border: kind === id ? "1px solid var(--mp-primary, #4C7DF0)" : "1px solid transparent",
          background: kind === id ? "rgba(76, 125, 240, 0.12)" : "transparent",
          color: "var(--mp-text, var(--dsw-alias-label-primary))",
          cursor: "pointer",
          textAlign: "left",
          fontSize: "13px",
          fontWeight: kind === id ? 600 : 400,
        },
      },
        h("span", null, text),
        note ? h("span", { style: { ...hint, fontSize: "11px", lineHeight: "15px" } }, note) : null)
      const rail = h("div", {
        className: "mp-market-rail",
        style: {
          width: "152px",
          flexShrink: 0,
          display: "flex",
          flexDirection: "column",
          gap: "4px",
          borderRight: "0.5px solid var(--mp-line, var(--dsw-alias-border-l2))",
          paddingRight: "10px",
          position: "sticky",
          top: 0,
        },
      },
        h("span", { style: { ...hint, padding: "0 2px 4px" } }, "大类"),
        railBtn("modpack", "整合包", "打包好的插件组合"),
        railBtn("plugin", "插件", installed ? "接入插件市场" : "需要插件市场"))
      return h("div", { className: "mp-market", style: { display: "flex", gap: "14px", alignItems: "flex-start" } },
        rail,
        h("div", { className: "mp-market-main", style: { flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: "10px" } },
          kind === "plugin" ? h(PluginBrowser, { status: props.status }) : h(ModpackBrowser, props)))
    }

    // 「插件」这一类不自己造目录：直接用插件市场的目录与检索（dsh-plugin-catalog），
    // 没装市场就没有这一层可看——所以先提示去装市场，而不是给一个空列表。
    function PluginBrowser(props) {
      const market = (props.status && props.status.market) || null
      const installed = Boolean(market && market.installed)
      const pluginSnap = readMarketUi().plugin || {}
      const [query, setQuery] = useState(typeof pluginSnap.query === "string" ? pluginSnap.query : "")
      const [category, setCategory] = useState(typeof pluginSnap.category === "string" ? pluginSnap.category : "all")
      const [sort, setSort] = useState(typeof pluginSnap.sort === "string" ? pluginSnap.sort : "market")
      const [items, setItems] = useState(Array.isArray(pluginSnap.items) ? pluginSnap.items : [])
      const [total, setTotal] = useState(Number(pluginSnap.total) || 0)
      const [page, setPage] = useState(Number(pluginSnap.page) || 1)
      const [hasMore, setHasMore] = useState(pluginSnap.hasMore === true)
      const [chips, setChips] = useState(Array.isArray(pluginSnap.chips) && pluginSnap.chips.length ? pluginSnap.chips : [{ id: "all", label: "全部", count: 0 }])
      const [loading, setLoading] = useState(false)
      const [error, setError] = useState("")
      const [view, setView] = useState(pluginSnap.view === "detail" && pluginSnap.detail ? "detail" : "list")
      const [detail, setDetail] = useState(pluginSnap.detail || null)
      const [installing, setInstalling] = useState("")
      const [installMsg, setInstallMsg] = useState("")
      // 第一屏如果有上次留下的列表，就别再打一次请求（会闪一下、还把页码冲回 1）
      const restoredPlugins = useRef(Array.isArray(pluginSnap.items) && pluginSnap.items.length > 0)
      const applyItems = (data, append) => {
        const next = Array.isArray(data.items) ? data.items : []
        setItems(append ? (prev) => prev.concat(next) : next)
        setTotal(Number(data.total) || 0)
        setHasMore(Boolean(data.hasMore))
        if (Array.isArray(data.categories)) {
          setChips([{ id: "all", label: "全部", count: (data.summary && data.summary.count) || Number(data.total) || 0 }]
            .concat(data.categories.map((c) => ({ id: c.label, label: c.label, count: c.count || 0 }))))
        }
      }
      // 分类直接沿用插件市场目录的口径：服务端按 label 过滤，前端只拿一页
      // 退出程序前一直留着：搜索框文字、分类、排序、页码与已读到的列表
      useEffect(() => {
        saveMarketUi("plugin", { query, category, sort, items, total, page, hasMore, chips, view, detail })
      }, [query, category, sort, items, total, page, hasMore, chips, view, detail])
      useEffect(() => {
        if (!installed) return undefined
        if (restoredPlugins.current) { restoredPlugins.current = false; return undefined }
        let alive = true
        const timer = setTimeout(() => {
          setLoading(true)
          api("/catalog/search", { query, category, sort, page: 1, pageSize: 20 })
            .then((data) => {
              if (!alive) return
              applyItems(data, false)
              setPage(1)
              setError(data && data.ok === false ? (data.error || "") : "")
            })
            .catch((e) => { if (alive) setError((e && e.message) || String(e)) })
            .finally(() => { if (alive) setLoading(false) })
        }, 220)
        return () => { alive = false; clearTimeout(timer) }
      }, [installed, query, category, sort])
      const loadMore = async () => {
        if (!hasMore || loading) return
        setLoading(true)
        try {
          const data = await api("/catalog/search", { query, category, sort, page: page + 1, pageSize: 20 })
          if (data && data.ok) { applyItems(data, true); setPage(page + 1) }
        } catch (e) {
          setError((e && e.message) || String(e))
        } finally {
          setLoading(false)
        }
      }
      // 装 / 更新：同一来源（npm 上的 name@version），服务端优先走宿主插件管理器，失败退回命令行
      const installOne = async (item) => {
        if (!item || !item.name || installing) return
        setInstalling(item.name)
        setInstallMsg("")
        try {
          const data = await withAgentConfirm((extra) => api("/plugin/install", { name: item.name, version: item.version || "", ...extra }), "安装这个插件")
          if (data && data.ok) {
            const wasUpdate = item.installed && item.updateAvailable
            setInstallMsg((wasUpdate ? "已更新：" : "已装好：") + item.name + (data.restartRequired ? "（重启 DSH 后生效）" : "（已生效）"))
            const fresh = await api("/catalog/search", { query, category, sort, page: 1, pageSize: 20 })
            if (fresh) {
              applyItems(fresh, false)
              setPage(1)
              const after = (Array.isArray(fresh.items) ? fresh.items : []).find((row) => row.name === item.name)
              if (after) setDetail((prev) => (prev && prev.name === item.name ? after : prev))
            }
          } else {
            setInstallMsg("没装成：" + ((data && (data.error || data.application)) || "未知原因"))
          }
        } catch (e) {
          setInstallMsg("没装成：" + ((e && e.message) || String(e)))
        } finally {
          setInstalling("")
        }
      }
      const isLatest = (item) => Boolean(item.installed && item.version && item.localVersion && item.version === item.localVersion)
      const installLabel = (item) => {
        if (installing === item.name) return "安装中…"
        if (!item.installed) return "下载并安装"
        if (item.updateAvailable) return "更新到 " + item.version
        if (isLatest(item)) return "重新安装"
        return "重新安装"
      }
      const versionLine = (item) => {
        if (!item.installed) return "本机还没装；市场版 v" + (item.version || "未知")
        if (isLatest(item)) return "已是当前最新版（v" + item.version + "）"
        if (item.updateAvailable) return "本机 v" + (item.localVersion || "?") + "，市场有新版 v" + item.version
        return "本机已装 v" + (item.localVersion || item.version || "?")
      }
      const openDetail = (item) => { setDetail(item); setView("detail"); setInstallMsg("") }
      if (view === "detail" && detail) {
        const item = detail
        const latest = isLatest(item)
        return h("div", { style: { display: "flex", flexDirection: "column", gap: "10px" } },
          h("div", { style: row },
            h("button", { type: "button", style: chipBtn, onClick: () => setView("list") }, "← 返回列表"),
            h("span", { style: { ...strong, fontSize: "15px" } }, item.title || item.name),
            h(Tag, null, item.categoryLabel || item.category || "其它"),
            h("span", { style: { ...hint, marginLeft: "auto" } }, item.name)),
          h("div", { style: { border: "1px solid var(--mp-line, var(--dsw-alias-border-l2))", borderRadius: "10px", padding: "14px", display: "flex", flexDirection: "column", gap: "10px" } },
            h("div", { style: row },
              h("span", { style: { ...hint, color: latest ? "var(--mp-ok, var(--dsw-alias-state-success-primary, #2bb673))" : (item.updateAvailable ? "var(--mp-primary, #4C7DF0)" : "inherit") } }, versionLine(item)),
              item.owner ? h("span", { style: hint }, "作者 " + item.owner) : null,
              item.publishedAt ? h("span", { style: hint }, "发布 " + item.publishedAt) : null,
              h("span", { style: { ...hint, marginLeft: "auto" } }, item.version ? "市场版 v" + item.version : "")),
            h("div", { style: { fontSize: "12.5px", lineHeight: "20px" } }, item.description || "插件市场里没写说明。"),
            item.homepage || item.repository ? h("span", { style: { ...hint, wordBreak: "break-all" } }, item.homepage || item.repository) : null,
            h("div", { style: row },
              h("button", {
                type: "button",
                style: { ...(latest ? btn : btnPrimary), padding: "7px 20px", fontSize: "13px", fontWeight: 600 },
                disabled: Boolean(installing),
                title: item.name + (item.version ? "@" + item.version : "") + "（来源与插件市场一致）",
                onClick: () => installOne(item),
              }, installLabel(item)),
              latest ? h("span", { style: hint }, "已是当前最新版；想再装一遍也可以。") : null,
              item.updateAvailable ? h("span", { style: { ...hint, color: "var(--mp-primary, #4C7DF0)" } }, "本机 v" + (item.localVersion || "?") + " → v" + item.version) : null),
            installMsg ? h("div", { style: { ...hint, color: /没装成/u.test(installMsg) ? "var(--mp-danger, #ff6b6b)" : "var(--mp-ok, var(--dsw-alias-state-success-primary, #2bb673))" } }, installMsg) : null,
            h("div", { style: hint }, "装完插件市场认成市场版（依赖写成 名字@版本）；卸载仍去插件市场里做。")),
          h("div", { style: hint }, "点「返回列表」回到刚才那页，搜索与分类都还在。"))
      }
      if (!installed) {
        return h("div", { style: { border: "1px dashed var(--mp-line, var(--dsw-alias-border-l2))", borderRadius: "10px", padding: "16px", display: "flex", flexDirection: "column", gap: "8px" } },
          h("span", { style: strong }, "请先安装插件市场"),
          h("span", { style: hint }, "「插件」这一类直接读插件市场（dshmarket）的目录与检索，功能基于插件市场；没装就没有这一层可看。"),
          h("span", { style: hint }, "装好插件市场后回到这里，左边这一项会变成「接入插件市场」，列表也就有了。"))
      }
      return h("div", { style: { display: "flex", flexDirection: "column", gap: "10px" } },
        h("div", { style: { border: "1px solid var(--mp-line, var(--dsw-alias-border-l2))", borderRadius: "10px", padding: "12px", display: "flex", flexDirection: "column", gap: "8px" } },
          h("div", { style: { ...row, justifyContent: "space-between" } },
            h("span", { style: { ...strong, fontSize: "13px" } }, "搜索插件"),
            h("span", { style: hint }, "跟打包页同一套：分类、搜索、已装优先；目录与检索都来自插件市场（dsh-plugin-catalog）")),
          h("div", { className: "mp-search mp-search-plugin", style: { display: "grid", gridTemplateColumns: "minmax(160px, 1fr) 160px 120px", gap: "8px", alignItems: "center" } },
            h("input", {
              type: "search",
              value: query,
              placeholder: "插件名 / 作者 / 描述（例如 记忆、壁纸、侧边栏）",
              onChange: (event) => setQuery(event.target.value),
              style: { height: "30px", borderRadius: "6px", border: "1px solid var(--mp-line, var(--dsw-alias-border-l2))", background: "var(--mp-card-soft, transparent)", color: "var(--mp-text, var(--dsw-alias-label-primary))", fontSize: "12.5px", padding: "0 8px" },
            }),
            h("select", {
              value: sort,
              onChange: (event) => setSort(event.target.value),
              style: { height: "30px", borderRadius: "6px", border: "1px solid var(--mp-line, var(--dsw-alias-border-l2))", background: "var(--mp-card-soft, transparent)", color: "var(--mp-text, var(--dsw-alias-label-primary))", fontSize: "12.5px" },
            }, [["market", "按相关度"], ["new", "最新发布"], ["name", "按名字"]].map(([value, text]) => h("option", { key: value, value }, text))),
            h("span", { style: { ...hint, textAlign: "right" } }, loading ? "搜索中…" : "共 " + total + " 个")),
          h(CategoryChips, { chips, value: category, onChange: setCategory })),
        error ? h("div", { style: { ...hint, color: "var(--mp-danger, #ff6b6b)", lineHeight: "19px" } }, String(error)) : null,
        loading && items.length === 0 ? h("div", { style: { ...hint, padding: "14px 2px" } }, "正在读取插件目录…") : null,
        !loading && items.length === 0 && !error
          ? h("div", { style: { border: "1px dashed var(--mp-line, var(--dsw-alias-border-l2))", borderRadius: "10px", padding: "16px", display: "flex", flexDirection: "column", gap: "6px" } },
            h("span", { style: strong }, query ? "没有匹配的插件" : "插件目录还是空的"),
            h("span", { style: hint }, query ? "换个说法试试：插件名、作者名、描述里的词都能搜。" : "插件市场还没建过目录索引：去插件市场里刷一次，或等它自己更新。"))
          : null,
        h("div", { style: { border: "1px solid var(--mp-line, var(--dsw-alias-border-l2))", borderRadius: "10px", overflow: "hidden" } },
          items.map((item) => h("div", {
            key: "plug-" + item.name,
            onClick: () => openDetail(item),
            title: "点开看详情与下载",
            style: { display: "flex", flexDirection: "column", gap: "3px", padding: "9px 12px", borderBottom: "0.5px solid var(--mp-line, var(--dsw-alias-border-l2))", cursor: "pointer" },
          },
            h("div", { style: row },
              h("span", { style: { fontSize: "13px", fontWeight: 600 } }, item.title || item.name),
              h(Tag, null, item.categoryLabel || item.category || "其它"),
              item.installed ? h("span", { style: { ...hint, color: "var(--mp-ok, var(--dsw-alias-state-success-primary, #2bb673))" } }, "本机已装" + (item.updateAvailable ? "（市场版 " + item.version + " 更新）" : "")) : null,
              h("span", { style: { ...hint, marginLeft: "auto" } }, item.version ? "v" + item.version : ""),
              h("span", { style: { ...hint, flexShrink: 0, color: item.updateAvailable ? "var(--mp-primary, #4C7DF0)" : undefined } }, isLatest(item) ? "已是最新版本" : (item.installed ? "可更新" : "")),
              h("span", { style: { ...chipBtn, flexShrink: 0 } }, "查看 ›")),
            h("span", { style: hint }, item.description || "作者没写说明。"),
            h("span", { style: { ...hint, fontSize: "11.5px" } }, item.name)))),
        hasMore ? h("div", { style: row },
          h("button", { type: "button", style: btn, disabled: loading, onClick: loadMore }, loading ? "读取中…" : "加载更多")) : null,
        installMsg ? h("div", { style: { ...hint, color: /没装成/u.test(installMsg) ? "var(--mp-danger, #ff6b6b)" : "var(--mp-ok, var(--dsw-alias-state-success-primary, #2bb673))" } }, installMsg) : null,
        h("div", { style: hint }, "装与更新就在这里做：来源跟插件市场一致（npm 上的 名字@版本），装完市场认成市场版；卸载仍去插件市场里做。"))
    }

    // ===== [区块] 社区资源：一键上传（别人也能用，不需要 LLM token） =====
    const UPLOAD_CATEGORIES = ["工作办公", "性能优化", "界面美化", "实用功能", "开发调试", "娱乐休闲", "学习资料", "其它", "水槽"]

    function bytesToBase64(buffer) {
      const bytes = new Uint8Array(buffer)
      let binary = ""
      const chunk = 0x8000
      for (let i = 0; i < bytes.length; i += chunk) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk))
      }
      return window.btoa(binary)
    }

    function UploadPanel(props) {
      // 凭据不跟着页面走：离开这一页就请服务端把它从内存里丢掉，下次进来必须重新填
      useEffect(() => () => {
        api("/upload/token", { token: "" }).catch(() => {})
      }, [])
      const [status, setStatus] = useState(null)
      const [token, setToken] = useState("")
      const [busy, setBusy] = useState("")
      const [error, setError] = useState("")
      const [msg, setMsg] = useState("")
      const [fileBase64, setFileBase64] = useState("")
      const [filePath, setFilePath] = useState("")
      const [fileName, setFileName] = useState("")
      const [preview, setPreview] = useState(null)
      const [fields, setFields] = useState({ name: "", author: "", description: "", homepage: "" })
      const [category, setCategory] = useState("实用功能")
      const [host, setHost] = useState("repo")
      const [repoInput, setRepoInput] = useState("")
      const [tagInput, setTagInput] = useState("")
      const [cover, setCover] = useState("")
      const [coverSrc, setCoverSrc] = useState("")   // 原图（还没裁）
      const [coverZoom, setCoverZoom] = useState(1)
      const [coverOffset, setCoverOffset] = useState({ x: 0, y: 0 })
      const [coverSize, setCoverSize] = useState(512)
      const coverDrag = useRef(null)
      const coverFrameRef = useRef(null)
      const [coverErr, setCoverErr] = useState("")
      const [localPack, setLocalPack] = useState(null)
      const [previewBusy, setPreviewBusy] = useState("")
      const coverRef = useRef(null)
      const [dir, setDir] = useState("")
      const [dirItems, setDirItems] = useState([])
      const [dirErr, setDirErr] = useState("")
      const fileRef = useRef(null)

      const load = async () => {
        try {
          const data = await api("/upload/status")
          setStatus(data)
        } catch (e) {
          setError((e && e.message) || String(e))
        }
      }
      useEffect(() => { load() }, [])

      const saveToken = async () => {
        setBusy("token"); setError(""); setMsg("")
        try {
          const data = await api("/upload/token", { token: token.trim() })
          if (!data || data.ok !== true) throw new Error((data && data.error) || "没存上")
          setToken("")
          setMsg(data.configured ? "已放进内存：登录为 " + data.login + "（不写盘，上传结束立刻清除；下次上传要重填）" : "已清掉内存里的凭据")
          await load()
        } catch (e) {
          setError((e && e.message) || String(e))
        } finally { setBusy("") }
      }

      const readPreview = async (body) => {
        const data = await api("/upload/preview", body, 60000)
        if (!data || data.ok !== true) throw new Error((data && data.error) || "读不了这个包")
        setPreview(data)
        setFields({
          name: String((data.fields && data.fields.name) || ""),
          author: String((data.fields && data.fields.author) || ""),
          description: String((data.fields && data.fields.description) || ""),
          homepage: String((data.fields && data.fields.homepage) || ""),
        })
        if (data.fileName) setFileName(data.fileName)
      }

      const readFile = async (picked) => {
        if (!picked) return
        if (!/\.dshpack$/iu.test(picked.name || "")) { setError("只认 .dshpack 整合包"); return }
        setBusy("read"); setError(""); setMsg(""); setPreview(null)
        setFilePath("")
        try {
          const buffer = await picked.arrayBuffer()
          const base64 = bytesToBase64(buffer)
          setFileBase64(base64)
          setFileName(picked.name)
          await readPreview({ fileName: picked.name, base64 })
        } catch (e) {
          setError((e && e.message) || String(e))
          setPreview(null)
        } finally { setBusy("") }
      }

      const readPath = async (target) => {
        if (!target) return
        setBusy("read"); setError(""); setMsg(""); setPreview(null)
        setFileBase64("")
        try {
          await readPreview({ file: target })
          setFilePath(target)
          setFileName(String(target).split(/[\\/]/u).pop() || target)
        } catch (e) {
          setError((e && e.message) || String(e))
          setPreview(null)
        } finally { setBusy("") }
      }

      const browseFolder = async () => {
        if (typeof pickDirectoryHost !== "function") {
          setDirErr("这个环境没有系统目录选择器：用「选择文件…」或者把包放进插件自己的 packs 目录")
          return
        }
        setBusy("dir"); setDirErr("")
        try {
          const picked = await pickDirectoryHost()
          if (!picked) return
          setDir(picked)
          const data = await api("/packs", { dir: picked })
          setDirItems(Array.isArray(data.items) ? data.items : [])
          setDirErr(String(data.error || ""))
        } catch (e) {
          setDirErr((e && e.message) || String(e))
        } finally { setBusy("") }
      }

      const clearFile = () => {
        setFileBase64(""); setFilePath(""); setFileName(""); setPreview(null)
        setFields({ name: "", author: "", description: "", homepage: "" })
        setDirItems([]); setError(""); setMsg("")
      }

      // 封面：只收 PNG/JPG，读成 data URL，前端先拦一遍大小（服务端还会再拦一次）
      const pickCover = async (picked) => {
        if (!picked) return
        setCoverErr("")
        if (!/image\/(png|jpeg)/iu.test(picked.type || "")) { setCoverErr("只收 PNG 或 JPG"); return }
        if (picked.size > 300 * 1024) { setCoverErr("图片 " + Math.round(picked.size / 1024) + " KB，超过 300 KB；建议 512×512 以内"); return }
        try {
          const url = await new Promise((resolve, reject) => {
            const reader = new FileReader()
            reader.onload = () => resolve(String(reader.result || ""))
            reader.onerror = () => reject(new Error("读不了这张图"))
            reader.readAsDataURL(picked)
          })
          setCoverSrc(url)
          setCoverZoom(1)
          setCoverOffset({ x: 0, y: 0 })
          setCover("")
        } catch (e) {
          setCoverErr((e && e.message) || String(e))
        }
      }

      // 预览：把这份本地包临时当成社区里的一条，走同一条下载 → 安装路径（不联网、不开 PR）
      // —— 封面裁切：框里拖动挑位置、滑块缩放，应用时只把框里那块导出成正方形 ——
      const COVER_FRAME = 240
      const coverImgStyle = () => ({
        position: "absolute",
        left: "50%",
        top: "50%",
        transform: "translate(-50%, -50%) translate(" + coverOffset.x + "px, " + coverOffset.y + "px) scale(" + coverZoom + ")",
        transformOrigin: "center center",
        maxWidth: "none",
        width: "100%",
        height: "100%",
        objectFit: "cover",
        pointerEvents: "none",
        userSelect: "none",
      })
      const resetCover = () => { setCoverZoom(1); setCoverOffset({ x: 0, y: 0 }) }
      const coverDown = (event) => {
        coverDrag.current = { x: event.clientX, y: event.clientY, ox: coverOffset.x, oy: coverOffset.y }
        if (event.currentTarget && event.currentTarget.setPointerCapture) { try { event.currentTarget.setPointerCapture(event.pointerId) } catch (e) { } }
      }
      const coverMove = (event) => {
        const drag = coverDrag.current
        if (!drag) return
        setCoverOffset({ x: drag.ox + (event.clientX - drag.x), y: drag.oy + (event.clientY - drag.y) })
      }
      const coverUp = () => { coverDrag.current = null }
      const applyCover = () => {
        setCoverErr("")
        if (!coverSrc) { setCoverErr("先选一张图"); return }
        const image = new window.Image()
        image.onload = () => {
          try {
            const size = coverSize
            const canvas = window.document.createElement("canvas")
            canvas.width = size
            canvas.height = size
            const ctx = canvas.getContext("2d")
            if (!ctx) throw new Error("浏览器不支持 canvas")
            const frame = COVER_FRAME
            const scale = Math.max(size / image.naturalWidth, size / image.naturalHeight) * coverZoom
            const width = image.naturalWidth * scale
            const height = image.naturalHeight * scale
            const left = size / 2 - width / 2 + (coverOffset.x / frame) * size
            const top = size / 2 - height / 2 + (coverOffset.y / frame) * size
            ctx.fillStyle = "#000" // lint-allow-color：canvas 只认具体色值，不解析 var()
            ctx.fillRect(0, 0, size, size)
            ctx.drawImage(image, left, top, width, height)
            const url = canvas.toDataURL("image/png")
            const bytes = Math.round((url.length - "data:image/png;base64,".length) * 3 / 4)
            if (bytes > 300 * 1024) { setCoverErr("裁出来的图 " + Math.round(bytes / 1024) + " KB，超过 300 KB；换小一点的规格或缩小一点再试"); return }
            setCover(url)
          } catch (e) {
            setCoverErr((e && e.message) || String(e))
          }
        }
        image.onerror = () => setCoverErr("这张图读不出来")
        image.src = coverSrc
      }

      const previewLocal = async () => {
        if (!fileBase64 && !filePath) { setError("先选一个 .dshpack"); return }
        setPreviewBusy("preview"); setError(""); setMsg(""); setLocalPack(null)
        try {
          const data = await api("/market/preview", {
            ...(fileBase64 ? { base64: fileBase64 } : { file: filePath }),
            fileName,
            name: fields.name,
            description: fields.description,
            category,
            cover: cover || undefined,
          }, 120000)
          if (!data || data.ok !== true) throw new Error((data && data.error) || "预览失败")
          setLocalPack(data.pack)
          if (typeof props.onPreview === "function") props.onPreview(data.pack)
          setMsg("下面就是它在社区里的样子（本地模拟，还没上传）；两个按钮都走真实的下载与安装流程")
        } catch (e) {
          setError((e && e.message) || String(e))
        } finally { setPreviewBusy("") }
      }

      const submit = async (dryRun) => {
        if (!preview) { setError("先选一个包"); return }
        if (!category) { setError("选一个类型"); return }
        setBusy("submit"); setError(""); setMsg("")
        try {
          const data = await api("/upload/submit", {
            fileName,
            ...(fileBase64 ? { base64: fileBase64 } : { file: filePath }),
            category,
            edits: fields,
            homepage: fields.homepage,
            host,
          ...(dryRun ? { dryRun: true } : {}),
            ...(cover ? { cover } : {}),
            ...(host === "release" ? { repo: repoInput.trim(), tag: tagInput.trim() } : {}),
          }, 60000)
          if (!data || data.ok !== true) throw new Error((data && data.error) || "没提交成功")
          const job = (data && data.job) || null
          setMsg("已开始" + (job && job.id ? "（任务 " + job.id + "）" : "") + "：进度显示在左下角悬浮窗；完成后那一行会变成「打开 PR」，卡住会出现「我已知晓」。")
          setToken("")
          await load()
        } catch (e) {
          setError((e && e.message) || String(e))
        } finally { setBusy("") }
      }

      const configured = Boolean(status && status.configured)
      const repo = (status && status.repo) || "Vesna-Strivozha-cn/dsh-modpack-catalog"
      const changed = preview ? ["name", "author", "description", "homepage"].filter((key) => String(fields[key] || "").trim() !== String((preview.fields && preview.fields[key]) || "").trim()) : []
      const fmt = preview ? (preview.format === "hybrid" ? "混合包" : "轻量包") : ""
      const sum = (preview && preview.summary) || {}
      const pluginItems = (preview && Array.isArray(preview.pluginList)) ? preview.pluginList : []
      const addLabel = preview ? (preview.format === "hybrid" ? "有自定义" : "无修改") : ""

      // 步骤外壳：编号圆点 + 标题 + 右侧状态
      const stepCard = (no, title, statusNode, body) => h("div", { style: { ...box, display: "flex", flexDirection: "column", gap: "10px", background: "var(--mp-hover, var(--dsw-alias-bg-layer-2, transparent))" } },
        h("div", { style: { ...row, gap: "8px" } },
          h("div", { style: { width: "20px", height: "20px", borderRadius: "10px", background: "var(--mp-primary, #4C7DF0)", color: "var(--mp-on-primary, #fff)", fontSize: "11px", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700, flexShrink: 0 } }, String(no)),
          h("div", { style: { ...strong, fontSize: "13px" } }, title),
          h("span", { style: { marginLeft: "auto" } }, statusNode)),
        body)

      const pluginRow = (item) => h("div", { style: { ...row, gap: "6px", padding: "5px 0", borderTop: "0.5px solid var(--mp-line, var(--dsw-alias-border-l2))" } },
        h("span", { style: { ...strong, fontSize: "12.5px" } }, item.name),
        h("span", { style: hint }, item.latest ? "市场最新（装的时候按名字取）" : "@" + item.version),
        item.group ? h(Tag, { color: "var(--mp-primary, #4C7DF0)" }, "组：" + item.group) : null,
        h(Tag, { color: item.configMode === "custom" ? "var(--mp-warn, #ffb020)" : undefined }, item.configMode === "custom" ? "自定义配置" + (item.configKeys ? " · " + item.configKeys + " 项" : "") : "默认配置"),
        item.dataIncluded ? h(Tag, { color: "var(--mp-ok, var(--dsw-alias-state-success-primary, #2bb673))" }, "带数据" + (item.dataRedacted ? " · 擦除 " + item.dataRedacted + " 处" : "")) : null,
        item.embedded ? h(Tag, null, "本体在包里") : null)

      return h("div", { style: { display: "flex", flexDirection: "column", gap: "12px" } },
        h("div", { style: row },
          h("button", { type: "button", style: chipBtn, onClick: props.onBack }, "← 返回"),
          h("span", { style: { ...strong, fontSize: "15px" } }, "上传我的整合包"),
          h(Tag, null, "一键提 PR"),
          h("span", { style: { ...hint, marginLeft: "auto" } }, "目录：" + repo)),
        h("div", { style: hint }, "打包好一份轻量包或混合包，在这里选它：插件自己算 sha256、写条目，再用你的 GitHub 账号 fork 目录仓库、开一个 PR。全程本机发请求，不消耗模型 token。凭据只在内存里，上传结束（成功或失败）立刻丢掉，所以每次都要重填。"),

        stepCard(1, "GitHub 凭据",
          configured ? h(Tag, { color: "var(--mp-ok, var(--dsw-alias-state-success-primary, #2bb673))" }, "已就绪") : h(Tag, null, "待填"),
          h("div", { style: { display: "flex", flexDirection: "column", gap: "8px" } },
            h("div", { style: hint }, configured ? ("本次已放进内存" + (status && status.login ? "：登录为 " + status.login : "") + "（上传结束就会清掉）") : "classic token 勾 repo 就够；fine-grained 要 contents 与 pull requests 读写。只放内存，不写盘"),
            h("div", { style: row },
              h("input", {
                type: "password",
                style: { ...input, flex: "1 1 320px" },
                placeholder: configured ? "要换一个就粘贴新的 token" : "ghp_… 或 github_pat_…",
                value: token,
                onChange: (e) => setToken(e.target.value),
              }),
              h("button", { type: "button", style: btnPrimary, disabled: busy !== "" || !token.trim(), onClick: saveToken }, busy === "token" ? "保存中…" : "保存"),
              configured ? h("button", { type: "button", style: btn, disabled: busy !== "", onClick: () => { setToken(""); saveToken() } }, "清除") : null))),

        stepCard(2, "选包",
          preview ? h(Tag, { color: "var(--mp-ok, var(--dsw-alias-state-success-primary, #2bb673))" }, "已读取") : h(Tag, null, busy === "read" ? "读取中" : "待选"),
          h("div", { style: { display: "flex", flexDirection: "column", gap: "10px" } },
            h("div", { style: row },
              h("input", {
                type: "file",
                accept: ".dshpack",
                ref: fileRef,
                style: { display: "none" },
                onChange: (e) => {
                  const picked = e && e.target && e.target.files ? e.target.files[0] : null
                  readFile(picked)
                  if (e && e.target) e.target.value = ""
                },
              }),
              h("button", { type: "button", style: btn, disabled: busy !== "", onClick: () => { if (fileRef.current) fileRef.current.click() } }, busy === "read" ? "读取中…" : (preview ? "换一个文件…" : "选择文件…")),
              h("button", { type: "button", style: btn, disabled: busy !== "", onClick: browseFolder }, "浏览文件夹…"),
              preview ? h("button", { type: "button", style: btn, disabled: busy !== "", onClick: clearFile }, "清除") : null),
            preview
              ? h("div", { style: { ...box, padding: "10px 12px", background: "var(--mp-card-soft, var(--dsw-alias-bg-layer-1, transparent))", display: "flex", flexDirection: "column", gap: "6px" } },
                  h("div", { style: row },
                    h("span", { style: { ...strong, fontSize: "13px" } }, fileName),
                    h(Tag, { color: preview.format === "hybrid" ? "var(--mp-accent, #a855f7)" : "var(--mp-primary, #4C7DF0)" }, fmt),
                    h(Tag, null, addLabel),
                    h(Tag, null, (preview.plugins || 0) + " 个插件")),
                  h("div", { style: hint }, Math.round((preview.size || 0) / 1024) + " KB · sha256 " + String(preview.sha256 || "").slice(0, 16) + "… · " + (pluginItems.filter((item) => item.embedded).length > 0 ? "带本体 " + pluginItems.filter((item) => item.embedded).length + " 个" : "不带本体，装的时候按版本取")))
              : h("div", { style: hint }, busy === "read" ? "正在读清单…" : "还没选包：可以直接选文件，也可以用「浏览文件夹…」从某个目录里挑（跟安装页一样）"),
            dirItems.length > 0
              ? h("div", { style: { display: "flex", flexDirection: "column", gap: "4px" } },
                  h("div", { style: hint }, "这个目录里的整合包（点一个就读）：" + (dir ? " " + dir : "")),
                  dirItems.slice(0, 8).map((item) => h("button", {
                    key: "dir-" + item.name,
                    type: "button",
                    style: { ...chipBtn, textAlign: "left" },
                    onClick: () => readPath(item.path),
                  }, item.name + " · " + Math.round(Number(item.size || 0) / 1024) + " KB")))
              : null,
            dirErr ? h("div", { style: { ...hint, color: "var(--mp-danger, #ff6b6b)" } }, dirErr) : null)),

        preview
          ? h(FoldBox, {
              title: "这个包里大致有什么",
              defaultOpen: true,
              summary: [h(Tag, { color: preview.format === "hybrid" ? "var(--mp-accent, #a855f7)" : "var(--mp-primary, #4C7DF0)" }, fmt), h(Tag, null, (preview.plugins || 0) + " 个插件")],
              hint: "展开",
              collapsedNote: (preview.plugins || 0) + " 个插件" + (sum.configMode === "custom" ? " · " + sum.configCount + " 个带自定义配置" : " · 全部默认配置") + (sum.dataCount ? " · " + sum.dataCount + " 个带数据" : "") + (sum.redacted ? " · 擦除 " + sum.redacted + " 处凭据" : "") + "（点标题展开）",
            },
            h("div", { style: { display: "flex", flexDirection: "column", gap: "4px" } },
              h("div", { style: row },
                h(Tag, { color: sum.configMode === "custom" ? "var(--mp-warn, #ffb020)" : "var(--mp-ok, var(--dsw-alias-state-success-primary, #2bb673))" }, sum.configMode === "custom" ? "有自定义配置：" + sum.configCount + " 个" : "全部默认配置"),
                sum.dataCount ? h(Tag, { color: "var(--mp-ok, var(--dsw-alias-state-success-primary, #2bb673))" }, "带数据：" + sum.dataCount + " 个") : h(Tag, null, "不带数据"),
                sum.redacted ? h(Tag, { color: "var(--mp-warn, #ffb020)" }, "擦除凭据：" + sum.redacted + " 处") : null,
                (sum.groups && sum.groups.length) ? h(Tag, { color: "var(--mp-primary, #4C7DF0)" }, "分组：" + sum.groups.join("、")) : null),
              h("div", { style: { ...hint, marginTop: "4px" } }, "每个插件默认都是「默认配置」；打包时单独选成「自定义配置」或带上了数据/凭据的，会在下面单独标出来。这里只数清单里的顶层插件，插件自己带的组件不算。"),
              pluginItems.length > 0
                ? pluginItems.map((item) => h("div", { key: "pv-" + item.name }, pluginRow(item)))
                : h("div", { style: hint }, "清单里没有插件？这个包可能不是用本插件打的。")))
          : null,

        preview
          ? stepCard(3, "改一下词条", changed.length > 0 ? h(Tag, { color: "var(--mp-primary, #4C7DF0)" }, "将改 " + changed.length + " 项") : h(Tag, null, "不改"),
              h("div", { style: { display: "flex", flexDirection: "column", gap: "8px" } },
                h("div", { style: hint }, "名称、作者、简介、主页如果改过，会写回包里的 dsh-modpack.json，再重算 sha256 与条目——目录里显示的、别人装到的都是改后的内容。"),
                h("div", { style: row },
                  h("input", { style: { ...input, flex: "1 1 220px" }, placeholder: "名称", value: fields.name, onChange: (e) => setFields({ ...fields, name: e.target.value }) }),
                  h("input", { style: { ...input, flex: "1 1 160px" }, placeholder: "作者", value: fields.author, onChange: (e) => setFields({ ...fields, author: e.target.value }) })),
                h("textarea", {
                  style: { ...input, minHeight: "76px", resize: "vertical", padding: "6px 8px", lineHeight: "18px" },
                  placeholder: "简介：这包是做什么的、适合谁",
                  value: fields.description,
                  onChange: (e) => setFields({ ...fields, description: e.target.value }),
                }),
                h("div", { style: row },
                  h("input", { style: { ...input, flex: "1 1 240px" }, placeholder: "项目主页（可不填）", value: fields.homepage, onChange: (e) => setFields({ ...fields, homepage: e.target.value }) }),
                  h("select", { style: { ...input, maxWidth: "200px" }, value: category, onChange: (e) => setCategory(e.target.value) },
                    UPLOAD_CATEGORIES.map((name) => h("option", { key: "cat-" + name, value: name }, name)))),
                changed.length > 0
                  ? h("div", { style: { ...hint, color: "var(--mp-primary, #4C7DF0)" } }, "会改：" + changed.map((key) => (({ name: "名称", author: "作者", description: "简介", homepage: "主页" })[key])).join("、"))
                  : h("div", { style: hint }, "没改任何一项：按包里的清单原样提交。")))
          : null,

        stepCard(5, "封面图（可选）", h(Tag, null, cover ? "已裁好 " + coverSize + "×" + coverSize : (coverSrc ? "待裁切" : "没有封面")),
          h("div", { style: { display: "flex", flexDirection: "column", gap: "8px" } },
            h("div", { style: hint }, "PNG / JPG。先选图，再在框里拖动、缩放挑出要上传的部分；上传时只传框里这一块（输出 " + coverSize + "×" + coverSize + "，PNG，300 KB 以内）。它会出现在社区列表与详情里。"),
            h("div", { style: row },
              h("input", { ref: coverRef, type: "file", accept: "image/png,image/jpeg", style: { display: "none" }, onChange: (e) => { const f = e.target.files && e.target.files[0]; if (coverRef.current) coverRef.current.value = ""; pickCover(f) } }),
              h("button", { type: "button", style: btn, onClick: () => { if (coverRef.current) coverRef.current.click() } }, coverSrc ? "换一张" : "选择图片…"),
              h("span", { style: hint }, "规格"),
              h("select", { style: { ...input, maxWidth: "120px" }, value: String(coverSize), onChange: (e) => setCoverSize(Number(e.target.value)) },
                [256, 512].map((size) => h("option", { key: "cs-" + size, value: String(size) }, size + "×" + size))),
              cover ? h("button", { type: "button", style: btn, onClick: () => { setCover(""); setCoverSrc("") } }, "去掉") : null),
            coverSrc
              ? h("div", { style: { display: "flex", gap: "12px", alignItems: "flex-start", flexWrap: "wrap" } },
                  h("div", {
                    ref: coverFrameRef,
                    onPointerDown: coverDown,
                    onPointerMove: coverMove,
                    onPointerUp: coverUp,
                    onPointerCancel: coverUp,
                    style: { position: "relative", width: COVER_FRAME + "px", height: COVER_FRAME + "px", overflow: "hidden", borderRadius: "10px", border: "1px solid var(--mp-primary, #4C7DF0)", background: "var(--mp-text, #000)", cursor: "grab", touchAction: "none", flex: "0 0 auto" },
                  },
                    h("img", {
                      src: coverSrc,
                      alt: "",
                      draggable: false,
                      style: coverImgStyle(),
                    }),
                    h("div", { style: { position: "absolute", inset: 0, border: "2px dashed rgba(255,255,255,0.55)", borderRadius: "10px", pointerEvents: "none" } })),
                  h("div", { style: { display: "flex", flexDirection: "column", gap: "6px", minWidth: "180px" } },
                    h("div", { style: hint }, "拖动图片挑位置；下面的滑块放大 / 缩小。"),
                    h("input", { type: "range", min: "1", max: "3", step: "0.01", value: String(coverZoom), onChange: (e) => setCoverZoom(Number(e.target.value)) }),
                    h("div", { style: row },
                      h("button", { type: "button", style: btnPrimary, onClick: applyCover }, "应用这块"),
                      h("button", { type: "button", style: btn, onClick: resetCover }, "复位")),
                    h("div", { style: hint }, "预览：" + (cover ? "已按上面框里那块生成 " + coverSize + "×" + coverSize + " 的图" : "还没应用"))))
              : null,
            cover ? h("div", { style: row },
              h("img", { src: cover, alt: "", style: { height: "52px", width: "52px", objectFit: "cover", borderRadius: "6px", border: "0.5px solid var(--mp-line, var(--dsw-alias-border-l2))" } }),
              h("span", { style: hint }, "上传的就是这一张（列表 42×42、详情 88×88 都按它缩）")) : null,
            coverErr ? h("div", { style: { ...hint, color: "var(--mp-danger, #ff6b6b)" } }, coverErr) : null,
            h("div", { style: { ...hint, color: "var(--mp-danger, #ff6b6b)" } }, "严禁上传与整合包无关、侵权或违规的图片：目录是公开的，图片会随条目一起公开显示。"))),

        stepCard(6, "预览",
          h(Tag, null, localPack ? "已放进社区列表" : "还没预览"),
          h("div", { style: { display: "flex", flexDirection: "column", gap: "8px" } },
            h("div", { style: hint }, "预览不是在这里看：会把这份包当成社区里的一条放进「整合包」列表顶部，带橙色「测试预览」标记。点进去能走真实的下载到本地 / 下载并安装，但不会上传、不开 PR、不联网。"),
            h("div", { style: row },
              h("button", { type: "button", style: btn, disabled: previewBusy !== "" || busy !== "", onClick: previewLocal }, previewBusy === "preview" ? "准备中…" : "在列表里预览")))),

        stepCard(4, "放在哪",
          h(Tag, null, host === "release" ? "Release 资产" : "目录仓库"),
          h("div", { style: { display: "flex", flexDirection: "column", gap: "8px" } },
            h("div", { style: row },
              h("button", { type: "button", style: host === "repo" ? btnPrimary : btn, onClick: () => setHost("repo") }, "放进目录仓库"),
              h("button", { type: "button", style: host === "release" ? btnPrimary : btn, onClick: () => setHost("release") }, "放进我的 Release（真实下载量）")),
            host === "release"
              ? h("div", { style: { ...box, display: "flex", flexDirection: "column", gap: "6px" } },
                  h("div", { style: hint }, "会传到你自己仓库的 Release 资产里（你必须有这个仓库的写权限）。目录构建时读它的 download_count，列表里就能显示真实下载次数。"),
                  h("div", { style: row },
                    h("input", { style: { ...input, flex: "1 1 240px" }, placeholder: "你的仓库：owner/name", value: repoInput, onChange: (e) => setRepoInput(e.target.value) }),
                    h("input", { style: { ...input, maxWidth: "200px" }, placeholder: "tag（默认 packs-<id>）", value: tagInput, onChange: (e) => setTagInput(e.target.value) })))
              : h("div", { style: hint }, "放进目录仓库最简单：只有这一次 PR，不占你自己的仓库；缺点是没有逐文件下载计数，列表里显示「下载量未统计」。"),
            h("div", { style: hint }, "只收轻量包（无修改）和混合包（有自定义）；完整包请放到发布页。"))),

        h("div", { style: { ...box, display: "flex", flexDirection: "column", gap: "8px", borderColor: "var(--mp-primary, #4C7DF0)" } },
          h("div", { style: row },
            h("button", { type: "button", style: { ...btnPrimary, height: "32px", padding: "0 16px", fontSize: "13px" }, disabled: busy !== "" || !preview || !configured, onClick: () => submit(false) }, busy === "submit" ? "提交中…" : "确认上传（开 PR）"),
            h("button", { type: "button", style: { ...chipBtn, height: "32px", padding: "0 14px", fontSize: "13px" }, disabled: busy !== "" || !preview, title: "把整套检查跑一遍（类型、读包、封面、条目），但不碰 GitHub、不开 PR、不需要凭据", onClick: () => submit(true) }, busy === "dry" ? "演练中…" : "演练一次（不真上传）"),
            h("span", { style: hint }, configured ? (preview ? ("将提交：" + (fields.name || fileName) + " · " + category + " · " + (host === "release" ? "Release" : "目录仓库") + (changed.length ? " · 改 " + changed.length + " 项词条" : " · 词条不改")) : "先选一个包") : "先保存凭据")),
          h("div", { style: hint }, "提交后进入任务队列：进度显示在左下角悬浮窗，完成给「打开 PR」，卡住给「我已知晓」。")),

        msg ? h("div", { style: { ...box, padding: "10px 12px", borderColor: "var(--mp-ok, var(--dsw-alias-state-success-primary, #2bb673))", color: "var(--mp-ok, var(--dsw-alias-state-success-primary, #2bb673))", fontSize: "12.5px", lineHeight: "19px" } }, msg) : null,
        error ? h("div", { style: { ...box, padding: "10px 12px", borderColor: "var(--mp-danger, #ff6b6b)", color: "var(--mp-danger, #ff6b6b)", fontSize: "12.5px", lineHeight: "19px" } }, error) : null)
    }

    // ===== [区块] 社区资源小插件：整合包浏览（列表 / 详情 / 上传规则） ====
    function ModpackBrowser(props) {
      const packSnap = readMarketUi().pack || {}
      const [view, setView] = useState(packSnap.view === "detail" || packSnap.view === "rules" || packSnap.view === "upload" ? packSnap.view : "list")
      const [summary, setSummary] = useState(packSnap.summary || null)
      const [items, setItems] = useState(Array.isArray(packSnap.items) ? packSnap.items : [])
      const [total, setTotal] = useState(Number(packSnap.total) || 0)
      const [page, setPage] = useState(Number(packSnap.page) || 1)
      const [hasMore, setHasMore] = useState(packSnap.hasMore === true)
      const [query, setQuery] = useState(typeof packSnap.query === "string" ? packSnap.query : "")
      const [category, setCategory] = useState(typeof packSnap.category === "string" ? packSnap.category : "all")
      const [sort, setSort] = useState(typeof packSnap.sort === "string" ? packSnap.sort : "new")
      const [loading, setLoading] = useState(!(packSnap.dataReady === true))
      const [searching, setSearching] = useState(false)
      const [syncing, setSyncing] = useState(false)
      const [error, setError] = useState("")
      const [msg, setMsg] = useState("")
      const [detail, setDetail] = useState(packSnap.detail || null)
      // 本机情况一律按「目录里的插件清单 × 本机已装」算：不下载包、不额外请求
      const packPlugins = (detail && Array.isArray(detail.plugins)) ? detail.plugins : []
      const installedNames = new Set((((props.status || {}).installed) || []).map((item) => item.name))
      const packMissing = packPlugins.filter((item) => !installedNames.has(item.name))
      const packInstalledCount = packPlugins.length - packMissing.length

      // 本地预览：把还没上传的包当成社区里的一条，放在列表最上面（只在这台机器上模拟）
      const [previewPack, setPreviewPack] = useState(null)
      const openPreview = (pack) => {
        setPreviewPack(pack ? { ...pack, preview: true } : null)
        setDetail(null)
        setView("list")
        setMsg(pack ? "预览：这份包现在放在列表最上面（橙色「测试预览」标记），点进去能试下载与安装；它不会真的上传。" : "")
      }
      const [descOpen, setDescOpen] = useState(packSnap.descOpen !== false)
      const [descTick, setDescTick] = useState(0)
      const [downloading, setDownloading] = useState(false)
      const [reloadKey, setReloadKey] = useState(0)
      const [searchTick, setSearchTick] = useState(0)
      const mounted = useRef(true)
      useEffect(() => () => { mounted.current = false }, [])
      // 退出程序前一直留着：搜索框文字、分类、排序、页码、读到的列表、打开着的详情/规则页
      useEffect(() => {
        saveMarketUi("pack", { view, summary, items, total, page, hasMore, query, category, sort, detail, dataReady: true })
      }, [view, summary, items, total, page, hasMore, query, category, sort, detail])


      // 打开详情时补齐插件介绍：包里写了就用包里的，没写就问插件市场的目录
      useEffect(() => {
        if (view !== "detail" || !detail) return undefined
        const plugins = Array.isArray(detail.plugins) ? detail.plugins : []
        const missing = plugins
          .filter((plugin) => plugin && plugin.name && !(plugin.description && String(plugin.description).trim()) && !hasPluginDesc(plugin.name))
          .map((plugin) => plugin.name)
        if (missing.length === 0) return undefined
        let alive = true
        api("/catalog/lookup", { names: missing.slice(0, 200) })
          .then((data) => {
            if (!alive) return
            const items = (data && data.items) || {}
            let hit = 0
            for (const name of missing) {
              const item = items[name]
              // 市场里没有的也记一笔空值：下次打开这份详情不再重复问
              pluginDescCache.set(name, item && item.description ? item : { description: "" })
              if (item && item.description) hit += 1
            }
            if (hit > 0) setDescTick((n) => n + 1)
          })
          .catch(() => {})
        return () => { alive = false }
      }, [view, detail])

      const pluginDescOf = (plugin) => {
        if (plugin.description && String(plugin.description).trim()) return String(plugin.description)
        const cached = cachedPluginDesc(plugin.name)
        if (cached) return cached
        return "插件市场里没有它的介绍。"
      }

      const applyData = (data) => {
        if (!data) return
        if (data.summary) setSummary(data.summary)
        setItems(Array.isArray(data.items) ? data.items : [])
        setTotal(Number(data.total) || 0)
        setHasMore(Boolean(data.hasMore))
      }

      const restoredPack = useRef(packSnap.dataReady === true)
      useEffect(() => {
        if (restoredPack.current) { restoredPack.current = false; return undefined }
        let alive = true
        setLoading(true)
        api("/market").then((data) => {
          if (!alive) return
          applyData(data)
          setError("")
        }).catch((e) => { if (alive) setError((e && e.message) || String(e)) }).finally(() => { if (alive) setLoading(false) })
        return () => { alive = false }
      }, [reloadKey])

      const retry = () => { setError(""); setMsg(""); setLoading(true); setReloadKey((n) => n + 1) }

      // 搜索 / 分类 / 排序都走服务端分页：客户端只拿一页，目录再大也不卡
      const skipFirstSearch = useRef(packSnap.dataReady === true)
      useEffect(() => {
        if (loading) return undefined
        // 回来时上次的列表还在，没必要为同一组条件再查一遍
        if (skipFirstSearch.current) { skipFirstSearch.current = false; return undefined }
        let alive = true
        const timer = setTimeout(() => {
          setSearching(true)
          api("/market/search", { query, category, sort, page: 1, pageSize: 20 })
            .then((data) => { if (alive) { applyData(data); setError(data && data.ok === false ? (data.error || "") : "") } })
            .catch((e) => { if (alive) setError((e && e.message) || String(e)) })
            .finally(() => { if (alive) setSearching(false) })
        }, 240)
        return () => { alive = false; clearTimeout(timer) }
      }, [query, category, sort, searchTick])

      const loadMore = async () => {
        if (!hasMore || searching) return
        setSearching(true)
        try {
          const data = await api("/market/search", { query, category, sort, page: page + 1, pageSize: 20 })
          if (data && data.ok) {
            setItems((prev) => prev.concat(data.items))
            setPage(page + 1)
            setHasMore(Boolean(data.hasMore))
          }
        } catch (e) {
          setError((e && e.message) || String(e))
        } finally {
          setSearching(false)
        }
      }

      const syncNow = async () => {
        setSyncing(true); setError(""); setMsg("")
        try {
          const data = await api("/market/sync", { force: true })
          if (data && data.ok) { applyData(data); setMsg("目录已更新") } else { setError((data && data.error) || "更新失败") }
        } catch (e) {
          setError((e && e.message) || String(e))
        } finally {
          setSyncing(false)
        }
      }

      const download = async (pack, saveOnly) => {
        setDownloading(true); setError(""); setMsg("")
        try {
          const data = await api("/market/download", saveOnly ? { id: pack.id, saveOnly: true } : { id: pack.id })
          if (saveOnly) {
            if (!data || data.ok !== true) { setError((data && data.error) || "下载失败"); return }
            setMsg("已下到本机：" + (data.savedName || pack.name) + "（在插件自己的 packs 目录，安装页「已下载的整合包」里能选到）")
            return
          }
          if (!data || data.ok !== true) { setError((data && data.error) || "下载失败"); return }
          requestInstall({ token: data.token, fileName: data.fileName, packName: pack.name })
          setMsg("已下载并读取：" + pack.name + (data && data.savedName ? "（也存了一份：" + data.savedName + "）" : "") + "，正在转到安装页")
          if (typeof props.onGoInstall === "function") props.onGoInstall()
        } catch (e) {
          setError((e && e.message) || String(e))
        } finally {
          setDownloading(false)
        }
      }

      // 封面：目录条目里存 covers/<id>.png 这种相对路径，这里拼 CDN（取不到就看 raw）
      const coverUrl = (pack) => {
        const rel = pack && typeof pack.cover === "string" ? pack.cover.trim() : ""
        if (!rel) return ""
        if (rel.startsWith("data:image/")) return rel
        const repo = (pack && pack.repo) || ((props.status || {}).modpackMarket || {}).repo || "Vesna-Strivozha-cn/dsh-modpack-catalog"
        return "https://cdn.jsdelivr.net/gh/" + repo + "@main/" + rel.split("/").map(encodeURIComponent).join("/")
      }
      const coverImg = (pack, size) => {
        const url = coverUrl(pack)
        if (!url) return null
        return h("img", {
          src: url,
          alt: "",
          style: { width: size + "px", height: size + "px", borderRadius: "6px", objectFit: "cover", border: "0.5px solid var(--mp-line, var(--dsw-alias-border-l2))", flex: "0 0 auto" },
        })
      }

      // 分类英文名（目录里只存中文 label，英文界面在这里映射）
      const catLabel = (name) => name
      const CATEGORY_TINT = { 工作办公: "var(--mp-primary, #4C7DF0)", 性能优化: "var(--mp-ok, var(--dsw-alias-state-success-primary, #2bb673))", 界面美化: "var(--mp-accent, #a855f7)", 实用功能: "var(--mp-accent, #0ea5e9)", 开发调试: "var(--mp-warn, #f59e0b)", 娱乐休闲: "var(--mp-accent, #ec4899)", 学习资料: "var(--mp-accent, #14b8a6)", 水槽: "var(--mp-accent, #7c3aed)", 其它: "var(--mp-muted, var(--dsw-alias-label-tertiary, #64748b))" }
      const initialsOf = (name) => String(name || "?").replace(/\s+/gu, "").slice(0, 2) || "?"
      // 体量词条：不靠作者写，按插件总数自动算（0-3 轻量 / 4-8 中型 / 9-12 大型 / 13+ 大宗）
      const TIER_LABELS = { small: "轻量", medium: "中型", large: "大型", huge: "大宗" }
      const TIER_COLORS = { small: "var(--mp-ok, var(--dsw-alias-state-success-primary, #2bb673))", medium: "var(--mp-accent, #0ea5e9)", large: "var(--mp-warn, #f59e0b)", huge: "var(--mp-accent, #ec4899)" }
      const tierInfo = (pack) => {
        const count = Array.isArray(pack.plugins) ? pack.plugins.length : 0
        const id = pack.tier || (count >= 13 ? "huge" : count >= 9 ? "large" : count >= 4 ? "medium" : "small")
        return { id, color: TIER_COLORS[id] || "var(--mp-muted, var(--dsw-alias-label-tertiary, #64748b))", text: TIER_LABELS[id] || "轻量" }
      }
      const tierTag = (pack) => {
        const info = tierInfo(pack)
        return h("span", { key: "tier-" + pack.id, style: { ...hint, color: info.color, border: "0.5px solid " + info.color, borderRadius: "99px", padding: "0 6px", lineHeight: "16px" } }, info.text)
      }
      const categories = (summary && summary.categories) || []
      const chips = [{ id: "all", label: "全部", count: (summary && summary.count) || 0 }].concat(
        categories.map((c) => ({ id: c.label, label: catLabel(c.label), count: c.count || 0 })),
      )
      const present = Boolean(summary && summary.present)
      const sizeText = (bytes) => (bytes >= 1024 * 1024 ? Math.round((bytes / 1024 / 1024) * 10) / 10 + " MB" : Math.max(1, Math.round(bytes / 1024)) + " KB")
      const compact = (value) => {
        const n = Number(value) || 0
        return n >= 10000 ? (n / 10000).toFixed(1) + " 万" : String(n)
      }
      // 目录里没有图片资源，就用名字前两个字做一块底色方块，跟 PCL 那种「占位图标」一个意思
      const descOf = (pack) => {
        const d = (pack && pack.description) || {}
        const text = d.zh || d.en
        return text || "作者没写说明。"
      }
      const renderRow = (pack) => {
        const tint = CATEGORY_TINT[pack.category] || "var(--mp-muted, var(--dsw-alias-label-tertiary, #64748b))"
        const plugins = pack.plugins || []
        const meta = []
        meta.push(plugins.length + " 个插件")
        meta.push(sizeText(pack.size))
        meta.push(pack.downloads === null || pack.downloads === undefined ? "下载量未统计" : "下载 " + compact(pack.downloads))
        if (pack.updatedAt) meta.push("更新 " + String(pack.updatedAt).slice(0, 10))
        else if (pack.createdAt) meta.push("创建 " + String(pack.createdAt).slice(0, 10))
        if (pack.author) meta.push("作者 " + pack.author)
        return h("div", {
          key: "pack-" + pack.id,
          onClick: () => { setDetail(pack); setView("detail"); setError(""); setMsg("") },
          style: { display: "flex", gap: "10px", padding: "10px 12px", borderTop: "0.5px solid var(--mp-line, var(--dsw-alias-border-l2))", cursor: "pointer", alignItems: "flex-start" },
        },
          coverImg(pack, 42) || h("div", {
            style: {
              width: "42px", height: "42px", flexShrink: 0, borderRadius: "8px",
              background: tint, color: "var(--mp-on-primary, #fff)", fontSize: "13px", fontWeight: 600,
              display: "flex", alignItems: "center", justifyContent: "center", letterSpacing: "0.5px",
            },
          }, initialsOf(pack.name)),
          h("div", { style: { flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: "3px" } },
            h("div", { style: row },
              h("span", { style: { fontWeight: 600, fontSize: "13.5px" } }, pack.name),
              h(Tag, null, catLabel(pack.category || "其它")),
              tierTag(pack),
              h(Tag, { title: pack.customization === "custom" ? "这份包带着作者本地的配置或改动" : "只记版本，没有任何本地改动" }, pack.customization === "custom" ? "有自定义" : "无修改"),
              pack.version ? h(Tag, null, "v" + pack.version) : null,
              pack.preview ? h(Tag, { color: "var(--mp-warn, #f59e0b)", title: "只在这台机器上模拟，没有上传" }, "测试预览") : null,
              ),
            h("span", { style: { ...hint, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden", lineHeight: "18px" } }, descOf(pack)),
            pack.preview ? h("span", { style: { ...hint, color: "var(--mp-warn, #ffb020)" } }, "测试预览 · 没上传，也没开 PR") : null,
            h("div", { style: { ...row, gap: "14px" } }, meta.map((line, index) => h("span", { key: "meta-" + pack.id + "-" + index, style: hint }, line)))))
      }
      const rows = previewPack ? [previewPack].concat(items.filter((item) => item.id !== previewPack.id)) : items
      const resetFilters = () => { setQuery(""); setCategory("all"); setSort("new"); setPage(1); setSearchTick((n) => n + 1) }

      const head = h("div", { style: { ...row, justifyContent: "space-between" } },
        h("div", { style: row },
          h("span", { style: { ...strong, fontSize: "14px" } }, "社区资源"),
          present ? h(Tag, null, total + " 个") : null,
          present ? h("span", { style: hint }, "目录来自 " + (summary.repo || "dsh-modpack-catalog") + (summary.builtAt ? " · 构建于 " + String(summary.builtAt).slice(0, 10) : "")) : null),
        h("div", { style: row },
          h("button", { type: "button", style: chipBtn, onClick: () => { setView("upload"); setDetail(null) } }, "上传我的整合包"),
          h("button", { type: "button", style: chipBtn, onClick: () => { setView("rules"); setDetail(null) } }, "上传方式与规则"),
          h("button", { type: "button", style: chipBtn, disabled: syncing, onClick: syncNow }, syncing ? "更新中…" : "更新目录")))

      if (view === "upload") {
        return h(UploadPanel, { onBack: () => setView("list"), onPreview: openPreview })
      }

      if (view === "rules") {
        return h("div", { style: { display: "flex", flexDirection: "column", gap: "10px" } },
          h("div", { style: row },
            h("button", { type: "button", style: chipBtn, onClick: () => setView("list") }, "← 返回市场"),
            h("span", { style: { ...strong, fontSize: "14px" } }, "上传方式与规则")),
          h("div", { style: { ...hint, lineHeight: "20px" } }, "收轻量包（无修改）与混合包（有自定义）；审核与出问题下架都靠 PR 与 issue，和插件市场一样。"),
          h("ol", { style: { margin: 0, paddingLeft: "18px", display: "flex", flexDirection: "column", gap: "8px" } },
            MARKET_RULES.map((line, index) => h("li", { key: "rule-" + index, style: { fontSize: "12.5px", lineHeight: "19px" } }, line))),
          h("div", { style: { border: "1px dashed var(--mp-line, var(--dsw-alias-border-l2))", borderRadius: "8px", padding: "10px", display: "flex", flexDirection: "column", gap: "4px" } },
            h("span", { style: strong }, "清单长这样"),
            h("code", { style: { fontSize: "11.5px", whiteSpace: "pre-wrap", lineHeight: "17px" } },
              '{\n  "id": "bili-trio",\n  "category": "实用功能",\n  "file": "bili-trio-lite.dshpack",\n  "sha256": "…64 位…",\n  "createdAt": "2026-11-27",\n  "updatedAt": "2026-11-27",\n  "homepage": ""\n}\n\n// 名称、作者、介绍、插件清单不写在这里：\n// 全部取包里的 dsh-modpack.json（打包时填的）')),
          h("div", { style: hint }, "仓库：github.com/" + (summary && summary.repo ? summary.repo : "Vesna-Strivozha-cn/dsh-modpack-catalog") + " · 照着上面 1~5 步走：包进 packs/、清单进 data/packs/、本地 build 过了再提 PR；合并后每天 03:17 UTC 重建，也可以在 Actions 手动 Run workflow。"))
      }

      if (view === "detail" && detail) {
        const pack = detail
        const plugins = pack.plugins || []
        const downloadCode = [pack.url || "", "sha256: " + (pack.sha256 || ""), "size: " + pack.size + " 字节"].join("\n")
        return h("div", { style: { display: "flex", flexDirection: "column", gap: "10px" } },
          h("div", { style: row },
            h("button", { type: "button", style: chipBtn, onClick: () => { setView("list"); setDetail(null) } }, "← 返回列表"),
            h("span", { style: { ...strong, fontSize: "15px" } }, pack.name),
            h(Tag, null, catLabel(pack.category || "其它")),
            tierTag(pack),
            h(Tag, { title: pack.customization === "custom" ? "这份包带着作者本地的配置或改动" : "只记版本，没有任何本地改动" }, pack.customization === "custom" ? "有自定义" : "无修改"),
            pack.preview ? h(Tag, { color: "var(--mp-warn, #f59e0b)", title: "只在这台机器上模拟，没有上传" }, "测试预览") : null,
            h("span", { style: hint }, (pack.version ? "v" + pack.version + " · " : "") + "作者 " + (pack.author || "?") + " · " + sizeText(pack.size) + " · " + plugins.length + " 个插件")),
          coverImg(pack, 88) || null,
          h("div", { style: { ...hint, lineHeight: "20px" } },
            pack.downloads === null || pack.downloads === undefined
              ? "下载量：暂无统计（安装文件放在 Git 仓库里，没有逐文件计数；放进 GitHub Release 资源才拿得到真实下载数）"
              : "下载 " + Number(pack.downloads) + " 次（这个安装文件本身的下载量，不是里面插件的）"
            + " · 创建 " + (pack.createdAt ? String(pack.createdAt).slice(0, 10) : "未记录")
            + " · 上次更新 " + (pack.updatedAt ? String(pack.updatedAt).slice(0, 10) : (pack.createdAt ? String(pack.createdAt).slice(0, 10) : "未记录"))),
          h("div", { style: { border: "1px solid var(--mp-line, var(--dsw-alias-border-l2))", borderRadius: "10px", padding: "12px", display: "flex", flexDirection: "column", gap: "8px" } },
            h("span", { style: strong }, "这个整合包是做什么的"),
            h("div", { style: { fontSize: "12.5px", lineHeight: "20px" } }, descOf(pack)),
            ),
          h("div", { style: { border: "1px solid var(--mp-line, var(--dsw-alias-border-l2))", borderRadius: "10px", padding: "12px", display: "flex", flexDirection: "column", gap: "6px" } },
            h("div", { style: row },
              h("span", { style: strong }, "本机情况"),
              h(Tag, { title: "只数包里清单列的顶层插件；壁纸引擎那类组件不算" }, "已装 " + packInstalledCount + " / " + packPlugins.length),
              packMissing.length
                ? h(Tag, { title: "这些插件在你本机还没装" }, "缺 " + packMissing.length + " 个")
                : h("span", { style: { ...hint, color: "var(--mp-ok, var(--dsw-alias-state-success-primary, #2bb673))" } }, "都装了")),
            packMissing.length
              ? h("div", { style: { fontSize: "12.5px", lineHeight: "19px" } }, "本机还没装：" + packMissing.map((item) => item.name + (item.latest !== false ? "（装的时候取市场最新）" : (item.version ? "@" + item.version : ""))).join("、"))
              : h("div", { style: { ...hint, color: "var(--mp-ok, var(--dsw-alias-state-success-primary, #2bb673))" } }, "包里的插件本机都有，无需安装"),
            detail.hasSpecialConfig
              ? h("div", { style: { fontSize: "12.5px", lineHeight: "19px" } }, "包里带了特殊配置：" + (detail.configPlugins || []).map((item) => item.name + "（" + item.keys + " 个键）").join("、") + "；安装时可以选择「包内配置」或「保持本机」。")
              : h("div", { style: hint }, "包里没有单独的配置改动：插件都用各自的默认配置。"),
            detail.hasData ? h("div", { style: hint }, "还带着数据快照（安装时默认不覆盖你已有的文件，会问你要不要写回）。") : null,
            detail.redactedTotal ? h("div", { style: hint }, "其中 " + detail.redactedTotal + " 处疑似凭据已被替换成 ${REDACTED}，装完要自己重填。") : null,
            detail.groups && detail.groups.length ? h("div", { style: hint }, "带了分组：" + detail.groups.join("、") + "（本机装了插件市场就并进同名组）") : null),
          h("div", { style: { border: "1px solid var(--mp-line, var(--dsw-alias-border-l2))", borderRadius: "10px", padding: "12px", display: "flex", flexDirection: "column", gap: "6px" } },
            h("div", { style: { ...row, justifyContent: "space-between" } },
              h("span", { style: strong }, "包含的插件（这些插件会干什么）"),
              plugins.length === 0 ? null : h("button", {
                type: "button",
                style: chipBtn,
                title: descOpen ? "只留插件名与版本" : "显示每个插件在插件市场里的介绍",
                onClick: () => setDescOpen(!descOpen),
              }, descOpen ? "收起介绍" : "显示介绍")),
            plugins.length === 0
              ? h("span", { style: hint }, "清单里没有插件记录。")
              : plugins.map((plugin) => h("div", { key: "p-" + plugin.name, style: { display: "flex", flexDirection: "column", gap: "2px", borderTop: "0.5px solid var(--mp-line, var(--dsw-alias-border-l2))", paddingTop: "6px" } },
                h("div", { style: row },
                  h("span", { style: { fontSize: "12.5px", fontWeight: 600 } }, plugin.name),
                  h(Tag, null, plugin.version ? "@" + plugin.version : "@市场最新")),
                descOpen ? h("span", { style: hint }, pluginDescOf(plugin)) : null)),
            h("span", { style: hint }, "安装时按上面的版本从插件市场取包；取不到就明确报错，不会拿别的东西顶替。"),
            h("span", { style: hint }, "这里只数清单里的顶层插件；像壁纸引擎那样由插件自己带的一组组件不算在里面，装好后由那个插件自己管理。")),
          h("div", { style: { border: "1px dashed var(--mp-line, var(--dsw-alias-border-l2))", borderRadius: "10px", padding: "12px", display: "flex", flexDirection: "column", gap: "6px" } },
            h("span", { style: strong }, "下载码"),
            h("code", { style: { fontSize: "11.5px", whiteSpace: "pre-wrap", lineHeight: "17px", wordBreak: "break-all" } }, downloadCode),
            h("span", { style: hint }, "下载码就是包的直链 + sha256：谁拿到都能自己下载核对，不依赖这个界面。")),
          error ? h("div", { style: { ...hint, color: "var(--mp-danger, #ff6b6b)" } }, error) : null,
          msg ? h("div", { style: hint }, msg) : null,
          h("div", { style: row },
            h("button", { type: "button", style: btn, disabled: downloading, onClick: () => download(pack, true) }, downloading ? "下载中…" : "下载到本地"),
            h("button", { type: "button", style: btnPrimary, disabled: downloading, onClick: () => download(pack, false) }, downloading ? "下载中…" : "下载并安装"),
            h("span", { style: hint }, "下载后在内存里校验 sha256、跑一遍安全检测，再转到安装页读取；半成品不会留在磁盘上。")))
      }

      const searchCard = h("div", {
        style: { border: "1px solid var(--mp-line, var(--dsw-alias-border-l2))", borderRadius: "10px", padding: "12px", display: "flex", flexDirection: "column", gap: "10px" },
      },
        h("div", { style: { ...row, justifyContent: "space-between" } },
          h("span", { style: { ...strong, fontSize: "13px" } }, "搜索整合包"),
          h("span", { style: hint }, "目录里现在有 " + ((summary && summary.count) || 0) + " 个" + (summary && summary.builtAt ? " · 构建于 " + String(summary.builtAt).slice(0, 10) : ""))),
        h("div", { className: "mp-search mp-search-modpack", style: { display: "grid", gridTemplateColumns: "56px minmax(160px, 1fr) 56px 150px 56px 130px", gap: "8px 10px", alignItems: "center" } },
          h("span", { style: hint }, "名称"),
          h("input", {
            type: "search",
            value: query,
            placeholder: "整合包名 / 作者 / 插件名（例如 B站、壁纸、记忆）",
            onChange: (event) => { setQuery(event.target.value); setPage(1) },
            style: { height: "30px", borderRadius: "6px", border: "1px solid var(--mp-line, var(--dsw-alias-border-l2))", background: "var(--mp-card-soft, transparent)", color: "var(--mp-text, var(--dsw-alias-label-primary))", padding: "0 8px", fontSize: "12.5px" },
          }),
          h("span", { style: hint }, "类型"),
          h("select", {
            value: category,
            onChange: (event) => { setCategory(event.target.value); setPage(1) },
            style: { height: "30px", borderRadius: "6px", border: "1px solid var(--mp-line, var(--dsw-alias-border-l2))", background: "var(--mp-card-soft, transparent)", color: "var(--mp-text, var(--dsw-alias-label-primary))", fontSize: "12.5px" },
          }, chips.map((chip) => h("option", { key: "sel-" + chip.id, value: chip.id }, chip.label + "（" + (chip.count || 0) + "）"))),
          h("span", { style: hint }, "排序"),
          h("select", {
            value: sort,
            onChange: (event) => { setSort(event.target.value); setPage(1) },
            style: { height: "30px", borderRadius: "6px", border: "1px solid var(--mp-line, var(--dsw-alias-border-l2))", background: "var(--mp-card-soft, transparent)", color: "var(--mp-text, var(--dsw-alias-label-primary))", fontSize: "12.5px" },
          }, MARKET_SORTS.map(([value, text]) => h("option", { key: value, value }, text)))),
        h("div", { style: row },
          h("button", { type: "button", style: { ...btn, minWidth: "96px" }, disabled: searching, onClick: () => setSearchTick((n) => n + 1) }, searching ? "搜索中…" : "搜索"),
          h("button", { type: "button", style: { ...btn, minWidth: "96px" }, onClick: resetFilters }, "重置条件"),
          h("button", { type: "button", style: { ...btn, minWidth: "128px" }, onClick: () => { if (typeof props.onGoInstall === "function") props.onGoInstall() } }, "安装已有整合包"),
          h("span", { style: { ...hint, marginLeft: "auto" } }, "共 " + total + " 个")))

      const emptyCard = h("div", { style: { border: "1px dashed var(--mp-line, var(--dsw-alias-border-l2))", borderRadius: "10px", padding: "16px", display: "flex", flexDirection: "column", gap: "8px" } },
        h("span", { style: strong }, query ? "没有匹配的整合包" : present ? "这个类型下还没有整合包" : "还没有整合包目录"),
        h("span", { style: hint }, query
          ? "换个说法试试：整合包名、作者名、插件名都能搜。"
          : present
            ? "目录是通的，只是这一类还没有人提交；换个类型看看，或去「上传方式与规则」自己提交一个。"
            : "第一次用要先从目录仓库拉一次清单（只有几百 KB）。"),
        h("div", { style: row },
          query ? h("button", { type: "button", style: btn, onClick: resetFilters }, "清空条件") : null,
          h("button", { type: "button", style: { ...btn, minWidth: "96px" }, disabled: syncing || loading, onClick: syncNow }, syncing ? "更新中…" : "更新目录"),
          h("button", { type: "button", style: btn, disabled: loading, onClick: retry }, "重试"),
          h("button", { type: "button", style: chipBtn, onClick: () => { setView("rules"); setDetail(null) } }, "上传方式与规则")),
        /重启|HTTP 40[45]|连不上/u.test(String(error || ""))
          ? h("span", { style: { ...hint, lineHeight: "19px" } }, "网络正常但接口报 404/405 的话，是宿主还跑着旧代码：把 DSH 完全退出再打开，这一栏就会生效。")
          : null)

      const listBox = rows.length > 0
        ? h("div", { style: { border: "1px solid var(--mp-line, var(--dsw-alias-border-l2))", borderRadius: "10px", overflow: "hidden" } },
            previewPack
              ? h("div", { style: { display: "flex", alignItems: "center", gap: "8px", padding: "7px 12px", background: "var(--mp-warn-soft, rgba(255, 154, 60, 0.12))", borderBottom: "0.5px solid var(--mp-warn-line, rgba(255, 154, 60, 0.45))", color: "var(--mp-warn, #ffb020)", fontSize: "11.5px" } },
                  h(Tag, { color: "var(--mp-warn, #f59e0b)" }, "测试预览"),
                  h("span", null, "这一条只在本机模拟：没上传、没开 PR，也不会出现在别人的社区列表里"),
                  h("button", { type: "button", style: chipBtn, onClick: () => { setPreviewPack(null); setMsg("") } }, "移除预览"))
              : null,
            rows.map(renderRow))
        : null

      return h("div", { style: { display: "flex", flexDirection: "column", gap: "10px" } },
        head,
        searchCard,
        loading && items.length === 0 ? h("div", { style: { ...hint, padding: "14px 2px" } }, "正在读取整合包目录…") : null,
        error ? h("div", { style: { ...hint, color: "var(--mp-danger, #ff6b6b)", lineHeight: "19px" } }, String(error)) : null,
        msg ? h("div", { style: hint }, msg) : null,
        listBox,
        !loading && rows.length === 0 ? emptyCard : null,
        hasMore ? h("button", { type: "button", style: btn, disabled: searching, onClick: loadMore }, searching ? "加载中…" : "加载更多") : null)
    }

    // ===== [区块] 外壳：页签、刷新、彩蛋、进度窗挂载：Home =====
    function Home(props) {
      const [tab, setTab] = useState(() => {
        const saved = readPageUi().tab
        return PAGE_TABS.includes(saved) ? saved : "pack"
      })
      useEffect(() => { setPageUi("tab", tab) }, [tab])
      const jobs = useJobs()
      const status = props.status
      const surface = (props && props.surface) || "sidebar"
      // 插件页里的那一栏外面已经有一层页头与标签：嵌进去不能再摆一遍大标题，
      // 否则同一屏里会出现两个名字、两套边距，看着像画坏了。
      const embedded = surface === "plugins"
      // 上了主题就整片上色：标题带、页底渐变、卡片、按钮都跟着主色走（经典界面 / 跟宿主原生时是 false）
      const themed = props.themeOn === true
      const [packResult, setPackResult] = useState(() => readPackValue())
      const [focus, setFocus] = useState(0)
      // 插件树是全屏浮层：开着的时候页签照旧停在那儿，关掉回到原来那一屏
      const [treeOpen, setTreeOpen] = useState(false)
      const [dragOver, setDragOver] = useState(false)
      // 文件拖到整个工坊界面任意位置都能识别：window 层接住 dragover 并 preventDefault，
      // 否则浏览器/Electron 会显示「禁止」光标且根本不触发 drop；松手后切到安装页识别。
      useEffect(() => {
        if (typeof window === "undefined" || isDesktopClient()) return undefined
        let depth = 0
        const hasFiles = (e) => {
          const dt = e && e.dataTransfer
          if (!dt) return false
          const types = dt.types ? Array.from(dt.types) : []
          return types.indexOf("Files") >= 0 || !!(dt.files && dt.files.length > 0)
        }
        const onEnter = (e) => {
          if (!hasFiles(e)) return
          e.preventDefault()
          depth += 1
          setDragOver(true)
        }
        const onOver = (e) => {
          if (!hasFiles(e)) return
          e.preventDefault()
          try { if (e.dataTransfer) e.dataTransfer.dropEffect = "copy" } catch (err) {}
          if (depth === 0) depth = 1
          setDragOver(true)
        }
        // 本地桌面端（Electron）外层壳可能有自己的 dragover 处理；冒泡阶段再兜一次，
        // 把 dropEffect 拉回 copy 并保持 defaultPrevented，避免光标仍显示「禁止」。
        const onOverBubble = (e) => {
          if (!hasFiles(e)) return
          if (!e.defaultPrevented) e.preventDefault()
          try { if (e.dataTransfer) e.dataTransfer.dropEffect = "copy" } catch (err) {}
          if (depth === 0) depth = 1
          setDragOver(true)
        }
        const onLeave = () => {
          depth = Math.max(0, depth - 1)
          if (depth === 0) setDragOver(false)
        }
        const onDrop = (e) => {
          if (!hasFiles(e)) return
          e.preventDefault()
          depth = 0
          setDragOver(false)
          const dt = e.dataTransfer
          const files = dt && dt.files
          const file = (files && files[0]) || (dt && dt.items && dt.items[0] && dt.items[0].getAsFile && dt.items[0].getAsFile())
          if (!file) return
          setTab("install")
          offerDroppedPack(file)
        }
        const onEnd = () => { depth = 0; setDragOver(false) }
        window.addEventListener("dragenter", onEnter, true)
        window.addEventListener("dragover", onOver, true)
        window.addEventListener("dragover", onOverBubble)
        window.addEventListener("dragleave", onLeave, true)
        window.addEventListener("drop", onDrop, true)
        window.addEventListener("dragend", onEnd, true)
        return () => {
          window.removeEventListener("dragenter", onEnter, true)
          window.removeEventListener("dragover", onOver, true)
          window.removeEventListener("dragover", onOverBubble)
          window.removeEventListener("dragleave", onLeave, true)
          window.removeEventListener("drop", onDrop, true)
          window.removeEventListener("dragend", onEnd, true)
        }
      }, [])
      const [unlag, setUnlag] = useState(null)
      const [unlagMsg, setUnlagMsg] = useState("")
      // 解除卡顿是别人家的插件：有就出按钮，没有就什么都不显示。
      useEffect(() => {
        let alive = true
        detectUnlag().then((data) => { if (alive) setUnlag(data) })
        return () => { alive = false }
      }, [])
      const pressUnlagNow = async () => {
        setUnlagMsg("正在让解除卡顿整理…")
        try {
          let data = await pressUnlag()
          let status = data && (data.status || data.verdict)
          // 仍在应用：轮询它的 /state 看 operation 收尾，避免只显示一个英文 applying
          if (status === "applying") {
            setUnlagMsg("解除卡顿：正在应用插件更新…")
            for (let i = 0; i < 30; i += 1) {
              await new Promise((resolve) => setTimeout(resolve, 1000))
              const state = await detectUnlag()
              const op = state && state.operation
              if (op && typeof op.status === "string" && op.status !== "applying") { data = op; status = op.status; break }
            }
          }
          const pendingCount = Array.isArray(data && data.pending) ? data.pending.length : Number((data && data.pending) || 0)
          const restartReason = data && typeof data.restartReason === "string" ? data.restartReason : (data && typeof data.restart === "string" ? data.restart : "")
          const healthUnknown = data && data.healthReadable === false
          if (status === "done" && pendingCount === 0 && !restartReason && !healthUnknown && data && data.restartOnly !== true) {
            setUnlagMsg("解除卡顿：已整理并应用，正在刷新界面…")
            setTimeout(() => { try { window.location.reload() } catch (e) { /* 刷新不了就保留提示 */ } }, 600)
            return
          }
          if (status === "done" && pendingCount === 0 && !restartReason && !healthUnknown && data && data.restartOnly === true) {
            setUnlagMsg("解除卡顿：已整理并应用；部分包映射需要重开 DSH 才彻底生效")
            return
          }
          if (status === "done" && pendingCount > 0) { setUnlagMsg("解除卡顿：已整理，但有 " + pendingCount + " 个插件需要重新打开 DSH 才生效"); return }
          if (status === "done" && restartReason) { setUnlagMsg("解除卡顿：已整理，需重开 DSH 才生效（" + restartReason + "）"); return }
          if (status === "done" && healthUnknown) { setUnlagMsg("解除卡顿：更新已完成，但宿主健康状态读不到，未自动刷新页面；请手动刷新或重开 DSH"); return }
          if (status === "restart") { setUnlagMsg("解除卡顿：有插件需要重新打开 DSH 才能应用"); return }
          if (status === "off") { setUnlagMsg("解除卡顿的「重载插件」开关是关的：请到它的设置里打开"); return }
          if (status === "failed") { setUnlagMsg("解除卡顿：整理失败，详情看 ~/.dsh/unlag-reload.log"); return }
          if (status === "applying") { setUnlagMsg("解除卡顿：仍在应用，稍等一会儿再点一次或看进度"); return }
          setUnlagMsg(status ? ("解除卡顿：" + status) : "已请求，稍等一下看结果")
        } catch (e) {
          setUnlagMsg((e && e.message) || String(e))
        }
      }
      // 开机把市场的侧栏入口按设置再关一次：市场自己每次启动都会把它打开。
      const forceHideMarket = !!(status && status.config && status.config.forceHideMarketSidebar === true)
      useEffect(() => {
        if (!forceHideMarket) return
        let alive = true
        readMarketSidebar().then((data) => {
          if (!alive || !data || data.enabled !== true) return
          writeMarketSidebar(false).catch(() => {})
        })
        return () => { alive = false }
      }, [forceHideMarket])
      useEffect(() => subscribePack((value) => { setPackResult(value) }), [])
      // 「社区资源」这一栏开不开：用模块级状态，设置里一关标签立刻消失，切回设置也不会又亮着
      const [marketOn, setMarketOn] = useState(() => readMarketVisible())
      useEffect(() => subscribeMarketVisible((on) => { setMarketOn(on) }), [])
      const savePackResult = (value) => {
        setPackValue(value)
        setPackResult(value)
      }
      // 进度窗里点「下载安装包」→ 切到打包页、把那次的结果放进去、滚到下载那一块
      const openResult = (job) => {
        const payload = job && job.data ? job.data : null
        if (!payload) return
        savePackResult(payload)
        setTab("pack")
        setFocus((n) => n + 1)
      }
      const [refreshing, setRefreshing] = useState(false)
      const [refreshedAt, setRefreshedAt] = useState(0)
      const [refreshMsg, setRefreshMsg] = useState("")
      const [refreshNote, setRefreshNote] = useState("")
      const [openingDir, setOpeningDir] = useState(false)
      // 刷新只管整合包自己：重读本插件看到的状态，再把三个面板重挂一次让它们各自重新取数。
      // 不碰别的插件，也不调「解除卡顿」——那个插件有自己的按钮，各管各的。
      const doRefresh = async () => {
        if (refreshing) return
        setRefreshing(true)
        setRefreshMsg("")
        setRefreshNote("")
        try {
          if (typeof props.onRefresh === "function") await props.onRefresh()
          setRefreshNote("已重新读取整合包自己的状态")
          setRefreshedAt(Date.now())
        } catch (e) {
          setRefreshMsg("刷新失败：" + String((e && e.message) || e))
        } finally {
          setRefreshing(false)
        }
      }
      const gen = props.gen || 0
      const refreshBtn = h("button", {
        type: "button",
        style: { ...chipBtn, whiteSpace: "nowrap", flexShrink: 0, minWidth: "54px", textAlign: "center", ...(refreshing ? { opacity: 0.6 } : null) },
        disabled: refreshing,
        title: "只刷新整合包自己：重新读一遍插件列表、市场目录与进度窗，再把三个面板重挂一次；不调用别的插件"
          + (refreshing ? " · 正在刷新…" : refreshMsg ? " · " + refreshMsg : refreshNote ? " · 已刷新" : ""),
        onClick: doRefresh,
      }, "刷新")
      // 统一查看所有插件所在的目录：一次打开 profile/node_modules，不用逐个点
      const openPluginsDir = async () => {
        if (openingDir) return
        setOpeningDir(true)
        try {
          const res = await api("/plugins/reveal-root", {})
          setRefreshMsg("")
          setRefreshNote("已打开插件目录" + (res && res.dir ? "：" + res.dir : ""))
          setRefreshedAt(Date.now())
        } catch (e) {
          setRefreshNote("")
          setRefreshMsg("打开插件目录失败：" + String((e && e.message) || e))
          setRefreshedAt(Date.now())
        } finally {
          setOpeningDir(false)
        }
      }
      const dirBtn = h("button", {
        type: "button",
        style: { ...chipBtn, whiteSpace: "nowrap", flexShrink: 0, ...(openingDir ? { opacity: 0.6 } : null) },
        disabled: openingDir,
        title: "在资源管理器里打开本机所有插件的统一安装目录（profile/node_modules）",
        onClick: openPluginsDir,
      }, "查看插件目录")
      // 刷新结果用固定定位浮层提示，不往标签行里塞文字，避免按钮被挤到下一行
      const refreshToast = (refreshNote || refreshMsg)
        ? h("div", {
          style: {
            position: "fixed", top: "14px", left: "50%", transform: "translateX(-50%)", zIndex: 5100,
            padding: "6px 12px", borderRadius: "999px", pointerEvents: "none",
            background: "var(--mp-card, var(--dsw-alias-bg-layer-1, #fff))",
            color: refreshMsg ? "var(--mp-danger, #e5484d)" : "var(--mp-text, var(--dsw-alias-label-primary))",
            border: "1px solid " + (refreshMsg ? "var(--mp-danger, #e5484d)" : "var(--mp-line, var(--dsw-alias-border-l2))"),
            boxShadow: "0 6px 18px rgba(0,0,0,0.18)", fontSize: "12px",
          },
        }, refreshMsg || refreshNote)
        : null
      // 拖到角上挡住界面时用这个：位置清掉、回到右下角默认位，并且强制显示
      const recallBtn = h("button", {
        type: "button",
        style: { ...chipBtn, background: "var(--mp-primary, #4C7DF0)", borderColor: "var(--mp-primary, #4C7DF0)", color: "var(--mp-on-primary, #fff)", fontWeight: 600 },
        title: "把进度窗叫回右下角的默认位置（拖到角落挡住了界面就用这个）",
        onClick: () => { requestDockReset() },
      }, "召回进度窗")
      // 插件树（附属小插件）：界面照我的世界 AE2 的配方树，滚轮缩放、按住空白拖动
      const treeBtn = h("button", {
        type: "button",
        style: chipBtn,
        title: "插件树与兼容树：按插件自己的声明构筑，滚轮缩放、拖动查看；关掉这个附属小插件后这里会提示没启用",
        onClick: () => setTreeOpen(true),
      }, "插件树")
      const [eggMsg, setEggMsg] = useState("")
      const eggClicks = useRef([])
      const eggTimer = useRef(0)
      useEffect(() => () => { if (eggTimer.current) clearTimeout(eggTimer.current) }, [])
      const spotEgg = () => {
        const now = Date.now()
        eggClicks.current = eggClicks.current.concat(now).filter((at) => now - at < 1500)
        if (eggClicks.current.length < 5) return
        eggClicks.current = []
        setEggMsg("不不不，我资源无疑是贫乏的")
        if (eggTimer.current) clearTimeout(eggTimer.current)
        eggTimer.current = setTimeout(() => { eggTimer.current = 0; setEggMsg("") }, 1000)
      }
      const eggNode = eggMsg
        ? h("div", {
          style: {
            position: "fixed",
            left: "50%",
            bottom: "88px",
            transform: "translateX(-50%)",
            background: "rgba(18, 20, 26, 0.92)",
            color: "var(--mp-on-primary, #fff)",
            padding: "9px 16px",
            borderRadius: "10px",
            fontSize: "13px",
            letterSpacing: "0.02em",
            boxShadow: "0 8px 24px rgba(0, 0, 0, 0.28)",
            pointerEvents: "none",
            zIndex: 80,
          },
        }, eggMsg)
        : null
      const tabs = [
        ["pack", "打包"],
        ["install", "安装 / 导入"],
        ...(marketOn ? [["market", "社区资源"]] : []),
        ["manager", "插件管理"],
        ["settings", "设置与记录"],
      ]
      const plain = props.plain === true
      const tabBtn = (key, text) => h("button", {
        key,
        onClick: () => { setTab(key); if (key === "market") spotEgg() },
        style: plain
          ? {
            fontFamily: "inherit", fontSize: embedded ? "12px" : "13px", padding: "4px 2px", cursor: "pointer",
            border: "none", borderRadius: "0px", background: "transparent",
            color: "var(--mp-text, var(--dsw-alias-label-primary))",
            fontWeight: tab === key ? 600 : 400,
            borderBottom: tab === key ? "2px solid var(--mp-text, var(--dsw-alias-label-primary))" : "2px solid transparent",
          }
          : {
            ...btn,
            fontSize: embedded ? "12px" : btn.fontSize,
            padding: embedded ? "3px 9px" : btn.padding,
            borderColor: tab === key ? "transparent" : "var(--mp-line, var(--dsw-alias-border-l2))",
            background: tab === key ? "var(--mp-primary, var(--dsw-alias-brand-primary, #3b6cf6))" : "var(--mp-card, transparent)",
            color: tab === key ? "var(--mp-on-primary, #fff)" : "var(--mp-text, var(--dsw-alias-label-primary))",
            borderRadius: "999px",
            boxShadow: tab === key ? "var(--mp-shadow, none)" : "none",
          },
      }, text)

      // 上了主题就把整块内容装进一张主题卡片里：五个页签（打包 / 安装 / 社区 / 插件管理 / 设置）看到的是同一套面板底，而不是只有设置页有卡片
      // 面板卡：主题与「跟 DSH 原生」都要（原生下 --mp-card / --mp-line 都指到宿主变量，出来就是宿主的卡片）；
      // 只有经典模式才真的不套，那是「完全没有美化」的意思。
      const panelSurface = props.plain === true
        ? null
        : { background: "var(--mp-card, var(--dsw-alias-card-fill, var(--dsw-alias-bg-layer-1, transparent)))", borderRadius: "var(--mp-radius, 10px)", border: "0.5px solid var(--mp-line, var(--dsw-alias-border-l2))", boxShadow: "var(--mp-shadow, none)", padding: "14px" }
      const rt = status && status.runtime
      const staleNode = rt && rt.stale
        ? h("div", {
          style: { ...box, borderColor: "var(--mp-warn, var(--dsw-alias-state-warn-primary, #E0A33E))", background: "var(--mp-card-soft, transparent)", display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" },
          title: "运行中的这份在 " + new Date(rt.loadedAt).toLocaleString() + " 读入；磁盘上 " + (rt.newestFile || "文件") + " 在 " + new Date(rt.newestMtime).toLocaleString() + " 被改过",
        },
          h("span", { style: { ...strong, color: "var(--mp-warn, var(--dsw-alias-state-warn-primary, #E0A33E))" } }, "插件文件已更新"),
          h("span", { style: hint }, "运行中的这份是在 " + new Date(rt.loadedAt).toLocaleString() + " 读入的。完全退出 DSH 再打开（不是关窗口），新代码才会生效；浏览器里看的话再 Ctrl+Shift+R 强刷一次。"))
        : null
      const panels = [
        tab === "pack" ? h(PackPanel, { key: "pack-" + gen, status, jobs, result: packResult, setResult: savePackResult, focus }) : null,
        tab === "install" ? h(InstallPanel, { key: "install-" + gen, status }) : null,
        tab === "market" ? h(MarketPanel, { key: "market-" + gen, status, onGoInstall: () => setTab("install") }) : null,
        tab === "manager" ? h(PluginManagerPanel, { key: "manager-" + gen, status, dirBtn }) : null,
        tab === "settings" ? h(SettingsPanel, { key: "settings-" + gen, status, onOpenTree: () => setTreeOpen(true) }) : null,
      ]
      const treeNode = treeOpen ? h(PluginTreeOverlay, { key: "tree", status, onClose: () => setTreeOpen(false) }) : null
      // 这段是打包/安装的安全说明，社区资源里不该出现（那里是逛目录，不是打包）
      const footNote = tab === "market" ? null : h("div", { style: hint }, "说明：整合包只打包你选择的插件与必要配置。打包与安装安全检测在内存中进行，命中原文不落盘；请遵守插件作者许可证与你所在地区的法律法规。")
      const unlagBtn = unlag
        ? h("button", {
          type: "button",
          style: chipBtn,
          title: "来自插件市场的 dsh-unlag@" + (unlag.version || "?") + "（不是本插件的功能：装了才有）",
          onClick: pressUnlagNow,
        }, "解除卡顿")
        : null
      const unlagMsgNode = unlag && unlagMsg ? h("span", { style: hint }, unlagMsg) : null
      useEffect(() => {
        if (!refreshedAt) return undefined
        const timer = setTimeout(() => { setRefreshedAt(0); setRefreshNote("") }, 2400)
        return () => clearTimeout(timer)
      }, [refreshedAt])
      const envLine = h("span", { className: "mp-env", style: { ...hint, marginLeft: "auto" } },
        status ? ("DSH " + (status.dshVersion || "?") + " · 已装 " + ((status.installed || []).length) + " 个 · v" + (status.pluginVersion || "?")) : "读取环境…")
      const dropNode = dragOver
        ? h("div", {
          style: {
            position: "fixed",
            top: "12px",
            right: "12px",
            bottom: "12px",
            left: "12px",
            zIndex: 200,
            pointerEvents: "none",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            borderRadius: "14px",
            border: "2px dashed rgba(22, 194, 200, 0.95)",
            background: "rgba(22, 194, 200, 0.16)",
            color: "var(--mp-text, #1b1d21)",
            fontSize: "18px",
            fontWeight: 600,
            letterSpacing: "1px",
          },
        }, "整合包拖到这里")
        : null

      // 嵌在插件页标签里：不重复页头，也不自己再造一层滚动区——外层插件页本来就会滚，
      // 里面再套一个固定高度的滚轮，遇到外层高度是 auto 时会被压成一条缝。
      if (embedded) {
        return h("div", {
          className: "mp-root mp-root-embedded",
          style: {
            display: "flex",
            flexDirection: "column",
            color: "var(--mp-text, var(--dsw-alias-label-primary))",
            padding: "10px 2px 24px",
            position: "relative",
            minHeight: "100%",
            boxSizing: "border-box",
            // 整片铺色：宽处一直铺到容器边缘，别只给中间那一列上色
            background: themed ? "var(--mp-page-grad, linear-gradient(180deg, rgba(120, 160, 240, 0.10) 0%, rgba(255, 255, 255, 0) 78%))" : "transparent",
            backgroundAttachment: "local",
          },
        },
          h("div", {
            className: "mp-col",
            style: {
              maxWidth: "1020px", margin: "0 auto", width: "100%", minWidth: 0, display: "flex", flexDirection: "column", gap: "10px",
              ...(themed ? { padding: "12px 14px 18px" } : {}),
            },
          },
            AdaptiveStyle(),
            h("div", { className: "mp-tabs", style: row },
            status && status.testMode ? h("span", { style: { ...chip, color: "var(--mp-warn, #ff9a3c)", border: "1px solid var(--mp-warn, #ff9a3c)", fontWeight: 600 }, title: "设置里开着「测试模式」：打包/下载/安装/更新/重装/启停都只走流程，不会真的动本机" }, "测试模式") : null,
            tabs.map(([key, text]) => tabBtn(key, text)), unlagBtn, unlagMsgNode, envLine, treeBtn, recallBtn, refreshBtn),
          eggNode,
            refreshToast,
            treeNode,
            staleNode, h("div", { className: "mp-panel", style: panelSurface }, panels),
            footNote,
            h(RepoFooter, null)),
          h(JobDock, { jobs, onOpenResult: openResult }),
          dropNode
        )
      }

      return h("div", {
        className: "mp-root",
        style: {
          height: "100%", minHeight: "100vh", overflow: "auto", boxSizing: "border-box", padding: "22px 26px 44px",
          color: "var(--mp-text, var(--dsw-alias-label-primary))", position: "relative",
          background: themed ? "var(--mp-page-grad, linear-gradient(180deg, rgba(120, 160, 240, 0.10) 0%, rgba(255, 255, 255, 0) 78%))" : "transparent",
          backgroundAttachment: "local",
        },
      },
        h("div", { className: "mp-col", style: { maxWidth: "1020px", margin: "0 auto", width: "100%", minWidth: 0, display: "flex", flexDirection: "column", gap: "14px" } },
          AdaptiveStyle(),
          themed ? h("div", {
            style: {
              display: "flex", alignItems: "center", gap: "14px", flexWrap: "wrap",
              padding: "15px 20px", borderRadius: "var(--mp-radius, 10px)",
              background: "var(--mp-header, var(--mp-primary))",
              color: "var(--mp-on-primary, #fff)",
              boxShadow: "var(--mp-shadow-strong, none)",
            },
          },
            h("div", { style: { display: "flex", flexDirection: "column", gap: "3px", minWidth: 0 } },
              h("div", { style: { fontSize: "19px", fontWeight: 600, letterSpacing: "0.2px" } }, "整合包工坊"),
              h("div", { style: { fontSize: "11.5px", opacity: 0.88, lineHeight: "16px" } },
                ((status && status.config && status.config.tagline) || "谁说 dsh 不能整整合包呢？（你说这几个插件整一块不牛逼坏了）"))),
            h("div", { style: { marginLeft: "auto", display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", fontSize: "11.5px", opacity: 0.9 } },
              h("span", null, "打包 · 安装 · 社区 · 插件管理")))
            : h("div", { style: { display: "flex", alignItems: "baseline", gap: "10px", flexWrap: "wrap" } },
              h("h2", { style: { margin: 0, fontSize: "20px", fontWeight: 600 } }, "整合包工坊"),
              h("span", { style: hint }, ((status && status.config && status.config.tagline) || "谁说 dsh 不能整整合包呢？（你说这几个插件整一块不牛逼坏了）"))),
          h("div", { className: "mp-tabs", style: row }, tabs.map(([key, text]) => tabBtn(key, text)), unlagBtn, unlagMsgNode, envLine, treeBtn, recallBtn, refreshBtn),
          eggNode,
          refreshToast,
          treeNode,
          staleNode, h("div", { className: "mp-panel", style: panelSurface }, panels),
          footNote,
          h(RepoFooter, null)),
        h(JobDock, { jobs, onOpenResult: openResult }),
        dropNode
      )
    }

    function Icon(props) {
      const size = (props && props.size) || 16
      return h("svg", { width: size, height: size, viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", strokeWidth: 1.3, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true" },
        h("path", { d: "M2.2 5.2 8 2.3l5.8 2.9v5.6L8 13.7l-5.8-2.9z" }),
        h("path", { d: "M2.2 5.2 8 8.1l5.8-2.9M8 8.1v5.6" }))
    }

    /** 用一个小组件包住面板，进入时拉一次状态，之后交给子面板。 */
    // ===== [区块] 页面入口：读 status、按显示位决定挂哪里：Page =====
    function Page(props) {
      const [status, setStatus] = useState(null)
      const [error, setError] = useState("")
      const [tries, setTries] = useState(0)
      const [gen, setGen] = useState(0)
      const alive = useRef(true)
      // 配色：把服务端算好的 --mp-* 变量挂到 document 上，只影响本插件自己的样式。
      // 选「跟 DSH 原生」时不注入任何东西——整块 style 直接删掉，等于没发生。
      const [live, setLive] = useState(liveTheme.value)
      useEffect(() => {
        const fn = (next) => setLive(next)
        liveTheme.listeners.add(fn)
        return () => { liveTheme.listeners.delete(fn) }
      }, [])
      // 主题从三处取，优先级从高到低：
      //   1) live（刚在设置里点完，服务端 /settings 回包里算好的）；
      //   2) status.theme（宿主新版本自己算的）；
      //   3) 老宿主没有 status.theme 时，客户端自己按 config 算一份（localTheme）——
      //      少了这一条，界面就只会在「点过一次设置」之后才变色，看起来像功能没做。
      const configTheme = (status && status.config) ? localTheme(status.config) : null
      const themeNow = (live && live.theme) || (status && status.theme) || configTheme
      const themeId = (themeNow && themeNow.id) || ''
      const themeVars = (themeNow && themeNow.vars) || null
      // 界面风格 classic（改版前）时整块配色不生效：不注入任何 --mp-*，颜色回到宿主自己的。
      const classicUi = ((live && live.uiStyle) || (status && status.uiStyle)) === "classic"
      // 「整片都跟着主题走」：给 Home 一个开关，由它决定标题带与页底渐变要不要上色
      const themeOn = !classicUi && !!(themeNow && themeNow.id && themeNow.id !== "native" && themeNow.primary)
      useEffect(() => {
        const doc = typeof document === "undefined" ? null : document
        if (!doc) return undefined
        applyThemeVars(classicUi ? CLASSIC_VARS : (Object.keys(themeVars || {}).length ? themeVars : hostVarsFor(themeNow)))
        return undefined
      }, [themeVars, classicUi])
      useEffect(() => () => { alive.current = false }, [])
      // 宿主刚起来、会话还在建的时候，第一次可能拿不到状态（401/网络没就绪）。
      // 自己退避重试几次，别让用户看到一块红字或者一块空白。
      const load = useCallback(async (left) => {
        try {
          const data = await api("/status")
          if (!alive.current) return
          if (data && data.ok) {
            setStatus(data)
            setError("")
            if (data.config) { mergeLiveConfig(data.config); setMarketVisible(data.config.showModpackMarket !== false) }
            if (data.placements) setPlacement(data.placements)
            setTries(0)
            return
          }
          setError((data && data.error) || "读取状态失败")
        } catch (e) {
          if (!alive.current) return
          if (left > 0) {
            setTimeout(() => { load(left - 1) }, 500 * (4 - left))
            setTries(left)
            return
          }
          setError(String((e && e.message) || e))
        }
      }, [])
      useEffect(() => { load(3) }, [load])
      if (error) {
        return h("div", { style: { padding: "20px 24px", color: "var(--mp-danger, #ff6b6b)", fontSize: "13px", display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" } },
          h("span", null, "整合包没起来：" + error),
          h("button", { type: "button", style: btn, onClick: () => { setError(""); setTries(0); load(3) } }, "重试"))
      }
      if (!status) {
        return h("div", { style: { padding: "20px 24px", color: "var(--dsw-alias-label-tertiary, var(--mp-muted, #8b909b))", fontSize: "13px" } },
          tries > 0 ? "整合包：还在连 DSH 本体…（自动重试 " + tries + " 次）" : "整合包：读取环境…")
      }
      // 手动刷新：先重读 status，再把下面几个面板整体重挂一次（gen+1）。
      // 只重读 status 是不够的：面板里的插件清单、市场信息、目录分页都是挂载时拉一次，
      // 不重挂就不会重新取，看起来就像「按了没反应」。
      const surface = (props && props.surface) || "sidebar"
      return h(Home, {
        status,
        surface,
        themeOn,
        plain: classicUi,
        gen,
        onRefresh: async () => {
          await load(3)
          setGen((n) => n + 1)
        },
      })
    }

    const inject = ["slots"]

    // 三处显示位各自注册什么。开关一翻就整组挂上 / 整组撤掉，不动别的插件。
    const PLACEMENT_MOUNTS = {
      settings: () => [
        { slot: "settings.section", spec: { name: "settings.section", id: "dsh-modpack-kit", order: 45, label: () => "整合包工坊" }, Comp: () => h(Page, { surface: "settings" }) },
      ],
      pluginsTab: () => [
        { slot: "plugins.tab", spec: { name: "plugins.tab", id: "dsh-modpack-kit", order: 1, label: () => "整合包工坊" }, Comp: () => h(Page, { surface: "plugins" }) },
      ],
      sidebar: () => [
        { slot: "sidebar.panellist", spec: { name: "sidebar.panellist", id: "dsh-modpack-kit", order: 60, label: () => "整合包工坊" }, Comp: Icon },
        { slot: "main", spec: { name: "main", key: "dsh-modpack-kit" }, Comp: () => h(Page, { surface: "sidebar" }) },
      ],
    }

    function apply(ctx) {
      const mounted = new Map()
      const mount = (group, item) => {
        const key = group + ":" + item.slot
        if (mounted.has(key)) return
        try {
          const off = ctx.slots.inject(item.slot, () => ctx.slots.register(item.spec, item.Comp))
          mounted.set(key, typeof off === "function" ? off : () => {})
        } catch (e) {
          // 某个宿主版本没有这个槽位时跳过，别的显示位照常
        }
      }
      const unmount = (key) => {
        const off = mounted.get(key)
        if (!off) return
        mounted.delete(key)
        try { off() } catch {}
      }
      const sync = (value) => {
        const want = normalizePlacement(value)
        for (const group of Object.keys(PLACEMENT_MOUNTS)) {
          const items = PLACEMENT_MOUNTS[group]()
          if (want[group]) for (const item of items) mount(group, item)
          else for (const item of items) unmount(group + ":" + item.slot)
        }
      }
      try {
        const workspace = ctx.get('uiWorkspace')
        if (workspace && typeof workspace.pickDirectory === "function") {
          pickDirectoryHost = () => workspace.pickDirectory()
        }
      } catch {}

      // 启动那一刻：/status 还没回来、插件页的槽位也还没被声明，插件页那条标签常常错过第一次机会。
      // 自己拉一次状态拿到开关，并在前十几秒补看几次——晚声明的槽位也能补挂上。
      const refreshPlacement = async (left) => {
        try {
          const data = await api("/status")
          if (data && data.ok && data.placements) setPlacement(data.placements)
          if (data && data.ok && data.config) { mergeLiveConfig(data.config); setMarketVisible(data.config.showModpackMarket !== false) }
          if (data && data.config && data.config.forceHideMarketSidebar === true) enforceMarketSidebarOff()
        } catch (e) {
          if (left > 0) setTimeout(() => { refreshPlacement(left - 1) }, 700 * (3 - left))
        }
      }

      ctx.effect(() => {
        const unsubscribe = subscribePlacement(sync)
        sync(placement.value)
        refreshPlacement(3)
        const timers = [900, 2600, 6000, 11000].map((ms) => setTimeout(() => sync(placement.value), ms))
        return () => {
          unsubscribe()
          for (const timer of timers) clearTimeout(timer)
          for (const key of [...mounted.keys()]) unmount(key)
        }
      }, "dsh-modpack-kit: 三处显示位")
    }

    exports.apply = apply
    exports.MarketPanel = MarketPanel
    // 自测用：社区资源那层「切页签也保留」的状态存在模块里，测试要能塞一份进去看恢复得对不对
    exports.__marketUi = marketUi
    // 自测用：页签状态也是模块级的，dev/tools/ui-preview.mjs 与测试要能直接把初始页签摆好再渲染
    exports.__setPageTab = (tab) => { pageUi.tab = tab }
    exports.PluginBrowser = PluginBrowser
    exports.PluginManagerPanel = PluginManagerPanel
    exports.SubpluginList = SubpluginList
    exports.PluginTreeOverlay = PluginTreeOverlay
    exports.__JobDock = JobDock // 只给离线预览与测试用：把悬浮窗单独渲染出来对配色
    exports.ModpackBrowser = ModpackBrowser
    exports.inject = inject
    exports.Page = Page
    exports.Home = Home
    exports.SettingsPanel = SettingsPanel
    exports.Icon = Icon
    exports.HOST_VARS = HOST_VARS // 预览器复用同一张「原生模式」映射表，避免两处各写一份
    exports.CLASSIC_VARS = CLASSIC_VARS
    exports.__treeLayout = treeLayout
    exports.__treePalette = treePalette // 预览/测试也算一下两套配色的对比度
    exports.Notice = Notice // 预览器单独渲染提示条（带右上角关闭）
    exports.__treeColOfKind = TREE_COL_OF_KIND
    exports.__treeFolds = treeFolds
    exports.__treeRelated = treeRelated // 只给预览与自检用：按同一份数据摆一遍，截图核对布局 // 同理：预览器要能按经典模式出图，否则看到的还是「主题色」

    return module.exports
  },
})
