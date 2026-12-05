/**
 * @file dev/tools/gates.cjs
 * @role 一条命令跑完全部门禁：单测、宿主烟测、lint、同步、路由核对、市场文案、源码标注
 * @sub 一次性跑完、失败即停、只打一行结论（详细日志才在失败时展开）
 * @uses dev/tools/sync.cjs、dev/tools/verify.cjs、dev/tools/lint.mjs、dev/tools/market-text.mjs、dev/tools/annotations.mjs
 * @reads test/run.mjs、test/host-smoke.mjs
 * @risk 改了执行顺序会让后面的检查在脏状态上跑；`sync` 会写 profile 副本，放最后才安全
 * @touch 新增检查项时记得同时在 HANDOFF/README 的「开发」段补一行
 * @since 0.3.0
 */
const { spawnSync } = require('node:child_process')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..', '..')
const ELECTRON = process.env.DSH_ELECTRON || path.resolve(process.execPath)
const fast = process.argv.includes('--fast')

/** 每条门禁：标题、脚本、参数、额外环境、超时秒 */
const GATES = [
  { name: 'run', title: '单测', script: 'test/run.mjs', timeout: 300 },
  { name: 'smoke', title: '宿主烟测', script: 'test/host-smoke.mjs', env: { DSH_MODPACK_OFFLINE: '1' }, timeout: 300 },
  { name: 'lint', title: 'lint', script: 'dev/tools/lint.mjs', timeout: 180 },
  { name: 'text', title: '市场文案', script: 'dev/tools/market-text.mjs', args: ['--check'], timeout: 120 },
  { name: 'annot', title: '源码标注', script: 'dev/tools/annotations.mjs', args: ['--check'], timeout: 120 },
  { name: 'sync', title: '同步 profile', script: 'dev/tools/sync.cjs', timeout: 180 },
  { name: 'verify', title: '路由核对', script: 'dev/tools/verify.cjs', timeout: 180 },
]

if (!fast) GATES.push({ name: 'e2e', title: '端到端', script: 'dev/tools/e2e-suite.mjs', timeout: 600 })

let failed = 0
for (const gate of GATES) {
  const started = Date.now()
  const result = spawnSync(ELECTRON, [gate.script, ...(gate.args || [])], {
    cwd: ROOT,
    env: { ...process.env, ...(gate.env || {}) },
    encoding: 'utf8',
    timeout: gate.timeout * 1000,
    windowsHide: true,
  })
  const cost = ((Date.now() - started) / 1000).toFixed(1)
  const out = String(result.stdout || '') + String(result.stderr || '')
  const ok = result.status === 0
  // 只留结论行：单测的「N/N 通过」、烟测的「全部通过」、其余取最后一行非空
  const lines = out.split(/\r?\n/).filter((line) => line.trim())
  const verdict = lines.reverse().find((line) => /通过|一致|干净|none|ok/i.test(line)) || lines[0] || ''
  if (ok) {
    console.log('ok   ' + gate.title.padEnd(6, ' ') + ' ' + verdict.trim().slice(0, 60) + '  (' + cost + 's)')
    continue
  }
  failed += 1
  console.log('FAIL ' + gate.title.padEnd(6, ' ') + ' ' + (result.error ? result.error.message : 'exit ' + result.status) + '  (' + cost + 's)')
  console.log(out.split(/\r?\n/).slice(-25).map((line) => '     ' + line).join('\n'))
  break
}

if (failed) {
  console.log('\n门禁没过：先修上面这一处，别继续往下走。')
  process.exit(1)
}
console.log('\n门禁全过（' + GATES.length + ' 项）。')
