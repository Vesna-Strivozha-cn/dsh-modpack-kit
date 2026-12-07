/**
 * 上传途径的「演练」自测：不联网、不真上传、不需要 GitHub token。
 * 走真实路由：/upload/preview 读包 → /upload/submit { dryRun:true } 跑完整检查并拼条目。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-modpack-dryrun-'))
process.env.DSH_HOME = home
process.on('exit', () => { try { fs.rmSync(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }) } catch {} })

const { default: plugin } = await import('../../index.js')
const { mountFakeHost } = await import('./fake-host.mjs')
const { call } = mountFakeHost(plugin)

// 测试包路径：优���环境变量 PACK_PATH，其次找几个常见位置；
// 都没有就明确说「跳过」而不是抛 stack（这个脚本不联网，跳过不会掩盖真实问题）。
const candidates = [
  String(process.env.PACK_PATH || '').trim(),
  'D:/桌面/danika/dsh-dev/整合包/test/fixtures/sample-lite.dshpack',
  path.join(os.homedir(), '.dsh', 'dsh-modpack', 'packs', 'sample-lite.dshpack'),
].filter(Boolean)
const packPath = candidates.find((item) => { try { return fs.statSync(item).isFile() } catch { return false } })
if (!packPath) {
  console.log('SKIP 没有测试包：设置 PACK_PATH=<某个轻量包.dshpack> 再跑（或用「社区资源 → 预览」导出一个）')
  process.exit(0)
}
const bytes = fs.readFileSync(packPath)
console.log('包', path.basename(packPath), bytes.length, '字节')

const preview = await call('/dsh-modpack-kit/api/upload/preview', { method: 'POST', body: { file: packPath } })
console.log('preview', preview.code, preview.data.ok, preview.data.fields && preview.data.fields.name, '插件', preview.data.plugins && preview.data.plugins.length)
if (preview.code !== 200 || !preview.data.ok) throw new Error('preview 失败：' + JSON.stringify(preview.data))

const submit = await call('/dsh-modpack-kit/api/upload/submit', {
  method: 'POST',
  body: {
    file: packPath,
    fileName: path.basename(packPath),
    category: '水槽',
    edits: { description: '演练写的一次说明' },
    dryRun: true,
  },
})
console.log('submit', submit.code, submit.data.ok, 'async', submit.data.async, 'entryId', submit.data.entryId)
if (submit.code !== 202) throw new Error('演练应返回 202：' + JSON.stringify(submit.data))

const jobId = submit.data.job.id
let job = null
for (let i = 0; i < 80; i++) {
  const list = await call('/dsh-modpack-kit/api/jobs')
  job = (list.data.jobs || []).find((item) => item.id === jobId)
  if (job && job.status !== 'running') break
  await new Promise((r) => setTimeout(r, 100))
}
console.log('job', job && job.status, job && job.pct, job && job.note)
if (!job || job.status !== 'done') throw new Error('演练任务没完成：' + JSON.stringify(job))
if (!job.data || job.data.dryRun !== true) throw new Error('缺 dryRun 标记')

const entry = job.data.entry || {}
console.log('entry', JSON.stringify(entry))
for (const key of ['id', 'category', 'customization', 'file', 'sha256', 'size']) {
  if (!entry[key]) throw new Error('条目缺字段：' + key)
}
if (entry.customization !== 'none') throw new Error('轻量包 customization 应为 none')
if (entry.file.includes('/')) throw new Error('file 只该是裸文件名')
if (!/^[0-9a-f]{64}$/u.test(entry.sha256)) throw new Error('sha256 形状不对')
if (entry.category !== '水槽') throw new Error('类型没按选择走')

const tokenFile = path.join(home, 'dsh-modpack', 'upload-token.json')
if (fs.existsSync(tokenFile)) throw new Error('不该有 token 文件')
const packsDir = path.join(home, 'dsh-modpack', 'packs')
const leaked = fs.existsSync(packsDir) ? fs.readdirSync(packsDir).filter((f) => f.endsWith('.dshpack')) : []
if (leaked.length > 0) throw new Error('演练不该往 packs 里写包：' + leaked.join(','))
console.log('凭据未落盘 ✔  packs 未写文件 ✔  steps', (job.data.steps || []).length)
console.log('全部通过：演练不联网、不需要凭据、不真上传')
