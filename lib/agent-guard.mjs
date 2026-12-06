/**
 * @file lib/agent-guard.mjs
 * @role 判断「现在能不能安全地替换插件文件」：有 agent 正在跑就别打扰它。
 * @sub 读取宿主 agents 服务、只认 running、把「读不到」当成「没有在跑的」
 * @exports api:runningAgentIds api:guardPayload
 * @uses 无（只依赖宿主传进来的服务对象）
 * @risk 这个模块判错会拦掉合法操作，或者放任更新打断正在跑的 agent；两边的代价都很实在
 * @touch 换宿主的 agents 服务接口、或改「什么状态算在跑」时，要同步 client.js 的确认弹窗与 index.js 的 409 文案
 * @since 0.3.2
 */

// 跟插件市场一致：只把 status === 'running' 算在跑；服务取不到、list() 抛错、
// 返回的不是数组，一律当作「看不出来」——返回 available:false 且不拦人。
// 理由：宁可放行也别因为一次读取失败，把所有更新都堵死。
export function runningAgentIds(service) {
  if (service === undefined || service === null) return { available: false, ids: [] }
  let listed
  try {
    if (typeof service.list !== 'function') return { available: false, ids: [] }
    listed = service.list()
  } catch {
    return { available: false, ids: [] }
  }
  if (!Array.isArray(listed)) return { available: false, ids: [] }
  const ids = []
  for (const agent of listed) {
    if (!agent || typeof agent !== 'object' || agent.status !== 'running') continue
    const id = typeof agent.id === 'string' && agent.id ? agent.id : 'agent'
    if (!ids.includes(id)) ids.push(id)
  }
  return { available: true, ids }
}

// 返回 null 表示放行；返回对象表示要回 409（调用方直接 json(res, 409, payload)）。
export function guardPayload(service, body, what) {
  const guard = runningAgentIds(service)
  if (guard.ids.length === 0) return null
  if (body && body.confirmAgentsRunning === true) return null
  const list = guard.ids.join('、')
  return {
    ok: false,
    agentsBusy: true,
    runningAgents: guard.ids,
    error: '有 agent 正在运行（' + list + '），' + what + '会替换插件文件，可能打断它。等它跑完，或确认后继续。',
    hint: '确认继续就在请求里带 confirmAgentsRunning: true',
  }
}
