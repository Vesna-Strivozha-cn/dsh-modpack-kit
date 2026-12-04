/**
 * @file lib/repack.mjs
 * @role 轻量重打包：只改清单里的几个字段（简介、分类、封面…），其余字节原样保留
 * @sub 社区资源上传、改词条
 * @exports rewritePackManifest
 * @reads 原 .dshpack 的字节
 * @risk 这是「改过的包还能不能被装」的关键：zip 里其它条目的压缩方式与顺序不能乱动
 * @touch 改字段要同步 lib/manifest.mjs 的 schema 与上传面板的输入项
 * @since 0.2.6
 */

import { readZip, readZipText, writeZip } from './zip.mjs'
import { MANIFEST_NAME, buildReadme, sha256 } from './manifest.mjs'

/**
 * 上传前允许改「名称 / 作者 / 简介 / 主页」。
 *
 * 目录那边只认包里的 dsh-modpack.json，所以这里不另存一份「覆盖字段」，
 * 而是原地改写包内的清单、按新清单重写 README.txt，再把 integrity.json 重算一遍——
 * 上传出去的包、目录里显示的条目、别人装的时候看到的名字，三处才会一致。
 */
export function rewritePackManifest(bytes, edits = {}) {
  const entries = readZip(bytes)
  const manifestIndex = entries.findIndex((entry) => entry.name === MANIFEST_NAME)
  if (manifestIndex < 0) throw new Error('包里没有 ' + MANIFEST_NAME)
  const raw = JSON.parse(readZipText(entries, MANIFEST_NAME) || '{}')

  const next = { ...raw }
  const patch = {}
  for (const key of ['name', 'author', 'description', 'homepage']) {
    if (typeof edits[key] !== 'string') continue
    const value = edits[key].trim()
    if (!value || value === String(raw[key] || '')) continue
    patch[key] = value
  }
  if (Object.keys(patch).length === 0) return { buffer: bytes, manifest: raw, changed: false, patch }

  Object.assign(next, patch, { updatedAt: new Date().toISOString() })
  const manifestBuf = Buffer.from(JSON.stringify(next, null, 2), 'utf8')
  entries[manifestIndex] = { name: MANIFEST_NAME, data: manifestBuf }

  // README.txt 是从清单生成的：名字/作者/简介改了，这份也要跟着改，否则包里两份说法
  const readmeIndex = entries.findIndex((entry) => entry.name === 'README.txt')
  if (readmeIndex >= 0) {
    entries[readmeIndex] = { name: 'README.txt', data: Buffer.from(buildReadme(next), 'utf8') }
  }

  // integrity 覆盖除自身外的所有条目：改过哪个条目就重算哪个
  const integrityIndex = entries.findIndex((entry) => entry.name === 'integrity.json')
  if (integrityIndex >= 0) {
    const old = JSON.parse(readZipText(entries, 'integrity.json') || '{}')
    const files = {}
    for (const entry of entries) {
      if (entry.name === 'integrity.json') continue
      files[entry.name] = sha256(entry.data)
    }
    const integrity = {
      generatedAt: new Date().toISOString(),
      algorithm: 'sha256',
      files,
      ...(old.root ? { root: old.root } : {}),
    }
    entries[integrityIndex] = { name: 'integrity.json', data: Buffer.from(JSON.stringify(integrity, null, 2), 'utf8') }
  }

  const buffer = writeZip(entries.map((entry) => ({ name: entry.name, data: entry.data })))
  return { buffer, manifest: next, changed: true, patch }
}
