/**
 * dev 工具：把 docs/MARKET.txt 这份「插件市场介绍文本」同步到四处副本。
 *
 * 副本：
 *   locale/zh.json            meta.description
 *   locale/en.json            meta.description
 *   package.json              description
 *   dev/marketplace-awesome-dsh-plugin.yml   description.zh / description.en
 *
 * 用法：
 *   ELECTRON_RUN_AS_NODE=1 "<DeepSeek Harness.exe>" dev/tools/market-text.mjs           # 同步
 *   ELECTRON_RUN_AS_NODE=1 "<DeepSeek Harness.exe>" dev/tools/market-text.mjs --check   # 只检查
 */
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const TXT = path.join(ROOT, 'docs', 'MARKET.txt')

/** 解析 txt：返回 { zh, en }，段落必须一行写完。 */
export function parseMarketText(text = fs.readFileSync(TXT, 'utf8')) {
  const out = {}
  let cur = null
  for (const raw of text.split(/\r?\n/u)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const head = line.match(/^\[([a-z]{2})\]$/u)
    if (head) { cur = head[1]; out[cur] = []; continue }
    if (cur) out[cur].push(line)
  }
  for (const [lang, lines] of Object.entries(out)) {
    if (lines.length > 1) throw new Error(`docs/MARKET.txt 的 [${lang}] 折行了：介绍要整段写在一行里`)
    if (!lines.length) throw new Error(`docs/MARKET.txt 的 [${lang}] 是空的`)
  }
  if (!out.zh || !out.en) throw new Error('docs/MARKET.txt 要有 [zh] 和 [en] 两段')
  return { zh: out.zh[0], en: out.en[0] }
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'))
}

function writeJson(file, obj) {
  fs.writeFileSync(path.join(ROOT, file), JSON.stringify(obj, null, 2) + '\n')
}

/** 当前四处副本里的值，按副本分组，方便 --check 逐条比。 */
export function currentValues() {
  const zh = readJson('locale/zh.json')
  const en = readJson('locale/en.json')
  const pkg = readJson('package.json')
  const ymlPath = path.join(ROOT, 'dev', 'marketplace-awesome-dsh-plugin.yml')
  const yml = fs.readFileSync(ymlPath, 'utf8')
  const grab = (key) => {
    const m = yml.match(new RegExp('^  ' + key + ': (.*)$', 'mu'))
    if (!m) return null
    const raw = m[1].trim()
    try { return JSON.parse(raw) } catch { return raw.replace(/^"|"$/g, '') }
  }
  return {
    'locale/zh.json → meta.description': zh.meta.description,
    'locale/en.json → meta.description': en.meta.description,
    'package.json → description': pkg.description,
    'marketplace yml → description.zh': grab('zh'),
    'marketplace yml → description.en': grab('en')
  }
}

/** 与 txt 不一致的副本（空数组 = 一致）。 */
export function diffTargets(text) {
  const want = parseMarketText(text)
  const have = currentValues()
  const wantByKey = {
    'locale/zh.json → meta.description': want.zh,
    'locale/en.json → meta.description': want.en,
    'package.json → description': want.zh,
    'marketplace yml → description.zh': want.zh,
    'marketplace yml → description.en': want.en
  }
  return Object.keys(wantByKey)
    .filter((k) => have[k] !== wantByKey[k])
    .map((k) => ({ where: k, want: wantByKey[k], have: have[k] }))
}

/** 把 txt 写进四处副本。 */
export function syncTargets(text) {
  const { zh, en } = parseMarketText(text)

  const zhJson = readJson('locale/zh.json')
  zhJson.meta.description = zh
  writeJson('locale/zh.json', zhJson)

  const enJson = readJson('locale/en.json')
  enJson.meta.description = en
  writeJson('locale/en.json', enJson)

  const pkg = readJson('package.json')
  pkg.description = zh
  writeJson('package.json', pkg)

  const ymlPath = path.join(ROOT, 'dev', 'marketplace-awesome-dsh-plugin.yml')
  const lines = fs.readFileSync(ymlPath, 'utf8').split('\n')
  const start = lines.findIndex((l) => l === 'description:')
  if (start < 0) throw new Error('marketplace yml 里找不到 description:')
  for (let i = start + 1; i < lines.length && /^  (zh|en):/u.test(lines[i]); i++) {
    const key = lines[i].match(/^  (zh|en):/u)[1]
    lines[i] = '  ' + key + ': ' + JSON.stringify(key === 'zh' ? zh : en)
  }
  fs.writeFileSync(ymlPath, lines.join('\n'))
  return diffTargets(text)
}

/** 前 150 字里有没有交代社区整合包的安装与上传。 */
export function communityInHeadline(zh) {
  const head = zh.slice(0, 150)
  return /社区/u.test(head) && /上传/u.test(head) && /(安装|下载)/u.test(head)
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (isMain) {
  const text = fs.readFileSync(TXT, 'utf8')
  const { zh } = parseMarketText(text)
  if (process.argv.includes('--check')) {
    const diff = diffTargets(text)
    if (diff.length) {
      console.error('market text 与副本不一致：')
      for (const d of diff) console.error('  - ' + d.where)
      console.error('跑一次 dev/tools/market-text.mjs 同步即可。')
      process.exit(1)
    }
    if (!communityInHeadline(zh)) console.warn('提醒：[zh] 前 150 字里没交代社区整合包的安装与上传')
    console.log('market text: 四处副本一致')
  } else {
    const left = syncTargets(text)
    if (left.length) throw new Error('同步后仍不一致：' + left.map((d) => d.where).join(', '))
    if (!communityInHeadline(zh)) console.warn('提醒：[zh] 前 150 字里没交代社区整合包的安装与上传')
    console.log('market text: 已同步（locale/zh.json、locale/en.json、package.json、marketplace yml）')
  }
}
