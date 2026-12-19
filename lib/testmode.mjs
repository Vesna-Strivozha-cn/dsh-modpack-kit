/**
 * @file lib/testmode.mjs
 * @role 测试模式：让所有会「真的下载 / 真的安装 / 真的改本机」的操作只走流程
 * @sub 测试模式开关判定、假任务步骤表、任务投放到悬浮窗（只模拟，不落盘）
 * @exports api:testModeOn、api:testNote、api:playTestJob、api:testPayload、api:testStepsFor
 * @uses lib/store.mjs 的 config.testMode
 * @risk 忘了在这里短路，就会在「测试模式」下真的装东西：所有写本机 / 联网的入口都必须先问 testModeOn
 * @touch 新增一条会写本机或联网的路由时，在 index.js 里同步加一个 testModeOn(config) 分支；改步骤名时同步 client.js 的 JOB_KIND_LABEL
 * @since 0.3.0
 */

/** 测试模式下所有提示的统一前缀——界面上要能一眼看出「这些都没真发生」。 */
export const TEST_PREFIX = '测试模式'

/** 测试模式开关：只有明确 true 才算开，缺省与「写坏了」都当关闭。 */
export function testModeOn(config) {
  return Boolean(config && config.testMode === true)
}

/** 一句统一的说明，任务完成时挂在 job.note 上。 */
export function testNote(action) {
  return TEST_PREFIX + '：只跑了流程，没有真的' + (action || '操作')
}

/** 把假步骤推进到界面上时用的间隔（毫秒）：测试里可以调小，真机默认 90ms 看着像在干活。 */
function stepDelay() {
  const raw = Number(process.env.DSH_MODPACK_TEST_STEP_MS)
  if (Number.isFinite(raw) && raw >= 0) return raw
  return 90
}

/**
 * 各操作的假步骤表。key 与 index.js 的任务 kind 对齐。
 * 步骤名要写清「这一步真做会干什么」，不然测试模式看不出流程缺哪步。
 */
export const TEST_STEPS = {
  pack: [
    '读插件清单与本机配置',
    '扫描风险与敏感信息（假扫）',
    '按策略算要带哪些插件本体（假算）',
    '生成 .dshpack（没写文件）',
  ],
  download: ['从社区目录取条目（假取）', '取包体（假取）', '写进 packs 目录（没写）'],
  install: [
    '读包、校验 sha256 与清单（假校验）',
    '核对依赖与引擎（假核对）',
    '生成安装计划（假计划）',
    '装依赖（没装）',
    '回填配置与分组（没写）',
  ],
  update: ['查市场最新版本（假查）', '按版本装（没装）', '恢复启用状态（没动）'],
  reinstall: ['读当前启用状态（假读）', '处理本机配置（没动）', '卸载（没卸）', '安装（没装）', '恢复启用状态（没动）'],
  remove: ['读插件信息（假读）', '卸载并移除文件（没卸）', '清理配置与依赖登记（没清）'],
  upload: ['读包与清单（假读）', '算 sha256（真算，只读）', '拼条目（没写）', '开 PR（没开）'],
}

/** 某个操作在测试模式下的步骤表；没有登记就退一条通用步骤。 */
export function testStepsFor(kind) {
  const steps = TEST_STEPS[kind]
  return Array.isArray(steps) && steps.length ? steps.slice() : ['走一遍流程（没有真的做）']
}

/**
 * 在一个已建好的 job 上「演」一遍：步骤逐个标成 running → done，pct 跟着走，
 * 最后 done + note。不会碰任何真实资源（文件、网络、本机 profile）。
 * @param {{steps?: Array<object|string>, status?: string, pct?: number, note?: string, data?: object, finishedAt?: string}} job 任务对象（index.js 的 createJob 产物）
 * @param {string[]} steps 步骤名
 * @param {{action?: string, data?: object, cancelled?: () => boolean}} options
 */
export async function playTestJob(job, steps, options = {}) {
  const list = Array.isArray(steps) && steps.length ? steps : testStepsFor('generic')
  const delay = stepDelay()
  job.status = 'running'
  job.pct = 0
  job.note = TEST_PREFIX + '：开始走流程'
  job.steps = list.map((name) => ({ name, state: 'pending' }))
  for (let index = 0; index < job.steps.length; index += 1) {
    const step = job.steps[index]
    if (options.cancelled && options.cancelled()) {
      step.state = 'failed'
      job.status = 'cancelled'
      job.note = TEST_PREFIX + '：已取消（什么都没做）'
      job.finishedAt = new Date().toISOString()
      return { cancelled: true }
    }
    step.state = 'running'
    job.pct = Math.round((index / job.steps.length) * 90)
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay))
    step.state = 'done'
    job.pct = Math.round(((index + 1) / job.steps.length) * 100)
  }
  job.status = 'done'
  job.pct = 100
  job.note = testNote(options.action)
  job.data = { test: true, ...(options.data || {}) }
  job.finishedAt = new Date().toISOString()
  return { cancelled: false, data: job.data }
}

/** 同步接口（不打任务队列的）在测试模式下统一回这个形状。 */
export function testPayload(action, extra = {}) {
  return { ok: true, test: true, note: testNote(action), ...extra }
}
