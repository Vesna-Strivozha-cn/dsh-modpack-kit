/**
 * @file lib/plugin-health.mjs
 * @role 插件健康检查：把 DSH 宿主的兼容问题（engines/peer/缺入口/无效清单）翻成红色词条和同类建议
 * @sub 插件管理、兼容检查
 * @exports inspectPluginHealth / inspectAllPlugins / HEALTH_ISSUE_LABELS
 * @reads 已装插件 package.json、宿主 DSH 版本、Node 版本
 * @writes 不落盘，只给 listManaged 的条目补 issues / health / healthGroups
 * @risk 判断不了的不要报红：没有 engines 声明不等于不兼容，可选 peer 缺失不算错误
 * @touch 新增词条要同步 client.js 的红色词条渲染与「同类建议」面板
 * @since 0.3.4
 */
import fs from 'node:fs'
import path from 'node:path'
import { satisfies } from './semver.mjs'
import { hostOwnedPeer } from './plugin-graph.mjs'
const NODE_VERSION = (() => (typeof process !== 'undefined' && process.versions && process.versions.node) || '')()

/** 每类问题对应的短词条与同类处理建议。 */
export const HEALTH_ISSUE_LABELS = {
  'dsh-version': ['DSH 版本不兼容', '升级或降级 DSH 到引擎范围，或换一个兼容当前 DSH 的插件版本；暂时停用该插件。'],
  'node-version': ['Node 版本不兼容', 'DSH 自带 Node 不可更换，请安装支持当前 Node 版本的插件版本。'],
  'peer-missing': ['缺少依赖', '安装缺失的 peer 依赖，或升级父插件 / 改用自带依赖的新版本。'],
  'peer-conflict': ['依赖版本冲突', '把冲突的依赖升/降到满足范围，或让父插件统一依赖版本。'],
  'no-entry': ['缺少 DSH 入口', '该包看起来是插件但没有 dsh.bundle / client / patch 入口：重新安装正确版本。'],
  'invalid-manifest': ['插件清单异常', 'package.json 缺少 name 或 version，建议卸载后重装。'],
  'empty-version': ['版本号缺失', '插件没有写版本号，无法比较更新：重装或联系作者补版本。'],
  'host-load-error': ['宿主加载失败', '查看插件与当前 DSH / Node 的兼容性，升级插件版本，或停用该插件后重启 DSH。'],
}

function issue(code, severity, message, suggestion, extra = {}) {
  const row = HEALTH_ISSUE_LABELS[code] || [code, '']
  const { label, ...rest } = extra || {}
  return {
    code,
    severity,
    label: label || row[0],
    message,
    suggestion: suggestion || row[1],
    ...rest,
  }
}

function peerVersionInDir(dir, peer) {
  if (!dir) return ''
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'node_modules', peer, 'package.json'), 'utf8'))
    return typeof pkg.version === 'string' ? pkg.version : ''
  } catch {
    return ''
  }
}

/**
 * 逐个核对一个插件的 peerDependencies：
 * - hostProvided：宿主自带（@deepseek-ai/*、react 等），不算缺失也不让用户装
 * - satisfied / missing / version-mismatch / optional-missing
 * 本机版本优先看插件自己的 node_modules，再看 profile 顶层已装包。
 */
export function analyzePeerDependencies(item, context = {}) {
  const pkg = (item && item.pkg) || {}
  const installed = Array.isArray(context.installed) ? context.installed : []
  const installedVersions = new Map(installed.map((p) => [p.name, p.version || '']))
  const peers = pkg.peerDependencies && typeof pkg.peerDependencies === 'object' ? pkg.peerDependencies : {}
  const peerMeta = pkg.peerDependenciesMeta && typeof pkg.peerDependenciesMeta === 'object' ? pkg.peerDependenciesMeta : {}
  const rows = []
  for (const [peer, rawRange] of Object.entries(peers)) {
    const range = String(rawRange || '*')
    const meta = peerMeta[peer] && typeof peerMeta[peer] === 'object' ? peerMeta[peer] : {}
    const optional = meta.optional === true
    if (hostOwnedPeer(peer)) {
      rows.push({ peer, range, optional, hostProvided: true, status: 'host-provided', installedVersion: '' })
      continue
    }
    const found = peerVersionInDir(item && item.dir, peer) || installedVersions.get(peer) || ''
    if (!found) {
      rows.push({ peer, range, optional, hostProvided: false, status: optional ? 'optional-missing' : 'missing', installedVersion: '' })
      continue
    }
    const ok = satisfies(found, range)
    if (ok === false) {
      rows.push({ peer, range, optional, hostProvided: false, status: 'version-mismatch', installedVersion: found })
    } else {
      rows.push({ peer, range, optional, hostProvided: false, status: 'satisfied', installedVersion: found })
    }
  }
  return rows
}

/**
 * 单个插件的健康问题（不含仅提示性的 local/orphan 信息）。
 * @param {object} item listInstalled 的原始条目（含 pkg）
 * @param {{installed:object[], dshVersion:string, nodeVersion?:string}} context
 */
export function inspectPluginHealth(item, context = {}) {
  const pkg = (item && item.pkg) || {}
  const installed = Array.isArray(context.installed) ? context.installed : []
  const dshVersion = context.dshVersion || ''
  const nodeVersion = context.nodeVersion || NODE_VERSION
  const issues = []
  const push = (row) => { if (row) issues.push(row) }

  if (!pkg || typeof pkg !== 'object' || typeof pkg.name !== 'string' || !pkg.name) {
    push(issue('invalid-manifest', 'error', 'package.json 读不到或缺少 name', '卸载后从市场重新安装这个插件。'))
    return { health: 'error', issues }
  }
  if (typeof pkg.version !== 'string' || !pkg.version.trim()) {
    push(issue('empty-version', 'error', 'package.json 没有 version，更新检测无法比较', '从市场重装这个插件，或联系作者补齐版本号。'))
  }

  const engines = pkg.engines && typeof pkg.engines === 'object' ? pkg.engines : {}
  if (engines.dsh && dshVersion) {
    const ok = satisfies(dshVersion, String(engines.dsh))
    if (ok === false) {
      push(issue('dsh-version', 'error',
        '要求 DSH ' + engines.dsh + '，本机是 ' + dshVersion,
        HEALTH_ISSUE_LABELS['dsh-version'][1]))
    }
  }
  if (engines.node && nodeVersion) {
    const ok = satisfies(nodeVersion, String(engines.node))
    if (ok === false) {
      push(issue('node-version', 'error',
        '要求 Node ' + engines.node + '，本机是 ' + nodeVersion,
        HEALTH_ISSUE_LABELS['node-version'][1]))
    }
  }

  // 宿主插件管理自己报出来的错（例如 listBundles 的 incompatible-version）：必须同步进健康检查，
  // 否则本插件页面会显示「已启用、没问题」，而宿主其实已经拒绝/加载失败。
  const hostError = context.hostError || null
  if (hostError) {
    const code = String((hostError && hostError.code) || '')
    const rawMsg = String((hostError && (hostError.message || hostError.reason || hostError.error)) || '')
    const detail = rawMsg || code || '宿主拒绝了该插件'
    if (code === 'incompatible-version') {
      if (!issues.some((row) => row.code === 'dsh-version')) {
        push(issue('dsh-version', 'error',
          '宿主判定与当前 DSH 不兼容：' + detail,
          HEALTH_ISSUE_LABELS['dsh-version'][1],
          { source: 'host' }))
      }
    } else if (code === 'management-required' || code === 'protected') {
      // 受保护的基础插件：不算坏插件
    } else {
      push(issue('host-load-error', 'error',
        '宿主加载该插件失败：' + detail,
        HEALTH_ISSUE_LABELS['host-load-error'][1],
        { source: 'host', hostCode: code }))
    }
  }

  for (const row of analyzePeerDependencies(item, { installed })) {
    if (row.status === 'missing') {
      push(issue('peer-missing', 'error',
        '需要 ' + row.peer + ' ' + row.range + '，本机没有安装',
        '先安装 ' + row.peer + '，或把 ' + (item.name || pkg.name) + ' 升级到不再缺依赖的版本。',
        {
          label: '缺少依赖 ' + row.peer,
          dependency: { peer: row.peer, range: row.range, status: row.status, installedVersion: '' },
        }))
    } else if (row.status === 'version-mismatch') {
      push(issue('peer-conflict', 'error',
        '需要 ' + row.peer + ' ' + row.range + '，实际是 ' + row.installedVersion + '（只差版本，不是没装）',
        '把 ' + row.peer + ' 换到满足 ' + row.range + ' 的版本，或换一个兼容的 ' + (item.name || pkg.name) + ' 版本。',
        {
          label: '依赖版本不满足 ' + row.peer,
          dependency: { peer: row.peer, range: row.range, status: row.status, installedVersion: row.installedVersion },
        }))
    }
  }

  // 能被 listInstalled 当插件认出来（名字/关键词像插件）但没有任何宿主入口：多半是坏包或类型不匹配
  const looksLikePlugin = Boolean(pkg.dsh || item.isPlugin)
  const hasEntry = Boolean(item.isBundle || item.hasClient || item.hasPatch
    || (pkg.dsh && (pkg.dsh.bundle || pkg.dsh.client)))
  if (looksLikePlugin && !hasEntry && item.isDirect !== false) {
    push(issue('no-entry', 'warn', '没有 dsh.bundle / client / patch 入口，宿主不会加载它', '从插件市场重新安装；若仍如此，向作者确认它是否是 DSH 插件。'))
  }
  const severity = issues.some((row) => row.severity === 'error') ? 'error' : issues.length ? 'warn' : 'ok'
  return { health: severity, issues }
}

/** 给 listManaged 的 items 补上问题字段，并按同类归并出全局建议。 */
export function inspectAllPlugins(rawItems, managedItems, context = {}) {
  const rawByName = new Map((rawItems || []).map((row) => [row.name, row]))
  const hostByName = context.hostBundles instanceof Map ? context.hostBundles : new Map()
  const groups = new Map()
  let problemCount = 0
  for (const item of managedItems || []) {
    // 已禁用的插件不显示兼容/健康问题；等启用后重新检测，有问题再按红色词条展示。
    if (item.enabled === false) {
      item.health = 'ok'
      item.issues = []
      item.suggestion = ''
      continue
    }
    const raw = rawByName.get(item.name)
    if (!raw) { item.health = 'ok'; item.issues = []; continue }
    // 子包问题不单独展示：由父包统一提示，避免同一个依赖冲突刷十几行
    if (item.isDirect === false) { item.health = 'ok'; item.issues = []; continue }
    const hostRow = hostByName.get(item.name) || null
    const result = inspectPluginHealth(raw, { ...context, hostError: hostRow && hostRow.error ? hostRow.error : null })
    item.health = result.health
    item.issues = result.issues
    item.suggestion = result.issues[0] ? result.issues[0].suggestion : ''
    if (result.issues.length) problemCount++
    for (const row of result.issues) {
      // 同一类 peer 问题按依赖名分开成组，别把 react 和 react-dom 混成一条丢掉明细
      const key = row.code + (row.dependency ? ':' + row.dependency.peer : '')
      const group = groups.get(key) || {
        key,
        code: row.code,
        label: row.label,
        suggestion: row.suggestion,
        severity: row.severity,
        names: [],
        dependencies: [],
      }
      if (!group.names.includes(item.name)) group.names.push(item.name)
      if (row.dependency) {
        if (!group.dependencies.some((dep) => dep.plugin === item.name && dep.peer === row.dependency.peer)) {
          group.dependencies.push({ plugin: item.name, title: item.title || item.name, ...row.dependency })
        }
      }
      if (row.severity === 'error') group.severity = 'error'
      groups.set(key, group)
    }
  }
  const healthGroups = [...groups.values()].sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1))
  return { problemCount, healthGroups }
}
