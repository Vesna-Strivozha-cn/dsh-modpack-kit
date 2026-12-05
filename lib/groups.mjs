/**
 * @file lib/groups.mjs
 * @role 读插件市场的分组（.dsh-market/state.json）并把整合包带的组写回去
 * @sub 分组
 * @exports marketStatePath / readMarketGroups / groupViews / hasMarket / applyMarketGroups
 * @reads <profile>/.dsh-market/state.json
 * @writes 同名组并成员、新组追加 groupOrder，其它键原样保留（临时文件 + rename）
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
