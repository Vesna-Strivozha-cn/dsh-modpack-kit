/**
 * @file lib/plugin-graph.mjs
 * @role 只用「声明」拼插件树与兼容树：本插件 → 附属小插件 → 路由；依赖 → 谁要求什么版本
 * @sub 读宿主 package.json, 读附属小插件清单, 读已装插件的声明, 算兼容判定, 排成列
 * @exports api:buildPluginTree, buildCompatTree, readDeclarations, SUB_FILES
 * @uses lib/subplugins.mjs（清单从那儿统一读）, lib/profile.mjs（listInstalled）
 * @reads 插件根 package.json、<dir>/manifest.json、<profile>/node_modules 下每个包的 package.json（只读）
 * @writes 不写任何文件
 * @risk 这里按「声明」判兼容，不跑代码；声明说谎（比如写了支持的版本其实不支持）这边发现不了，只能如实标注 unknown
 * @touch 加附属小插件 → 同步 lib/subplugins.mjs 的 SUBPLUGINS 表；改判定口径 → 同步 client.js 的插件树图例与 test/run.mjs
 * @since 0.3.0
 */
import fs from 'node:fs'
import path from 'node:path'
import { SUBPLUGINS, readSubManifests } from './subplugins.mjs'
import { satisfies, parseVersion } from './semver.mjs'

export const SUB_FILES = SUBPLUGINS.map((item) => item.dir)

function readJson(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}

/** 读本插件自己的声明（package.json + 附属小插件清单）。 */
export function readDeclarations(root, profileDir, config = {}) {
  const pkg = readJson(path.join(root, 'package.json'), {}) || {}
  const subs = []
  for (const manifest of readSubManifests(root)) {
    const enabled = manifest.configKey ? config[manifest.configKey] !== false : true
    subs.push({ ...manifest, enabled })
  }
  let installed = []
  if (profileDir) {
    try {
      installed = readInstalledPackages(profileDir)
    } catch {
      installed = []
    }
  }
  return { pkg, subs, installed }
}

// 已装插件的声明：只读 package.json 里那几个字段，不碰源码，几百个包也是毫秒级
// 已装包的声明读一次就够：node_modules 的 mtime 没变就复用上次的结果（增删插件会改它）。
// 插件树一次请求要拿几十个包的声明，没有这层缓存时每次都要 stat + read 几百个 package.json。
const installedMemo = new Map()
const INSTALLED_TTL = 5000

function readInstalledPackages(profileDir) {
  const modules = path.join(profileDir, 'node_modules')
  const out = []
  let entries = []
  let stamp = ''
  try {
    const stat = fs.statSync(modules)
    stamp = String(stat.mtimeMs) + '|' + String(stat.size)
  } catch {
    return out
  }
  const memo = installedMemo.get(modules)
  if (memo && memo.stamp === stamp && Date.now() - memo.at < INSTALLED_TTL) return memo.value
  try {
    entries = fs.readdirSync(modules, { withFileTypes: true })
  } catch {
    return out
  }
  const push = (dir, nameFromScope) => {
    const file = path.join(dir, 'package.json')
    const pkg = readJson(file)
    if (!pkg || !pkg.name) return
    if (!String(pkg.name).startsWith('dsh') && !String(pkg.name).startsWith('@dsh') && !pkg.dsh) return
    out.push({
      name: pkg.name || nameFromScope,
      version: String(pkg.version || ''),
      dir,
      dsh: pkg.dsh || null,
      engines: pkg.engines || {},
      peer: pkg.peerDependencies || {},
      peerMeta: pkg.peerDependenciesMeta || {},
      deps: Object.keys(pkg.dependencies || {}),
      depSpecs: pkg.dependencies || {},
      description: String(pkg.description || '').slice(0, 160),
    })
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    if (entry.name.startsWith('.')) continue
    if (entry.name.startsWith('@')) {
      const scopeDir = path.join(modules, entry.name)
      let inner = []
      try {
        inner = fs.readdirSync(scopeDir, { withFileTypes: true })
      } catch {
        inner = []
      }
      for (const child of inner) {
        if (child.isDirectory()) push(path.join(scopeDir, child.name), entry.name + '/' + child.name)
      }
      continue
    }
    push(path.join(modules, entry.name), entry.name)
  }
  installedMemo.set(modules, { stamp, at: Date.now(), value: out })
  return out
}

// 「声明里的支持范围」判定：只比范围，不试跑。
function hostOwnedPeer(name) {
  const text = String(name || '')
  return text.startsWith('@deepseek-ai/') || text === 'dsh' || text.startsWith('@dsh/') || text === 'react' || text === 'react-dom'
}

function bundledDep(record, depName) {
  // 插件自己的依赖一般随包躺在它自己的 node_modules 里（或 profile 顶层被提升），
  // 这两种都算「插件自己处理」，不该算成使用者缺前置。
  if (!record || !record.dir) return ''
  const candidates = [
    path.join(record.dir, 'node_modules', depName, 'package.json'),
    path.join(path.dirname(record.dir), depName, 'package.json'),
  ]
  for (const file of candidates) {
    try {
      if (fs.existsSync(file)) return path.join(record.dir, 'node_modules') === path.dirname(path.dirname(file)) ? 'own' : 'hoisted'
    } catch (err) {
      void err
    }
  }
  return ''
}

function versionVerdict(range, actual) {
  const text = String(range || '').trim()
  const parsed = parseVersion(actual)
  if (!text) return { ok: null, reason: '声明里没写要求' }
  if (!parsed) return { ok: null, reason: '读不到已装版本' }
  const version = String(actual).trim()
  try {
    if (satisfies(version, text)) return { ok: true, reason: version + ' ∈ ' + text }
    return { ok: false, reason: version + ' ∉ ' + text }
  } catch {
    return { ok: null, reason: '范围看不懂：' + text }
  }
}

/** 候选插件：先摆已装的，再摆市场里没装但支持的（市场目录由调用方传进来，这里不碰网络）。 */
export function listTreeCandidates(root, profileDir, config = {}, market = null) {
  const { pkg, installed } = readDeclarations(root, profileDir, config)
  const selfName = String(pkg.name || 'dsh-modpack-kit')
  const seen = new Set([selfName])
  const items = [
    {
      name: selfName,
      title: selfName,
      version: String(pkg.version || ''),
      installed: true,
      self: true,
      category: '本插件',
      description: String(pkg.description || '').slice(0, 160),
    },
  ]
  for (const item of installed) {
    if (seen.has(item.name)) continue
    seen.add(item.name)
    items.push({
      name: item.name,
      title: item.name,
      version: item.version,
      installed: true,
      self: false,
      category: '',
      description: item.description,
      requires: (item.deps || []).length + Object.keys(item.peer || {}).length,
      // 只有「版本要求」算缺：普通依赖由插件自己带着，@deepseek-ai/* 与 react 由宿主提供
      missing: Object.keys(item.peer || {})
        .filter((name) => !(item.peerMeta && item.peerMeta[name] && item.peerMeta[name].optional))
        .filter((name) => name !== selfName && !hostOwnedPeer(name) && !installed.some((other) => other.name === name)).length,
    })
  }
  const installedCount = items.length
  const rows = market && Array.isArray(market.plugins) ? market.plugins : []
  for (const row of rows) {
    const name = row && row.name ? String(row.name) : ''
    if (!name || seen.has(name)) continue
    seen.add(name)
    items.push({
      name,
      title: String(row.title || name),
      version: String(row.version || ''),
      installed: false,
      self: false,
      category: String(row.category || ''),
      description: String(row.description || '').slice(0, 160),
      requires: 0,
      missing: 0,
    })
  }
  return {
    items,
    total: items.length,
    installedCount,
    marketListed: rows.length,
  }
}

/** 把「一个名字」翻成声明记录：本插件、已装插件都从这里取。 */
function recordOf(name, self, installed) {
  if (self && self.name === name) return self
  return installed.find((item) => item.name === name) || null
}

/**
 * 相关性树：勾中的每个插件当一根，往两边展开——
 * 它要什么（dependencies / peer）、谁要它（被依赖）、它自己还挂了什么（附属小插件与接口）。
 * 兼容判定只比声明，不跑别人的代码。
 */
// 右侧详情的统一口径（顺序也是给人读的顺序）：
  // 版本要求 → 要求方 → 已装版本 → 树来源 → 是否安装
  const relationDetail = ({ range, from, installedVersion, chain, installed }) => ({
    '版本要求': range ? String(range) : '无来源',
    '要求方': from ? String(from) : '无来源',
    '已装版本': installedVersion ? String(installedVersion) : '无',
    '树来源': chain ? String(chain) : '（勾选它自己）',
    '是否安装': installed ? '是' : '否',
  })

export function buildRelations(root, profileDir, config = {}, names = []) {
  const { pkg, subs, installed } = readDeclarations(root, profileDir, config)
  const self = {
    name: String(pkg.name || 'dsh-modpack-kit'),
    version: String(pkg.version || ''),
    dir: root,
    dsh: pkg.dsh || null,
    engines: pkg.engines || {},
    peer: pkg.peerDependencies || {},
    peerMeta: pkg.peerDependenciesMeta || {},
    deps: Object.keys(pkg.dependencies || {}),
    depSpecs: pkg.dependencies || {},
    description: String(pkg.description || '').slice(0, 160),
  }
  const pool = [self].concat(installed.filter((item) => item.name !== self.name))
  const picked = []
  for (const raw of Array.isArray(names) ? names : []) {
    const name = String(raw || '').trim()
    if (!name || picked.includes(name)) continue
    picked.push(name)
  }
  if (!picked.length) picked.push(self.name)
  const roots = picked.slice(0, 12)

  const nodes = []
  const edges = []
  const seenNodes = new Set()
  const counts = { plugins: 0, deps: 0, peers: 0, dependents: 0, subplugins: 0, routes: 0, warn: 0, unknown: 0 }
  const pushNode = (node) => {
    if (seenNodes.has(node.id)) return node
    seenNodes.add(node.id)
    nodes.push(node)
    return node
  }
  const pushEdge = (from, to, kind, label) => edges.push({ from, to, kind, label })

  for (const name of roots) {
    const record = recordOf(name, self, installed)
    const isSelf = name === self.name
    const installedHere = Boolean(record)
    const compat = installedHere ? 'ok' : 'unknown'
    if (compat === 'unknown') counts.unknown += 1
    counts.plugins += 1
    const rootId = 'plugin:' + name
    // 它自己的前置条件（依赖 + 版本要求），根节点上直接列出来：
    // 「勾了它，它还要什么」应该是第一眼能看到的，而不是要一个个点节点去翻。
    const requires = record
      ? (record.deps || []).map((depName) => ({
        kind: 'dep',
        name: depName,
        range: String((record.depSpecs || {})[depName] || ''),
        installed: installed.some((item) => item.name === depName),
        bundled: bundledDep(record, depName),
      })).concat(Object.entries(record.peer || {}).map(([peerName, range]) => ({
        kind: 'peer',
        name: peerName,
        range: String(range),
        // @deepseek-ai/* 这类是宿主自己提供的运行时（cordis / agent-runtime / ui-slots 等），
        // 本来就不该装成本地包，更不该算「缺前置」。
        host: hostOwnedPeer(peerName),
        // 「可选版本要求」= 有就用、没有也能跑，不能算缺
        optional: Boolean((record.peerMeta || {})[peerName] && (record.peerMeta || {})[peerName].optional),
        installed: installed.some((item) => item.name === peerName) || self.name === peerName || hostOwnedPeer(peerName),
      })))
      : []
    // 只有版本要求（peer）才需要本机或宿主提供；普通依赖是插件自己的事，哪怕本机没有也照常运行。
    const missingRequires = requires.filter((item) => item.kind === 'peer' && !item.installed && !item.optional)
    const peerAll = requires.filter((item) => item.kind === 'peer')
    const peerCount = peerAll.filter((item) => !item.optional).length
    const optionalCount = peerAll.length - peerCount
    const depCount = requires.length - peerCount
    const requiresText = requires.length
      ? '前置 ' + requires.length + ' 项（自带依赖 ' + depCount + ' · 版本要求 ' + peerCount + (optionalCount ? ' · 可选 ' + optionalCount : '') + '）' +
        (missingRequires.length ? ' · 缺 ' + missingRequires.length + ' 项版本要求' : '')
      : '没写前置条件'
    pushNode({
      id: rootId,
      kind: 'plugin',
      col: 0,
      label: name,
      sub: (record ? 'v' + record.version : '没装') + ' · ' + requiresText,
      version: record ? record.version : '',
      compat,
      requires,
      missingRequires: missingRequires.map((item) => item.name),
      requiresText,
      detail: {
        名字: name,
        前置条件: requires.length
          ? requires.map((item) => (item.kind === 'peer'
            ? '版本要求 ' + item.name + (item.range ? ' ' + item.range : '') + (item.installed ? '' : '（本机没有）')
            : '自带依赖 ' + item.name + (item.range ? ' ' + item.range : '') + (item.bundled === 'own' ? '（随插件带着）' : item.bundled === 'hoisted' ? '（在 profile 里被提升）' : '（由插件自己安装）'))).join(String.fromCharCode(10))
          : '没写前置条件',
        已装版本: record ? String(record.version) : '无',
        是否安装: record ? '是' : '否',
        树来源: '（勾选它自己）',
        简介: (record && record.description) || '',
        目录: record && record.dir ? record.dir : '不在本机',
        引擎: record && record.engines && record.engines.node ? 'Node ' + record.engines.node : '没写',
        清单补丁: record && record.dsh && record.dsh.bundle && record.dsh.bundle.patch ? record.dsh.bundle.patch : '无',
        客户端: record && record.dsh && record.dsh.client ? String(record.dsh.client.platform || '有') : '无',
        后置插件: (() => {
          const users = (installed || []).filter((other) => other.name !== name && (Object.prototype.hasOwnProperty.call(other.depSpecs || {}, name) || Object.prototype.hasOwnProperty.call(other.peer || {}, name))).map((other) => other.name)
          return users.length ? users.join('、') : '没有别的插件依赖它'
        })(),
      },
    })
    if (!record) {
      // 市场里有、本机没有：没有声明可读，只能给一层「装了什么依赖都不知道」的占位
      continue
    }
    // 它要什么
    for (const depName of record.deps || []) {
      const spec = String((record.depSpecs || {})[depName] || '')
      const depRecord = installed.find((item) => item.name === depName)
      const depId = 'dep:' + depName
      const verdict = versionVerdict(spec, depRecord ? depRecord.version : '')
      const bad = verdict.ok === false && Boolean(depRecord)
      if (bad) counts.warn += 1
      counts.deps += 1
      const bundled = bundledDep(record, depName)
      pushNode({
        id: depId,
        kind: 'dep',
        col: 1,
        label: depName,
        sub: depRecord ? 'v' + depRecord.version : bundled ? '随插件自带' : '由插件自己装',
        compat: bad ? 'warn' : 'ok',
        detail: {
          ...relationDetail({
            range: spec,
            from: name,
            installedVersion: depRecord ? depRecord.version : '',
            chain: name + ' → ' + depName,
            installed: Boolean(depRecord) || Boolean(bundled),
          }),
          是否安装: depRecord ? '是（本机单独装了）' : bundled === 'own' ? '不需要（就在插件包里）' : bundled === 'hoisted' ? '不需要（profile 里已提升）' : '不需要（插件自己负责）',
          说明: '这是 ' + name + ' 自己的普通依赖，插件装好就带着，不会因为本机没有而跑不起来。',
        },
      })
      pushEdge(rootId, depId, 'requires', '依赖')
    }
    // 它要求什么版本
    for (const [peerName, range] of Object.entries(record.peer || {})) {
      const hit = installed.find((item) => item.name === peerName) || (self.name === peerName ? self : null)
      const hostOwned = hostOwnedPeer(peerName)
      const verdict = hostOwned ? { ok: null, unknown: false, reason: '由宿主提供' } : versionVerdict(range, hit ? hit.version : '')
      const bad = verdict.ok === false
      if (bad) counts.warn += 1
      if (!hostOwned && verdict.ok === null) counts.unknown += 1
      counts.peers += 1
      const peerId = 'peer:' + peerName
      pushNode({
        id: peerId,
        kind: 'peer',
        col: 1,
        label: peerName,
        sub: hostOwnedPeer(peerName) ? '宿主提供' : range,
        compat: bad ? 'warn' : verdict.ok ? 'ok' : 'unknown',
        detail: {
          ...relationDetail({
            range,
            from: name,
            installedVersion: hit ? hit.version : '',
            chain: name + ' → ' + peerName,
            installed: Boolean(hit),
          }),
          判定: verdict.reason,
        },
      })
      pushEdge(rootId, peerId, 'requires', bad ? '不满足' : '要求')
    }
    // 谁要它
    for (const other of pool) {
      if (other.name === name) continue
      const wants = Object.prototype.hasOwnProperty.call(other.depSpecs || {}, name) || Object.prototype.hasOwnProperty.call(other.peer || {}, name)
      if (!wants) continue
      const range = String((other.peer || {})[name] || (other.depSpecs || {})[name] || '')
      const verdict = versionVerdict(range, record.version)
      const bad = verdict.ok === false
      if (bad) counts.warn += 1
      counts.dependents += 1
      const userId = 'user:' + other.name
      pushNode({
        id: userId,
        kind: 'user',
        col: 1,
        label: other.name,
        sub: range || 'v' + other.version,
        compat: bad ? 'warn' : verdict.ok ? 'ok' : 'unknown',
        detail: {
          ...relationDetail({
            range: range || '',
            from: other.name,
            installedVersion: other.version || '',
            chain: other.name + ' → ' + name,
            installed: true,
          }),
          说明: '这一条是反过来的：它在用勾中的插件',
          判定: verdict.reason,
        },
      })
      pushEdge(userId, rootId, 'uses', bad ? '不满足' : '用')
    }
    // 只有本插件才有附属小插件与接口可展开
    if (isSelf) {
      for (const sub of subs) {
        const subId = 'sub:' + sub.id
        counts.subplugins += 1
        pushNode({
          id: subId,
          kind: 'subplugin',
          col: 2,
          label: sub.name || sub.id,
          sub: 'apiVersion ' + (Number(sub.apiVersion) || 1),
          compat: sub.enabled === false ? 'unknown' : 'ok',
          detail: {
            标识: sub.id,
            apiVersion: String(sub.apiVersion || ''),
            运行方式: sub.standalone === false ? '随主体' : '可独立运行',
            开关: sub.configKey || '无',
            状态: sub.enabled === false ? '已关闭' : '开启',
          },
        })
        pushEdge(rootId, subId, 'owns', '附属')
        for (const route of sub.routes || []) {
          counts.routes += 1
          const routeId = 'route:' + route
          pushNode({
            id: routeId,
            kind: 'route',
            col: 3,
            label: route.replace(/^\/dsh-modpack-kit\/api/u, '/api'),
            sub: sub.id,
            detail: { 完整路径: route, 归属: sub.name || sub.id, 方法: '见 docs/CODE-MAP.md' },
          })
          pushEdge(subId, routeId, 'provides', '提供')
        }
      }
    }
  }
  return {
    kind: 'relations',
    roots: roots.map((name) => 'plugin:' + name),
    nodes,
    edges,
    counts: { ...counts, nodes: nodes.length, edges: edges.length },
    legend: [
      { kind: 'plugin', text: '勾中的插件（根）' },
      { kind: 'dep', text: '它声明的依赖' },
      { kind: 'peer', text: '它对别人的版本要求' },
      { kind: 'user', text: '谁在用它（被依赖）' },
      { kind: 'subplugin', text: '附属小插件（虚线框 = 关系，不是同级插件）' },
      { kind: 'route', text: '对外接口' },
    ],
  }
}

/** 兼容视图：从相关性树里筛出带判定的那些，单独成一棵树给「只看兼容」用。 */
export function compatOf(relations) {
  const keep = new Set(['plugin', 'dep', 'peer', 'user'])
  const nodes = relations.nodes.filter((node) => keep.has(node.kind))
  const ids = new Set(nodes.map((node) => node.id))
  const edges = relations.edges.filter((edge) => ids.has(edge.from) && ids.has(edge.to))
  return {
    kind: 'compat',
    roots: relations.roots,
    nodes,
    edges,
    counts: {
      nodes: nodes.length,
      edges: edges.length,
      ok: nodes.filter((node) => node.compat === 'ok').length,
      warn: nodes.filter((node) => node.compat === 'warn').length,
      unknown: nodes.filter((node) => node.compat === 'unknown').length,
    },
    legend: [
      { kind: 'ok', text: '声明满足' },
      { kind: 'warn', text: '声明不满足（未必坏，但要知道）' },
      { kind: 'unknown', text: '声明看不懂或没装' },
    ],
  }
}
