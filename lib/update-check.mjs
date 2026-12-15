/**
 * @file lib/update-check.mjs
 * @role 更新检测补全：在市场目录之外直接查 npm registry 的 dist-tags.latest，合并为插件最新版
 * @sub 检查更新、插件管理
 * @exports enrichUpdatesFromRegistry
 * @reads 已装插件视图、npm registry
 * @writes 不改磁盘，只返回补全后的视图与来源统计
 * @risk registry 请求必须短超时、限并发、整体有截止时间；失败只降级为「只用目录结果」，不能把检查更新任务搞失败
 * @touch 改返回字段要同步 index.js startUpdateCheck 的 job.data 与 client.js 更新结果提示
 * @since 0.3.4
 */
import { compareVersions } from './semver.mjs'
import { npmLatestVersion, validatePackageName } from './registry.mjs'

/**
 * 给 listManaged 的视图补上 npm registry 的最新版信息。
 * - 只查直接安装、有版本号、非本地路径/别名 spec 的插件；
 * - 目录已有更高版本时保留目录结果，npm 更高时覆盖 latestVersion 并标记 updateSource='npm'；
 * - 任何单个插件失败都静默跳过，整体到截止时间就返回已查到的部分。
 * @param {object} view listManaged 返回值
 * @param {object} config
 * @param {{lookup?:Function, concurrency?:number, perPluginTimeoutMs?:number, deadlineMs?:number}} [options]
 */
export async function enrichUpdatesFromRegistry(view, config, options = {}) {
  const started = Date.now()
  const lookup = typeof options.lookup === 'function' ? options.lookup : npmLatestVersion
  const concurrency = Math.max(1, Math.min(12, Number(options.concurrency) || 6))
  const perTimeout = Number.isFinite(options.perPluginTimeoutMs) && options.perPluginTimeoutMs > 0
    ? options.perPluginTimeoutMs : 3500
  const deadlineMs = Number.isFinite(options.deadlineMs) && options.deadlineMs > 0 ? options.deadlineMs : 12000
  const items = Array.isArray(view && view.items) ? view.items : []
  const candidates = items.filter((item) => {
    if (!item || !item.name || item.isDirect === false || item.installSpec) return false
    if (!item.version) return false
    try { validatePackageName(item.name); return true } catch { return false }
  })
  const stats = { ok: true, checked: 0, updated: 0, failed: 0, skipped: 0, timedOut: false, ms: 0, errors: [] }
  let cursor = 0
  const worker = async () => {
    while (cursor < candidates.length) {
      if (Date.now() - started > deadlineMs) { stats.timedOut = true; return }
      const item = candidates[cursor++]
      if (item.cancelled) { stats.skipped++; continue }
      let result = null
      try {
        result = await Promise.race([
          lookup(item.name, config, { timeoutMs: perTimeout }),
          new Promise((resolve) => setTimeout(() => resolve({ __timeout: true }), perTimeout + 200)),
        ])
      } catch (error) {
        result = { __error: String((error && error.message) || error) }
      }
      if (!result || result.__timeout || result.__error) {
        stats.failed++
        if (stats.errors.length < 4) stats.errors.push(item.name + ': ' + String((result && (result.__error || 'timeout'))))
        continue
      }
      stats.checked++
      const latest = typeof result.version === 'string' ? result.version.trim() : ''
      if (!latest || compareVersions(latest, item.version) <= 0) {
        // registry 没有更高版本：如果目录也没标可更新，顺手把「已是最新」的来源记下来
        if (!item.updateSource) item.updateSource = 'market'
        continue
      }
      const currentLatest = item.latestVersion || ''
      if (!currentLatest || compareVersions(latest, currentLatest) > 0) {
        item.latestVersion = latest
        item.hasUpdate = true
        item.updateSource = 'npm'
        if (result.publishedAt) item.latestPublishedAt = result.publishedAt
        stats.updated++
      } else if (item.hasUpdate && !item.updateSource) {
        item.updateSource = 'market'
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, candidates.length)) }, () => worker()))
  stats.ms = Date.now() - started
  // 重新计算可更新计数（listManaged 里原来的计数只按市场目录算）
  const counts = view && typeof view.counts === 'object' ? view.counts : null
  if (counts) {
    const directItems = items.filter((item) => item.isDirect !== false && !item.installSpec)
    counts.updatable = directItems.filter((item) => item.hasUpdate).length
  }
  return { stats, candidates: candidates.length }
}
