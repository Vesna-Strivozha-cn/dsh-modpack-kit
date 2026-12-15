/**
 * @file lib/market-catalog.mjs
 * @role 插件市场目录（npm 包 dsh-plugin-catalog 的 index.json）：索引、分类、搜索、分页、按名字查最新版
 * @sub 插件市场、搜索、分类、分页
 * @exports CATEGORY_FALLBACK / CATALOG_SOURCES / PAGE_SIZE_DEFAULT / catalogPaths / categoriesOf / buildIndex / readIndex / writeIndex / catalogSummary / syncCatalog / searchCatalog / categoryMapFor / lookupPlugins
 * @reads CDN 上的 index.json、npm tarball 兜底、本地缓存
 * @writes 插件自己的目录缓存
 * @risk 目录是市场发布的，字段结构会变；CDN 与本机网络都可能不通，必须保留 npm 兜底
 * @touch 改索引结构要同步 store.mjs 的 hostsVersion 迁移与 client.js 的目录面板
 * @since 0.3.0
 */

/**
 * dsh-modpack —— 插件市场目录（分类 + 分页搜索）。
 *
 * 分类与词条都照插件市场的来：市场自己把目录发布成 npm 包 `dsh-plugin-catalog`
 * （`package/plugins.json`，另有一份 CDN 上的 `index.json`），里面带 23 个分类
 * 与每条插件的 `metadata.category`、版本、描述。这里只读它，不改任何东西，
 * 也不替它编造分类。
 *
 * 读取路径按顺序回退，前一个失败才走下一个：
 *   1. CDN 的 index.json（最快，一次 4~5MB）
 *   2. npm 包 tarball 里的 plugins.json（与市场安装插件同一条链路）
 *
 * 拿到后压成一份尽量小的本地索引（描述截断、丢掉截图与埋点字段），
 * 之后搜索与分页都在内存里做，页面只拿一页，不再整份下发。
 */
import fs from 'node:fs'
import path from 'node:path'
import { ensureDir, pathsFor, writeJsonAtomic } from './store.mjs'
import { downloadPackage, fetchLimited } from './registry.mjs'
import { compareVersions } from './semver.mjs'
import { withDeadline } from './progress.mjs'

/** 市场目录的分类表。市场新增分类时，同步里会用远端那份覆盖这里。 */
export const CATEGORY_FALLBACK = [
  { id: 'agi', zh: 'AGI 架构探索', en: 'AGI Architecture Exploration' },
  { id: 'ui', zh: 'UI 增强', en: 'UI Enhancements' },
  { id: 'usage', zh: '用量与计费', en: 'Usage & Billing' },
  { id: 'theme', zh: '主题与外观', en: 'Themes & Appearance' },
  { id: 'model', zh: '模型与账号接入', en: 'Models & Providers' },
  { id: 'identity', zh: '身份与通信', en: 'Identity & Communication' },
  { id: 'session', zh: '会话与消息', en: 'Sessions & Messages' },
  { id: 'memory', zh: '记忆', en: 'Memory' },
  { id: 'tools', zh: '工具与能力', en: 'Tools & Capabilities' },
  { id: 'wsl', zh: 'WSL 与 Windows 互操作', en: 'WSL & Windows Interop' },
  { id: 'browser', zh: '浏览器与网页', en: 'Browser & Web' },
  { id: 'vision', zh: '视觉与多模态', en: 'Vision & Multimodal' },
  { id: 'voice', zh: '语音与音频', en: 'Voice & Audio' },
  { id: 'docs', zh: '文档与渲染', en: 'Docs & Rendering' },
  { id: 'skill', zh: '技能包', en: 'Skills' },
  { id: 'workflow', zh: '工作流与自动化', en: 'Workflow & Automation' },
  { id: 'git', zh: 'Git 与代码评审', en: 'Git & Code Review' },
  { id: 'notify', zh: '通知与集成', en: 'Notifications & Integrations' },
  { id: 'dev', zh: '开发与运行时', en: 'Development & Runtime' },
  { id: 'security', zh: '安全与权限', en: 'Security & Permissions' },
  { id: 'remote', zh: '远程与移动端', en: 'Remote & Mobile' },
  { id: 'market', zh: '插件市场与管理', en: 'Marketplace & Management' },
  { id: 'fun', zh: '娱乐', en: 'Fun' },
]

/** 目录来源，按顺序试。 */
export const CATALOG_SOURCES = [
  { id: 'cdn', label: 'jsDelivr', kind: 'json', url: 'https://cdn.jsdelivr.net/npm/dsh-plugin-catalog/index.json' },
  { id: 'npm', label: 'npm 包', kind: 'package', name: 'dsh-plugin-catalog' },
]

export const PAGE_SIZE_DEFAULT = 20
// 索引里最多留多少条：目录现在约 1.1 万条，留 2 万够用，也不至于被超大目录拖死
const INDEX_LIMIT = 20000
const CACHE_MAX_AGE_MS = 6 * 60 * 60 * 1000

export function catalogPaths(config) {
  const dir = path.join(pathsFor(config).home, 'catalog')
  return { dir, index: path.join(dir, 'market.json') }
}

const text = (value) => (typeof value === 'string' ? value : value && typeof value === 'object' ? String(value.zh || value.en || value.name || value.url || '') : '')

/** 市场目录的分类映射：id -> {zh,en}。 */
export function categoriesOf(raw) {
  const meta = raw && raw.metadata && typeof raw.metadata === 'object' ? raw.metadata : raw
  const fromSource = meta && meta.categories && typeof meta.categories === 'object' ? meta.categories : null
  if (!fromSource) return CATEGORY_FALLBACK.slice()
  const out = []
  for (const [id, value] of Object.entries(fromSource)) {
    if (!/^[a-z][a-z0-9-]{0,31}$/u.test(id)) continue
    const title = value && typeof value === 'object' && value.title && typeof value.title === 'object' ? value.title : value
    const zh = text(title && title.zh) || text(value)
    const en = text(title && title.en) || zh
    if (zh) out.push({ id, zh, en })
  }
  // 顺序就是市场目录 metadata.categories 的声明顺序（跟插件市场界面里那一列一致）；
  // 内置表只在这种顺序缺失时兜底，不要拿它重排，否则两边的分类次序会对不上。
  return out.length ? out : CATEGORY_FALLBACK.slice()
}

const asVersion = (value) => {
  if (typeof value === 'string') return value.trim()
  if (value && typeof value === 'object') {
    if (typeof value.latest === 'string') return value.latest.trim()
    if (typeof value.version === 'string') return value.version.trim()
  }
  return ''
}

const ownerText = (value) => {
  if (typeof value === 'string') return value.trim()
  if (value && typeof value === 'object') {
    return text(value.name || value.login || value.username || value.url).trim()
  }
  return ''
}

function normalizePlugin(raw, index) {
  if (!raw || typeof raw !== 'object') return null
  const name = text(raw.name || raw.package || raw.packageName)
  if (!name) return null
  const meta = raw.metadata && typeof raw.metadata === 'object' ? raw.metadata : {}
  const category = text(meta.category) || text(raw.category)
    || (Array.isArray(raw.categories) ? text(raw.categories[0]) : '') || 'other'
  const versions = Array.isArray(raw.versions) ? raw.versions.filter((v) => v && typeof v === 'object') : []
  let latest = ''
  let publishedAt = ''
  for (const item of versions) {
    const v = text(item.version) || asVersion(item)
    if (!v) continue
    // 多版本列表不保证按时间/语义顺序，取语义版本最高的一条，避免拿到列表靠前的旧版
    if (!latest || compareVersions(v, latest) >= 0) {
      latest = v
      const ts = Number(item.publishTimestamp ?? item.time ?? item.publishedAt)
      if (Number.isFinite(ts) && ts > 0) {
        publishedAt = new Date(ts > 1e12 ? ts : ts * 1000).toISOString()
      } else if (typeof item.publishedAt === 'string' && item.publishedAt) {
        publishedAt = item.publishedAt
      }
    }
  }
  // 扁平目录（CDN index.json / npm plugins.json 的另一种结构）直接给版本号，没有 versions 数组
  const flat = asVersion(raw.version) || asVersion(raw.latestVersion) || asVersion(raw.latest)
    || asVersion(raw['dist-tags']) || asVersion(meta.version) || asVersion(raw['dist-tags'] && raw['dist-tags'].latest)
  if (flat && (!latest || compareVersions(flat, latest) > 0)) latest = flat
  if (!publishedAt) {
    const stamp = raw.publishedAt || raw.updatedAt || raw.date || raw.time
    if (typeof stamp === 'string' && stamp) publishedAt = stamp
    else if (Number.isFinite(Number(stamp)) && Number(stamp) > 0) {
      const n = Number(stamp)
      publishedAt = new Date(n > 1e12 ? n : n * 1000).toISOString()
    }
  }
  const description = text(raw.description || meta.description).slice(0, 360)
  const repoRaw = raw.repository || meta.repository
  const repository = repoRaw && typeof repoRaw === 'object' ? text(repoRaw.url) : text(repoRaw)
  const homepage = text(raw.homepage || meta.homepage)
  const rawKeywords = Array.isArray(meta.keywords) ? meta.keywords : Array.isArray(raw.keywords) ? raw.keywords : []
  const keywords = rawKeywords.filter((k) => typeof k === 'string').slice(0, 8)
  const owner = text(raw.owner) || ownerText(raw.owner) || ownerText(meta.owner)
    || ownerText(raw.author) || text(raw.ownerName) || text(raw.npmOwner)
  const titleFromOwner = !text(raw.title) && owner ? owner + '/' + name.replace(/^dsh(?:-plugin)?-/u, '') : ''
  return {
    name,
    title: text(raw.title) || text(meta.title) || titleFromOwner || name,
    description,
    category,
    keywords,
    version: latest,
    publishedAt,
    homepage,
    repository,
    owner,
    rank: index,
  }
}

/** 两个目录来源合并时保留旧索引里更完整的字段与更高的版本，避免一份扁平目录把富字段冲空。 */
function mergePlugin(fresh, previous) {
  if (!previous) return fresh
  const pick = (a, b) => (a && String(a).trim() ? a : b) || ''
  const version = fresh.version && previous.version
    ? (compareVersions(fresh.version, previous.version) >= 0 ? fresh.version : previous.version)
    : (fresh.version || previous.version || '')
  return {
    ...fresh,
    title: fresh.title === fresh.name ? pick(previous.title, fresh.title) : fresh.title,
    description: pick(fresh.description, previous.description),
    category: fresh.category === 'other' ? pick(previous.category, fresh.category) : fresh.category,
    keywords: fresh.keywords && fresh.keywords.length ? fresh.keywords : (previous.keywords || []),
    version,
    publishedAt: pick(fresh.publishedAt, previous.publishedAt),
    homepage: pick(fresh.homepage, previous.homepage),
    repository: pick(fresh.repository, previous.repository),
    owner: pick(fresh.owner, previous.owner),
    rank: Number.isFinite(previous.rank) ? previous.rank : fresh.rank,
  }
}

/** 把任意一份市场目录（CDN 的 index.json 或 npm 包的 plugins.json）压成索引。 */
export function buildIndex(raw, sourceId, previous = null) {
  const list = raw && Array.isArray(raw.plugins) ? raw.plugins : Array.isArray(raw) ? raw : []
  const previousMap = new Map()
  if (previous && Array.isArray(previous.plugins)) {
    for (const item of previous.plugins) if (item && item.name) previousMap.set(item.name, item)
  }
  const plugins = []
  const seen = new Set()
  const cap = Math.min(list.length, INDEX_LIMIT)
  for (let i = 0; i < cap; i++) {
    const fresh = normalizePlugin(list[i], i)
    if (!fresh) continue
    seen.add(fresh.name)
    plugins.push(mergePlugin(fresh, previousMap.get(fresh.name)))
  }
  // 旧索引里有、但本次来源没带上的插件继续保留，避免目录源回退时市场条目忽然消失
  if (previousMap.size > 0) {
    for (const [name, item] of previousMap) {
      if (seen.has(name) || plugins.length >= INDEX_LIMIT) continue
      plugins.push({ ...item, rank: plugins.length })
    }
  }
  const categories = categoriesOf(raw)
  return {
    builtAt: new Date().toISOString(),
    source: sourceId,
    count: plugins.length,
    categories,
    plugins,
  }
}

const memory = { key: '', data: null }

export function readIndex(config) {
  const { index } = catalogPaths(config)
  let stat
  try { stat = fs.statSync(index) } catch { return null }
  const key = index + ':' + stat.mtimeMs + ':' + stat.size
  if (memory.key === key && memory.data) return memory.data
  try {
    const raw = JSON.parse(fs.readFileSync(index, 'utf8'))
    if (!raw || !Array.isArray(raw.plugins)) return null
    const data = {
      builtAt: raw.builtAt || '',
      source: raw.source || '',
      count: raw.count || raw.plugins.length,
      categories: Array.isArray(raw.categories) && raw.categories.length ? raw.categories : CATEGORY_FALLBACK.slice(),
      plugins: raw.plugins,
    }
    memory.key = key
    memory.data = data
    return data
  } catch {
    return null
  }
}

export function writeIndex(config, index) {
  const { dir, index: file } = catalogPaths(config)
  ensureDir(dir)
  writeJsonAtomic(file, index)
  return file
}

/** 分类 + 计数 + 目录是否就绪（页面首屏只读这个，很轻）。 */
export function catalogSummary(config) {
  const index = readIndex(config)
  const builtAt = index ? index.builtAt : ''
  const built = builtAt ? Date.parse(builtAt) : 0
  const stale = Boolean(built) && Date.now() - built > CACHE_MAX_AGE_MS
  const counts = new Map()
  if (index) {
    for (const plugin of index.plugins) counts.set(plugin.category, (counts.get(plugin.category) || 0) + 1)
  }
  const categories = (index ? index.categories : CATEGORY_FALLBACK).map((item) => ({
    id: item.id,
    label: item.zh,
    en: item.en,
    count: counts.get(item.id) || 0,
  }))
  const total = index ? index.count : 0
  return {
    present: Boolean(index),
    builtAt,
    stale,
    count: total,
    source: index ? index.source : '',
    sourceLabel: (CATALOG_SOURCES.find((s) => s.id === (index && index.source)) || {}).label || '',
    categories,
    total,
    pageSizeDefault: PAGE_SIZE_DEFAULT,
  }
}

/** 目录源各自的超时：一整个目录才 4~6MB，20 秒足够；以前给 120 秒，慢链路能把界面卡到怀疑人生。 */
const SOURCE_TIMEOUT_MS = 20000
/** 同步整体上限：多源并行 + 各自重试叠起来也不能把界面拖住。 */
const SYNC_DEADLINE_MS = 45000
/** 报错串太长会把进度窗撑爆，截一段就够定位。 */
const MAX_ERROR_CHARS = 400

/**
 * 同一个缓存文件同时只允许一个同步在跑。
 * 自动检查、手动点「检查更新」、社区资源刷新经常在同一秒撞上来，
 * 以前会各下一份 4~6MB 的目录；现在共用同一个 promise，只有一个真正下载。
 */
const inflight = new Map()

/** 测试用：看一眼还有几个同步在跑（不要在生产代码里用）。 */
export function __syncInflight() {
  return inflight.size
}

function capErrors(list) {
  const seen = new Set()
  const out = []
  for (const item of list) {
    if (!item || seen.has(item)) continue
    seen.add(item)
    out.push(item)
  }
  const joined = out.join('；')
  return joined.length > MAX_ERROR_CHARS ? joined.slice(0, MAX_ERROR_CHARS) + '…' : joined
}

async function fetchSource(config, source, context = {}) {
  const signal = context.signal
  const fetcher = context.fetcher
  if (typeof fetcher === 'function') return fetcher(source, { signal, config })
  if (signal && signal.aborted) throw new Error('已取消')
  if (source.kind === 'json') {
    const buffer = await fetchLimited(source.url, config, {
      maxBytes: 128 * 1024 * 1024,
      timeoutMs: SOURCE_TIMEOUT_MS,
      accept: 'application/json',
      signal,
    })
    return JSON.parse(buffer.toString('utf8'))
  }
  const downloaded = await downloadPackage(source.name, '', config, { timeoutMs: SOURCE_TIMEOUT_MS, signal })
  const entry = downloaded.entries.find((e) => /(^|\/)plugins\.json$/u.test(e.name))
  if (!entry) throw new Error(source.name + ' 里没有 plugins.json')
  return JSON.parse(entry.data.toString('utf8'))
}

function cacheIsFresh(index, maxAgeMs) {
  if (!index || !index.builtAt) return false
  const age = Date.now() - Date.parse(index.builtAt)
  return Number.isFinite(age) && age >= 0 && age < maxAgeMs
}

/** 真正干活的那次同步（并发去重之后的唯一执行者）。 */
async function runSync(config, options, started) {
  const errors = []
  const controller = new AbortController()
  const attempts = CATALOG_SOURCES.map((source) => (async () => {
    try {
      if (options.signal && options.signal.aborted) throw new Error('已取消')
      if (typeof options.onProgress === 'function') options.onProgress({ stage: 'fetch', source: source.id })
      const raw = await fetchSource(config, source, { signal: controller.signal, fetcher: options.fetcher })
      if (controller.signal.aborted) throw new Error('已取消')
      if (typeof options.onProgress === 'function') options.onProgress({ stage: 'build', source: source.id })
      const index = buildIndex(raw, source.id, readIndex(config))
      if (!index || index.count === 0) throw new Error('目录里没有插件条目')
      return { index, source }
    } catch (error) {
      errors.push(source.id + ': ' + String((error && error.message) || error))
      throw error
    }
  })())

  const budgetMs = Number.isFinite(options.deadlineMs) && options.deadlineMs > 0 ? options.deadlineMs : SYNC_DEADLINE_MS
  let race
  try {
    race = await withDeadline(() => Promise.any(attempts), budgetMs, {
      // 超时后把还在跑的下载一起停掉，别让它们继续占带宽和句柄
      onTimeout: () => { controller.abort(); return { __timeout: true } },
    })
  } catch (error) {
    // Promise.any 全灭时抛的是 AggregateError（消息是「All promises were rejected」），
    // 对界面没有意义；用逐个源记下来的报错更有用。
    return { ok: false, error: capErrors(errors) || String((error && error.message) || error), ms: Date.now() - started }
  }
  if (race.timedOut || (race.value && race.value.__timeout)) {
    return {
      ok: false,
      timedOut: true,
      error: capErrors(errors) || '目录同步超过 ' + Math.round(budgetMs / 1000) + ' 秒没有结果',
      ms: Date.now() - started,
    }
  }

  const winner = race.value
  // 赢家已定，剩下的源立刻停：再来晚也不写盘
  controller.abort()
  try {
    const written = writeIndex(config, winner.index)
    const bytes = (() => { try { return fs.statSync(written).size } catch { return 0 } })()
    memory.key = ''
    return {
      ok: true,
      count: winner.index.count,
      source: winner.source.id,
      builtAt: winner.index.builtAt,
      bytes,
      ms: Date.now() - started,
    }
  } catch (error) {
    return {
      ok: false,
      error: '目录取到了但写缓存失败：' + String((error && error.message) || error),
      count: winner.index.count,
      source: winner.source.id,
      ms: Date.now() - started,
    }
  }
}

/**
 * 拉一次市场目录并落成本地索引。
 * 并发调用共用同一次下载；超时或失败时调用方拿本机缓存继续，不会无限等。
 * @param {object} config
 * @param {{force?:boolean, maxAgeMs?:number, deadlineMs?:number, fetcher?:Function, signal?:AbortSignal, onProgress?:Function}} [options]
 * @returns {Promise<{ok:boolean, skipped?:boolean, shared?:boolean, timedOut?:boolean, count?:number, source?:string, builtAt?:string, bytes?:number, ms?:number, error?:string}>}
 */
export async function syncCatalog(config, options = {}) {
  const started = Date.now()
  const existing = readIndex(config)
  const maxAgeMs = Number.isFinite(options.maxAgeMs) ? options.maxAgeMs : CACHE_MAX_AGE_MS
  if (!options.force && cacheIsFresh(existing, maxAgeMs)) {
    return { ok: true, skipped: true, count: existing.count, source: existing.source, builtAt: existing.builtAt, ms: Date.now() - started }
  }

  const key = catalogPaths(config).index
  const running = inflight.get(key)
  if (running) {
    const shared = await running
    return { ...shared, shared: true, ms: Date.now() - started }
  }

  const task = runSync(config, options, started).finally(() => {
    if (inflight.get(key) === task) inflight.delete(key)
  })
  inflight.set(key, task)
  try {
    return await task
  } catch (error) {
    return { ok: false, error: String((error && error.message) || error), ms: Date.now() - started }
  }
}

/** 市场式相关度：包名 > 所有者/仓库 > 描述 > 分类名。分词后要求全部命中同一字段。 */
function relevance(plugin, query, tokens, categoryLabels) {
  if (!query) return 0
  const field = (value, weight) => {
    if (!value) return 0
    const text = String(value).toLowerCase()
    if (!tokens.every((token) => text.includes(token))) return 0
    if (text === query) return weight + 300
    if (text.includes(query)) return weight + 200
    return weight + 150
  }
  const byName = field(plugin.name, 40)
  if (byName) return byName
  const byOwner = field(plugin.owner, 20) || field(plugin.repository, 10)
  if (byOwner) return byOwner
  const byDescription = field(plugin.description, 0)
  if (byDescription) return byDescription
  const label = categoryLabels.get(plugin.category) || ''
  return field(label, -10)
}

const compareMarket = (sort, categoryOrder) => (a, b) => {
  if (sort === 'market') {
    const ca = categoryOrder ? (categoryOrder.get(a.category) ?? 99) : 0
    const cb = categoryOrder ? (categoryOrder.get(b.category) ?? 99) : 0
    if (ca !== cb) return ca - cb
  }
  if (sort === 'new') {
    const ta = Date.parse(a.publishedAt) || 0
    const tb = Date.parse(b.publishedAt) || 0
    if (tb !== ta) return tb - ta
  }
  if (sort === 'name') return a.name.localeCompare(b.name)
  return (a.rank ?? 0) - (b.rank ?? 0)
}

/**
 * 搜一页。
 * 排序：已装优先 → 市场相关度（有搜索词时）→ 市场自己的目录顺序。
 * @returns {{ok:boolean, items:object[], total:number, page:number, pageSize:number, pages:number, hasMore:boolean, categories:object[], builtAt:string, source:string, error?:string}}
 */
export function searchCatalog(config, input = {}) {
  const index = readIndex(config)
  const summary = catalogSummary(config)
  const query = String(input.query || '').trim().toLowerCase()
  const tokens = query.split(/\s+/u).filter(Boolean)
  const category = String(input.category || 'all')
  const sort = ['market', 'new', 'name'].includes(input.sort) ? input.sort : 'market'
  const pageSize = Math.min(100, Math.max(5, Number(input.pageSize) || (Number(config && config.catalogPageSize) || PAGE_SIZE_DEFAULT)))
  const page = Math.max(1, Number(input.page) || 1)
  const installed = Array.isArray(input.installed) ? input.installed : []
  const localVersion = new Map(installed.map((p) => [p.name, p.version || '']))

  if (!index) {
    return {
      ok: false,
      error: '本地还没有市场目录索引，先建立一次（5~30 秒，看网络）。',
      items: [],
      total: 0,
      page,
      pageSize,
      pages: 0,
      hasMore: false,
      categories: summary.categories,
      builtAt: '',
      source: '',
    }
  }

  const categoryLabels = new Map(index.categories.map((c) => [c.id, c.zh + ' ' + c.en]))
  const labelOf = (id) => {
    const hit = index.categories.find((c) => c.id === id)
    if (hit) return hit.zh
    return id === 'other' ? '其它' : id
  }
  const rows = []
  const known = new Set()
  for (const plugin of index.plugins) {
    known.add(plugin.name)
    if (category !== 'all' && plugin.category !== category) continue
    const score = relevance(plugin, query, tokens, categoryLabels)
    if (query && score === 0) continue
    rows.push({ plugin, score, installed: localVersion.has(plugin.name), local: localVersion.get(plugin.name) || '' })
  }
  // 市场目录里没有的本机插件（私有插件、未发布版）照样能被搜到，否则「已装优先」会漏它们
  for (const local of installed) {
    if (!local || !local.name || known.has(local.name)) continue
    const plugin = {
      name: local.name,
      title: local.name,
      description: local.description || '',
      category: local.category || 'other',
      keywords: [],
      version: local.version || '',
      publishedAt: '',
      homepage: '',
      repository: '',
      owner: '',
      rank: Number.MAX_SAFE_INTEGER,
      localOnly: true,
    }
    if (category !== 'all' && plugin.category !== category) continue
    const score = relevance(plugin, query, tokens, categoryLabels)
    if (query && score === 0) continue
    rows.push({ plugin, score, installed: true, local: local.version || '' })
  }
  // 分类次序取自市场目录（index.categories 已经是市场声明顺序）
  const categoryOrder = new Map(index.categories.map((c, i) => [c.id, i]))
  const marketCompare = compareMarket(sort, categoryOrder)
  rows.sort((a, b) => (b.installed ? 1 : 0) - (a.installed ? 1 : 0) || b.score - a.score || marketCompare(a.plugin, b.plugin))

  const total = rows.length
  const pages = Math.ceil(total / pageSize)
  const start = (page - 1) * pageSize
  const items = rows.slice(start, start + pageSize).map(({ plugin, installed: isLocal, local }) => ({
    name: plugin.name,
    title: plugin.title,
    description: plugin.description,
    category: plugin.category,
    categoryLabel: labelOf(plugin.category),
    version: plugin.version,
    publishedAt: plugin.publishedAt,
    homepage: plugin.homepage,
    repository: plugin.repository,
    owner: plugin.owner,
    source: isLocal ? 'profile' : 'market',
    installed: isLocal,
    localVersion: local,
    localOnly: plugin.localOnly === true,
    updateAvailable: Boolean(isLocal && plugin.version && local && compareVersions(plugin.version, local) > 0),
  }))
  return {
    ok: true,
    items,
    total,
    page,
    pageSize,
    pages,
    hasMore: start + items.length < total,
    categories: summary.categories,
    builtAt: index.builtAt,
    source: index.source,
    sort,
  }
}

/** 已装插件在市场目录里属于哪一类（首屏只显示已装时用）。 */
export function categoryMapFor(config, names) {
  const index = readIndex(config)
  const out = {}
  if (!index || !Array.isArray(names)) return out
  const wanted = new Set(names)
  for (const plugin of index.plugins) {
    if (wanted.has(plugin.name) && !out[plugin.name]) out[plugin.name] = plugin.category
  }
  return out
}

/** 按名字取市场条目（首屏给已装插件补上「市场同名版」信息，只读）。 */
export function lookupPlugins(config, names) {
  const index = readIndex(config)
  const out = {}
  if (!index || !Array.isArray(names)) return out
  const wanted = new Set(names)
  for (const plugin of index.plugins) {
    if (!wanted.has(plugin.name) || out[plugin.name]) continue
    out[plugin.name] = {
      name: plugin.name,
      title: plugin.title,
      description: plugin.description,
      category: plugin.category,
      version: plugin.version,
      homepage: plugin.homepage,
      repository: plugin.repository,
    }
  }
  return out
}
