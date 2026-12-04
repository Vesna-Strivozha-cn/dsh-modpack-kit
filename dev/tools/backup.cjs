#!/usr/bin/env node
/**
 * 备份当前插件源码，供参考或恢复。
 *
 *   ELECTRON_RUN_AS_NODE=1 "/d/大肥鱼/DeepSeek Harness.exe" dev/tools/backup.cjs
 *
 * 行为：
 * - 目标目录 `../_backup/dsh-modpack-kit-<版本>-<时间戳>`（与历史备份同一命名）。
 * - 整棵源码树连同 .git 一起拷贝，跳过 node_modules 与临时文件。
 * - 写 `_BACKUP-MANIFEST.json`：每个文件的 size + sha256，另记 gitHead，恢复时能逐字节核对。
 * - 备份完在源仓库打一个轻量 tag `backup-<版本>-<时间戳>`（只在本机，不 push），方便之后 git diff。
 */
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const SKIP_DIRS = new Set(['node_modules', '.git/hooks', '.dsh-ops'])
const SKIP_FILES = new Set(['.DS_Store', 'Thumbs.db'])

function pkgVersion () {
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version
}

function stamp (d) {
  const p = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

function sha256 (file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

function copyTree (src, dst, manifest, rel = '') {
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    const relPath = rel ? `${rel}/${ent.name}` : ent.name
    const from = path.join(src, ent.name)
    const to = path.join(dst, ent.name)
    if (ent.isDirectory()) {
      if (SKIP_DIRS.has(ent.name) || SKIP_DIRS.has(relPath)) continue
      fs.mkdirSync(to, { recursive: true })
      copyTree(from, to, manifest, relPath)
    } else if (ent.isFile()) {
      if (SKIP_FILES.has(ent.name)) continue
      fs.copyFileSync(from, to)
      const st = fs.statSync(to)
      manifest.push({ path: relPath, size: st.size, sha256: sha256(to) })
    }
  }
}

function gitHead () {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim()
  } catch {
    return null
  }
}

function main () {
  const version = pkgVersion()
  const ts = stamp(new Date())
  const name = `dsh-modpack-kit-${version}-${ts}`
  const backupRoot = path.join(ROOT, '..', '_backup')
  const target = path.join(backupRoot, name)
  if (fs.existsSync(target)) throw new Error(`目标已存在：${target}`)

  fs.mkdirSync(target, { recursive: true })
  const manifest = []
  copyTree(ROOT, target, manifest)

  const total = manifest.reduce((n, f) => n + f.size, 0)
  const head = gitHead()
  fs.writeFileSync(path.join(target, '_BACKUP-MANIFEST.json'), JSON.stringify({
    createdAt: new Date().toISOString(),
    source: ROOT,
    backup: target,
    version,
    fileCount: manifest.length,
    bytes: total,
    gitHead: head,
    manifest
  }, null, 2))

  let tag = null
  if (head) {
    tag = `backup-${version}-${ts}`
    try {
      execFileSync('git', ['tag', '-f', tag, head], { cwd: ROOT, encoding: 'utf8' })
    } catch {
      tag = null
    }
  }

  console.log(`备份完成：${target}`)
  console.log(`  版本 ${version}　文件 ${manifest.length} 个　${(total / 1024 / 1024).toFixed(2)} MB`)
  console.log(`  gitHead ${head || '（不在 git 仓库里）'}${tag ? `　tag ${tag}` : ''}`)
}

main()
