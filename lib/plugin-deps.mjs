/**
 * @file lib/plugin-deps.mjs
 * @role 缺失前置依赖的明细检查与一键补齐：区分「本机未安装」与「已安装但版本不够高」
 * @sub 插件管理 → 健康警告 → 查看详情 / 一键补齐
 * @exports inspectPeerNeeds / choosePeerVersion / resolvePeerTargets / fixPeerDependencies
 * @reads 已装插件 package.json、插件自己的 node_modules、npm registry 元数据
 * @writes 通过官方 CLI `dsh plugin add <peer>@<version>` 安装/升级前置包；不改动父插件配置
 * @risk 宿主自带的 peer（react/react-dom/@deepseek-ai/* 等）不提示也不安装；可选 peer 缺失只标注
 * @touch 改状态判断要同步 lib/plugin-health.mjs 与 client.js 的「查看详情」弹窗
 * @since 0.3.4
 */
import { listInstalled, runDshPlugin } from './profile.mjs'
import { analyzePeerDependencies } from './plugin-health.mjs'
import { npmMetadata } from './registry.mjs'
import { satisfies, compareVersions, parseVersion } from './semver.mjs'

function titleOf(item) {
  const pkg = (item && item.pkg) || {}
  return typeof pkg.title === 'string' ? pkg.title : ''
}

/**
 * 列出本机插件声明的、不属于宿主自带的 peer 依赖里没满足的项。
 * @returns {{plugins:Array, totals:object, notes:object}}
 */
export function inspectPeerNeeds(profileDir, options = {}) {
  const installed = listInstalled(profileDir)
  const only = Array.isArray(options.plugins) && options.plugins.length
    ? new Set(options.plugins.map((name) => String(name || '').trim()).filter(Boolean))
    : null
  const titleMap = options.titles instanceof Map ? options.titles : new Map(Object.entries(options.titles || {}))
  const plugins = []
  let missing = 0
  let versionMismatch = 0
  for (const item of installed) {
    if (item.isDirect === false) continue
    if (only && !only.has(item.name)) continue
    const peers = analyzePeerDependencies(item, { installed })
    const problems = peers
      .filter((row) => row.status === 'missing' || row.status === 'version-mismatch')
      .map((row) => ({
        peer: row.peer,
        range: row.range,
        optional: row.optional,
        status: row.status,
        installedVersion: row.installedVersion || '',
      }))
    if (problems.length === 0) continue
    missing += problems.filter((row) => row.status === 'missing').length
    versionMismatch += problems.filter((row) => row.status === 'version-mismatch').length
    plugins.push({
      name: item.name,
      title: titleMap.get(item.name) || titleOf(item) || item.name,
      version: item.version || '',
      problems,
      optionalMissing: peers
        .filter((row) => row.status === 'optional-missing')
        .map((row) => ({ peer: row.peer, range: row.range })),
      satisfiedCount: peers.filter((row) => row.status === 'satisfied').length,
      hostProvidedCount: peers.filter((row) => row.status === 'host-provided').length,
    })
  }
  plugins.sort((a, b) => String(a.name).localeCompare(String(b.name)))
  return {
    plugins,
    totals: { plugins: plugins.length, missing, versionMismatch },
    notes: {
      missing: '本机未安装：一键补齐会按所需版本范围安装对应包。',
      versionMismatch: '本机已安装但版本不够高（仅版本不满足，不是没装）：一键补齐会换成满足范围的版本。',
      optional: '可选前置未安装不影响运行，不列入缺失。',
      hostProvided: '宿主自带的依赖（如 react / react-dom / @deepseek-ai/*）不计入缺失。',
    },
  }
}

/** 按一组版本范围挑最高稳定版；范围看不懂（satisfies 返回 null）时不当作过滤条件。 */
export function choosePeerVersion(meta, ranges = []) {
  const doc = meta && meta.meta ? meta.meta : (meta || {})
  const versions = Object.keys((doc && doc.versions) || {})
  if (versions.length === 0) throw new Error('该包没有任何可用版本')
  const wanted = (Array.isArray(ranges) ? ranges : [ranges]).map((range) => String(range || '*').trim() || '*')
  const matches = versions.filter((version) => wanted.every((range) => satisfies(version, range) !== false))
  if (matches.length === 0) {
    throw new Error('没有版本能同时满足这些范围：' + wanted.join('、'))
  }
  const stable = matches.filter((version) => !parseVersion(version)?.pre)
  const pool = stable.length ? stable : matches
  return pool.slice().sort((a, b) => (compareVersions(b, a) ?? 0))[0]
}

/**
 * 把勾选的 {plugin, peer} 解析成要执行的安装目标：
 * 同一个 peer 被多个插件勾选时合并范围，挑满足交集最高稳定版；交集为空则报错。
 */
export async function resolvePeerTargets(profileDir, config, selections = [], options = {}) {
  const installed = listInstalled(profileDir)
  const byName = new Map(installed.map((item) => [item.name, item]))
  const wanted = new Map()
  const errors = []
  for (const raw of Array.isArray(selections) ? selections : []) {
    const plugin = String((raw && raw.plugin) || '').trim()
    const peer = String((raw && raw.peer) || '').trim()
    if (!plugin || !peer) continue
    const item = byName.get(plugin)
    if (!item) { errors.push({ plugin, peer, error: '本机没有这个插件：' + plugin }); continue }
    const row = analyzePeerDependencies(item, { installed }).find((entry) => entry.peer === peer)
    if (!row) { errors.push({ plugin, peer, error: plugin + ' 没有声明前置依赖 ' + peer }); continue }
    if (row.status === 'host-provided') { errors.push({ plugin, peer, error: peer + ' 由宿主自带，无需安装' }); continue }
    if (row.status === 'satisfied') { errors.push({ plugin, peer, error: peer + ' 已满足 ' + row.range }); continue }
    if (row.status === 'optional-missing' && !(raw && raw.includeOptional === true)) {
      errors.push({ plugin, peer, error: peer + ' 是可选前置，不补也不影响运行' })
      continue
    }
    const bucket = wanted.get(peer) || { peer, ranges: [], plugins: [] }
    if (!bucket.ranges.includes(row.range)) bucket.ranges.push(row.range)
    if (!bucket.plugins.includes(plugin)) bucket.plugins.push(plugin)
    bucket.currentVersion = row.installedVersion || ''
    wanted.set(peer, bucket)
  }
  const getMetadata = typeof options.getMetadata === 'function'
    ? options.getMetadata
    : (peer) => npmMetadata(peer, config, { timeoutMs: Number(options.timeoutMs) || 25000 })
  const targets = []
  for (const bucket of wanted.values()) {
    try {
      const meta = await getMetadata(bucket.peer)
      const version = choosePeerVersion(meta, bucket.ranges)
      const registry = meta && meta.registry ? String(meta.registry) : ''
      targets.push({
        peer: bucket.peer,
        version,
        spec: bucket.peer + '@' + version,
        ranges: bucket.ranges,
        plugins: bucket.plugins,
        currentVersion: bucket.currentVersion || '',
        action: bucket.currentVersion ? 'upgrade' : 'install',
        registry,
      })
    } catch (error) {
      errors.push({ peer: bucket.peer, plugins: bucket.plugins, error: String((error && error.message) || error) })
    }
  }
  return { targets, errors, ok: errors.length === 0 && targets.length > 0 }
}

/**
 * 逐个执行补齐并核对磁盘版本。调用方负责展示结果与提醒「重启 DSH 后生效」。
 */
export async function fixPeerDependencies(params = {}) {
  const { profileDir, profile, config, selections = [], onProgress } = params
  const runner = typeof params.runner === 'function' ? params.runner : runDshPlugin
  const resolved = await resolvePeerTargets(profileDir, config, selections, { getMetadata: params.getMetadata, timeoutMs: params.timeoutMs })
  const results = []
  for (const target of resolved.targets) {
    if (typeof onProgress === 'function') {
      try { onProgress('正在' + (target.action === 'upgrade' ? '升级' : '安装') + ' ' + target.peer + '@' + target.version) } catch {}
    }
    try {
      const response = await runner(profile, ['add', target.spec], { profileDir, timeoutMs: 300000 })
      const code = response && typeof response.code === 'number' ? response.code : 1
      const installed = listInstalled(profileDir).find((item) => item.name === target.peer)
      const installedVersion = installed ? String(installed.version || '') : ''
      const verified = Boolean(installedVersion) && target.ranges.every((range) => satisfies(installedVersion, range) !== false)
      results.push({
        peer: target.peer,
        version: target.version,
        spec: target.spec,
        plugins: target.plugins,
        ranges: target.ranges,
        action: target.action,
        ok: code === 0 && verified,
        code,
        installedVersion,
        verified,
        output: String((response && response.output) || '').slice(-600),
        error: code === 0 ? (verified ? '' : '命令回报成功，但磁盘版本仍是 ' + (installedVersion || '未安装') + '，不满足 ' + target.ranges.join('、')) : '安装命令失败（exit ' + code + '）',
      })
    } catch (error) {
      results.push({
        peer: target.peer,
        version: target.version,
        spec: target.spec,
        plugins: target.plugins,
        ranges: target.ranges,
        action: target.action,
        ok: false,
        code: -1,
        installedVersion: '',
        verified: false,
        error: String((error && error.message) || error),
      })
    }
  }
  const failed = results.filter((row) => !row.ok)
  const okCount = results.length - failed.length
  return {
    ok: failed.length === 0 && resolved.errors.length === 0 && results.length > 0,
    targets: resolved.targets,
    errors: resolved.errors,
    results,
    restartRequired: results.some((row) => row.ok),
    summary: results.length === 0
      ? '没有可补齐的依赖'
      : failed.length
        ? '补齐完成：' + okCount + ' 个成功、' + failed.length + ' 个失败' + (resolved.errors.length ? '，另有 ' + resolved.errors.length + ' 项无法解析' : '')
        : '已补齐 ' + okCount + ' 个前置依赖' + (resolved.errors.length ? '（另有 ' + resolved.errors.length + ' 项跳过）' : ''),
  }
}
