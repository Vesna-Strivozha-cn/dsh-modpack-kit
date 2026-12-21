/**
 * @file lib/groups.mjs
 * @role 读插件市场的分组（.dsh-market/state.json），把整合包带的组写回去，并给插件管理提供分组增删改与成员维护
 * @sub 分组
 * @exports marketStatePath / readMarketGroups / groupViews / hasMarket / applyMarketGroups / mutateMarketGroups / isValidGroupName
 * @reads <profile>/.dsh-market/state.json
 * @writes 同名组并成员、新组追加 groupOrder，分组管理创建/重命名/删除/设成员，其它键原样保留（临时文件 + rename）
 * @risk 这个文件不是我们的：写坏一次就丢用户的分组，必须只动 groups/groupOrder 且保留其它键
 * @touch 改写入逻辑要同步 test/run.mjs 的临时 profile 用例与安装器的 restoreGroups
 * @since 0.3.0
 */

/**
 * dsh-modpack —— 读插件市场的分组（只读，不改人家的状态文件）。
 *
 * 插件市场把用户自建的分组存在 profile 下的 `.dsh-market/state.json`
 * （`groups` 名字到成员、`groupOrder` 顺序、`disabled` 停用名单）。分组只是
 * 「哪些插件一起看」的整理信息，不决定启用状态，所以这里也只读不写：
 * 打包时按分组批量勾选，装包时按市场自己的规则走。
 *
 * 市场没装、没建过分组、状态文件坏了，都退回「没有分组」——不让一个可选
 * 的整理功能变成打包的前置条件。
 */
import fs from 'node:fs'
import path from 'node:path'

/** 市场状态文件的固定位置（profile 根下）。 */
export function marketStatePath(profileDir) {
  return path.join(profileDir, '.dsh-market', 'state.json')
}

function stringList(value) {
  if (!Array.isArray(value)) return []
  const out = []
  for (const item of value) {
    if (typeof item !== 'string' || item === '' || out.includes(item)) continue
    out.push(item)
  }
  return out
}

/**
 * 读市场分组。返回 `{present, order, groups, disabled}`；
 * `groups` 的成员已去重、去掉空串，但不判断装没装（那一步交给 groupViews）。
 */
export function readMarketGroups(profileDir) {
  const empty = { present: false, order: [], groups: {}, disabled: [] }
  if (typeof profileDir !== 'string' || profileDir === '') return empty
  let raw = null
  try {
    raw = JSON.parse(fs.readFileSync(marketStatePath(profileDir), 'utf8'))
  } catch {
    return empty
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return empty
  const groups = {}
  const source = raw.groups !== null && typeof raw.groups === 'object' && !Array.isArray(raw.groups) ? raw.groups : {}
  for (const [name, members] of Object.entries(source)) {
    if (name === '') continue
    groups[name] = stringList(members)
  }
  const order = stringList(raw.groupOrder).filter((name) => groups[name] !== undefined)
  for (const name of Object.keys(groups)) if (!order.includes(name)) order.push(name)
  // 安装时间：市场每装一个都会记一笔，用它判断「这个插件是不是市场装的」比看目录里有没有同名条目靠谱
  const installTimes = raw.installTimes && typeof raw.installTimes === 'object' && !Array.isArray(raw.installTimes) ? raw.installTimes : {}
  return { present: true, order, groups, disabled: stringList(raw.disabled), installTimes }
}

/**
 * 把本机插件按市场分组的视角切开：分组在前（按市场的顺序），剩下的归
 * 「未分组」。成员里已经卸掉的插件记进 `missing`，不混进列表。
 *
 * @param {object[]} installed listInstalled() 的结果（含 name）
 * @param {{order: string[], groups: Record<string, string[]>}} market readMarketGroups() 的结果
 */
export function groupViews(installed, market) {
  const names = new Set((installed || []).map((item) => item.name))
  const claimed = new Set()
  const groups = []
  for (const name of (market && market.order) || []) {
    const members = ((market && market.groups && market.groups[name]) || []).filter((member) => names.has(member))
    const missing = ((market && market.groups && market.groups[name]) || []).filter((member) => !names.has(member))
    for (const member of members) claimed.add(member)
    groups.push({ name, members, missing })
  }
  const ungrouped = (installed || []).map((item) => item.name).filter((name) => !claimed.has(name))
  return { groups, ungrouped }
}

/** 目标 profile 里有没有插件市场（市场自己会在 profile 根下建 .dsh-market）。 */
export function hasMarket(profileDir) {
  if (typeof profileDir !== 'string' || profileDir === '') return false
  try {
    return fs.statSync(path.join(profileDir, '.dsh-market')).isDirectory()
  } catch {
    return false
  }
}

/** 分组名称与插件市场保持同一套规则：中英文、数字、空格、下划线、连字符，1-40 个字。 */
export const GROUP_NAME_RE = /^[\p{L}\p{N}_ -]{1,40}$/u
export function isValidGroupName(value) {
  return typeof value === 'string' && GROUP_NAME_RE.test(value)
}

/**
 * 直接修改市场状态文件里的分组（创建 / 重命名 / 删除 / 设置成员）。
 * 市场正在运行时，整合包客户端会优先调用市场自己的 POST /dsh-market/groups，
 * 因为市场把分组缓存在内存里，直接改盘会被它下一次写盘覆盖；这个函数只用于市场
 * 没装 / 没在跑时的本地兜底。规则与市场 lib/groups.js 一致：
 * 只保留已安装成员、排除市场自己、每组最多一个主题；其它键原样保留，原子写。
 */
export function mutateMarketGroups(profileDir, payload, options = {}) {
  const action = payload && typeof payload.action === 'string' ? payload.action : ''
  if (!['create', 'rename', 'delete', 'set-members'].includes(action)) {
    return { ok: false, error: '未知的分组操作' }
  }
  const stateFile = marketStatePath(profileDir)
  let raw = {}
  try {
    raw = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
  } catch {
    raw = {}
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) raw = {}
  const groups = {}
  const source = raw.groups !== null && typeof raw.groups === 'object' && !Array.isArray(raw.groups) ? raw.groups : {}
  for (const [groupName, members] of Object.entries(source)) {
    if (groupName) groups[groupName] = stringList(members)
  }
  const order = stringList(raw.groupOrder).filter((name) => groups[name] !== undefined)
  for (const name of Object.keys(groups)) if (!order.includes(name)) order.push(name)
  const name = typeof payload.name === 'string' ? payload.name : ''
  const installed = options.installed instanceof Set ? options.installed : null
  const themes = options.themes instanceof Set ? options.themes : new Set()
  let renamedFrom = ''
  let renamedTo = ''
  if (action === 'create') {
    if (!isValidGroupName(name)) return { ok: false, error: '分组名称无效：支持中英文、数字、空格、下划线和连字符，1-40 个字' }
    if (groups[name] !== undefined) return { ok: false, error: '分组已存在：' + name }
    groups[name] = []
    order.push(name)
  } else if (action === 'rename') {
    const newName = typeof payload.newName === 'string' ? payload.newName : ''
    if (groups[name] === undefined) return { ok: false, error: '分组不存在：' + name }
    if (!isValidGroupName(newName)) return { ok: false, error: '分组名称无效：支持中英文、数字、空格、下划线和连字符，1-40 个字' }
    if (newName !== name && groups[newName] !== undefined) return { ok: false, error: '分组已存在：' + newName }
    if (newName !== name) {
      groups[newName] = groups[name]
      delete groups[name]
      const index = order.indexOf(name)
      if (index !== -1) order[index] = newName
      renamedFrom = name
      renamedTo = newName
    }
  } else if (action === 'delete') {
    if (groups[name] === undefined) return { ok: false, error: '分组不存在：' + name }
    delete groups[name]
    const index = order.indexOf(name)
    if (index !== -1) order.splice(index, 1)
  } else {
    if (groups[name] === undefined) return { ok: false, error: '分组不存在：' + name }
    if (!Array.isArray(payload.members)) return { ok: false, error: '成员必须是数组' }
    const kept = []
    const seen = new Set()
    for (const member of payload.members) {
      if (typeof member !== 'string' || member === '' || seen.has(member)) continue
      if (member === 'dsh-market' || member === 'dshmarket') continue
      seen.add(member)
      if (!installed || installed.has(member)) kept.push(member)
    }
    let themeCount = 0
    for (const member of kept) if (themes.has(member)) themeCount += 1
    if (themeCount > 1) return { ok: false, error: '每组最多只能放一个主题插件' }
    groups[name] = kept
  }
  raw.groups = groups
  raw.groupOrder = order
  if (raw.groupOrigins !== null && typeof raw.groupOrigins === 'object' && !Array.isArray(raw.groupOrigins)) {
    const origins = { ...raw.groupOrigins }
    if (renamedFrom && origins[renamedFrom] !== undefined) {
      origins[renamedTo] = origins[renamedFrom]
      delete origins[renamedFrom]
    }
    for (const key of Object.keys(origins)) if (groups[key] === undefined) delete origins[key]
    raw.groupOrigins = origins
  }
  try {
    fs.mkdirSync(path.dirname(stateFile), { recursive: true })
    const tmp = stateFile + '.tmp-' + process.pid + '-' + Math.random().toString(36).slice(2, 8)
    fs.writeFileSync(tmp, JSON.stringify(raw, null, 2) + '\n', 'utf8')
    fs.renameSync(tmp, stateFile)
  } catch (error) {
    return { ok: false, error: '写市场状态文件失败：' + String((error && error.message) || error) }
  }
  return { ok: true, groups, groupOrder: order }
}

/**
 * 把包里的分组并进目标 profile 的市场状态文件：同名组合并成员、新组追加到
 * 末尾，其它键（包括别人的分组、disabled、版本号）原样保留。
 *
 * @param {string} profileDir 目标 profile 目录
 * @param {Record<string, string[]>} additions 组名 → 要并进去的成员
 * @returns {{changed: boolean, summary: string, error?: string}}
 */
export function applyMarketGroups(profileDir, additions, options = {}) {
  const stateFile = marketStatePath(profileDir)
  const packKey = typeof options.packKey === 'string' ? options.packKey : ''
  let raw = {}
  try {
    raw = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
  } catch {
    raw = {}
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) raw = {}
  const groups = raw.groups !== null && typeof raw.groups === 'object' && !Array.isArray(raw.groups) ? { ...raw.groups } : {}
  const order = stringList(raw.groupOrder)
  const origins = raw.groupOrigins !== null && typeof raw.groupOrigins === 'object' && !Array.isArray(raw.groupOrigins) ? { ...raw.groupOrigins } : {}
  const changedParts = []
  const renames = {}
  for (const [rawName, members] of Object.entries(additions || {})) {
    if (!rawName) continue
    let name = rawName
    const owner = typeof origins[name] === 'string' ? origins[name] : ''
    // 别的包已经用掉这个名字：找第一个空位，依次试「名字 2」「名字 3」……避免互相污染
    if (groups[name] !== undefined && owner !== '' && packKey !== '' && owner !== packKey) {
      let index = 2
      while (groups[name + ' ' + index] !== undefined) index += 1
      name = name + ' ' + index
      renames[rawName] = name
    }
    const current = stringList(groups[name])
    const merged = [...current]
    let added = 0
    for (const member of stringList(members)) {
      if (merged.includes(member)) continue
      merged.push(member)
      added += 1
    }
    if (added === 0 && groups[name] !== undefined) continue
    groups[name] = merged
    if (!order.includes(name)) order.push(name)
    if (origins[name] === undefined || origins[name] === '') origins[name] = packKey
    changedParts.push(name + '（+' + added + '）')
  }
  if (changedParts.length === 0) return { changed: false, summary: '', renames }
  raw.groups = groups
  raw.groupOrder = order
  raw.groupOrigins = origins
  try {
    fs.mkdirSync(path.dirname(stateFile), { recursive: true })
    const tmp = stateFile + '.tmp-' + process.pid
    fs.writeFileSync(tmp, JSON.stringify(raw, null, 2) + '\n', 'utf8')
    fs.renameSync(tmp, stateFile)
  } catch (error) {
    return { changed: false, summary: '', renames, error: String((error && error.message) || error) }
  }
  return { changed: true, summary: changedParts.join('、'), renames }
}
