#!/usr/bin/env node
/**
 * 一键上传的沙箱验证：用假 ctx 起插件（临时 DSH_HOME），
 * 打一个轻量包 → 放真 token → /upload/submit → 等任务 → 看 PR / 看凭据有没有被清掉。
 *
 * 用法：GITHUB_TOKEN=ghp_xxx [PACK_NAME=...] ELECTRON_RUN_AS_NODE=1 "<exe>" dev/tools/upload-sandbox.mjs
 * 不给 token 时只跑「没凭据不许提交」那一段。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

let tempHome = null
// 默认永远用临时目录：宿主跑命令时通常已经把 DSH_HOME 指向真实 ~/.dsh，
// 「有 DSH_HOME 就复用」会把这个工具写进使用者的状态目录。要复用得显式 DSH_MODPACK_KEEP_HOME=1。
if (process.env.DSH_MODPACK_KEEP_HOME !== '1') {
  tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-modpack-upload-'))
  process.env.DSH_HOME = tempHome
  process.on('exit', () => {
    try { fs.rmSync(tempHome, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }) } catch {}
  })
}

const { default: plugin } = await import('../../index.js')
const { mountFakeHost } = await import('./fake-host.mjs')

const token = String(process.env.GITHUB_TOKEN || '').trim()
const packName = String(process.env.PACK_NAME || '上传测试包').trim()
const { call } = mountFakeHost(plugin, { jobDelay: 0 })

const waitJob = async (id, timeoutMs = 180000) => {
  const started = Date.now()
  for (;;) {
    const r = await call('/dsh-modpack-kit/api/jobs')
    const job = (r.data.jobs || []).find((item) => item.id === id)
    if (job && job.status !== 'running') return job
    if (job) console.log('  进度', job.pct + '%', job.note || '')
    if (Date.now() - started > timeoutMs) throw new Error('等任务超时')
    await new Promise((resolve) => setTimeout(resolve, 1200))
  }
}

// 1) 没凭据时不许提交
const noToken = await call('/dsh-modpack-kit/api/upload/submit', {
  method: 'POST',
  body: { fileName: 'x-lite.dshpack', base64: 'AAAA', category: '实用功能' },
})
if (noToken.code !== 400) throw new Error('没凭据竟然让提交了：' + JSON.stringify(noToken.data))
console.log('ok 没凭据不许提交')

const status0 = await call('/dsh-modpack-kit/api/upload/status')
if (status0.data.memoryOnly !== true) throw new Error('状态里没报 memoryOnly')
console.log('ok 状态报 memoryOnly，configured =', status0.data.configured)

if (!token) {
  console.log('\n没有 GITHUB_TOKEN，只跑了拒绝路径。')
  process.exit(0)
}

// 2) 放 token（只进内存）
const saved = await call('/dsh-modpack-kit/api/upload/token', { method: 'POST', body: { token } })
if (!saved.data || saved.data.ok !== true) throw new Error('凭据没放进去：' + JSON.stringify(saved.data))
console.log('ok 凭据已放进内存，登录为', saved.data.login)

const tokenFile = path.join(process.env.DSH_HOME, 'dsh-modpack', 'upload-token.json')
if (fs.existsSync(tokenFile)) throw new Error('凭据落盘了：' + tokenFile)
console.log('ok 凭据没有落盘')

// 3) 打一个轻量包（两个市场版插件，装得回来的那种）
const packed = await call('/dsh-modpack-kit/api/pack', {
  method: 'POST',
  body: {
    selection: [
      { name: 'dsh-context', source: 'profile', mode: 'base' },
      { name: 'dsh-ops', source: 'profile', mode: 'base' },
    ],
    options: {
      strategy: 'lite',
      name: packName,
      description: '上传流程的沙箱测试包：把 dsh-context 与 dsh-ops 的版本记在一起，安装时按版本从插件市场取。',
      descriptionEn: 'Sandbox upload test: records versions of dsh-context and dsh-ops; install pulls them from the plugin market.',
      author: 'Vesna-Strivozha-cn',
      confirmLicense: true,
    },
  },
})
if (!packed.data || packed.data.ok !== true) throw new Error('打包失败：' + JSON.stringify(packed.data))
console.log('ok 打出轻量包', packed.data.fileName, packed.data.size, '字节')

const bin = await call('/dsh-modpack-kit/api/download', { method: 'POST', body: { token: packed.data.token } })
const base64 = Buffer.from(bin.raw).toString('base64')

// 4) 提交 → 立即返回任务
const submitted = await call('/dsh-modpack-kit/api/upload/submit', {
  method: 'POST',
  body: {
    fileName: 'upload-sandbox-test-lite.dshpack',
    base64,
    category: '实用功能',
    homepage: 'https://github.com/Vesna-Strivozha-cn/dsh-modpack-kit',
  },
})
if (submitted.code !== 202 || !submitted.data || submitted.data.async !== true) {
  throw new Error('提交没有变成任务：' + submitted.code + ' ' + JSON.stringify(submitted.data))
}
console.log('ok 提交返回 202，任务', submitted.data.job.id, '·', submitted.data.job.label)

const done = await waitJob(submitted.data.job.id)
console.log('结果：', done.status, '·', done.note || '')
if (done.status !== 'done') throw new Error('上传失败：' + (done.error || done.note))
console.log('ok PR', done.data.pr.url, '条目', done.data.entry.id)

// 5) 用后即清
const status1 = await call('/dsh-modpack-kit/api/upload/status')
if (status1.data.configured !== false) throw new Error('任务结束后凭据还在内存里')
if (fs.existsSync(tokenFile)) throw new Error('任务结束后凭据落盘了')
console.log('ok 上传结束，凭据已清、也没落盘')

if (tempHome) console.log('临时 home：', tempHome, '（退出时删除）')
