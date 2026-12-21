/**
 * @file lib/plugin-manager.mjs
 * @role 插件管理：列表（分组/启用态/可更新）、启用禁用（市场优先、配置层兜底）、重装（可保留本机配置）
 * @sub 插件管理、启用禁用、更新（按市场做法：先定版本再装、发布会冷却时重试一次）、重装、配置块备份与补回、来源判定（npm / git / 本地 / 压缩包）
 * @exports isValidPluginName / isValidVersion / moduleIdOf / writeMarketDisabled / listManaged / setPluginEnabled / resolveReinstallVersion / dropPatchEntries / reinstallPlugin / removePlugin / revealPluginDir / revealPluginsRoot
 * @reads profile 的 package.json 与 node_modules、.dsh-market/state.json、cordis.patch.yml、市场目录
 * @writes 市场 state.json 的 disabled、cordis.patch.yml 的 disabled、profile 的 bundles
 * @risk 这是唯一会改「别人的插件」的模块：按路径装的插件不能被换成市场版，停用不能把插件文件删掉，卸载后中途取消会留下半空状态
 * @touch 改字段要同步 client.js 的 PluginManagerPanel 与 /plugins* 路由；改重装/更新步骤要同步 JobDock 的步骤渲染；
 *   改「什么算可更新」要同步 lib/plugin-graph.mjs 与 test/run.mjs 里那几条计数断言（子包不计入）
 * @since 0.3.0
 */

/**
 * dsh-modpack —— 插件管理（列表 / 启用禁用 / 更新 / 重装）。
 *
 * 这一层是「和插件市场同一份数据、但不用非得装市场」：
 *   * 停用名单和分组都读市场自己的 `.dsh-market/state.json`，
 *     市场在的时候两边看到的是同一个状态；
 *   * 市场不在时（纯净 DSH），停用退回配置层 `cordis.patch.yml` 的
 *     `disabled: true`，照样能关掉一个插件；
 *   * 更新只按市场目录（和插件市场同一个索引）给出「有没有新版」，
 *     真装还是走官方 CLI / 宿主 pluginManager，跟市场装的完全一样。
 *
 * 这里不做热挂载：装/卸/开关都标记「重启后生效」。市场那套 hotMount
 * 会改运行中的组合，我们没有宿主内部 API，硬碰只会让 DSH 起不来。
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import {
  listInstalled,
  readProfilePackage,
  readBundles,
  ensureBundles,
  setBundles,
  readPatch,
  writePatch,
  patchPath,
  runDshPlugin,
  dshVersion,
} from './profile.mjs'
import { readMarketGroups, marketStatePath, hasMarket } from './groups.mjs'
import { lookupPlugins } from './market-catalog.mjs'
import { appendLog, writeJsonAtomic } from './store.mjs'
import { compareVersions } from './semver.mjs'
import { parseYaml, upsertPatchItem } from './yamlish.mjs'
import { inspectAllPlugins } from './plugin-health.mjs'

const NAME_RE = /^(?:@[A-Za-z0-9][A-Za-z0-9._-]*\/)?[A-Za-z0-9][A-Za-z0-9._-]*$/u
const VERSION_RE = /^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?$/u

/** 插件名只认 npm 包名，别让奇怪的名字进到命令行。 */
export function isValidPluginName(name) {
  return typeof name === 'string' && NAME_RE.test(name) && name.length <= 214
}

/** 版本号只认完整 semver（`latest`、范围都不行，我们只装确定的版本）。 */
export function isValidVersion(version) {
  return typeof version === 'string' && VERSION_RE.test(version)
}

/**
 * 一行 patch 条目对应哪个包：优先看 name（市场写的是包名），没有 name 就把 id 当包名。
 * 市场自己写行时 id 常用模块短名（`dafeiyu-life`）而 name 才是包名（`dsh-dafeiyu-life`）。
 */
function rowPackageName(row) {
  if (!row || typeof row !== 'object') return ''
  if (typeof row.name === 'string' && row.name.trim()) return row.name.trim()
  return typeof row.id === 'string' ? row.id.trim() : ''
}

/**
 * DSH 主目录：profile 是 `<home>/profiles/<名字>`，它上面两级就是 home。
 * 宿主自己的 cordis.patch.yml 也在这里，市场读它，我们也得读，否则两边对不上。
 */
function homeDirOf(profileDir) {
  return path.dirname(path.dirname(String(profileDir || '')))
}

/**
 * 插件在配置层里的模块 id。宿主是按模块 id 认条目的，不是按包名：
 * dsh-plugin-groups 的行是 `- id: groups`，写成包名那行等于没写。
 * 先从插件自带的 bundle patch 里取第一个 id，取不到才退回包名。
 */
export function moduleIdOf(profileDir, name) {
  try {
    const dir = path.join(String(profileDir || ''), 'node_modules', name)
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
    const declared = (manifest.dsh && (manifest.dsh.bundle && manifest.dsh.bundle.patch || manifest.dsh.patch)) || ''
    const candidates = []
    if (typeof declared === 'string' && declared.trim()) candidates.push(path.resolve(dir, declared.trim()))
    candidates.push(path.join(dir, 'cordis.patch.yml'), path.join(dir, 'cordis.patch.yaml'))
    for (const file of candidates) {
      try {
        const parsed = parseYaml(fs.readFileSync(file, 'utf8'))
        const rows = Array.isArray(parsed) ? parsed : []
        const row = rows.find((item) => item && typeof item === 'object' && typeof item.id === 'string' && item.id.trim())
        if (row) return row.id.trim()
      } catch {}
    }
  } catch {}
  return name
}

/** 配置层里 id → 条目。文件坏了就当没有配置，不要让列表整页报错。 */
function patchEntriesOf(file) {
  let text = ''
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch {
    return { text: '', items: [] }
  }
  try {
    const parsed = parseYaml(text)
    const items = Array.isArray(parsed) ? parsed.filter((item) => item && typeof item === 'object' && typeof item.id === 'string') : []
    return { text, items }
  } catch {
    return { text, items: [] }
  }
}

/**
 * 配置层的所有「停用」条目：profile 的 cordis.patch.yml 与 DSH home 的那份都要看。
 * 后写的（profile）覆盖先写的（home），和后者的加载顺序一致。
 * @returns {{ text: string, items: object[], byName: Map<string, boolean> }}
 */
function patchEntries(profileDir) {
  const profilePatch = patchEntriesOf(patchPath(profileDir))
  const homePatch = patchEntriesOf(path.join(homeDirOf(profileDir), 'cordis.patch.yml'))
  const items = []
  const byName = new Map()
  for (const layer of [homePatch, profilePatch]) {
    for (const row of layer.items) {
      items.push(row)
      const name = rowPackageName(row)
      if (name) byName.set(name, row.disabled === true)
      if (typeof row.id === 'string') byName.set(row.id, row.disabled === true)
    }
  }
  return { text: profilePatch.text, items, byName }
}

/**
 * 把停用状态写回插件市场的 state.json（只动 `disabled` 一项，别的键原样留着）。
 * @returns {{changed: boolean, present: boolean, reason: string}}
 */
export function writeMarketDisabled(profileDir, name, enabled) {
  const empty = { changed: false, present: false, reason: '没装插件市场' }
  if (typeof profileDir !== 'string' || profileDir === '') return empty
  const file = marketStatePath(profileDir)
  let raw
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return empty
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return { changed: false, present: false, reason: '市场状态文件看不懂' }
  const list = Array.isArray(raw.disabled) ? raw.disabled.filter((item) => typeof item === 'string') : []
  const listed = list.includes(name)
  // 要的就是「已启用且不在名单」「要停用且已在名单」这两种不变的情况
  if (enabled === !listed) return { changed: false, present: true, reason: '' }
  raw.disabled = enabled ? list.filter((item) => item !== name) : [...list, name]
  // 和市场一样用「临时文件 + rename」：写一半断电也不会留下半个 JSON
  const tmp = file + '.' + Date.now() + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(raw, null, 2) + '\n', 'utf8')
  fs.renameSync(tmp, file)
  return { changed: true, present: true, reason: '' }
}

/**
 * 统一的插件视图：安装信息 + 市场分组 + 停用状态 + 目录里的最新版。
 *
 * @param {string} profileDir
 * @param {object} config 插件配置（要用到插件市场目录的缓存）
 */
export function listManaged(profileDir, config, options = {}) {
  const installed = listInstalled(profileDir)
  const market = readMarketGroups(profileDir)
  const marketPresent = market.present || hasMarket(profileDir)
  const bundles = readBundles(readProfilePackage(profileDir))
  // 依赖写法决定「这个插件是从哪儿来的」：file:/link:/本地路径 = 按路径装的（开发中的插件），
  // 这种不能拿市场版本去覆盖，否则重装一次就把本地开发版换成 npm 上那个了。
  const deps = (() => {
    try {
      const pkg = readProfilePackage(profileDir) || {}
      return { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) }
    } catch { return {} }
  })()
  // 这里判的是「不是从 npm 注册表按版本号装的」：
  // 本地路径（file:/link:/相对/盘符）、git（github:/git+/git:///git@）、
  // 直链 tar 包（http(s)://…tgz、本地 .tgz）、workspace 协议。
  // 以前只认 file:/link:，于是 github:owner/repo 这种会被当成「按版本装的 npm 插件」——
  // 版本比对拿市场那条去撞，一旦批量更新就会把 git 检出换成注册表上的包（或直接装坏）。
  const externalSpecOf = (name) => {
    const spec = typeof deps[name] === 'string' ? deps[name].trim() : ''
    if (!spec) return { spec: '', kind: '' }
    if (/^(?:file:|link:|workspace:|\.{1,2}[\\/]|[A-Za-z]:[\\/])/u.test(spec)) return { spec, kind: 'local' }
    if (/^(?:github:|gitlab:|bitbucket:|git\+|git@|git:\/\/)/iu.test(spec)) return { spec, kind: 'git' }
    if (/^(?:https?:\/\/|\.{1,2}[\\/]).*\.(?:tgz|tar\.gz)$/iu.test(spec) || /\.(?:tgz|tar\.gz)$/iu.test(spec)) return { spec, kind: 'archive' }
    if (/^https?:\/\//iu.test(spec)) return { spec, kind: 'url' }
    return { spec: '', kind: '' }
  }
  const patch = patchEntries(profileDir)
  const marketplace = (() => {
    const names = installed.map((item) => item.name).filter(Boolean)
    if (names.length === 0) return {}
    try {
      return lookupPlugins(config, names) || {}
    } catch {
      return {}
    }
  })()

  const groupOf = new Map()
  for (const group of market.order) for (const member of market.groups[group] || []) if (!groupOf.has(member)) groupOf.set(member, group)
  const disabledSet = new Set(market.disabled)
  const hostRows = Array.isArray(options.hostBundles) ? options.hostBundles : []
  const hostByName = new Map(hostRows.map((row) => [row && row.name, row]).filter(([name]) => typeof name === 'string' && name))

  const items = installed.map((item) => {
    // 配置层：id 与 name 两个键都算（市场写的行 id 常常是模块短名）
    const entry = patch.items.find((row) => rowPackageName(row) === item.name || row.id === item.name || row.id === item.dirName)
    const patched = patch.byName.get(item.name) === true || patch.byName.get(item.dirName) === true
    const marketOff = marketPresent && disabledSet.has(item.name)
    const inBundles = bundles.includes(item.name)
    // 宿主真正加载的是 dsh.profile.bundles：那里的名单才决定「现在到底跑不跑」。
    // 直接依赖不在名单里 = 宿主不会加载它（市场页面、DSH 自己的插件页都读这份），
    // 以前只看市场禁用名单 + 配置层，于是「从 bundles 里被摘掉」的插件会显示成启用。
    const bundlesKnown = bundles.length > 0
    const missingBundle = bundlesKnown && item.isDirect !== false && !inBundles
    const latest = marketplace[item.name] || null
    const latestVersion = latest && typeof latest.version === 'string' ? latest.version : ''
    const external = externalSpecOf(item.name)
    const installSpec = external.spec
    const installKind = external.kind
    const installedByMarket = Boolean(market.installTimes && market.installTimes[item.name] !== undefined)
    // 非注册表来源（本地 / git / tar 包 / workspace）不参与「可更新」：
    // 市场那版不是它的来源，点了只会把本地或 git 那份换掉。
    const subPackage = item.isDirect === false
    const staleVersion = Boolean(!installSpec && latestVersion && item.version && compareVersions(latestVersion, item.version) > 0)
    // 子包（壁纸引擎那十个、市场自带的那些）不单独参与「可更新」：它们是父插件的依赖，
    // 父插件升级时 pnpm 会整棵子树一起换；把它们列进可更新，会出现「更新了子包、
    // 父插件版本没动」这种自相矛盾的状态，也让一键更新的数字对不上。
    const hasUpdate = !subPackage && staleVersion
    const hostRow = hostByName.get(item.name) || null
    const localEnabled = !missingBundle && !marketOff && !patched
    // 宿主插件管理返回的 enabled 才是运行时真实状态；有它就以宿主为准，
    // 避免市场停用名单残留 / 配置层旧条目让页面显示成「禁用」而宿主其实已启用。
    const enabled = hostRow && typeof hostRow.enabled === 'boolean' ? hostRow.enabled : localEnabled
    return {
      name: item.name,
      dirName: item.dirName,
      version: item.version || '',
      latestVersion,
      hasUpdate,
      installSpec,
      installKind,
      // 三处任一说不启用就算停用：宿主实时状态 > bundles（宿主实际加载）> 市场名单 > 配置层
      enabled,
      hostManaged: Boolean(hostRow),
      hostError: hostRow && hostRow.error ? String(hostRow.error.code || hostRow.error.message || hostRow.error) : '',
      bundleDisabled: Boolean(missingBundle),
      isBundle: Boolean(item.isBundle),
      inBundles,
      isDirect: item.isDirect !== false,
      // 子包：界面显示「随主包」，不给更新/重装按钮
      followParent: subPackage,
      parentName: item.transitiveOf || '',
      staleVersion,
      transitiveOf: item.transitiveOf || '',
      isOrphan: Boolean(item.isOrphan),
      hasConfig: Boolean(entry),
      configDisabled: Boolean(patched),
      category: (latest && latest.category) || '',
      title: (latest && latest.title) || '',
      description: item.description || (latest && latest.description) || '',
      repository: (latest && latest.repository) || '',
      // 来源只看「怎么装进来的」，不看目录里有没有这条：
      // 按路径装的（file:/link:）永远是本地，哪怕市场目录里正好有同名插件。
      source: installSpec ? (installKind === 'git' ? 'git' : 'local') : installedByMarket ? 'market' : 'npm',
      group: groupOf.get(item.name) || '',
      dir: item.dir || '',
      size: item.size || 0,
    }
  })

  // 健康检查：与 DSH 版本 / Node / peer 依赖对不上的插件标成红色词条，并给出同类建议
  const hostDshVersion = (() => { try { return dshVersion(profileDir) || '' } catch { return '' } })()
  const nodeVersion = (typeof process !== 'undefined' && process.versions && process.versions.node) || ''
  const health = inspectAllPlugins(installed, items, { installed, dshVersion: hostDshVersion, nodeVersion, hostBundles: hostByName })

  // 计数只算主插件：子包（isDirect === false）是父插件带来的依赖，单独计进去会让
  // 「共 141 个」跟宿主/市场那边对不上（壁纸引擎一个就带 10 个子包）。
  const direct = items.filter((item) => item.isDirect !== false)
  const counts = {
    all: direct.length,
    enabled: direct.filter((item) => item.enabled).length,
    disabled: direct.filter((item) => !item.enabled).length,
    updatable: direct.filter((item) => item.hasUpdate).length,
    subPackages: items.length - direct.length,
    problems: health.problemCount,
  }
  // 完整的分组成员表：界面分组管理要看到每组所有已安装成员，item.group 只记第一个组
  const directNames = new Set(direct.map((item) => item.name))
  const groupMembers = {}
  const groupMissing = {}
  for (const name of market.order) {
    const rawMembers = market.groups[name] || []
    groupMembers[name] = rawMembers.filter((member) => directNames.has(member))
    groupMissing[name] = rawMembers.filter((member) => !directNames.has(member))
  }
  return {
    items,
    counts,
    healthGroups: health.healthGroups,
    host: { dshVersion: hostDshVersion, nodeVersion },
    marketPresent,
    groups: market.order.slice(),
    groupMembers,
    groupMissing,
    ungrouped: direct.filter((item) => !item.group).length,
    configPath: patchPath(profileDir),
  }
}

/**
 * 启用 / 停用。装市场时改市场自己的停用名单（跟市场界面完全同步）；
 * 没装市场时改配置层的 `disabled`。两者都只在下一次启动生效。
 */
export function setPluginEnabled(profileDir, name, enabled) {
  if (!isValidPluginName(name)) throw new Error('插件名不合法')
  const installed = listInstalled(profileDir)
  const item = installed.find((row) => row.name === name)
  if (!item) throw new Error('本机没有这个插件：' + name)
  if (item.isDirect === false) {
    throw new Error(name + ' 是' + (item.transitiveOf ? ' ' + item.transitiveOf + ' ' : '别的插件') + '的子包，跟着父插件走，不能单独开关')
  }
  const marketPresent = hasMarket(profileDir)
  const patchNow = patchEntries(profileDir)
  const patchedNow = patchNow.byName.get(name) === true || patchNow.byName.get(item.dirName) === true
  const notes = []
  if (marketPresent) {
    const result = writeMarketDisabled(profileDir, name, enabled)
    if (!result.present) notes.push('市场状态文件读不到，改用配置层')
    else if (result.changed) notes.push(enabled ? '已从插件市场的停用名单移除' : '已加进插件市场的停用名单')
  }
  if (!marketPresent || notes[0] === '市场状态文件读不到，改用配置层' || (enabled && patchedNow)) {
    const text = readPatch(profileDir)
    const entry = patchNow.items.find((row) => row.id === name || rowPackageName(row) === name)
    // 宿主按模块 id 认条目：dsh-plugin-groups 的行必须是 `- id: groups`，写成包名等于没写
    const moduleId = moduleIdOf(profileDir, name)
    // 以前这里不允许「配置层没有条目」的插件被关，理由是写进去也没用；现在能从插件自带的
    // bundle patch 里读到真实模块 id，新写一行是有效的，所以只在连模块 id 都查不到时才拒绝。
    if (!entry && !enabled && moduleId === name) {
      throw new Error('这个插件既没有配置条目、也读不到它的模块 id，写配置层不会生效：' + name)
    }
    const next = upsertPatchItem(text, {
      id: moduleId,
      name: entry && entry.name ? entry.name : name,
      config: entry && entry.config && typeof entry.config === 'object' ? entry.config : {},
      disabled: !enabled,
    })
    writePatch(profileDir, next.text)
    // 写完回读：没落盘就直接报错，别让界面显示成功
    const landed = patchEntries(profileDir).byName.get(name)
    if (landed !== undefined && landed !== !enabled) {
      throw new Error('配置层写入后回读不一致：' + name + ' 期望 disabled=' + String(!enabled) + '，实际 ' + String(landed))
    }
    notes.push('已写入 cordis.patch.yml 的 disabled（id: ' + moduleId + '）')
  }
  // 关键：停用的插件也从 bundles 里撤掉，否则启动时它照样被加载（配置层 disabled 才管用）
  const bundles = readBundles(readProfilePackage(profileDir))
  if (!enabled && bundles.includes(name)) {
    setBundles(profileDir, bundles.filter((row) => row !== name))
    notes.push('已从 bundles 撤下')
  } else if (enabled && bundles.length > 0 && !bundles.includes(name)) {
    const added = ensureBundles(profileDir, [name])
    if (added.changed) notes.push('已重新登记到 dsh.profile.bundles')
  }
  // 写完回读：bundles 里到底有没有按预期变化，没变就报错，别让界面显示成功
  const after = readBundles(readProfilePackage(profileDir))
  if (after.length > 0 && item.isDirect !== false) {
    const shouldBeIn = enabled
    const isIn = after.includes(name)
    if (shouldBeIn !== isIn) {
      throw new Error('dsh.profile.bundles 没按预期更新：' + name + ' 期望 ' + (shouldBeIn ? '在' : '不在') + ' 名单里，实际相反')
    }
  }
  appendLog('plugins toggle ' + name + ' enabled=' + enabled + ' :: ' + notes.join(' / '))
  return { ok: true, name, enabled, notes, restartRequired: true, scope: marketPresent ? 'market' : 'patch' }
}

/**
 * 重装用的目标版本：优先调用方给的，其次市场目录里的最新版，最后是当前版本。
 * 返回值可能为空（本机版本都读不到），调用方要判。
 */
export function resolveReinstallVersion(item) {
  if (!item) return ''
  if (isValidVersion(item.latestVersion)) return item.latestVersion
  if (isValidVersion(item.version)) return item.version
  return ''
}

/**
 * 从配置层删掉某个插件的条目（「重装不保留本机配置」用）。
 * 只删 id 命中的条目，其他行逐字节保留。
 *
 * @returns {{removed: number, backup: string}}
 */
/**
 * 取出某个插件在配置层（cordis.patch.yml）里的**原文块**。
 * 重装要先 remove 再 add：CLI 有时会把这一行连带它的 config 一起删掉，
 * 于是用户在这个插件里改过的自定义配置就没了。所以动手前先抄一份原文。
 *
 * @returns {string} 原文（含它下面的缩进行），没有就返回空串
 */
export function patchBlockOf(profileDir, name) {
  const text = readPatch(profileDir)
  if (!text || !text.trim()) return ''
  const lines = text.split(/\r?\n/u)
  const starts = []
  for (let i = 0; i < lines.length; i += 1) if (/^-(?:\s|$)/u.test(lines[i])) starts.push(i)
  for (let index = 0; index < starts.length; index += 1) {
    const start = starts[index]
    const end = index + 1 < starts.length ? starts[index + 1] : lines.length
    const block = lines.slice(start, end).join('\n')
    const idMatch = /^-\s+id:\s*(.+)$/mu.exec(block)
    const id = idMatch ? idMatch[1].trim().replace(/^['"]|['"]$/gu, '') : ''
    const nameMatch = /^\s+name:\s*(.+)$/mu.exec(block)
    const pkg = nameMatch ? nameMatch[1].trim().replace(/^['"]|['"]$/gu, '') : ''
    if (id === name || pkg === name) return block.replace(/\s+$/u, '')
  }
  return ''
}

/**
 * 把先前抄下来的配置块原样补回配置层（重装/更新后被 CLI 删掉时用）。
 *
 * @returns {boolean} 是否真的补了
 */
export function restorePatchBlock(profileDir, name, block) {
  if (!block) return false
  if (patchBlockOf(profileDir, name)) return false
  const text = readPatch(profileDir)
  const body = String(text || '').replace(/\s+$/u, '')
  const prefix = body === '' || /^\[\]$/u.test(body) ? '' : body + '\n'
  writePatch(profileDir, prefix + block + '\n')
  appendLog('plugins config restore ' + name)
  return true
}

export function dropPatchEntries(profileDir, name) {
  const text = readPatch(profileDir)
  if (!text || !text.trim()) return { removed: 0, backup: '' }
  const lines = text.split(/\r?\n/u)
  // 跟 upsertPatchItem 一样按顶层 `- id:` 切块，删掉整块（含它下面的缩进行）
  const starts = []
  for (let i = 0; i < lines.length; i += 1) {
    if (/^-(?:\s|$)/u.test(lines[i])) starts.push(i)
  }
  if (starts.length === 0) return { removed: 0, backup: '' }
  const ranges = starts.map((start, index) => ({ start, end: index + 1 < starts.length ? starts[index + 1] : lines.length }))
  const keep = []
  let removed = 0
  let cursor = 0
  for (const range of ranges) {
    const block = lines.slice(range.start, range.end).join('\n')
    const idMatch = /^-\s+id:\s*(.+)$/mu.exec(block)
    const id = idMatch ? idMatch[1].trim().replace(/^['"]|['"]$/gu, '') : ''
    const nameMatch = /^\s+name:\s*(.+)$/mu.exec(block)
    const pkgName = nameMatch ? nameMatch[1].trim().replace(/^['"]|['"]$/gu, '') : ''
    if (id === name || pkgName === name) {
      keep.push(...lines.slice(cursor, range.start))
      cursor = range.end
      removed += 1
    }
  }
  if (removed === 0) return { removed: 0, backup: '' }
  keep.push(...lines.slice(cursor))
  // 全删空就留一个合法的空清单，别让 loader 读到一份空文件
  const body = keep.join('\n')
  const trimmed = body.replace(/\s+$/u, '')
  const next = trimmed === '' || /^(?:#.*\n?)*$/u.test(trimmed) ? '[]\n' : trimmed + '\n'
  const backup = writePatch(profileDir, next)
  appendLog('plugins config drop ' + name + ' removed=' + removed)
  return { removed, backup }
}

function cliTail(output, limit = 400) {
  const text = String(output || '').trim()
  if (!text) return ''
  const lines = text.split(/\r?\n/u).filter((line) => line.trim() !== '')
  return lines.slice(-3).join(' / ').slice(-limit)
}

// 宿主 pluginManager 的结果形状：{ application, error?, packageResult?, version? }
// application ∈ applied | restart-required | overridden | failed | cancelled
const SELF_PLUGIN_NAME = 'dsh-modpack-kit'

function changeFailed(change) {
  const application = String((change && change.application) || '')
  return !change || application === 'failed' || application === 'cancelled'
}

function changeError(change) {
  const error = change && change.error
  if (!error) return ''
  if (typeof error === 'string') return error
  return String(error.diagnostic || error.code || error.message || JSON.stringify(error))
}

/**
 * 重装一个插件：卸 → 装 → 恢复原来的启用状态。
 *
 * 卸载已经成功、安装失败时，自动退回原版本再装一次——宁可「还是老版本」，
 * 也不要留下一个被卸掉、却装不回来的插件。
 *
 * @param {object} params
 * @param {string} params.profileDir
 * @param {string} params.profile profile 名（CLI 参数）
 * @param {string} params.name 插件名
 * @param {string} [params.version] 目标版本
 * @param {boolean} [params.keepConfig] 保留本机配置
 * @param {(info: {pct: number, note: string, step?: string}) => void} [params.onProgress]
 * @param {() => boolean} [params.isCancelled]
 */
export async function reinstallPlugin(params) {
  const { profileDir, profile, name } = params
  const keepConfig = params.keepConfig !== false
  const onProgress = typeof params.onProgress === 'function' ? params.onProgress : () => {}
  const isCancelled = typeof params.isCancelled === 'function' ? params.isCancelled : () => false
  if (!isValidPluginName(name)) throw new Error('插件名不合法')
  const installed = listInstalled(profileDir)
  const item = installed.find((row) => row.name === name)
  if (!item) throw new Error('本机没有这个插件：' + name)
  if (item.isDirect === false) throw new Error(name + ' 是别的插件的子包，重装要把父插件一起重装')

  const before = listManaged(profileDir, params.config || {}).items.find((row) => row.name === name) || null
  // keepConfig 为真时，先把配置块抄下来：remove 会把这一行（连同 config）删掉，装回来时补上
  const patchBlock = keepConfig ? patchBlockOf(profileDir, name) : ''
  // 按路径装（file:/link:/本地目录）的插件：重装就重读那份目录，不换成市场版
  const localSpec = (before && before.installSpec) || ''
  const version = localSpec ? '' : isValidVersion(params.version) ? params.version : resolveReinstallVersion(before)
  const fromVersion = item.version || ''
  const wasEnabled = before ? before.enabled : true
  const wasInBundles = readBundles(readProfilePackage(profileDir)).includes(name)
  const actions = []

  onProgress({ pct: 6, note: '读取当前状态：' + name + (fromVersion ? '@' + fromVersion : ''), step: 'read' })
  if (isCancelled()) throw new Error('已取消')

  if (!keepConfig) {
    const dropped = dropPatchEntries(profileDir, name)
    actions.push({ action: 'drop-config', ok: true, message: dropped.removed > 0 ? '删掉 ' + dropped.removed + ' 条本机配置' : '没有需要删的配置条目' })
    onProgress({ pct: 14, note: dropped.removed > 0 ? '已清掉本机配置（' + dropped.removed + ' 条）' : '没有本机配置要清', step: 'config' })
  } else {
    actions.push({ action: 'keep-config', ok: true, message: '保留本机配置' })
    onProgress({ pct: 14, note: '保留本机配置', step: 'config' })
  }
  if (isCancelled()) throw new Error('已取消')

  onProgress({ pct: 22, note: '卸载 ' + name + '…', step: 'remove' })
  const spec = localSpec || (version ? name + '@' + version : name)
  const hostManager = params.manager
  const canUseManager = hostManager
    && typeof hostManager.removeBundle === 'function'
    && typeof hostManager.installBundle === 'function'
    && name !== SELF_PLUGIN_NAME
  if (canUseManager) {
    // 和插件市场一样：先 removeBundle 再 installBundle（启用 HMR 时宿主会拒绝在已装包上直接安装）
    const removed = await hostManager.removeBundle(name)
    actions.push({ action: 'remove', ok: !changeFailed(removed), message: !changeFailed(removed) ? '已卸载' : changeError(removed) || '卸载失败' })
    if (changeFailed(removed)) {
      throw new Error('卸载失败，没有继续安装（插件还在原处）：' + (changeError(removed) || '宿主插件管理器返回失败'))
    }
    onProgress({ pct: 40, note: '安装 ' + spec + '…', step: 'install' })
    let change
    try {
      change = await hostManager.installBundle(spec, { enabled: wasEnabled !== false })
    } catch (error) {
      change = { application: 'failed', error: { diagnostic: String((error && error.message) || error) } }
    }
    actions.push({ action: 'add', ok: !changeFailed(change), message: !changeFailed(change) ? '已安装 ' + spec : changeError(change) || '安装失败' })
    if (changeFailed(change)) {
      // 崩在半路：先想办法把原来的版本装回去，别把插件的坑留给人手补
      if (isValidVersion(fromVersion) || localSpec) {
        onProgress({ pct: 55, note: '新版本没装成，退回 ' + name + (fromVersion ? '@' + fromVersion : '') + '…', step: 'rollback' })
        const retrySpec = localSpec || name + '@' + fromVersion
        let retry
        try {
          retry = await hostManager.installBundle(retrySpec, { enabled: wasEnabled !== false })
        } catch (error) {
          retry = { application: 'failed', error: { diagnostic: String((error && error.message) || error) } }
        }
        actions.push({ action: 'rollback', ok: !changeFailed(retry), message: !changeFailed(retry) ? '已退回 ' + fromVersion : changeError(retry) || '退回失败' })
      }
      throw new Error('安装失败（' + spec + '）：' + (changeError(change) || '宿主插件管理器返回失败'))
    }
  } else {
    const removed = await runDshPlugin(profile, ['remove', name], {
      profileDir,
      timeoutMs: 300000,
      isCancelled,
      onLine: (line) => { if (line.trim()) onProgress({ pct: 22, note: '卸载：' + line.trim().slice(0, 120), step: 'remove' }) },
    })
    actions.push({ action: 'remove', ok: removed.code === 0, message: removed.code === 0 ? '已卸载' : cliTail(removed.output) || '卸载失败' })
    if (removed.code !== 0) {
      throw new Error('卸载失败，没有继续安装（插件还在原处）：' + (cliTail(removed.output) || 'CLI 退出码 ' + removed.code))
    }
    // 卸载已经发生：从这里开始不再理会「取消」，否则会把插件留在「卸了没装」的半空状态

    onProgress({ pct: 40, note: '安装 ' + spec + '…', step: 'install' })
    let added = await runDshPlugin(profile, ['add', spec], {
      profileDir,
      timeoutMs: 600000,
      isCancelled,
      onLine: (line) => { if (line.trim()) onProgress({ pct: 48, note: '安装：' + line.trim().slice(0, 120), step: 'install' }) },
    })
    let installedSpec = spec
    if (added.code !== 0 && version && isValidVersion(fromVersion)) {
      // 崩在半路：先想办法把原来的版本装回去，别把插件的坑留给人手补
      onProgress({ pct: 55, note: '新版本没装成，退回 ' + name + '@' + fromVersion + '…', step: 'rollback' })
      const retrySpec = localSpec || name + '@' + fromVersion
      const retry = await runDshPlugin(profile, ['add', retrySpec], { profileDir, timeoutMs: 600000, isCancelled })
      actions.push({ action: 'rollback', ok: retry.code === 0, message: retry.code === 0 ? '已退回 ' + fromVersion : cliTail(retry.output) || '退回失败' })
      if (retry.code === 0) {
        added = retry
        installedSpec = retrySpec
      }
    }
    actions.push({ action: 'add', ok: added.code === 0, message: added.code === 0 ? '已安装 ' + installedSpec : cliTail(added.output) || '安装失败' })
    if (added.code !== 0) {
      throw new Error('安装失败（' + installedSpec + '）：' + (cliTail(added.output) || 'CLI 退出码 ' + added.code))
    }
  }

  onProgress({ pct: 80, note: '恢复启用状态…', step: 'restore' })
  if (wasEnabled === false) {
    try {
      setPluginEnabled(profileDir, name, false)
      actions.push({ action: 'disable', ok: true, message: '保持停用' })
    } catch (error) {
      actions.push({ action: 'disable', ok: false, message: String((error && error.message) || error) })
    }
  } else {
    if (!wasInBundles) {
      // 原来没登记 bundles 的（市场装的常是这种），装完会自己出现在依赖里，这里只保证启用名单干净
      ensureBundles(profileDir, [name])
    }
    const after = listManaged(profileDir, params.config || {}).items.find((row) => row.name === name) || null
    if (after && !after.enabled) {
      try {
        setPluginEnabled(profileDir, name, true)
        actions.push({ action: 'enable', ok: true, message: '已启用' })
      } catch (error) {
        actions.push({ action: 'enable', ok: false, message: String((error && error.message) || error) })
      }
    } else {
      actions.push({ action: 'enable', ok: true, message: '保持启用' })
    }
  }

  const restoredConfig = keepConfig ? restorePatchBlock(profileDir, name, patchBlock) : false
  if (restoredConfig) actions.push({ action: 'restore-config', ok: true, message: '已把你在这个插件里改过的配置补回配置层' })

  const afterVersion = (() => {
    const row = listInstalled(profileDir).find((it) => it.name === name)
    return row ? row.version || '' : ''
  })()
  // 装完必须核对磁盘上的版本：命令行说成功、版本其实没动过的情况真的会发生
  // （pnpm 按 lockfile 走、缓存命中都会这样），所以不能只看退出码。
  const verified = Boolean(afterVersion) && (version ? afterVersion === version : afterVersion !== fromVersion)
  const note = verified
    ? '完成：' + name + '@' + afterVersion
    : '版本没变（仍是 ' + (afterVersion || '未知') + '）：命令行报告成功，但磁盘上的版本没动，可能被 lockfile 或缓存挡住了'

  onProgress({ pct: 96, note, step: 'done' })
  appendLog('plugins reinstall ' + name + ' ' + fromVersion + ' -> ' + (afterVersion || '?') + ' verified=' + verified + ' keepConfig=' + keepConfig)
  return {
    ok: true,
    name,
    fromVersion,
    toVersion: afterVersion,
    requestedVersion: version,
    verified,
    note,
    keepConfig,
    configRestored: restoredConfig,
    actions,
    restartRequired: true,
  }
}

/** 在资源管理器里定位插件目录（给列表行「打开目录」用）。 */
export function revealPluginDir(profileDir, name) {
  if (!isValidPluginName(name)) throw new Error('插件名不合法')
  const item = listInstalled(profileDir).find((row) => row.name === name)
  if (!item || !item.dir) throw new Error('找不到这个插件的目录')
  const dir = item.dir
  if (!fs.existsSync(dir)) throw new Error('目录不存在：' + dir)
  if (process.platform === 'win32') spawn('explorer.exe', ['/select,' + path.normalize(dir)], { detached: true, stdio: 'ignore' }).unref()
  else if (process.platform === 'darwin') spawn('open', [dir], { detached: true, stdio: 'ignore' }).unref()
  else spawn('xdg-open', [path.dirname(dir)], { detached: true, stdio: 'ignore' }).unref()
  return { dir }
}

/** 打开本机所有插件所在的统一目录（profile/node_modules）。 */
export function revealPluginsRoot(profileDir) {
  const dir = path.join(profileDir, 'node_modules')
  if (!fs.existsSync(dir)) throw new Error('插件目录不存在：' + dir)
  const plugins = listInstalled(profileDir)
    .filter((row) => row.isDirect !== false)
    .map((row) => ({ name: row.name, version: row.version || '', dir: row.dir }))
  if (process.platform === 'win32') spawn('explorer.exe', [path.normalize(dir)], { detached: true, stdio: 'ignore' }).unref()
  else if (process.platform === 'darwin') spawn('open', [dir], { detached: true, stdio: 'ignore' }).unref()
  else spawn('xdg-open', [dir], { detached: true, stdio: 'ignore' }).unref()
  return { dir, count: plugins.length, plugins }
}

/** 从 profile/package.json 的依赖清单与 bundles 里摘掉已删除的插件。 */
function cleanRemovedFromProfile(profileDir, names) {
  const file = path.join(profileDir, 'package.json')
  const pkg = readProfilePackage(profileDir)
  if (!pkg || typeof pkg !== 'object') return { changed: false }
  const wanted = new Set(names.filter(Boolean))
  let changed = false
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies']) {
    const table = pkg[field]
    if (!table || typeof table !== 'object') continue
    for (const name of wanted) {
      if (Object.prototype.hasOwnProperty.call(table, name)) {
        delete table[name]
        changed = true
      }
    }
  }
  const bundles = readBundles(pkg)
  const kept = bundles.filter((name) => !wanted.has(name))
  if (kept.length !== bundles.length) {
    if (!pkg.dsh) pkg.dsh = {}
    if (!pkg.dsh.profile) pkg.dsh.profile = {}
    pkg.dsh.profile.bundles = kept
    changed = true
  }
  if (changed) {
    try {
      const stamp = new Date().toISOString().replace(/[:.]/gu, '-')
      if (fs.existsSync(file)) fs.copyFileSync(file, file + '.bak-modpack-' + stamp)
    } catch { /* 备份失败不挡主流程 */ }
    writeJsonAtomic(file, pkg)
  }
  return { changed }
}

/** 从插件市场状态文件里清掉已删除插件的停用名单/分组/安装时间/备注。 */
function forgetRemovedFromMarket(profileDir, names) {
  const file = marketStatePath(profileDir)
  if (!fs.existsSync(file)) return { changed: false }
  let state
  try {
    state = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return { changed: false }
  }
  if (!state || typeof state !== 'object' || Array.isArray(state)) return { changed: false }
  const wanted = new Set(names.filter(Boolean))
  let changed = false
  if (Array.isArray(state.disabled)) {
    const kept = state.disabled.filter((name) => !wanted.has(name))
    if (kept.length !== state.disabled.length) {
      state.disabled = kept
      changed = true
    }
  }
  if (state.groups && typeof state.groups === 'object' && !Array.isArray(state.groups)) {
    for (const group of Object.keys(state.groups)) {
      const members = state.groups[group]
      if (!Array.isArray(members)) continue
      const kept = members.filter((name) => !wanted.has(name))
      if (kept.length !== members.length) {
        state.groups[group] = kept
        changed = true
      }
    }
  }
  for (const field of ['installTimes', 'notes']) {
    const table = state[field]
    if (!table || typeof table !== 'object' || Array.isArray(table)) continue
    for (const name of wanted) {
      if (Object.prototype.hasOwnProperty.call(table, name)) {
        delete table[name]
        changed = true
      }
    }
  }
  if (changed) writeJsonAtomic(file, state)
  return { changed }
}

/**
 * 删除一个直接安装的插件：卸载文件 + 清掉配置块、依赖登记与市场状态。
 * 不允许删自己，也不允许单独删别的插件的子包（会破坏父插件的依赖）。
 */
export async function removePlugin(params) {
  const { profileDir, profile, name } = params
  const onProgress = typeof params.onProgress === 'function' ? params.onProgress : () => {}
  const isCancelled = typeof params.isCancelled === 'function' ? params.isCancelled : () => false
  if (!isValidPluginName(name)) throw new Error('插件名不合法')
  if (name === SELF_PLUGIN_NAME) throw new Error('不能删除整合包工坊自己')
  const installed = listInstalled(profileDir)
  const item = installed.find((row) => row.name === name || row.dirName === name)
  if (!item) throw new Error('本机没有这个插件：' + name)
  if (item.isDirect === false) {
    throw new Error(name + ' 是别的插件的子包（跟随 ' + (item.transitiveOf || '父插件') + '），请删除父插件')
  }
  const fromVersion = item.version || ''
  const names = [...new Set([name, item.name, item.dirName].filter(Boolean))]
  const actions = []

  onProgress({ pct: 6, note: '读取插件信息：' + name + (fromVersion ? '@' + fromVersion : ''), step: 'read' })
  if (isCancelled()) throw new Error('已取消')

  onProgress({ pct: 20, note: '卸载 ' + name + '…', step: 'remove' })
  const hostManager = params.manager
  const canUseManager = hostManager
    && typeof hostManager.removeBundle === 'function'
    && name !== SELF_PLUGIN_NAME
  if (canUseManager) {
    const removed = await hostManager.removeBundle(name)
    actions.push({ action: 'remove', ok: !changeFailed(removed), message: !changeFailed(removed) ? '已卸载' : changeError(removed) || '卸载失败' })
    if (changeFailed(removed)) {
      throw new Error('卸载失败（插件还在原处）：' + (changeError(removed) || '宿主插件管理器返回失败'))
    }
  } else {
    const removed = await runDshPlugin(profile, ['remove', name], {
      profileDir,
      timeoutMs: 300000,
      isCancelled,
      onLine: (line) => { if (line.trim()) onProgress({ pct: 20, note: '卸载：' + line.trim().slice(0, 120), step: 'remove' }) },
    })
    actions.push({ action: 'remove', ok: removed.code === 0, message: removed.code === 0 ? '已卸载' : cliTail(removed.output) || '卸载失败' })
    if (removed.code !== 0) {
      throw new Error('卸载失败（插件还在原处）：' + (cliTail(removed.output) || 'CLI 退出码 ' + removed.code))
    }
  }

  onProgress({ pct: 70, note: '清理配置与依赖登记…', step: 'cleanup' })
  let patchEntries = 0
  for (const key of names) {
    try {
      patchEntries += dropPatchEntries(profileDir, key).removed || 0
    } catch (error) {
      actions.push({ action: 'config', ok: false, message: String((error && error.message) || error) })
    }
  }
  const pkgClean = cleanRemovedFromProfile(profileDir, names)
  const marketClean = forgetRemovedFromMarket(profileDir, names)
  actions.push({ action: 'cleanup', ok: true, message: '清理配置 ' + patchEntries + ' 条、依赖登记 ' + (pkgClean.changed ? '已更新' : '无需改') + '、市场状态 ' + (marketClean.changed ? '已更新' : '无需改') })

  if (fs.existsSync(item.dir)) {
    throw new Error('删除未完成：插件目录仍在：' + item.dir)
  }
  const remain = installed.length
    ? listInstalled(profileDir).find((row) => names.includes(row.name) || names.includes(row.dirName))
    : null
  if (remain) throw new Error('删除未完成：插件列表里仍有 ' + remain.name)

  const note = '完成：已删除 ' + name + (fromVersion ? '@' + fromVersion : '') + '，重启 DSH 后生效'
  onProgress({ pct: 96, note, step: 'done' })
  appendLog('plugins remove ' + name + ' ' + fromVersion + ' patch=' + patchEntries + ' pkg=' + (pkgClean.changed ? 1 : 0) + ' market=' + (marketClean.changed ? 1 : 0))
  return {
    ok: true,
    deleted: true,
    name,
    fromVersion,
    dir: item.dir,
    actions,
    cleaned: { patchEntries, profilePackage: pkgClean.changed, marketState: marketClean.changed },
    restartRequired: true,
    note,
  }
}

// —— 行首图标：优先用插件包里自带的图（市场装的也是 npm 包，图就在包里）——
// 只在已装插件的目录里找，不联网、不解析 SVG；超过 512KB 的不读（图标不该那么大）。
const ICON_FILES = [
  'assets/icon.png',
  'assets/icon.svg',
  'assets/icon-512.png',
  'assets/icon-180.png',
  'icon.png',
  'icon.svg',
  'logo.png',
  'logo.svg',
  'assets/logo.png',
  'assets/logo.svg',
]
const ICON_MAX = 512 * 1024
const ICON_MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
}
const iconMemo = new Map()

/** 找一个插件的图标：返回 { name, mime, base64, file }，找不到就 throw。 */
export function pluginIcon(profileDir, name) {
  if (!isValidPluginName(name)) throw new Error('插件名不合法')
  const item = listInstalled(profileDir).find((row) => row.name === name)
  if (!item || !item.dir) throw new Error('本机没有这个插件：' + name)
  // dir 是软链/硬链拷进来的副本，realDir 才是真目录；两个都试
  const roots = [item.realDir, item.dir].filter(Boolean)
  for (const root of roots) {
    for (const rel of ICON_FILES) {
      const file = path.join(root, rel)
      let stat
      try { stat = fs.statSync(file) } catch { continue }
      if (!stat.isFile() || stat.size > ICON_MAX) continue
      const key = file + ':' + stat.mtimeMs + ':' + stat.size
      let cached = iconMemo.get(key)
      if (!cached) {
        cached = { base64: fs.readFileSync(file).toString('base64'), mime: ICON_MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' }
        iconMemo.set(key, cached)
        for (const [oldKey] of iconMemo) if (iconMemo.size > 200 && oldKey !== key) iconMemo.delete(oldKey)
      }
      return { name, mime: cached.mime, base64: cached.base64, file: path.relative(root, file) || rel, size: stat.size }
    }
  }
  throw new Error('这个插件的包里没有图标文件（找过 icon.png / icon.svg / assets/icon-*.png）')
}

/** 一键更新要动哪些：可更新、没按路径装、而且当前是启用状态（停用的插件不跟着批量动）。 */
// 更新前给 profile 的 package.json 拍快照：pnpm 中途失败时偶尔会留下改了一半的依赖表
// （插件市场用 restoreProfileManifest 处理同一件事）。只回滚我们自己动过的那一份。
function snapshotManifest(profileDir) {
  const file = path.join(String(profileDir || ''), 'package.json')
  try { return { file, text: fs.readFileSync(file, 'utf8') } } catch { return null }
}

function restoreManifest(snapshot) {
  if (!snapshot) return false
  try {
    if (fs.readFileSync(snapshot.file, 'utf8') === snapshot.text) return false
    fs.writeFileSync(snapshot.file, snapshot.text)
    return true
  } catch { return false }
}

export function updatableItems(items) {
  const list = Array.isArray(items) ? items : []
  return list.filter((item) => item && item.hasUpdate && !item.installSpec && item.enabled !== false && item.isDirect !== false)
}

/**
 * 把最近一次「检查更新」的结果（含 npm registry 纠偏出来的新版本）叠加到刚算出来的列表视图上。
 * GET /plugins 与 POST /plugins/update-all 必须共用这一份，否则页面能点的一键更新，后端 fresh 列表里
 * 看不到 npm 纠偏出的 hasUpdate，就会报「没有可更新的插件」。
 */
export function applyUpdateCheckOverlay(view, lastUpdateCheck) {
  if (!view || !Array.isArray(view.items) || !lastUpdateCheck || !Array.isArray(lastUpdateCheck.updates)) return view
  const byName = new Map(lastUpdateCheck.updates.map((u) => [u.name, u]))
  for (const item of view.items) {
    const hit = byName.get(item.name)
    if (!hit || !hit.latestVersion) continue
    if (item.version && compareVersions(hit.latestVersion, item.version) <= 0) continue
    if (!item.latestVersion || compareVersions(hit.latestVersion, item.latestVersion) > 0) {
      item.latestVersion = hit.latestVersion
      if (hit.updateSource) item.updateSource = hit.updateSource
    }
    item.staleVersion = true
    item.hasUpdate = true
  }
  if (view.counts) view.counts.updatable = view.items.filter((item) => item.isDirect !== false && !item.installSpec && item.hasUpdate).length
  view.lastCheckedAt = lastUpdateCheck.checkedAt
  return view
}

/**
 * 一键更新：一个个 add name@version，失败的那条记下来、继续下一个。
 * 不删不卸、不动配置，也不碰停用的插件——批量操作越老实越好。
 */
export async function updatePlugins(params) {
  const { profileDir, profile } = params
  const onProgress = typeof params.onProgress === 'function' ? params.onProgress : () => {}
  const isCancelled = typeof params.isCancelled === 'function' ? params.isCancelled : () => false
  const targets = Array.isArray(params.targets) ? params.targets : []
  if (!targets.length) throw new Error('没有可更新的插件')
  const results = []
  const total = targets.length
  for (let index = 0; index < total; index += 1) {
    const target = targets[index]
    const name = String(target.name || '')
    // 列表里那一版字段叫 latestVersion；早先这里读 target.latest 永远是空，
    // 于是 spec 退化成「只给名字」，CLI 会把 lockfile 里那版重装一遍（版本没变），
    // 而核验条件 (!to) 又直接判成通过——「全部更新完成、版本都核对过」就是这么假报出来的。
    const to = String(target.latest || target.latestVersion || '')
    if (!isValidPluginName(name)) {
      results.push({ name, ok: false, error: '插件名不合法' })
      continue
    }
    if (isCancelled()) {
      results.push({ name, ok: false, error: '已取消' })
      continue
    }
    // 进度按「第几个插件 + 这个插件内部走到哪一步」算，不再只按插件个数分段：
    // 一个插件的 pnpm add 要几十秒，全压在同一格上看起来就是"卡住 → 直接 100%"。
    const at = (frac) => Math.round(((index + Math.max(0, Math.min(0.98, frac))) / total) * 100)
    const label = '第 ' + (index + 1) + '/' + total + ' 个 · ' + name + (to ? ' → ' + to : '')
    onProgress({ pct: at(0.08), note: label + '：准备中', step: name })
    const beforeVersion = (() => {
      const row = listInstalled(profileDir).find((item) => item.name === name)
      return row ? String(row.version || '') : ''
    })()
    // git / 直链 tar 这类来源没有「版本号」可比：更新就是按同一个 spec 让 pnpm 重新解析一次
    // （插件市场的做法也是把更新目标定为 specifier 本身）。
    const sourceSpec = String(target.spec || '')
    const spec = sourceSpec || (to ? name + '@' + to : name)
    // 定时器只能在 try 外面声明：走 catch 时也要能停掉，否则失败后它会一直往进度里写
    let stopTicker = () => {}
    const snapshot = snapshotManifest(profileDir)
    // 更新不该动配置，但 pnpm 重装依赖树时偶尔会把 patch 里那行抹掉——先抄一份
    const patchBlock = patchBlockOf(profileDir, name)
    const headBefore = (() => {
      try {
        const file = path.join(profileDir, 'node_modules', name, 'package.json')
        const pkg = JSON.parse(fs.readFileSync(file, 'utf8'))
        return String((pkg && (pkg.gitHead || pkg._resolved)) || '')
      } catch { return '' }
    })()
    try {
      const saved = (() => {
        const row = listManaged(profileDir, params.config || {}).items.find((item) => item.name === name)
        return { enabled: row ? row.enabled : true, inBundles: readBundles(readProfilePackage(profileDir)).includes(name) }
      })()
      const hostManager = params.manager
      const useHostUpdate = hostManager
        && typeof hostManager.updateBundle === 'function'
        && !sourceSpec
        && isValidVersion(to)
        && name !== SELF_PLUGIN_NAME
      if (useHostUpdate) {
        // 插件市场走宿主 pluginManager.updateBundle：先查版本和兼容性、带 HMR 先 remove 再 install，
        // 失败会把它恢复；这里不再自己用 CLI 去撞 already-installed。
        const startedAt = Date.now()
        const ticker = setInterval(() => {
          onProgress({ pct: at(0.5 + 0.38 * (1 - Math.exp(-(Date.now() - startedAt) / 60000))), note: label + '：宿主插件管理器正在更新（已等 ' + Math.round((Date.now() - startedAt) / 1000) + ' 秒）', step: name })
        }, 4000)
        if (ticker.unref) ticker.unref()
        stopTicker = () => clearInterval(ticker)
        onProgress({ pct: at(0.05), note: label + '：交给宿主插件管理器更新（检查版本与兼容性）', step: name })
        let outcome
        try {
          outcome = await hostManager.updateBundle(name, to, {})
        } catch (error) {
          outcome = { from: beforeVersion, to, step: 'install', result: { application: 'failed', error: { diagnostic: String((error && error.message) || error) } } }
        }
        stopTicker()
        stopTicker = () => {}
        const change = outcome && outcome.result ? outcome.result : null
        if (!change || changeFailed(change)) {
          const restoredConfig = restorePatchBlock(profileDir, name, patchBlock)
          results.push({
            name,
            ok: false,
            to,
            spec,
            error: changeError(change) || '宿主插件管理器更新失败',
            rolledBack: Boolean(outcome && outcome.restore),
            configKept: restoredConfig || Boolean(patchBlock),
            via: 'manager',
          })
          continue
        }
        onProgress({ pct: at(0.9), note: label + '：写完了，正在核对磁盘上的版本', step: name })
        if (saved.enabled === false) {
          try { setPluginEnabled(profileDir, name, false) } catch {}
        } else if (!saved.inBundles) {
          try { ensureBundles(profileDir, [name]) } catch {}
        }
        const after = listInstalled(profileDir).find((item) => item.name === name)
        const installed = after ? String(after.version || '') : ''
        const before = beforeVersion || ''
        const verified = Boolean(installed) && (to ? installed === to : installed !== before)
        const restoredConfig = restorePatchBlock(profileDir, name, patchBlock)
        results.push({
          name,
          ok: true,
          to,
          spec,
          before,
          installed,
          changed: installed !== before,
          verified,
          releaseAgeOverride: false,
          configKept: restoredConfig || Boolean(patchBlock),
          via: 'manager',
          application: String(change.application || ''),
        })
        continue
      }
      // 插件市场的做法：先确定版本再 add，失败时按 pnpm 的结构化错误决定怎么重试。
      // 这里对齐两点：① 进度按输出行往 85% 爬；② 撞上发布冷却 / 版本没变，带
      // PNPM_CONFIG_MINIMUM_RELEASE_AGE=0 重试一次（pnpm 11/12 认这个环境变量）。
      let lines = 0
      // pnpm 只有「resolved N, reused M」这种计数，没有分母；光靠行数会在下载大包时
      // 长时间停在同一格。用「随时间渐近」补上这一段的可见进度：越接近 86% 涨得越慢，
      // 但永远不会真的停住，也不会未经核对就跳到 100%。
      const startedAt = Date.now()
      const creep = () => {
        const elapsed = Date.now() - startedAt
        const frac = 0.12 + 0.74 * (1 - Math.exp(-elapsed / 90000))
        return Math.min(0.86, frac)
      }
      const ticker = setInterval(() => {
        onProgress({ pct: at(creep()), note: label + '：等 pnpm 写入（已等 ' + Math.round((Date.now() - startedAt) / 1000) + ' 秒）', step: name })
      }, 4000)
      if (ticker.unref) ticker.unref()
      stopTicker = () => clearInterval(ticker)
      const runOnce = (env) => runDshPlugin(profile, ['add', spec], {
        profileDir,
        timeoutMs: 600000,
        env,
        isCancelled,
        onLine: (line) => {
          const text = String(line || '').trim()
          if (!text) return
          lines += 1
          const frac = 0.12 + Math.min(0.7, lines * 0.06)
          onProgress({ pct: at(frac), note: label + '：' + text.slice(0, 110), step: name })
        },
      })
      onProgress({ pct: at(0.12), note: label + '：pnpm 正在解析依赖', step: name })
      let added = await runOnce(undefined)
      if (isCancelled()) {
        stopTicker()
        results.push({ name, ok: false, cancelled: true, to, spec, error: '已取消' })
        break
      }
      const youngRelease = (row) => /ERR_PNPM_NO_MATURE_MATCHING_VERSION|minimumReleaseAge|minimum-release-age|no mature/i.test(String(row.output || ''))
      let attemptedOverride = false
      if (added.code === 0) {
        // CLI 说成功也可能只是把旧版本重装了一遍（发布冷却会「静默装旧版」）。
        const probe = listInstalled(profileDir).find((item) => item.name === name)
        const probed = probe ? String(probe.version || '') : ''
        if (to && probed !== to) {
          onProgress({ pct: at(0.6), note: label + '：装上的是 ' + (probed || '未知') + '，按插件市场做法关掉发布冷却重试一次', step: name })
          attemptedOverride = true
          added = await runOnce({ PNPM_CONFIG_MINIMUM_RELEASE_AGE: '0' })
          if (isCancelled()) {
            stopTicker()
            results.push({ name, ok: false, cancelled: true, to, spec, error: '已取消' })
            break
          }
        }
      } else if (youngRelease(added)) {
        onProgress({ pct: at(0.5), note: label + '：撞上 pnpm 的发布冷却，关掉冷却重试一次', step: name })
        attemptedOverride = true
        added = await runOnce({ PNPM_CONFIG_MINIMUM_RELEASE_AGE: '0' })
        if (isCancelled()) {
          stopTicker()
          results.push({ name, ok: false, cancelled: true, to, spec, error: '已取消' })
          break
        }
      }
      stopTicker()
      if (added.code !== 0) {
        const rolledBack = restoreManifest(snapshot)
        if (rolledBack) onProgress({ pct: at(0.98), note: label + '：失败，已把 profile 的 package.json 回滚到更新前', step: name })
        results.push({ name, ok: false, to, spec, error: cliTail(added.output) || 'CLI 退出码 ' + added.code, rolledBack })
        continue
      }
      onProgress({ pct: at(0.9), note: label + '：写完了，正在核对磁盘上的版本', step: name })
      // 更新后把启用态摆回原样（插件市场那份名单有时会因为重装被写掉）
      if (saved.enabled === false) {
        try { setPluginEnabled(profileDir, name, false) } catch {}
      } else if (!saved.inBundles) {
        try { ensureBundles(profileDir, [name]) } catch {}
      }
      // 装完以磁盘上的真实版本为准：CLI 说成功不代表真的换上去了（缓存、别名、私有源都可能让版本没动）
      const after = listInstalled(profileDir).find((item) => item.name === name)
      const installed = after ? String(after.version || '') : ''
      const before = beforeVersion || ''
      // 没指定目标版本时，至少要「版本确实变了」才算核验通过；同版本重装不能算更新
      const headOf = () => {
        try {
          const file = path.join(profileDir, 'node_modules', name, 'package.json')
          const pkg = JSON.parse(fs.readFileSync(file, 'utf8'))
          return String((pkg && (pkg.gitHead || pkg._resolved)) || '')
        } catch { return '' }
      }
      const headAfter = sourceSpec ? headOf() : ''
      const verified = Boolean(installed) && (sourceSpec
        ? (installed !== before || headAfter !== headBefore)
        : to ? installed === to : installed !== before)
      if (!verified) restoreManifest(snapshot)
      const restoredConfig = restorePatchBlock(profileDir, name, patchBlock)
      results.push({ name, ok: true, to, spec, before, installed, changed: installed !== before, verified, releaseAgeOverride: attemptedOverride, configKept: restoredConfig || Boolean(patchBlock) })
    } catch (error) {
      stopTicker()
      const cancelled = isCancelled() || (error && error.name === 'JobCancelled')
      results.push({ name, ok: false, cancelled, to, spec, error: cancelled ? '已取消' : String((error && error.message) || error) })
      if (cancelled) break
    }
  }
  const failed = results.filter((row) => !row.ok)
  const okRows = results.filter((row) => row.ok)
  const unverified = okRows.filter((row) => row.verified === false)
  const doneNote = failed.length
    ? '更新完成：' + okRows.length + ' 个装上、' + failed.length + ' 个失败' + (unverified.length ? '、' + unverified.length + ' 个版本没变' : '')
    : unverified.length
      ? '更新完成：' + okRows.length + ' 个装上，其中 ' + unverified.length + ' 个版本没变（仍在可更新里）'
      : '全部更新完成（' + okRows.length + ' 个，版本都核对过）'
  onProgress({ pct: 100, note: doneNote, step: 'done' })
  appendLog('plugins update ' + results.map((row) => row.name + (row.ok ? '=' + row.to : '!')).join(' '))
  return {
    ok: failed.length === 0,
    total,
    updated: okRows.length,
    verified: okRows.length - unverified.length,
    unverified: unverified.length,
    failed: failed.length,
    results,
    restartRequired: true,
  }
}
