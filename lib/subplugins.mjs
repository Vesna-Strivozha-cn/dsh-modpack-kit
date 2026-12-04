/**
 * @file lib/subplugins.mjs
 * @role 附属小插件的登记处：谁有什么清单、归哪个设置开关、对外接口有哪些
 * @sub 登记表, 读清单, 算启用态, 汇总给 status 与设置页
 * @exports SUBPLUGINS, readSubManifest, readSubManifests, listSubplugins, findSubplugin, subEnabled
 * @uses lib/community.mjs（社区资源的 external 判定与它保持一致）
 * @reads <dir>/manifest.json（每个附属小插件一份，内置、只读）
 * @writes 不写任何文件
 * @risk 表里少一项 = 那个小插件没被挂载、界面也看不见；configKey 写错 = 开关点了没用
 * @touch 新增附属小插件 → 这里加一行 + 建 <dir>/manifest.json + index.js 挂路由 + client.js 设置页自动列出
 * @since 0.2.6
 */
import fs from 'node:fs'
import path from 'node:path'
import { resolveCommunity } from './community.mjs'

// 三个附属小插件，一个插件一条：dir 是插件根下的目录名，configKey 是设置里那个开关。
export const SUBPLUGINS = [
  {
    id: 'dsh-modpack-community',
    dir: 'community',
    label: '社区资源',
    note: '浏览/下载/上传整合包，接入插件市场',
    configKey: 'showModpackMarket',
    since: '0.2.3',
  },
  {
    id: 'dsh-modpack-annotate',
    dir: 'annotate',
    label: '代码标注',
    note: '读源码头部的标注，列文件职责与改动注意事项',
    configKey: 'showAnnotate',
    since: '0.2.6',
  },
  {
    id: 'dsh-modpack-plugin-tree',
    dir: 'plugin-tree',
    label: '插件树',
    note: 'AE2 式插件树与兼容树，按声明拼出来',
    configKey: 'showPluginTree',
    since: '0.2.6',
  },
]

const cache = new Map()

/** 读一个附属小插件的清单；读不到就用登记表里那点信息兜底。 */
export function readSubManifest(root, entry) {
  const file = path.join(root, entry.dir, 'manifest.json')
  let stat = null
  try {
    stat = fs.statSync(file)
  } catch {
    stat = null
  }
  const key = file + '|' + (stat ? stat.mtimeMs : 0)
  if (cache.has(key)) return cache.get(key)
  let manifest = {}
  try {
    manifest = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    manifest = {}
  }
  const merged = {
    id: String(manifest.id || entry.id),
    name: String(manifest.name || entry.label),
    apiVersion: Number(manifest.apiVersion) || 1,
    builtin: manifest.builtin !== false,
    standalone: manifest.standalone !== false,
    configKey: String(manifest.configKey || entry.configKey || ''),
    since: String(manifest.since || entry.since || ''),
    routes: Array.isArray(manifest.routes) ? manifest.routes.filter((item) => typeof item === 'string') : [],
    ui: manifest.ui || {},
    note: String(manifest.note || entry.note || ''),
    dir: entry.dir,
    entryLabel: entry.label,
  }
  // 只留最近 8 个清单的解析结果：够用，也不会一直涨
  if (cache.size > 8) cache.clear()
  cache.set(key, merged)
  return merged
}

/** 全部清单（按登记表顺序，代码地图与插件树都按这个顺序）。 */
export function readSubManifests(root) {
  return SUBPLUGINS.map((entry) => readSubManifest(root, entry)).filter(Boolean)
}

export function findSubplugin(root, idOrDir) {
  const entry = SUBPLUGINS.find((item) => item.id === idOrDir || item.dir === idOrDir)
  if (!entry) return null
  return readSubManifest(root, entry)
}

/** 这个附属小插件现在算不算开着（设置开关 + 外部实现合并后的结果）。 */
export function subEnabled(manifest, config = {}) {
  if (!manifest) return false
  if (!manifest.configKey) return true
  return config[manifest.configKey] !== false
}

/**
 * 设置页与 status 用：每个附属小插件现在什么状态、有多少接口、是内置还是外部实现。
 * @returns {Array<{id,name,label,note,dir,apiVersion,enabled,standalone,mode,version,routes,configKey,since,ui}>}
 */
export function listSubplugins(root, profileDir, config = {}) {
  const out = []
  for (const entry of SUBPLUGINS) {
    const manifest = readSubManifest(root, entry)
    if (!manifest) continue
    let mode = 'builtin'
    let version = ''
    if (manifest.id === 'dsh-modpack-community') {
      try {
        const resolved = resolveCommunity(profileDir, config)
        mode = resolved.mode
        version = resolved.version || ''
      } catch {
        mode = 'builtin'
      }
    }
    out.push({
      id: manifest.id,
      name: manifest.name,
      label: manifest.label || entry.label,
      note: manifest.note || entry.note || '',
      dir: manifest.dir,
      apiVersion: manifest.apiVersion,
      enabled: subEnabled(manifest, config),
      standalone: manifest.standalone,
      mode,
      version,
      routes: manifest.routes,
      routeCount: manifest.routes.length,
      configKey: manifest.configKey,
      since: manifest.since,
      ui: manifest.ui,
    })
  }
  return out
}
