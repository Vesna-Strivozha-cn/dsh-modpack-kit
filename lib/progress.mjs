/**
 * @file lib/progress.mjs
 * @role 长任务进度：渐近爬升（永不停死）+ 整体截止时间（永不无限等）
 * @sub 进度
 * @exports creepFraction / startCreep / withDeadline
 * @api creepFraction / startCreep / withDeadline
 * @risk 纯展示与计时辅助，不改变真实结果；超时后用缓存还是报错由调用方决定
 * @touch 改曲线或默认参数要同步 index.js 里检查更新/打包的用法与 test/run.mjs 的「进度工具」用例
 * @since 0.3.3
 *
 * 为什么需要它：
 *  - 网络或子进程没有分母时，线性加百分比会直接撞上限（以前是 Math.min(88, …)），
 *    看起来就是「卡在 88%」；渐近曲线（1 - e^(-t/τ)）越接近上限涨得越慢，
 *    但永远在动，且不会自己到 100。
 *  - 单次请求都有超时，但「多源并行 + 各自重试」叠起来仍可能几十秒甚至更久；
 *    整体再来一道截止时间，超时就走缓存/失败，界面不会无限等。
 */

/**
 * 渐近进度：t=0 时等于 from，t→∞ 时趋近 to 但永远不越过。
 * @param {number} elapsedMs 已经过的毫秒
 * @param {{from?:number, to?:number, tauMs?:number}} [opts]
 * @returns {number} 0~100 之间的百分比
 */
export function creepFraction(elapsedMs, opts = {}) {
  const from = Number.isFinite(opts.from) ? opts.from : 10
  const to = Number.isFinite(opts.to) ? opts.to : 85
  const tau = Number.isFinite(opts.tauMs) && opts.tauMs > 0 ? opts.tauMs : 20000
  const t = Math.max(0, Number(elapsedMs) || 0)
  const frac = 1 - Math.exp(-t / tau)
  // 留一位小数，进度条才有「在动」的观感；同时保证严格小于 to
  const value = from + (to - from) * frac
  return Math.min(to - 0.1, Math.round(value * 10) / 10)
}

/**
 * 给任务挂一个爬升器：定时把 job.pct 往 to 推，并按秒写「已等 N 秒」。
 * @param {{job:object, from?:number, to?:number, intervalMs?:number, tauMs?:number,
 *          note?:(seconds:number)=>string, shouldStop?:()=>boolean}} opts
 * @returns {() => void} 停止函数（务必在 finally 里调用）
 */
export function startCreep(opts) {
  const job = opts && opts.job
  if (!job) return () => {}
  const from = Number.isFinite(opts.from) ? opts.from : 10
  const to = Number.isFinite(opts.to) ? opts.to : 85
  const intervalMs = Number.isFinite(opts.intervalMs) && opts.intervalMs > 0 ? opts.intervalMs : 900
  const tauMs = Number.isFinite(opts.tauMs) && opts.tauMs > 0 ? opts.tauMs : 20000
  const shouldStop = typeof opts.shouldStop === 'function' ? opts.shouldStop : () => job.status !== 'running'
  const startedAt = Date.now()
  let timer = null
  const tick = () => {
    if (shouldStop()) {
      if (timer) clearInterval(timer)
      return
    }
    const elapsed = Date.now() - startedAt
    const pct = creepFraction(elapsed, { from, to, tauMs })
    // 只往上走：别把调用方自己设过的更高进度拉回来
    if (Number(job.pct || 0) < pct) job.pct = pct
    if (typeof opts.note === 'function') {
      const seconds = Math.round(elapsed / 1000)
      const text = opts.note(seconds)
      if (text) job.note = text
    }
  }
  timer = setInterval(tick, intervalMs)
  if (timer.unref) timer.unref()
  return () => {
    if (timer) clearInterval(timer)
  }
}

/**
 * 整体截止时间：超过 ms 就返回 { timedOut: true }，不等底层 promise 结束。
 * 底层 promise 仍会自己跑完（它有各自的请求超时），这里只是不让调用方被它拖住。
 * @template T
 * @param {Promise<T>|(() => Promise<T>)} task
 * @param {number} ms
 * @param {{onTimeout?:() => T}} [opts]
 * @returns {Promise<{timedOut:boolean, value?:T}>}
 */
export async function withDeadline(task, ms, opts = {}) {
  const run = typeof task === 'function' ? task() : task
  const budget = Number.isFinite(ms) && ms > 0 ? ms : 45000
  let timer = null
  const timeout = new Promise((resolve) => {
    // 不能 unref：调用方往往只 await 这个 promise，队列里没有别的活，
    // unref 过的定时器就永远不会被触发，结果是一直挂着（跑到最后报 unsettled top-level await）。
    timer = setTimeout(() => resolve({ __timeout: true }), budget)
  })
  try {
    const settled = await Promise.race([
      Promise.resolve(run).then((value) => ({ value }), (error) => ({ error })),
      timeout,
    ])
    if (settled && settled.__timeout) {
      const value = typeof opts.onTimeout === 'function' ? opts.onTimeout() : undefined
      return { timedOut: true, value }
    }
    if (settled && settled.error) throw settled.error
    return { timedOut: false, value: settled ? settled.value : undefined }
  } finally {
    if (timer) clearTimeout(timer)
  }
}
