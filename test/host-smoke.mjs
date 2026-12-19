/**
 * Host 半边烟测：不启动 DSH，用假的 ctx 把 index.js 的路由跑一遍。
 * 只读 + dryRun，安装一律 dryRun:true，不碰 profile 之外的东西。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'


// 烟测会真的打几个包、写 history.json 和 modpack.log。
// 这些是「使用者自己的记录」，测试不能往里灌：
// 状态目录（settings/history/packs/log）指到临时目录，profile 仍读真实的那份——
// 只有这样做，/status 里的「本机已装插件」才不是空的，测试才有意义。
// 以前是「环境里没有 DSH_HOME 才开临时目录」，而宿主跑命令时通常已经把 DSH_HOME
// 指向真实的 ~/.dsh，于是设置被写脏过（showModpackMarket 被改成 false）。
// 想反过来用真实状态目录排查，给 DSH_MODPACK_KEEP_HOME=1。
let tempHome = null
if (process.env.DSH_MODPACK_KEEP_HOME !== '1') {
  tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-modpack-smoke-'))
  process.env.DSH_MODPACK_STATE_DIR = tempHome
  process.on('exit', () => {
    try {
      fs.rmSync(tempHome, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
    } catch {}
  })
}

// 注意：必须在上面把状态目录设好之后再 import 插件——静态 import 会被提升到模块体之前执行，
// 那样插件会把使用者真实的 settings.json 读进缓存（曾经因此让「默认开启」这条断言在真实配置关掉时红掉）。
const { default: plugin } = await import('../index.js')
const { mountFakeHost } = await import('../dev/tools/fake-host.mjs')

// 假 ctx 里打包是同步 CPU 活，会在微任务里一口气跑完；延后 1200ms 开跑，
// 才有窗口验证「跑着的任务不能被删 / 不能被清空」。
const { call, callRaw } = mountFakeHost(plugin, { jobDelay: 1200 })

// 找一个「打包会明显花时间」的插件：默认按本机版打，小插件几十毫秒就完了，
// 测「跑着的任务不能删 / 清空不能带走」时需要任务确实还在跑。
const heavyPluginName = async () => {
  const st = await call('/dsh-modpack-kit/api/status')
  const names = (st.data.installed || []).map((p) => p.name)
  return ['dsh-dafeiyu-life', 'dsh-plugin-wallpaper-engine', 'dsh-whale-widget', 'dsh-modpack-kit'].find((n) => names.includes(n)) || names[0]
}

const report = []
const step = async (name, fn) => {
  try { await fn(); report.push('ok   ' + name) } catch (e) { report.push('FAIL ' + name + ' :: ' + ((e && e.message) || e)); process.exitCode = 1 }
}

await step('status 返回已装插件与配置', async () => {
  const r = await call('/dsh-modpack-kit/api/status')
  assert.equal(r.code, 200)
  assert.equal(r.data.ok, true)
  assert.ok(r.data.installed.length > 5, '已装插件太少')
  assert.ok(r.data.paths.home)
  assert.equal(typeof r.data.config.scanBeforePack, 'boolean')
  assert.ok(r.data.market && typeof r.data.market.installed === 'boolean', 'status 应报插件市场是否在场')
  assert.ok(Array.isArray(r.data.installed) && r.data.installedTotal >= r.data.installed.length, 'installed 应是过滤后的插件列表')
  assert.ok(r.data.installed.every((p) => typeof p.category === 'string' && p.category), '每个已装插件都带分类')
  assert.ok(r.data.installed.every((p) => typeof p.description === 'string'), '每个已装插件都带描述')
  assert.ok(Array.isArray(r.data.groups), 'status.groups 应该是数组')
  assert.ok(Array.isArray(r.data.ungrouped), 'status.ungrouped 应该是数组')
  assert.ok(r.data.groupSource === 'market' || r.data.groupSource === 'none', 'groupSource 只有两种')
  assert.ok(r.data.groups.every((g) => typeof g.name === 'string' && Array.isArray(g.members)), '分组带名字与成员')
})

await step('settings 读回默认值', async () => {
  const r = await call('/dsh-modpack-kit/api/settings')
  assert.equal(r.data.ok, true)
  assert.ok(r.data.config && r.data.config.maxPackBytes > 0)
})

await step('settings 拒绝非白名单键', async () => {
  const r = await call('/dsh-modpack-kit/api/settings', { method: 'POST', body: { patch: { evil: 1 } } })
  assert.equal(r.data.ok, true)
  assert.equal(r.data.config.evil, undefined)
})

await step('pack 用本机插件打轻量包并给出扫描与兼容', async () => {
  const r = await call('/dsh-modpack-kit/api/pack', {
    method: 'POST',
    body: {
      selection: [{ name: 'dsh-bili-account-bridge', source: 'profile' }],
      options: { includePayload: false, name: '烟测包', confirmLicense: true },
    },
  })
  assert.equal(r.code, 200)
  assert.equal(r.data.ok, true, r.data.error)
  assert.equal(r.data.manifest.format, 'lite')
  assert.equal(r.data.manifest.plugins[0].name, 'dsh-bili-account-bridge')
  assert.ok(r.data.token)
  assert.equal(typeof r.data.scan.counts.high, 'number')
  assert.ok(Array.isArray(r.data.compat.findings))
  globalThis.__token = r.data.token
})

await step('inspect 读回同一个包', async () => {
  const r = await call('/dsh-modpack-kit/api/inspect', { method: 'POST', body: { token: globalThis.__token } })
  assert.equal(r.data.ok, true, r.data.error)
  assert.equal(r.data.integrity.ok, true)
  assert.equal(r.data.manifest.format, 'lite')
  assert.ok(r.data.readme.includes('dsh-bili-account-bridge'))
})

await step('download 吐二进制', async () => {
  const r = await call('/dsh-modpack-kit/api/download', { method: 'POST', body: { token: globalThis.__token } })
  assert.equal(r.code, 200)
  assert.equal(r.headers['Content-Type'], 'application/octet-stream')
  assert.ok(r.raw.length > 1000)
})

await step('install 演练不落地', async () => {
  const r = await call('/dsh-modpack-kit/api/install', {
    method: 'POST',
    body: { token: globalThis.__token, dryRun: true, keepLocal: true, applyConfig: true },
  })
  assert.equal(r.code, 200)
  assert.equal(r.data.ok, true, r.data.error)
  assert.equal(typeof r.data.needsRestart, 'boolean')
  assert.ok(r.data.actions.length >= 1)
  assert.equal(r.data.actions[0].ok, true)
})

await step('打包策略：判定随所选插件变，不可选的策略连打包请求都挡住', async () => {
  const planned = await call('/dsh-modpack-kit/api/pack/plan', {
    method: 'POST',
    body: {
      selection: [
        { name: 'demo-a', source: 'npm', spec: 'demo-a@1.2.3', choice: 'preset' },
        { name: 'demo-b', source: 'npm', spec: 'demo-b@0.4.0', choice: 'custom' },
      ],
    },
  })
  assert.equal(planned.data.ok, true)
  const byId = Object.fromEntries(planned.data.strategies.map((item) => [item.id, item]))
  assert.equal(byId.full.ok, true, '完整包永远可用')
  assert.equal(byId.lite.ok, false, '有插件选了自定义配置时，轻量包应不可选')
  assert.ok(byId.lite.reason.includes('带不走配置与数据'), '轻量包要说清为什么不可选')
  assert.equal(byId.hybrid.ok, true, '混合包能带走配置，仍然可选')

  const refused = await call('/dsh-modpack-kit/api/pack', {
    method: 'POST',
    body: {
      selection: [
        { name: 'demo-a', source: 'npm', spec: 'demo-a@1.2.3', choice: 'custom' },
      ],
      options: { strategy: 'lite', name: '策略校验' },
    },
  })
  assert.equal(refused.code, 400, '服务端也要拦，不能只靠界面')
  assert.ok(String(refused.data.error).includes('这个打包策略现在不适用'), '要给出原因')

  const noVersion = await call('/dsh-modpack-kit/api/pack/plan', {
    method: 'POST',
    body: { selection: [{ name: 'whatever-not-installed', source: 'npm', spec: '', choice: 'preset' }] },
  })
  const liteNoVersion = noVersion.data.strategies.find((item) => item.id === 'lite')
  assert.equal(liteNoVersion.ok, false, '没有版本号的插件不能走轻量包')
  const hybridNoVersion = noVersion.data.strategies.find((item) => item.id === 'hybrid')
  assert.equal(hybridNoVersion.ok, false, '没有版本号、本机又没装，混合包也拦')
})

await step('最近记录：删一条 / 清空 都落盘，测完还原', async () => {
  // 记录文件跟着状态目录走（可能是临时的），别按 ~/.dsh 猜路径
  const stateDir = process.env.DSH_MODPACK_STATE_DIR || path.join(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'), 'dsh-modpack')
  const file = path.join(stateDir, 'history.json')
  const backup = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null
  try {
    const list = await call('/dsh-modpack-kit/api/history')
    assert.equal(list.data.ok, true)
    const first = list.data.items[0]
    assert.ok(first && first.at, '打包成功后应至少有一条记录，且带 at')

    const removed = await call('/dsh-modpack-kit/api/history/remove', { method: 'POST', body: { at: first.at } })
    assert.equal(removed.data.ok, true)
    assert.ok(!removed.data.items.some((item) => item.at === first.at), '删掉的那条不该再出现')

    const cleared = await call('/dsh-modpack-kit/api/history/clear', { method: 'POST', body: {} })
    assert.equal(cleared.data.ok, true)
    assert.equal(cleared.data.items.length, 0, '清空后应为空')
    assert.equal(fs.readFileSync(file, 'utf8').trim(), '[]', '清空要写进文件')
  } finally {
    if (backup === null) { try { fs.rmSync(file, { force: true }) } catch { /* 清不掉就别管 */ } }
    else fs.writeFileSync(file, backup)
  }
})

await step('离线安装：请求给了 offline，轻量包缺本体时明确拒绝', async () => {
  const r = await call('/dsh-modpack-kit/api/install', {
    method: 'POST',
    body: { token: globalThis.__token, dryRun: true, offline: true, deferExisting: false, keepLocal: false },
  })
  assert.equal(r.code, 200)
  assert.equal(r.data.ok, false, '没带本体的轻量包离线装不了')
  const failed = (r.data.actions || []).find((a) => a.plugin === 'dsh-bili-account-bridge')
  assert.ok(failed, '应有一条针对该插件的结果')
  assert.equal(failed.ok, false)
  assert.ok(/当前没网/u.test(failed.message), '应说明没网、需要联网或换完整包，实际：' + failed.message)
})

await step('安装走任务队列：立即返回任务，/jobs 能轮询到完成', async () => {
  const started = await call('/dsh-modpack-kit/api/install', {
    method: 'POST',
    body: { token: globalThis.__token, dryRun: true, async: true },
  })
  assert.equal(started.code, 200)
  assert.equal(started.data.ok, true, started.data.error)
  assert.equal(started.data.async, true, '安装也应该异步启动')
  assert.ok(started.data.job && started.data.job.id, '应带任务 id')
  assert.equal(started.data.job.kind, 'install', '任务类型应为 install')
  const jobId = started.data.job.id

  let final = null
  for (let i = 0; i < 80; i++) {
    const snap = await call('/dsh-modpack-kit/api/jobs')
    final = snap.data.jobs.find((job) => job.id === jobId)
    if (!final || final.status !== 'running') break
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  assert.ok(final, '任务不该消失')
  assert.equal(final.status, 'done', '安装演练应完成，实际 ' + final.status + ' ' + (final.error || ''))
  assert.equal(final.pct, 100)
  assert.ok(final.data && final.data.ok, '任务数据应带回安装结果')
  assert.ok(Array.isArray(final.data.deferred), '结果应带 deferred 列表')
})

await step('本机已装的先跳过，装完再问换不换', async () => {
  const r = await call('/dsh-modpack-kit/api/install', {
    method: 'POST',
    body: { token: globalThis.__token, dryRun: true },
  })
  assert.equal(r.code, 200)
  assert.equal(r.data.ok, true, r.data.error)
  const deferred = r.data.deferred
  assert.ok(Array.isArray(deferred) && deferred.length >= 1, '本机已装的插件应进 deferred')
  const item = deferred.find((entry) => entry.name === 'dsh-bili-account-bridge')
  assert.ok(item, 'dsh-bili-account-bridge 本机已装，应被跳过')
  assert.equal(typeof item.localVersion, 'string')
  assert.equal(typeof item.packVersion, 'string')
  const action = r.data.actions.find((entry) => entry.plugin === 'dsh-bili-account-bridge')
  assert.ok(action, '应有该插件的动作记录')
  assert.equal(action.action, 'deferred')
  assert.ok(r.data.token, '安装结果应带后续替换用的 token')
  globalThis.__installToken = r.data.token
})

await step('替换为包内版本：只动指定的那几个', async () => {
  const r = await call('/dsh-modpack-kit/api/install/replace', {
    method: 'POST',
    body: { token: globalThis.__installToken, names: ['dsh-bili-account-bridge'], dryRun: true },
  })
  assert.equal(r.code, 200)
  const action = r.data.actions.find((entry) => entry.plugin === 'dsh-bili-account-bridge')
  assert.ok(action, '应有该插件的动作记录')
  assert.equal(action.action, 'install', '选择替换后应真的走安装')
  if (r.data.ok === true) {
    assert.equal(action.ok, true, action.message)
    assert.equal(r.data.deferred.length, 0, '替换模式下不该再有 deferred')
  } else {
    // 这份烟测包是轻量包（只记版本号）。插件后来在市场上删掉那个版本时，
    // 正确行为是明确说「取不到这个版本、改用完整包或混合包」，而不是静默失败。
    assert.equal(action.ok, false, action.message)
    assert.ok(/取包失败/u.test(action.message), '应说明取包失败，实际：' + action.message)
    assert.ok(/没有版本满足|notarget|E404/u.test(action.message), '应说明是版本取不到，实际：' + action.message)
    assert.ok(/完整包或混合包/u.test(action.message), '应给出可操作的替代方案，实际：' + action.message)
  }
})

await step('坏包被拒（伪造 JSON）', async () => {
  const r = await call('/dsh-modpack-kit/api/inspect', { method: 'POST', body: { url: 'https://registry.npmjs.org/' } })
  assert.equal(r.data.ok, false)
  assert.ok(String(r.data.error).length > 0)
})

await step('失败的安装任务也能清掉（清空进程要连失败一起清）', async () => {
  const started = await call('/dsh-modpack-kit/api/install', {
    method: 'POST',
    body: { token: 'bogus-token-for-failure', async: true, dryRun: true },
  })
  assert.equal(started.code, 200)
  assert.equal(started.data.ok, true, started.data.error)
  const jobId = started.data.job.id

  let final = null
  for (let i = 0; i < 80; i++) {
    const snap = await call('/dsh-modpack-kit/api/jobs')
    final = snap.data.jobs.find((job) => job.id === jobId)
    if (!final || final.status !== 'running') break
    await new Promise((resolve) => setTimeout(resolve, 120))
  }
  assert.ok(final, '失败任务不该凭空消失')
  assert.equal(final.status, 'failed', '这个任务应该是失败态，实际 ' + final.status)
  assert.equal(final.canDismiss, true, '失败任务应可删')

  const cleared = await call('/dsh-modpack-kit/api/jobs/clear', { method: 'POST', body: {} })
  assert.equal(cleared.code, 200)
  assert.ok(cleared.data.removed.includes(jobId), '失败任务应在清空结果里')

  const after = await call('/dsh-modpack-kit/api/jobs')
  assert.ok(!after.data.jobs.some((job) => job.id === jobId), '清空后列表里不该再有它')
})

await step('拖进来的整合包：原始字节能读取并给出 token', async () => {
  const packed = await call('/dsh-modpack-kit/api/pack', {
    method: 'POST',
    body: {
      selection: [{ name: 'dsh-bili-account-bridge', source: 'profile' }],
      options: { includePayload: false, includeConfig: false, name: '拖拽测试包' },
    },
  })
  assert.equal(packed.code, 200, packed.code)
  assert.equal(packed.data.ok, true, packed.data.error)
  const downloaded = await call('/dsh-modpack-kit/api/download', { method: 'POST', body: { token: packed.data.token } })
  assert.ok(downloaded.raw.length > 100, '包应该有内容')

  const dropped = await callRaw('/dsh-modpack-kit/api/pack/drop', downloaded.raw)
  assert.equal(dropped.code, 200)
  assert.equal(dropped.data.ok, true, dropped.data.error)
  assert.equal(typeof dropped.data.token, 'string')
  assert.ok(dropped.data.token.length > 8)
  assert.equal(dropped.data.manifest.name, '拖拽测试包')
  assert.ok(Array.isArray(dropped.data.scanGroups))
  assert.equal(dropped.data.integrity.ok, true)

  const junk = await callRaw('/dsh-modpack-kit/api/pack/drop', Buffer.from('not-a-pack'))
  assert.equal(junk.code, 400)
  assert.equal(junk.data.ok, false)
})

await step('列别的目录里的整合包（自己选安装包目录）', async () => {
  const dir = path.join(os.tmpdir(), 'dshpack-dir-' + Date.now())
  fs.mkdirSync(dir, { recursive: true })
  const target = path.join(dir, 'hand-made.dshpack')
  fs.writeFileSync(target, Buffer.from('stub'))
  try {
    const listed = await call('/dsh-modpack-kit/api/packs', { method: 'POST', body: { dir } })
    assert.equal(listed.code, 200)
    assert.equal(listed.data.ok, true, listed.data.error)
    assert.equal(listed.data.dir, dir)
    const hit = listed.data.items.find((item) => item.name === 'hand-made.dshpack')
    assert.ok(hit, '应该列出这个目录里的包')
    assert.equal(hit.path, target, '条目要带绝对路径，点一下就能读')

    const missing = await call('/dsh-modpack-kit/api/packs', { method: 'POST', body: { dir: path.join(dir, 'nope') } })
    assert.equal(missing.code, 200)
    assert.equal(missing.data.ok, false)
    assert.ok(missing.data.error)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

await step('不接受非 POST', async () => {
  const r = await call('/dsh-modpack-kit/api/pack', { method: 'GET' })
  assert.equal(r.code, 405)
})

await step('非主人身份被拒', async () => {
  const r = await call('/dsh-modpack-kit/api/status', { peer: { principal: { kind: 'viewer' } } })
  assert.equal(r.code, 403)
})

await step('status 带三处显示位与目录摘要', async () => {
  const r = await call('/dsh-modpack-kit/api/status')
  assert.equal(r.code, 200)
  const pl = r.data.placements
  assert.ok(pl && typeof pl === 'object', '缺 placements')
  for (const key of ['settings', 'sidebar', 'pluginsTab']) assert.equal(typeof pl[key], 'boolean', key + ' 不是布尔')
  assert.ok(r.data.catalog && typeof r.data.catalog.count === 'number', '缺 catalog 摘要')
  assert.equal(typeof r.data.catalog.present, 'boolean')
  assert.ok(Array.isArray(r.data.catalog.categories))
  assert.ok(r.data.installed.every((p) => typeof p.category === 'string' && p.category))
})

await step('三处显示全关会被拒', async () => {
  const r = await call('/dsh-modpack-kit/api/settings', {
    method: 'POST',
    body: { showInSettings: false, showInSidebar: false, showInPluginsTab: false },
  })
  assert.equal(r.code, 400, '应当 400，实际 ' + r.code)
  assert.equal(r.data.ok, false)
  // 还原：至少留一处
  const back = await call('/dsh-modpack-kit/api/settings', { method: 'POST', body: { showInSidebar: true } })
  assert.equal(back.code, 200)
})

await step('catalog 只回摘要不下发整份目录', async () => {
  const r = await call('/dsh-modpack-kit/api/catalog')
  assert.equal(r.code, 200)
  assert.ok(Array.isArray(r.data.installed))
  assert.ok(r.data.catalog && typeof r.data.catalog.count === 'number')
  assert.equal(r.data.plugins, undefined, '不该整份下发目录')
})

await step('catalog/search 形状正确（有无索引都能回）', async () => {
  const r = await call('/dsh-modpack-kit/api/catalog/search', {
    method: 'POST',
    body: { query: 'memory', page: 1, pageSize: 5 },
  })
  assert.equal(r.code, 200)
  assert.ok(Array.isArray(r.data.items))
  assert.equal(typeof r.data.total, 'number')
  assert.ok(r.data.items.length <= 5)
  if (r.data.ok === false) assert.ok(String(r.data.error).length > 0, '失败要说明原因')
})

await step('catalog/lookup 按名查', async () => {
  const r = await call('/dsh-modpack-kit/api/catalog/lookup', {
    method: 'POST',
    body: { names: ['dshmarket', 'this-plugin-does-not-exist-xyz'] },
  })
  assert.equal(r.code, 200)
  assert.ok(r.data.items && typeof r.data.items === 'object')
})

await step('体积上限：保存 256 生效，手滑写 25600 会被夹回 4096', async () => {
  const saved = await call('/dsh-modpack-kit/api/settings', { method: 'POST', body: { patch: { maxPackBytes: 256 * 1024 * 1024 } } })
  assert.equal(saved.data.config.maxPackBytes, 256 * 1024 * 1024, '256 MB 应原样保存')
  const huge = await call('/dsh-modpack-kit/api/settings', { method: 'POST', body: { patch: { maxPackBytes: 25600 * 1024 * 1024 } } })
  assert.equal(huge.data.config.maxPackBytes, 4096 * 1024 * 1024, '超大值应被夹到 4096 MB')
  const tiny = await call('/dsh-modpack-kit/api/settings', { method: 'POST', body: { patch: { maxPackBytes: 1 } } })
  assert.equal(tiny.data.config.maxPackBytes, 16 * 1024 * 1024, '过小值应被抬到 16 MB')
  await call('/dsh-modpack-kit/api/settings', { method: 'POST', body: { patch: { maxPackBytes: 256 * 1024 * 1024 } } })
})

await step('设置里能打开「装完直接启用」并回读', async () => {
  const on = await call('/dsh-modpack-kit/api/settings', { method: 'POST', body: { patch: { enableOnInstall: true } } })
  assert.equal(on.data.config.enableOnInstall, true, '设置应接受 enableOnInstall')
  const st = await call('/dsh-modpack-kit/api/status')
  assert.equal(st.data.config.enableOnInstall, true, 'status 应回读 enableOnInstall')
  const off = await call('/dsh-modpack-kit/api/settings', { method: 'POST', body: { patch: { enableOnInstall: false } } })
  assert.equal(off.data.config.enableOnInstall, false, '应能改回 false')
})

await step('进度窗坐标已从配置里移除（位置改由界面拖动）', async () => {
  const r = await call('/dsh-modpack-kit/api/settings', { method: 'POST', body: { patch: { dockX: 30, dockY: 40 } } })
  assert.equal(r.code, 200)
  assert.equal(r.data.config.dockX, undefined, 'dockX 不该再被接受')
  assert.equal(r.data.config.dockY, undefined, 'dockY 不该再被接受')
})

await step('打包前扫描关不掉：设置里写 false 也被拉回 true', async () => {
  const r = await call('/dsh-modpack-kit/api/settings', { method: 'POST', body: { scanBeforePack: false } })
  assert.equal(r.code, 200)
  assert.equal(r.data.config.scanBeforePack, true, '强制项应恒为 true')
})

await step('异步打包：立即返回任务，/jobs 可查，终止后不留包', async () => {
  const started = await call('/dsh-modpack-kit/api/pack', {
    method: 'POST',
    body: {
      async: true,
      selection: [{ name: 'dsh-bili-account-bridge', source: 'profile' }],
      options: { includePayload: false, name: '异步烟测', confirmLicense: true },
    },
  })
  assert.equal(started.code, 200)
  assert.equal(started.data.ok, true, started.data.error)
  assert.equal(started.data.async, true, '异步模式应立即返回')
  assert.ok(started.data.job && started.data.job.id, '应带任务 id')
  const jobId = started.data.job.id

  const listed = await call('/dsh-modpack-kit/api/jobs')
  assert.equal(listed.data.ok, true)
  assert.ok(listed.data.jobs.some((job) => job.id === jobId), '/jobs 应能看到刚启动的任务')

  const stopped = await call('/dsh-modpack-kit/api/jobs/cancel', { method: 'POST', body: { id: jobId } })
  assert.equal(stopped.code, 200)
  assert.ok(['running', 'cancelled', 'done'].includes(stopped.data.job.status))

  let final = null
  for (let i = 0; i < 80; i++) {
    const snap = await call('/dsh-modpack-kit/api/jobs')
    final = snap.data.jobs.find((job) => job.id === jobId)
    if (!final || final.status !== 'running') break
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  assert.ok(final, '任务不该消失')
  assert.ok(['done', 'cancelled', 'failed'].includes(final.status), '任务应已收尾，实际 ' + final.status)
  if (final.status === 'cancelled') assert.ok(!(final.data && final.data.token), '取消后不应留下可用包')
})

await step('inspect 返回按来源分组的风险列表', async () => {
  const r = await call('/dsh-modpack-kit/api/inspect', { method: 'POST', body: { token: globalThis.__token } })
  assert.equal(r.data.ok, true, r.data.error)
  assert.ok(Array.isArray(r.data.scanGroups), 'inspect 应带 scanGroups')
  for (const group of r.data.scanGroups) {
    assert.equal(typeof group.key, 'string')
    assert.equal(typeof group.label, 'string')
    assert.ok(group.counts && typeof group.counts.high === 'number')
    assert.ok(Array.isArray(group.findings))
  }
})

await step('任务收尾后能删掉，删完再查就是 404；没有风险的任务不能「我知道在干什么」', async () => {
  const started = await call('/dsh-modpack-kit/api/pack', {
    method: 'POST',
    body: {
      async: true,
      selection: [{ name: 'dsh-bili-account-bridge', source: 'profile' }],
      options: { includePayload: false, name: '删除烟测', confirmLicense: true },
    },
  })
  assert.equal(started.code, 200, JSON.stringify(started.data))
  const jobId = started.data.job.id
  let final = null
  for (let i = 0; i < 120; i++) {
    const snap = await call('/dsh-modpack-kit/api/jobs')
    final = snap.data.jobs.find((job) => job.id === jobId)
    if (final && final.status !== 'running') break
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  assert.ok(final, '任务不该消失')
  assert.equal(final.canDismiss, true, '收尾后应允许删除')
  assert.equal(final.canAck, false, '没有风险的任务不该给确认按钮')
  assert.equal(final.risk, null, '没有风险的任务 risk 应为 null')

  const ack = await call('/dsh-modpack-kit/api/jobs/ack', { method: 'POST', body: { id: jobId } })
  assert.equal(ack.code, 400, '没风险却确认，应被拒')

  const gone = await call('/dsh-modpack-kit/api/jobs/dismiss', { method: 'POST', body: { id: jobId } })
  assert.equal(gone.data.ok, true, gone.data.error)
  const after = await call('/dsh-modpack-kit/api/jobs')
  assert.ok(!after.data.jobs.some((job) => job.id === jobId), '删掉后列表里不该再有它')
  const again = await call('/dsh-modpack-kit/api/jobs/dismiss', { method: 'POST', body: { id: jobId } })
  assert.equal(again.code, 404, '重复删除应 404')
})

await step('跑着的任务不能删，只能先终止', async () => {
  const started = await call('/dsh-modpack-kit/api/pack', {
    method: 'POST',
    body: {
      async: true,
      selection: [{ name: '' + (await heavyPluginName()) + '', source: 'profile' }],
      options: { includePayload: true, name: '在跑烟测', confirmLicense: true, acknowledge: true },
    },
  })
  const jobId = started.data.job.id
  const denied = await call('/dsh-modpack-kit/api/jobs/dismiss', { method: 'POST', body: { id: jobId } })
  assert.equal(denied.code, 400, '进行中的任务不该被删掉')
  await call('/dsh-modpack-kit/api/jobs/cancel', { method: 'POST', body: { id: jobId } })
  for (let i = 0; i < 80; i++) {
    const snap = await call('/dsh-modpack-kit/api/jobs')
    const job = snap.data.jobs.find((item) => item.id === jobId)
    if (!job || job.status !== 'running') break
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
})

await step('清空进程：清掉收尾与失败的，跑着的留着；已完成的任务带可下载 token', async () => {
  const started = await call('/dsh-modpack-kit/api/pack', {
    method: 'POST',
    body: {
      async: true,
      selection: [{ name: '' + (await heavyPluginName()) + '', source: 'profile' }],
      options: { includePayload: false, name: '清空烟测', confirmLicense: true, acknowledge: true },
    },
  })
  const jobId = started.data.job.id
  let final = null
  for (let i = 0; i < 120; i++) {
    const snap = await call('/dsh-modpack-kit/api/jobs')
    final = snap.data.jobs.find((job) => job.id === jobId)
    if (final && final.status !== 'running') break
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  assert.equal(final.status, 'done', '轻量包应能打完，实际 ' + final.status + ' ' + (final.error || ''))
  assert.ok(final.data && final.data.token, '跑完的任务要带 token，进度窗才能给出「下载安装包」')

  const running = await call('/dsh-modpack-kit/api/pack', {
    method: 'POST',
    body: {
      async: true,
      selection: [{ name: 'dsh-bili-account-bridge', source: 'profile' }],
      options: { includePayload: true, name: '清空烟测-在跑', confirmLicense: true },
    },
  })
  const runningId = running.data.job.id
  const cleared = await call('/dsh-modpack-kit/api/jobs/clear', { method: 'POST', body: {} })
  assert.equal(cleared.data.ok, true, cleared.data.error)
  assert.ok(cleared.data.removed.includes(jobId), '已完成的应被清掉')
  const listed = await call('/dsh-modpack-kit/api/jobs')
  assert.ok(!listed.data.jobs.some((job) => job.id === jobId), '清空后列表里不该再有已完成的')
  assert.ok(listed.data.jobs.some((job) => job.id === runningId && job.status === 'running'), '跑着的任务不能被清掉')
  await call('/dsh-modpack-kit/api/jobs/cancel', { method: 'POST', body: { id: runningId } })
  for (let i = 0; i < 80; i++) {
    const snap = await call('/dsh-modpack-kit/api/jobs')
    const job = snap.data.jobs.find((item) => item.id === runningId)
    if (!job || job.status !== 'running') break
    await new Promise((resolve) => setTimeout(resolve, 150))
  }

  // 失败卡住的记录也要能被清掉（比如选了一个本机没有的插件、或超过体积上限）
  const broken = await call('/dsh-modpack-kit/api/pack', {
    method: 'POST',
    body: { async: true, selection: [{ name: 'no-such-plugin-xyz', source: 'profile' }], options: { includePayload: true, confirmLicense: true, name: '失败烟测' } },
  })
  const brokenId = broken.data.job.id
  let brokenJob = null
  for (let i = 0; i < 240; i++) {
    const snap = await call('/dsh-modpack-kit/api/jobs')
    brokenJob = snap.data.jobs.find((job) => job.id === brokenId)
    if (brokenJob && brokenJob.status !== 'running') break
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  assert.equal(brokenJob.status, 'failed', '选不存在的插件应判失败，实际 ' + brokenJob.status)
  assert.ok(brokenJob.error, '失败原因应写进 error，进度窗那一行才能显示为什么卡住')
  const clearedBroken = await call('/dsh-modpack-kit/api/jobs/clear', { method: 'POST', body: {} })
  assert.ok(clearedBroken.data.removed.includes(brokenId), '失败卡住的进程也应被清空进程带走')
  const afterBroken = await call('/dsh-modpack-kit/api/jobs')
  assert.ok(!afterBroken.data.jobs.some((job) => job.id === brokenId), '清空后不该再有失败进程')
})

await step('任务记录默认留到重启；设置成秒数才自动清；正在跑的照常显示', async () => {
  const prev = await call('/dsh-modpack-kit/api/settings', { method: 'POST', body: { patch: { jobKeepSeconds: 0 } } })
  assert.equal(prev.data.config.jobKeepSeconds, 0, 'jobKeepSeconds 允许为 0（= 留到下次启动）')
  try {
    const broken = await call('/dsh-modpack-kit/api/install', {
      method: 'POST',
      body: { token: 'bogus-token-keep-zero', async: true, dryRun: true },
    })
    const brokenId = broken.data.job.id
    let seen = false
    for (let i = 0; i < 40; i++) {
      const snap = await call('/dsh-modpack-kit/api/jobs')
      if (snap.data.jobs.some((job) => job.id === brokenId)) { seen = true; break }
      await new Promise((resolve) => setTimeout(resolve, 150))
    }
    assert.ok(seen, '0 时要留在列表里（切页面、换入口不丢）')
    await new Promise((resolve) => setTimeout(resolve, 1200))
    const stillThere = await call('/dsh-modpack-kit/api/jobs')
    assert.ok(stillThere.data.jobs.some((job) => job.id === brokenId), '0 时不该按时间自己消失')

    const running = await call('/dsh-modpack-kit/api/pack', {
      method: 'POST',
      body: {
        async: true,
        selection: [{ name: '' + (await heavyPluginName()) + '', source: 'profile' }],
        options: { includePayload: true, name: '在跑照常显示', confirmLicense: true, acknowledge: true },
      },
    })
    const runningId = running.data.job.id
    const cleared = await call('/dsh-modpack-kit/api/jobs/clear', { method: 'POST', body: {} })
    assert.ok(!cleared.data.removed.includes(runningId), '清空不能把正在跑的带走')
    const listed = await call('/dsh-modpack-kit/api/jobs')
    const still = listed.data.jobs.find((job) => job.id === runningId)
    assert.ok(still && still.status === 'running', '正在跑的应该继续正常显示')
    await call('/dsh-modpack-kit/api/jobs/cancel', { method: 'POST', body: { id: runningId } })
    for (let i = 0; i < 80; i++) {
      const snap = await call('/dsh-modpack-kit/api/jobs')
      const job = snap.data.jobs.find((item) => item.id === runningId)
      if (!job || job.status !== 'running') break
      await new Promise((resolve) => setTimeout(resolve, 150))
    }
  } finally {
    await call('/dsh-modpack-kit/api/settings', { method: 'POST', body: { patch: { jobKeepSeconds: 0 } } })
  }
})

await step('拖拽退回 base64：JSON 也能读（环境不许 POST 二进制时走这条）', async () => {
  const packed = await call('/dsh-modpack-kit/api/pack', {
    method: 'POST',
    body: {
      selection: [{ name: 'dsh-bili-account-bridge', source: 'profile' }],
      options: { includePayload: false, includeConfig: false, name: 'base64 测试包' },
    },
  })
  assert.equal(packed.data.ok, true, packed.data.error)
  const downloaded = await call('/dsh-modpack-kit/api/download', { method: 'POST', body: { token: packed.data.token } })
  const dropped = await call('/dsh-modpack-kit/api/pack/drop', {
    method: 'POST',
    body: { name: 'base64.dshpack', data: downloaded.raw.toString('base64') },
  })
  assert.equal(dropped.code, 200)
  assert.equal(dropped.data.ok, true, dropped.data.error)
  assert.equal(dropped.data.manifest.name, 'base64 测试包')
  assert.ok(dropped.data.token)

  const empty = await call('/dsh-modpack-kit/api/pack/drop', { method: 'POST', body: { name: 'x.dshpack' } })
  assert.equal(empty.code, 400)
  assert.equal(empty.data.ok, false)
})

await step('客户端带了「选择文件…」「浏览文件夹…」两个入口', async () => {
  const text = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert.ok(text.includes('选择文件…'), '要有打开文件对话框的入口')
  assert.ok(text.includes('浏览文件夹…'), '要有系统目录选择器入口')
  assert.ok(text.includes('uploadPackFile'), '上传逻辑要能复用（拖拽与选文件走同一条）')
  assert.ok(text.includes('pickDirectoryHost'), '宿主目录选择器要能接上')
})

await step('导入列表：多份可以同时留着，装完自动从进度窗摘掉', async () => {
  const text = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert.ok(text.includes('已导入的整合包'), '入口文案应是「已导入的整合包」')
  assert.ok(text.includes('importStore'), '要有一个模块级导入列表（可以同时留多份）')
  assert.ok(text.includes('addImport'), '导入成功后要往列表里加一条')
  assert.ok(text.includes('item.description'), '卡片上要显示打包时的描述')
  assert.ok(text.includes('item.author'), '卡片上要显示打包时的作者')
  const installer = fs.readFileSync(new URL('../assets/install-stub.mjs', import.meta.url), 'utf8')
  assert.ok(installer.includes('打包者：'), '裸 DSH 的安装器也要打印作者')
  assert.ok(installer.includes('说明：'), '裸 DSH 的安装器也要打印描述')
})

await step('社区资源：目录接口、检索与下载都能单独跑，不联网也不炸', async () => {
  const index = await call('/dsh-modpack-kit/api/market')
  assert.equal(index.code, 200)
  assert.equal(index.data.ok, true)
  assert.ok(index.data.summary && typeof index.data.summary.present === 'boolean', '要带目录状态')
  assert.ok(Array.isArray(index.data.items), '首页要给 items 数组（没目录时就是空）')

  const search = await call('/dsh-modpack-kit/api/market/search', { method: 'POST', body: { query: 'B站', page: 1, pageSize: 10 } })
  assert.equal(search.code, 200)
  assert.equal(typeof search.data.ok, 'boolean', '搜索要么 ok 要么明确报错，不能 500')

  const download = await call('/dsh-modpack-kit/api/market/download', { method: 'POST', body: { id: 'no-such-pack-xyz' } })
  assert.equal(download.code, 200)
  assert.equal(download.data.ok, false, '目录里没有的 id 必须拒绝')
  assert.ok(/没有|不存在|目录/u.test(String(download.data.error || '')), '要说明为什么下不了：' + download.data.error)
})

await step('已下载的包：能在 packs 目录里看到、能删，删不掉的路径会被挡住', async () => {
  // 直接往这次测试用的 packs 目录里放一个假文件，模拟「社区下载留了一份」
  const status = await call('/dsh-modpack-kit/api/status')
  const packsDir = status.data.paths && status.data.paths.packs
  assert.ok(packsDir, 'status.paths.packs 要给出目录')
  fs.mkdirSync(packsDir, { recursive: true })
  const fake = path.join(packsDir, 'smoke-downloaded-lite.dshpack')
  fs.writeFileSync(fake, Buffer.from('not really a pack'))

  const listed = await call('/dsh-modpack-kit/api/packs')
  const names = (listed.data.items || []).map((item) => item.name)
  assert.ok(names.includes('smoke-downloaded-lite.dshpack'), '目录里要能列出来：' + names.join(','))

  const outside = await call('/dsh-modpack-kit/api/packs/remove', { method: 'POST', body: { name: '../evil.dshpack' } })
  assert.equal(outside.code, 400, '带路径的名字要直接拒掉')
  assert.ok(/只删|文件名/u.test(String(outside.data.error || '')), '要说明只接受文件名：' + outside.data.error)

  const removed = await call('/dsh-modpack-kit/api/packs/remove', { method: 'POST', body: { name: 'smoke-downloaded-lite.dshpack' } })
  assert.equal(removed.code, 200)
  assert.equal(removed.data.ok, true, '删自己目录里的要成功')
  assert.ok(!(removed.data.items || []).some((item) => item.name === 'smoke-downloaded-lite.dshpack'), '删完列表里就没有了')
  assert.equal(fs.existsSync(fake), false, '文件要真的被删掉')
})

await step('社区资源：附属开关能在状态里如实反映，关掉再打开都落盘', async () => {
  const st = await call('/dsh-modpack-kit/api/status')
  assert.equal(typeof st.data.modpackMarket, 'object', 'status 要带社区资源摘要')
  assert.equal(st.data.modpackMarket.repo, 'Vesna-Strivozha-cn/dsh-modpack-catalog', '目录来源要固定指向自建仓库')
  // 不假设「此刻一定是默认开」：使用者自己的 settings.json 可能已经关掉过（跑测试时用的就是它）。
  // 先记下原值，验证关掉能落盘、再打开能落盘，最后还原。
  const before = st.data.config.showModpackMarket !== false
  const off = await call('/dsh-modpack-kit/api/settings', { method: 'POST', body: { patch: { showModpackMarket: false } } })
  assert.equal(off.data.config.showModpackMarket, false, '能关掉')
  const again = await call('/dsh-modpack-kit/api/status')
  assert.equal(again.data.config.showModpackMarket, false, '关掉之后状态里也是关的')
  const on = await call('/dsh-modpack-kit/api/settings', { method: 'POST', body: { patch: { showModpackMarket: true } } })
  assert.equal(on.data.config.showModpackMarket, true, '能再打开')
  if (!before) await call('/dsh-modpack-kit/api/settings', { method: 'POST', body: { patch: { showModpackMarket: false } } })
})

await step('社区资源的「插件」这一层：装/更新走同一来源，管理器在场时不碰命令行', async () => {
  // 换一个带假插件管理器的宿主实例，验证「优先管理器」这条路径，不真的跑 pnpm
  const seen = []
  const { call: call2 } = mountFakeHost(plugin, {
    get: (name) => (name === 'pluginManager'
      ? {
        installBundle: async (spec, opts) => {
          seen.push({ spec, opts })
          return { changed: true, stage: 'install', target: spec, application: 'restart-required', packageResult: { output: 'fake pnpm ok' } }
        },
      }
      : undefined),
  })
  const bad = await call2('/dsh-modpack-kit/api/plugin/install', { method: 'POST', body: { name: '../etc/passwd' } })
  assert.equal(bad.code, 400, '非法插件名要挡住')
  const ok = await call2('/dsh-modpack-kit/api/plugin/install', { method: 'POST', body: { name: 'dsh-ops', version: '0.5.5' } })
  assert.equal(ok.code, 200)
  assert.equal(ok.data.ok, true, '管理器说装好了就算 ok：' + JSON.stringify(ok.data))
  assert.equal(ok.data.spec, 'dsh-ops@0.5.5', '带版本时按 name@version，跟插件市场同一来源')
  assert.equal(seen.length, 1, '应由管理器处理，而不是退回命令行')
  assert.equal(seen[0].spec, 'dsh-ops@0.5.5')
  assert.equal(seen[0].opts.enabled, true, '装完默认启用')
  assert.equal(ok.data.restartRequired, true, 'restart-required 要传给界面')
})

await step('一键上传：先验包后要凭据，参数错不消耗 GitHub 调用', async () => {
  const status = await call('/dsh-modpack-kit/api/upload/status')
  assert.equal(status.code, 200)
  assert.equal(status.data.ok, true)
  assert.equal(status.data.configured, false, '没配过就是 false')
  assert.equal(status.data.repo, 'Vesna-Strivozha-cn/dsh-modpack-catalog', '默认提到自建目录仓库')
  assert.equal(status.data.memoryOnly, true, '凭据只在内存里：状态里要如实说')

  const bad = await call('/dsh-modpack-kit/api/upload/token', { method: 'POST', body: { token: 'short' } })
  assert.equal(bad.code, 400, '形状不对的 token 直接拒绝')
  assert.ok(/不像 GitHub token/u.test(String(bad.data.error || '')), '形状不对要说清是 token 的问题')

  const clear = await call('/dsh-modpack-kit/api/upload/token', { method: 'POST', body: { token: '' } })
  assert.equal(clear.code, 200, '传空字符串等于清除')
  assert.equal(clear.data.configured, false)

  // 现打一个轻量包，拿真实字节来试参数校验（都在「要凭据」之前拦下，不碰 GitHub）
  const packed = await call('/dsh-modpack-kit/api/pack', {
    method: 'POST',
    body: { selection: [{ name: 'dsh-bili-account-bridge', source: 'profile' }], options: { strategy: 'lite', name: '上传烟测', confirmLicense: true } },
  })
  assert.equal(packed.data.ok, true, packed.data.error)
  const saved = await call('/dsh-modpack-kit/api/save', { method: 'POST', body: { token: packed.data.token, fileName: 'smoke-upload' } })
  assert.equal(saved.data.ok, true, saved.data.error)
  const savedPath = saved.data.path
  try {
    const base64 = fs.readFileSync(savedPath).toString('base64')

    const badCategory = await call('/dsh-modpack-kit/api/upload/submit', {
      method: 'POST',
      body: { fileName: 'smoke-upload-lite.dshpack', base64, category: '乱写的类型' },
    })
    assert.equal(badCategory.code, 400, '不认识的类型要挡下')
    assert.ok(/不认识的类型/u.test(String(badCategory.data.error || '')), '要说清类型不对：' + badCategory.data.error)

    const garbage = await call('/dsh-modpack-kit/api/upload/submit', {
      method: 'POST',
      body: { fileName: 'smoke-upload-lite.dshpack', base64: Buffer.from('not a zip').toString('base64'), category: '实用功能' },
    })
    assert.equal(garbage.code, 400, '不是包要挡下')
    assert.ok(/读不了这个包/u.test(String(garbage.data.error || '')), '要说清包读不了：' + garbage.data.error)

    const noToken = await call('/dsh-modpack-kit/api/upload/submit', {
      method: 'POST',
      body: { fileName: 'smoke-upload-lite.dshpack', base64, category: '实用功能' },
    })
    assert.equal(noToken.code, 400, '没配凭据就不让提交')
    assert.ok(/GitHub|凭据|token/u.test(String(noToken.data.error || '')), '没配凭据时要说清原因：' + noToken.data.error)

    const badRepo = await call('/dsh-modpack-kit/api/upload/submit', {
      method: 'POST',
      body: { fileName: 'smoke-upload-lite.dshpack', base64, category: '实用功能', host: 'release', repo: 'not-a-repo' },
    })
    assert.equal(badRepo.code, 400, '放 Release 时仓库要写 owner/name')
    assert.ok(/仓库|owner/u.test(String(badRepo.data.error || '')), '要说清 Release 仓库怎么写：' + badRepo.data.error)
  } finally {
    try { fs.rmSync(savedPath, { force: true }) } catch {}
  }
})
await step('一键上传：先读清单（可改词条）再要凭据', async () => {
  const packed = await call('/dsh-modpack-kit/api/pack', {
    method: 'POST',
    body: { selection: [{ name: 'dsh-bili-account-bridge', source: 'profile' }], options: { strategy: 'lite', name: '预览烟测', confirmLicense: true } },
  })
  assert.equal(packed.data.ok, true, packed.data.error)
  const saved = await call('/dsh-modpack-kit/api/save', { method: 'POST', body: { token: packed.data.token, fileName: 'preview-upload' } })
  assert.equal(saved.data.ok, true, saved.data.error)
  try {
    const base64 = fs.readFileSync(saved.data.path).toString('base64')
    const preview = await call('/dsh-modpack-kit/api/upload/preview', {
      method: 'POST',
      body: { fileName: 'preview-upload-lite.dshpack', base64 },
    })
    assert.equal(preview.code, 200, preview.data && preview.data.error)
    assert.equal(preview.data.ok, true, preview.data && preview.data.error)
    assert.equal(preview.data.format, 'lite', '要能认出是轻量包')
    assert.ok(preview.data.fields && typeof preview.data.fields.name === 'string', '要把清单里的名称回给界面')
    assert.ok(Number(preview.data.plugins) >= 1, '要带上插件数')
    assert.ok(String(preview.data.sha256 || '').length === 64, '要顺带算好 sha256')
    assert.ok(Array.isArray(preview.data.pluginList) && preview.data.pluginList.length >= 1, '要把插件逐条回给界面')
    assert.equal(typeof preview.data.pluginList[0].configMode, 'string', '每个插件要带配置口径')
    assert.ok(preview.data.summary && typeof preview.data.summary === 'object', '要给一份可以折叠显示的汇总')
    assert.ok(['preset', 'custom'].includes(preview.data.summary.configMode), '汇总里要说清默认配置还是有自定义')

    const withEdits = await call('/dsh-modpack-kit/api/upload/submit', {
      method: 'POST',
      body: { fileName: 'preview-upload-lite.dshpack', base64, category: '实用功能', edits: { name: '改过的名字' } },
    })
    assert.equal(withEdits.code, 400, '没有凭据仍然先拦下（改词条不会绕开凭据检查）')
    assert.ok(/GitHub|凭据|token/u.test(String(withEdits.data.error || '')), '要说清缺凭据：' + withEdits.data.error)
  } finally {
    try { fs.rmSync(saved.data.path, { force: true }) } catch {}
  }
})

await step('社区资源是附属小插件：关掉后接口整层下线，打开就恢复', async () => {
  const before = await call('/dsh-modpack-kit/api/status')
  assert.equal(before.code, 200, 'status 200')
  assert.ok(before.data.community, 'status 里要有 community')
  assert.equal(before.data.community.id, 'dsh-modpack-community', '小插件 id')
  assert.equal(before.data.community.apiVersion, 1, '契约版本')
  assert.ok(['builtin', 'external'].includes(before.data.community.mode), '模式要么内置要么外部')
  const wasOn = before.data.community.enabled !== false

  const off = await call('/dsh-modpack-kit/api/settings', { method: 'POST', body: { showModpackMarket: false } })
  assert.equal(off.code, 200, '能关掉')
  const closed = await call('/dsh-modpack-kit/api/market')
  assert.equal(closed.code, 404, '关掉后接口回 404')
  assert.ok(/社区资源已关闭/u.test(String(closed.data.error || '')), '要说明去设置里打开')
  const stillCore = await call('/dsh-modpack-kit/api/status')
  assert.equal(stillCore.code, 200, '主体接口照常')

  const on = await call('/dsh-modpack-kit/api/settings', { method: 'POST', body: { showModpackMarket: true } })
  assert.equal(on.code, 200, '能打开')
  const reopened = await call('/dsh-modpack-kit/api/market')
  assert.notEqual(reopened.code, 404, '打开后接口恢复')
  if (!wasOn) await call('/dsh-modpack-kit/api/settings', { method: 'POST', body: { showModpackMarket: false } })
})

await step('插件管理：只读列表可用，危险输入一律拦掉', async () => {
  const r = await call('/dsh-modpack-kit/api/plugins')
  assert.equal(r.code, 200, '列表 200')
  assert.equal(r.data.ok, true)
  assert.ok(Array.isArray(r.data.items) && r.data.items.length > 0, '本机装了插件，列表不该是空的')
  assert.ok(r.data.items.every((p) => typeof p.name === 'string' && p.name), '每项都要有名字')
  assert.ok(r.data.items.every((p) => typeof p.enabled === 'boolean'), '每项都要有启用态')
  assert.ok(r.data.items.every((p) => typeof p.hasUpdate === 'boolean'), '每项都要有「能不能更新」')
  const c = r.data.counts
  const direct = r.data.items.filter((p) => p.isDirect !== false)
  assert.equal(c.all, direct.length, '计数要和主插件数量对得上（子包不算）')
  assert.equal(c.subPackages, r.data.items.length - direct.length, '子包数量要单独报')
  assert.equal(c.enabled + c.disabled, c.all, '启用 + 停用 = 全部')
  assert.equal(typeof r.data.marketPresent, 'boolean', '要报插件市场在不在')

  // 只读之外一律拒绝非法输入：不做白名单校验就等于给本机开了个任意包名安装口
  const badName = await call('/dsh-modpack-kit/api/plugins/toggle', { method: 'POST', body: { name: '../evil', enabled: false } })
  assert.equal(badName.code, 400, '带路径的名字要 400')
  const badToggle = await call('/dsh-modpack-kit/api/plugins/toggle', { method: 'GET' })
  assert.equal(badToggle.code, 405, 'GET 不收')
  const missing = await call('/dsh-modpack-kit/api/plugins/toggle', { method: 'POST', body: { name: 'dsh-not-installed-xyz', enabled: false } })
  assert.equal(missing.code, 400, '没装的插件不能开关，并说明原因')
  const badReveal = await call('/dsh-modpack-kit/api/plugins/reveal', { method: 'POST', body: { name: 'dsh-not-installed-xyz' } })
  assert.equal(badReveal.code, 400, '没装的插件没有目录可开')
  const badReinstall = await call('/dsh-modpack-kit/api/plugins/reinstall', { method: 'POST', body: { name: 'dsh-not-installed-xyz' } })
  assert.notEqual(badReinstall.code, 200, '没装的插件不能重装')
})

await step('附属小插件：清单、内部标注自检、两棵树都能读，关掉就整层 404', async () => {
  const st = await call('/dsh-modpack-kit/api/status')
  const subs = st.data.subplugins
  assert.ok(Array.isArray(subs) && subs.length === 2, 'status 只报两个面向用户的附属小插件')
  assert.deepEqual(subs.map((s) => s.id).sort(), ['dsh-modpack-community', 'dsh-modpack-plugin-tree'])
  assert.ok(subs.every((s) => typeof s.enabled === 'boolean' && s.apiVersion === 1), '每个都要报启用态与契约版本')
  assert.ok(subs.every((s) => Array.isArray(s.routes) && s.routes.length >= 2), '每个都要报自己的接口清单')

  const tree = await call('/dsh-modpack-kit/api/annotate/tree')
  assert.equal(tree.code, 200, '标注清单 200')
  assert.equal(tree.data.ok, true)
  assert.ok(tree.data.counts.annotated >= 25, '有标注的文件数应不少于 25（实际 ' + tree.data.counts.annotated + '）')
  assert.deepEqual(tree.data.missing, [], '源码里不该有缺标注的文件')
  assert.deepEqual(tree.data.problems, [], '标注块不该有问题')

  const check = await call('/dsh-modpack-kit/api/annotate/check', { method: 'POST', body: {} })
  assert.equal(check.code, 200)
  assert.equal(check.data.passed, true, '自检要过')
  assert.equal(typeof check.data.checked, 'number')
  const checkGet = await call('/dsh-modpack-kit/api/annotate/check')
  assert.equal(checkGet.code, 405, '自检只收 POST')

  // 候选：已装的 + 市场里支持的，本插件自己一定在里面
  const candidates = await call('/dsh-modpack-kit/api/tree/plugins')
  assert.equal(candidates.code, 200, '候选清单 200')
  assert.ok(Array.isArray(candidates.data.items) && candidates.data.items.length >= 1, '候选不能是空的')
  assert.ok(!candidates.data.items.some((item) => item.name === 'dsh-modpack-kit'), '本插件自己不出现在候选清单里')

  // 勾哪个插件看哪个：根就是勾中的那个，而不是「整合包」
  const pluginTree = await call('/dsh-modpack-kit/api/tree/plugin?names=' + encodeURIComponent('dsh-modpack-kit'))
  assert.equal(pluginTree.code, 200, '插件树 200')
  assert.ok(pluginTree.data.roots.includes('plugin:dsh-modpack-kit'), '勾了谁，根就该是谁')
  assert.ok(pluginTree.data.nodes.length >= 3, '插件树节点太少了（根 + 两个附属小插件）')
  assert.ok(pluginTree.data.edges.length >= 2, '插件树连边太少了')
  // 接口列已经整体删掉（主人判定纯噪音）：服务端不该再产出 route 节点
  const hasRoute = pluginTree.data.nodes.some((n) => n.kind === 'route')
  assert.equal(hasRoute, false, '接口节点应该已经删干净')
  const hasSub = pluginTree.data.nodes.filter((n) => n.kind === 'subplugin').length
  assert.equal(hasSub, 2, '两个附属小插件都要出现在树里，内部代码标注不算')
  // 勾一个本机没装的：只有声明可看，要如实标「看不出来」，不能假装兼容
  const ghost = await call('/dsh-modpack-kit/api/tree/plugin?names=' + encodeURIComponent('dsh-not-installed-xyz'))
  assert.equal(ghost.code, 200, '没装的插件也要能画出来')
  assert.equal(ghost.data.nodes[0].compat, 'unknown', '没装就只能标「看不出来」')

  // 兼容性视图已删：不兼容改成节点上的红斜线，这条路由不该再存在
  // 假宿主对没注册的路由是直接抛 "route missing"，所以这里要接一下
  let compatGone = false
  try {
    await call('/dsh-modpack-kit/api/tree/compat?names=' + encodeURIComponent('dsh-modpack-kit'))
  } catch (err) {
    compatGone = /route missing|404/u.test(String(err && err.message))
  }
  assert.ok(compatGone, '兼容树路由应该已经删掉')
  assert.equal(typeof pluginTree.data.counts.warn, 'number', '关系树本身要报有几个对不上版本要求')

  // 图标：名字不合法 400、本机没有 404，都只读
  const badIcon = await call('/dsh-modpack-kit/api/plugins/icon?name=' + encodeURIComponent('../evil'))
  assert.equal(badIcon.code, 400, '图标接口要挡下带路径的名字')
  const noIcon = await call('/dsh-modpack-kit/api/plugins/icon?name=' + encodeURIComponent('dsh-not-installed-xyz'))
  assert.equal(noIcon.code, 404, '没装的插件没有图标可读')

  // 一键更新：没有命中目标就 400（绝不能在烟测里真的去装东西）
  const bulkGet = await call('/dsh-modpack-kit/api/plugins/update-all')
  assert.equal(bulkGet.code, 405, '一键更新只收 POST')
  const bulkEmpty = await call('/dsh-modpack-kit/api/plugins/update-all', { method: 'POST', body: { names: ['dsh-not-installed-xyz'] } })
  assert.equal(bulkEmpty.code, 400, '没有可更新的目标要 400')

  // 关掉：整层 404，并且话说清楚（附属小插件没启用），不是 405/500
  const off = await call('/dsh-modpack-kit/api/settings', { method: 'POST', body: { patch: { showPluginTree: false } } })
  assert.equal(off.code, 200)
  const hidden = await call('/dsh-modpack-kit/api/tree/plugin')
  assert.equal(hidden.code, 404, '关掉插件树后要 404')
  assert.ok(String(hidden.data.error || '').includes('附属小插件没启用'), '关掉时要说明是附属小插件没启用')
  await call('/dsh-modpack-kit/api/settings', { method: 'POST', body: { patch: { showPluginTree: true } } })
  const back = await call('/dsh-modpack-kit/api/tree/plugin')
  assert.equal(back.code, 200, '再打开要能恢复')
})

await step('界面风格：经典（改版前）不注入任何颜色，切回新版颜色回来', async () => {
  const back = await call('/dsh-modpack-kit/api/settings', { method: 'POST', body: { patch: { themeId: 'mist', uiStyle: 'classic' } } })
  assert.equal(back.code, 200, '切到经典')
  const classic = await call('/dsh-modpack-kit/api/status')
  assert.equal(classic.data.uiStyle, 'classic', '状态要标 classic')
  assert.deepEqual(classic.data.theme.vars, {}, '经典模式一个颜色变量都不给')
  const again = await call('/dsh-modpack-kit/api/settings', { method: 'POST', body: { patch: { uiStyle: 'new', themeId: 'forest' } } })
  assert.equal(again.code, 200, '切回新版，主题也摆回默认（这步会改配置，要还原干净）')
  const fresh = await call('/dsh-modpack-kit/api/status')
  assert.equal(fresh.data.uiStyle, 'new')
  assert.ok(fresh.data.theme.vars['--mp-primary'], '新版要把颜色变量给回来')
})

await step('配色：status 带预设与变量，改成自定义 / 跟宿主原生都能落库', async () => {
  const base = await call('/dsh-modpack-kit/api/status')
  assert.equal(base.data.theme.id, 'forest', '默认是墨绿')
  assert.equal(base.data.theme.primary, '#2E7D6B', '默认主色')
  assert.equal(base.data.themePresets.length, 4, '四套预设（雾蓝保留、只是不推荐）')
  assert.ok(base.data.theme.vars['--mp-accent'], '要带算好的变量')

  const custom = await call('/dsh-modpack-kit/api/settings', { method: 'POST', body: { patch: { themeId: 'custom', themePrimary: '#112233', themeAccent: '#445566' } } })
  assert.equal(custom.code, 200, '改自定义色')
  const afterCustom = await call('/dsh-modpack-kit/api/status')
  assert.equal(afterCustom.data.theme.id, 'custom')
  assert.equal(afterCustom.data.theme.primary, '#112233')
  assert.equal(afterCustom.data.theme.vars['--mp-accent'], '#445566')

  const native = await call('/dsh-modpack-kit/api/settings', { method: 'POST', body: { patch: { themeId: 'native' } } })
  assert.equal(native.code, 200, '切回跟宿主原生')
  const afterNative = await call('/dsh-modpack-kit/api/status')
  assert.deepEqual(afterNative.data.theme.vars, {}, '跟宿主原生时一个变量都不注入')

  // 坏值要被洗干净，不能把界面弄花
  const dirty = await call('/dsh-modpack-kit/api/settings', { method: 'POST', body: { patch: { themeId: 'nonsense', themePrimary: 'red' } } })
  assert.equal(dirty.code, 200)
  const afterDirty = await call('/dsh-modpack-kit/api/status')
  assert.equal(afterDirty.data.theme.id, 'forest', '不认识的主题退回墨绿')
  assert.equal(afterDirty.data.theme.primary, '#2E7D6B', '坏颜色退回预设色')
})

await step('配色：保存那一刻就把新变量回给界面（不用刷新），经典模式一个都不给', async () => {
  const save = await call('/dsh-modpack-kit/api/settings', { method: 'POST', body: { patch: { uiStyle: 'new', themeId: 'custom', themePrimary: '#1B7BE8', themeAccent: '#16C2C8' } } })
  assert.equal(save.code, 200, '保存配色')
  assert.ok(save.data.theme && save.data.theme.vars, '保存的响应里就要带 theme.vars')
  assert.equal(save.data.theme.vars['--mp-primary'], '#1B7BE8', '主色变量当场回给界面')
  assert.equal(save.data.theme.vars['--mp-page-grad'] !== undefined, true, '页底渐变也要一起回')
  assert.equal(save.data.theme.themed, true, 'themed 标记：整片上色')
  assert.equal(save.data.uiStyle, 'new')
  assert.ok(Array.isArray(save.data.themePresets) && save.data.themePresets.length === 4, '顺便把预设清单带上')

  const classic = await call('/dsh-modpack-kit/api/settings', { method: 'POST', body: { patch: { uiStyle: 'classic' } } })
  assert.equal(classic.code, 200)
  assert.deepEqual(classic.data.theme.vars, {}, '经典模式不注入任何颜色')
  assert.equal(classic.data.theme.themed, false)
  const back = await call('/dsh-modpack-kit/api/settings', { method: 'POST', body: { patch: { uiStyle: 'new', themeId: 'forest' } } })
  assert.equal(back.code, 200)
  assert.equal(back.data.theme.vars['--mp-primary'], '#2E7D6B', '切回新版颜色立刻回来')
  // 雾蓝还在，只是不再是推荐、也不再是默认
  const legacy = await call('/dsh-modpack-kit/api/settings', { method: 'POST', body: { patch: { themeId: 'mist' } } })
  assert.equal(legacy.code, 200)
  assert.equal(legacy.data.theme.id, 'mist', '选雾蓝就是雾蓝')
  assert.equal(legacy.data.theme.vars['--mp-primary'], '#1B7BE8', '雾蓝的主色要回来')
})

await step('测试模式：写本机与联网的入口都只演流程，不真动手', async () => {
  const dirBefore = (await call('/dsh-modpack-kit/api/packs')).data.items.map((item) => item.name).sort()
  const on = await call('/dsh-modpack-kit/api/settings', { method: 'POST', body: { patch: { testMode: true } } })
  assert.equal(on.code, 200, '打开测试模式')
  const status = await call('/dsh-modpack-kit/api/status')
  assert.equal(status.data.testMode, true, '状态里要能看出测试模式开着')

  // 打包：走同一套流程，但回 test:true 且 packs 目录里不该多出文件
  const packed = await call('/dsh-modpack-kit/api/pack', { method: 'POST', body: { selection: [{ name: 'dsh-modpack-kit', choice: 'preset' }], options: { strategy: 'lite', name: '测试模式包' } } })
  assert.equal(packed.code, 200, '测试模式打包也要 200')
  assert.equal(packed.data.test, true, '打包结果要标 test')
  assert.ok(String(packed.data.note || '').includes('测试模式'), 'note 要说清是测试模式')
  const dirAfter = (await call('/dsh-modpack-kit/api/packs')).data.items.map((item) => item.name).sort()
  assert.deepEqual(dirAfter, dirBefore, '测试模式打包不该往 packs 目录写文件')

  // 删除安装包：不删
  const removed = await call('/dsh-modpack-kit/api/packs/remove', { method: 'POST', body: { name: 'never-existed.dshpack' } })
  assert.equal(removed.code, 200, '测试模式下删除也走流程')
  assert.equal(removed.data.test, true)

  // 启停：不写插件市场那份状态
  const toggled = await call('/dsh-modpack-kit/api/plugins/toggle', { method: 'POST', body: { name: 'dsh-modpack-kit', enabled: false } })
  assert.equal(toggled.code, 200, '测试模式启停 200')
  assert.equal(toggled.data.test, true, '启停要标 test')
  const listed = await call('/dsh-modpack-kit/api/plugins')
  const self = listed.data.items.find((item) => item.name === 'dsh-modpack-kit')
  assert.ok(!self || self.enabled !== false, '测试模式不该把插件真的停用掉')

  const off = await call('/dsh-modpack-kit/api/settings', { method: 'POST', body: { patch: { testMode: false } } })
  assert.equal(off.code, 200, '关掉测试模式')
  const after = await call('/dsh-modpack-kit/api/status')
  assert.equal(after.data.testMode, false, '关掉后状态要跟着变')
})

console.log(report.join('\n'))
if (process.exitCode) console.log('host smoke: 有失败项')
else console.log('host smoke: 全部通过（' + report.length + ' 项）')
