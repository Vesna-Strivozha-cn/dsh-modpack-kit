import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-peek-'))
process.env.DSH_HOME = home
process.on('exit', () => { try { fs.rmSync(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }) } catch {} })

const { default: plugin } = await import('../../index.js')
const { mountFakeHost } = await import('./fake-host.mjs')
const { call } = mountFakeHost(plugin, { jobDelay: 0 })

const sync = await call('/dsh-modpack-kit/api/market/sync', { method: 'POST', body: { force: true } })
console.log('sync', JSON.stringify({ ok: sync.data.ok, count: sync.data.count, source: sync.data.source }).slice(0, 200))

const index = await call('/dsh-modpack-kit/api/market')
const items = (index.data.items || [])
console.log('packs', items.map((p) => p.id + '/' + p.category).join(', '))

for (const item of items) {
  const peek = await call('/dsh-modpack-kit/api/market/peek', { method: 'POST', body: { id: item.id } })
  const d = peek.data || {}
  if (!d.ok) { console.log('peek', item.id, 'FAILED', d.error); continue }
  console.log('peek', item.id, JSON.stringify(d.summary))
  console.log('plugins', (d.plugins || []).map((p) => p.name + (p.installed ? '·已装' : '·缺') + (p.hasConfig ? '·配置' + p.configKeys : '')).join(' | '))
}
