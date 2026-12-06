/**
 * @file dev/tools/cli-stub.cjs
 * @role 测试用的「假 dsh CLI」：按 DSH_MODPACK_STUB_MODE 演 add/remove，往临时 profile 的 node_modules 里写 package.json
 * @sub 让安装/更新/重装逻辑能在没有网络、没有 pnpm 的情况下被测到（真的会成功、真的会不动、真的会失败三种）
 * @api 由 lib/profile.mjs 在 DSH_MODPACK_CLI_STUB 指向本文件时调用：node cli-stub.cjs plugin --profile <名字> add|remove <spec>
 * @uses 读环境变量 DSH_MODPACK_STUB_MODE、DSH_MODPACK_STUB_PROFILE_DIR
 * @writes 只写 DSH_MODPACK_STUB_PROFILE_DIR 下的 node_modules
 * @risk 这是测试替身：绝不能在正常运行里被启用，否则会把「装了什么」全说谎
 * @touch 改 add/remove 的行为要同步 test/run.mjs 里那组安装/更新用例
 * @since 0.3.1
 */
const fs = require('node:fs')
const path = require('node:path')

const args = process.argv.slice(2)
const verb = args.find((arg) => arg === 'add' || arg === 'remove') || ''
const verbAt = args.indexOf(verb)
const spec = verbAt >= 0 ? args[verbAt + 1] || '' : ''
const profileDir = String(process.env.DSH_MODPACK_STUB_PROFILE_DIR || '')
const mode = String(process.env.DSH_MODPACK_STUB_MODE || 'bump')
if (!profileDir) { process.stderr.write('stub: 没有 profile 目录\n'); process.exit(2) }

const parseSpec = (text) => {
  const at = text.lastIndexOf('@')
  if (at > 0) return { name: text.slice(0, at), version: text.slice(at + 1) }
  return { name: text, version: '' }
}
const writePkg = (name, version) => {
  const dir = path.join(profileDir, 'node_modules', name)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name, version }, null, 2))
}
const readVersion = (name) => {
  try { return JSON.parse(fs.readFileSync(path.join(profileDir, 'node_modules', name, 'package.json'), 'utf8')).version } catch { return '' }
}

if (mode === 'fail') { process.stderr.write('stub: 模拟 CLI 失败\n'); process.exit(1) }

// 模拟 pnpm 的发布冷却：没带 PNPM_CONFIG_MINIMUM_RELEASE_AGE=0 就报成熟度错误，
// 带了才真的装 —— 对齐插件市场 withHoistRecovery 的重试路径。
const releaseAgeOff = String(process.env.PNPM_CONFIG_MINIMUM_RELEASE_AGE || '') === '0'
if (mode === 'young' && !releaseAgeOff) {
  process.stderr.write('ERR_PNPM_NO_MATURE_MATCHING_VERSION  No matching version found for ' + spec + '\n')
  process.exit(1)
}

// 部分版本的真 CLI 在 remove 时会把配置层里那行（连同它的 config）一起删掉，
// 这里照样模拟：测试要证明「重装前抄下来的配置块会被补回去」。
const stripPatchBlock = (name) => {
  const file = path.join(profileDir, 'cordis.patch.yml')
  let text = ''
  try { text = fs.readFileSync(file, 'utf8') } catch { return }
  const lines = text.split(/\r?\n/)
  const starts = []
  for (let i = 0; i < lines.length; i += 1) if (/^-(?:\s|$)/.test(lines[i])) starts.push(i)
  const keep = []
  let cursor = 0
  for (let index = 0; index < starts.length; index += 1) {
    const start = starts[index]
    const end = index + 1 < starts.length ? starts[index + 1] : lines.length
    const block = lines.slice(start, end).join('\n')
    const idMatch = /^-\s+id:\s*(.+)$/m.exec(block)
    const id = idMatch ? idMatch[1].trim().replace(/^['"]|['"]$/g, '') : ''
    const nameMatch = /^\s+name:\s*(.+)$/m.exec(block)
    const pkg = nameMatch ? nameMatch[1].trim().replace(/^['"]|['"]$/g, '') : ''
    if (id === name || pkg === name) { keep.push(...lines.slice(cursor, start)); cursor = end }
  }
  keep.push(...lines.slice(cursor))
  const next = keep.join('\n').replace(/\s+$/, '')
  fs.writeFileSync(file, next === '' ? '[]\n' : next + '\n')
}

if (verb === 'remove') {
  stripPatchBlock(parseSpec(spec).name)
  const { name } = parseSpec(spec)
  fs.rmSync(path.join(profileDir, 'node_modules', name), { recursive: true, force: true })
  process.stdout.write('stub: removed ' + name + '\n')
  process.exit(0)
}

if (verb === 'add') {
  const { name, version } = parseSpec(spec)
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(name)) { process.stderr.write('stub: 包名不合法\n'); process.exit(1) }
  const current = readVersion(name)
  if (mode === 'same') {
    // 模拟「命令行说成功、版本没动」（真实世界里 lockfile / 缓存都会这样）
    writePkg(name, current || '0.0.1')
    process.stdout.write('Already up to date\n')
    process.exit(0)
  }
  writePkg(name, version || '9.9.9')
  process.stdout.write('stub: added ' + name + '@' + (version || '9.9.9') + '\n')
  process.exit(0)
}

process.stderr.write('stub: 不认识的命令 ' + args.join(' ') + '\n')
process.exit(2)
