/**
 * @file dev/tools/annotations.mjs
 * @role 把全仓源码头部的标注汇总成一份可读文档（docs/ANNOTATIONS.md），方便主人一页看完整套结构
 * @sub 标注汇总、代码地图、文档生成
 * @exports renderAnnotations
 * @reads 源码头部注释（经 lib/annotate.mjs 解析）
 * @writes docs/ANNOTATIONS.md
 * @risk 只读源码注释，改不到业务逻辑；但文件清单依赖 runtimeFiles 的目录白名单，新目录要同步
 * @touch lib/annotate.mjs 的 runtimeFiles / ANNOTATE_KEYS 变了要跟着改这里的分组与列
 * @since 0.3.0
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { collectAnnotations } from '../../lib/annotate.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

const GROUP_LABEL = {
  '': '入口（客户端与宿主）',
  lib: 'lib（服务端能力）',
  community: '附属小插件 · 社区资源',
  annotate: '附属小插件 · 代码标注',
  'plugin-tree': '附属小插件 · 插件树',
}

function groupOf(file) {
  const parts = file.split('/')
  return parts.length === 1 ? '' : parts[0]
}

export function renderAnnotations(collected) {
  const groups = new Map()
  for (const file of collected.files) {
    const key = groupOf(file.rel)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(file)
  }
  const lines = ['# 源码标注总表', '', '> 由 `dev/tools/annotations.mjs` 生成，别手改。每个文件头部的 `@file/@role/@sub/@exports/@risk/@touch` 汇总在这里。', '']
  for (const [key, files] of groups) {
    lines.push('## ' + (GROUP_LABEL[key] || key || '其它'), '')
    lines.push('| 文件 | 职责 | 能力 | 改这里会弄坏什么 |')
    lines.push('|---|---|---|---|')
    for (const file of files) {
      const cell = (value) => String(value || '').replace(/\|/gu, '\\|') || '—'
      lines.push('| `' + file.rel + '` | ' + cell(file.role) + ' | ' + cell(file.sub) + ' | ' + cell(file.risk) + ' |')
    }
    lines.push('')
  }
  return lines.join('\n')
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const collected = collectAnnotations(ROOT)
  const target = path.join(ROOT, 'docs', 'ANNOTATIONS.md')
  fs.writeFileSync(target, renderAnnotations(collected))
  console.log('annotated', collected.counts.annotated, '/', collected.files.length, '->', target)
}
