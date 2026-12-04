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
 * @since 0.2.6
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
function readInstalledPackages(profileDir) {
  const modules = path.join(profileDir, 'node_modules')
  const out = []
  let entries = []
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
      deps: Object.keys(pkg.dependencies || {}),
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
  return out
}

// 「声明里的支持范围」判定：只比范围，不试跑。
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

/** 插件树：本插件 → 附属小插件 → 路由，外加本插件声明的依赖。 */
export function buildPluginTree(root, profileDir, config = {}) {
  const { pkg, subs, installed } = readDeclarations(root, profileDir, config)
  const nodes = []
  const edges = []
  const hostId = 'plugin:' + (pkg.name || 'dsh-modpack-kit')
  nodes.push({
    id: hostId,
    kind: 'plugin',
    col: 0,
    label: pkg.name || 'dsh-modpack-kit',
    sub: '整合包',
    version: String(pkg.version || ''),
    detail: {
      版本: String(pkg.version || ''),
      清单补丁: (pkg.dsh && pkg.dsh.bundle && pkg.dsh.bundle.patch) || '无',
      客户端: (pkg.dsh && pkg.dsh.client && pkg.dsh.client.platform) || '无',
      Node: (pkg.engines && pkg.engines.node) || '不限',
    },
  })
  const installedByName = new Map(installed.map((item) => [item.name, item]))
  let routeCount = 0
  for (const sub of subs) {
    const subId = 'sub:' + sub.id
    nodes.push({
      id: subId,
      kind: 'subplugin',
      col: 1,
      label: sub.name || sub.id,
      sub: sub.id,
      version: sub.version || '',
      apiVersion: sub.apiVersion,
      enabled: sub.enabled !== false,
      detail: {
        标识: sub.id,
        apiVersion: String(sub.apiVersion || ''),
        运行方式: sub.standalone === false ? '随主体' : '可独立运行',
        配置开关: sub.configKey || '无',
        状态: sub.enabled === false ? '已关闭' : '开启',
      },
    })
    edges.push({ from: hostId, to: subId, kind: 'owns', label: '附属' })
    for (const route of sub.routes || []) {
      const routeId = 'route:' + route
      routeCount += 1
      nodes.push({
        id: routeId,
        kind: 'route',
        col: 2,
        label: route.replace(/^\/dsh-modpack-kit\/api/u, '/api'),
        sub: sub.id,
        detail: { 完整路径: route, 归属: sub.name || sub.id, 方法: '见 docs/CODE-MAP.md' },
      })
      edges.push({ from: subId, to: routeId, kind: 'provides', label: '提供' })
    }
  }
  // 本插件声明里真正依赖的包（目前没有运行期依赖，这里如实留空，而不是编几条出来）
  let depCount = 0
  for (const depName of Object.keys(pkg.dependencies || {})) {
    const found = installedByName.get(depName)
    const depId = 'dep:' + depName
    depCount += 1
    nodes.push({
      id: depId,
      kind: 'dep',
      col: 1,
      label: depName,
      sub: found ? found.version : (pkg.dependencies || {})[depName],
      detail: {
        声明版本: (pkg.dependencies || {})[depName],
        已装版本: found ? found.version : '没装',
      },
    })
    edges.push({ from: hostId, to: depId, kind: 'requires', label: '依赖' })
  }
  return {
    kind: 'plugin',
    root: hostId,
    host: { name: pkg.name || 'dsh-modpack-kit', version: String(pkg.version || '') },
    nodes,
    edges,
    counts: { nodes: nodes.length, edges: edges.length, subplugins: subs.length, routes: routeCount, dependencies: depCount },
    legend: [
      { kind: 'plugin', text: '本插件' },
      { kind: 'subplugin', text: '附属小插件（虚线框 = 关系，不是同级插件）' },
      { kind: 'route', text: '对外接口' },
      { kind: 'dep', text: '依赖的包' },
    ],
  }
}

/** 兼容树：谁要求什么版本，按声明判能不能一起跑。 */
export function buildCompatTree(root, profileDir, config = {}) {
  const { pkg, subs, installed } = readDeclarations(root, profileDir, config)
  const hostVersion = String(pkg.version || '')
  const nodes = []
  const edges = []
  const hostId = 'plugin:' + (pkg.name || 'dsh-modpack-kit')
  nodes.push({
    id: hostId,
    kind: 'plugin',
    col: 0,
    label: pkg.name || 'dsh-modpack-kit',
    sub: '本机 ' + hostVersion,
    compat: 'ok',
    detail: { 版本: hostVersion, 说明: '兼容树的根：下面都是跟它一起跑的东西' },
  })
  const apiVersion = Math.max(1, ...subs.map((sub) => Number(sub.apiVersion) || 1))
  for (const sub of subs) {
    const decl = Number(sub.apiVersion) || 1
    const ok = decl <= apiVersion
    nodes.push({
      id: 'sub:' + sub.id,
      kind: 'subplugin',
      col: 1,
      label: sub.name || sub.id,
      sub: 'apiVersion ' + decl,
      compat: ok ? 'ok' : 'warn',
      detail: {
        标识: sub.id,
        宿主API: 'v' + apiVersion,
        判定: ok ? '声明不高于宿主，可以挂载' : '声明比宿主新，会被忽略',
        开关: sub.configKey || '无',
      },
    })
    edges.push({ from: hostId, to: subIdOf(sub), kind: 'owns', label: ok ? '兼容' : '过新' })
  }
  let checked = subs.length
  // 已装插件里，凡是声明了 dsh 相关 peer / engines 的，都是「可能一起跑」的邻居
  const peers = installed
    .filter((item) => item.dsh || Object.keys(item.peer).some((key) => key.startsWith('@deepseek-ai/')))
    .slice(0, 24)
  for (const item of peers) {
    const ranges = Object.entries(item.peer).filter(([key]) => key.startsWith('@deepseek-ai/'))
    const verdicts = ranges.map(([key, range]) => {
      const hit = installed.find((other) => other.name === key)
      return { key, range, verdict: versionVerdict(range, hit ? hit.version : '') }
    })
    const bad = verdicts.filter((row) => row.verdict.ok === false)
    const unknown = verdicts.filter((row) => row.verdict.ok === null)
    const compat = bad.length ? 'warn' : unknown.length && !verdicts.some((row) => row.verdict.ok) ? 'unknown' : 'ok'
    checked += 1
    nodes.push({
      id: 'dep:' + item.name,
      kind: 'dep',
      col: 2,
      label: item.name,
      sub: item.version,
      compat,
      detail: {
        版本: item.version,
        要求: verdicts.length ? verdicts.map((row) => row.key + ' ' + row.range).join('；') : '没写 peer 要求',
        判定: compat === 'ok' ? '本机版本满足声明' : compat === 'warn' ? '本机版本不满足声明：' + bad.map((row) => row.key + ' ' + row.verdict.reason).join('；') : '声明写了但本机读不到对应版本',
      },
    })
    edges.push({ from: hostId, to: 'dep:' + item.name, kind: 'requires', label: '同机运行' })
  }
  return {
    kind: 'compat',
    root: hostId,
    host: { name: pkg.name || 'dsh-modpack-kit', version: hostVersion },
    nodes,
    edges,
    counts: { nodes: nodes.length, edges: edges.length, checked, warn: nodes.filter((node) => node.compat === 'warn').length },
    legend: [
      { kind: 'ok', text: '声明满足' },
      { kind: 'warn', text: '声明不满足（未必坏，但要知道）' },
      { kind: 'unknown', text: '声明看不懂或没装' },
    ],
  }
}

function subIdOf(sub) {
  return 'sub:' + sub.id
}
