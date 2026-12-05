/**
 * 轻量自检：没有引入 eslint/babel，只做两件对「屎山」最有用的事。
 *  1. 找出 lib/ 里导出但没人引用的符号（死代码）。
 *  2. 找出两个文件之间重复的 5 行以上连续块（抄来抄去的代码）。
 * 用法：ELECTRON_RUN_AS_NODE=1 "<exe>" dev/tools/lint.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const SCAN_DIRS = ['lib', '.', 'test', 'dev/tools']
const CODE_EXT = new Set(['.mjs', '.js'])

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.') || entry.name === 'dsh-refs') continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (CODE_EXT.has(path.extname(entry.name))) out.push(full)
  }
  return out
}

const files = [...new Set(SCAN_DIRS.flatMap((d) => walk(path.join(root, d))))]
const sources = new Map(files.map((f) => [f, fs.readFileSync(f, 'utf8')]))

// —— 1) 死导出 ——
const EXPORT_RE = /^export\s+(?:async\s+)?(?:function|const|let|class)\s+([A-Za-z_$][\w$]*)/gmu
const PUBLIC = new Set(['zipLimits', 'tarLimits']) // 文档里写明的上限常量，保留
const dead = []
for (const file of files) {
  const text = sources.get(file)
  if (!file.startsWith(path.join(root, 'lib'))) continue
  for (const match of text.matchAll(EXPORT_RE)) {
    const name = match[1]
    const word = new RegExp('\\b' + name.replace(/[$]/gu, '\\$') + '\\b', 'gu')
    const others = files.filter((f) => f !== file && word.test(sources.get(f)))
    // 自己文件里除了定义行还有别的引用也算「内部在用」，但那不是死代码
    const selfUses = [...text.matchAll(word)].length - 1
    if (others.length === 0 && selfUses === 0 && !PUBLIC.has(name)) dead.push(path.relative(root, file) + ' → ' + name)
  }
}

// —— 2) 跨文件重复块 ——
const BLOCK = 5
const seen = new Map()
const dupes = []
for (const file of files) {
  const lines = sources.get(file).split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('//') && !l.startsWith('*') && !l.startsWith('/*'))
  for (let i = 0; i + BLOCK <= lines.length; i += 1) {
    const block = lines.slice(i, i + BLOCK).join('\n')
    if (block.length < 120) continue
    const key = block
    const prev = seen.get(key)
    const current = path.relative(root, file)
    if (!prev) { seen.set(key, current); continue }
    if (prev === current) continue
    // 独立安装器必须是单文件、不能 import 本项目的模块，所以分组写入那几行只能抄一份；
    // import fs 这种一行样板也不算「抄来抄去」。
    const pair = [prev, current].sort().join('|')
    if (pair === 'assets\\install-stub.mjs|lib\\groups.mjs') continue
    if (lines[i] === "import fs from 'node:fs'") continue
    dupes.push(prev + ' ↔ ' + current + ' :: ' + lines[i].slice(0, 70))
  }
}

// —— 3) 界面上不许再写死颜色（以后新加界面也得走 --mp-* 令牌，不然换主题就会漏一块） ——
// 规则：client.js 里每一处 #rrggbb 都必须写在 var(--mp-… , …) 的兜底位里。
// 想加新的语义色，先去 lib/theme.mjs 的 themeVars 里登记令牌，再在界面里用 var()。
const HEX_RE = /#[0-9a-fA-F]{3,8}\b/gu
const CLIENT_FILES = files.filter((f) => /[\\/]client\.js$/u.test(f))
const hardcoded = []
for (const file of CLIENT_FILES) {
  const text = sources.get(file)
  const lines = text.split('\n')
  lines.forEach((line, index) => {
    if (!HEX_RE.test(line)) { HEX_RE.lastIndex = 0; return }
    HEX_RE.lastIndex = 0
    // 注释行不算（注释里写色号是说明，不会真的上色）
    const trimmed = line.trim()
    if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) return
    // 个别地方（canvas 的 fillStyle、图片底色）不解析 var()，允许就地允许
    if (trimmed.includes('lint-allow-color')) return
    // --mp-* 变量表本身就是「色号 → 变量名」的映射，写 hex 是它的职责
    if (/^"--mp-[a-z0-9-]+":/u.test(trimmed)) return
    // 整行必须落在 var(--mp-…) 的兜底里，或者明确是遮罩用的 rgba/黑色
    const bare = line.replace(/var\(--mp-[a-z0-9-]+\s*,[^)]*(?:\{[^}]*\})?\)/gu, '')
    if (HEX_RE.test(bare)) {
      HEX_RE.lastIndex = 0
      hardcoded.push(path.relative(root, file) + ':' + (index + 1) + '  ' + trimmed.slice(0, 90))
    }
    HEX_RE.lastIndex = 0
  })
}

// —— 4) 宿主变量名必须是真存在的（app.asar 里 grep 到的那批），写错就静默拿不到颜色 ——
const HOST_TOKENS = new Set([
  'bg-base', 'bg-layer-1', 'bg-layer-2', 'bg-layer-3', 'bg-module-platform', 'bg-skeleton',
  'card-fill', 'brand-primary', 'link', 'menu-icon',
  'label-primary', 'label-secondary', 'label-tertiary', 'label-caption', 'label-dimmed',
  'label-primary-inverted', 'label-primary-foreground',
  'border-l1', 'border-l2', 'border-l3', 'border-l4', 'border-l2-darkmode-thin',
  'button-primary-fill', 'button-floating-hover', 'button-info-fill',
  'interactive-bg-hover', 'interactive-bg-active', 'interactive-bg-hover-solid', 'interactive-bg-hover-danger',
  'state-error-primary', 'state-success-primary', 'state-warn-primary', 'state-warn-tertiary',
  'state-business-primary', 'state-business-tertiary', 'state-warn-label',
  'scrollbar-bg-l2', 'scrollbar-hover-l2', 'markdown-code-block', 'illustration-detail',
  'label-deep-diving', 'label-deep-diving-shimmer',
])
const TOKEN_RE = /--dsw-alias-([a-zA-Z0-9-]+)/gu
const unknownTokens = []
for (const file of CLIENT_FILES) {
  const text = sources.get(file)
  text.split('\n').forEach((line, index) => {
    for (const match of line.matchAll(TOKEN_RE)) {
      const name = match[1].replace(/-+$/u, '')
      if (!HOST_TOKENS.has(name)) unknownTokens.push(path.relative(root, file) + ':' + (index + 1) + '  --dsw-alias-' + name)
    }
  })
}

const uniqDupes = [...new Set(dupes)]
console.log('files scanned:', files.length)
console.log('\n[dead exports] ' + (dead.length || 'none'))
for (const item of dead) console.log('  - ' + item)
console.log('\n[duplicated blocks ≥' + BLOCK + ' lines] ' + (uniqDupes.length || 'none'))
for (const item of uniqDupes.slice(0, 20)) console.log('  - ' + item)
console.log('\n[写死的颜色] ' + (hardcoded.length || 'none'))
for (const item of hardcoded.slice(0, 40)) console.log('  - ' + item)
console.log('\n[不存在的宿主变量] ' + (unknownTokens.length || 'none'))
for (const item of unknownTokens.slice(0, 40)) console.log('  - ' + item)
if (dead.length > 0 || hardcoded.length > 0 || unknownTokens.length > 0) process.exitCode = 1
