/**
 * @file lib/community.mjs
 * @role 附属小插件「社区资源」的登记与开关解析：内置清单、是否被换成外部实现、当前是否启用
 * @sub 社区资源
 * @exports COMMUNITY_ID / COMMUNITY_API / readBuiltinManifest / resolveCommunity
 * @reads community/manifest.json、profile 里是否装了同名外部实现
 * @risk 关掉社区资源只该让社区那一层 404，不该影响打包/安装——判断错会把主体一起关掉
 * @touch 改接口版本要同步 community/manifest.json 与 lib/subplugins.mjs 的登记表
 * @since 0.3.0
 */

/**
 * 附属小插件（社区资源）的宿主侧支持。
 *
 * 只做两件事：
 *  1. 读内置清单 community/manifest.json，给 status.community 提供 builtin 信息；
 *  2. 看 profile 里有没有声明兼容的外部实现（包名 dsh-modpack-community + community.json），
 *     有就标成 external。外部实现只公开信息、不改主体行为，出问题也退得回内置。
 */
import fs from 'node:fs'
import path from 'node:path'

export const COMMUNITY_ID = 'dsh-modpack-community'
export const COMMUNITY_API = 1

const builtinManifest = new URL('../community/manifest.json', import.meta.url)

export function readBuiltinManifest() {
  try {
    return JSON.parse(fs.readFileSync(builtinManifest, 'utf8'))
  } catch {
    return { id: COMMUNITY_ID, apiVersion: COMMUNITY_API, name: '社区资源', routes: [] }
  }
}

function readExternal(profileDir) {
  if (!profileDir) return null
  const file = path.join(profileDir, 'node_modules', COMMUNITY_ID, 'community.json')
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (!raw || raw.id !== COMMUNITY_ID) return null
    const apiVersion = Number(raw.apiVersion)
    if (!Number.isFinite(apiVersion) || apiVersion < 1) return null
    return { raw, apiVersion, file }
  } catch {
    return null
  }
}

/**
 * @returns {{id: string, mode: 'builtin'|'external', apiVersion: number, version: string, enabled: boolean, reason?: string, routes: string[]}}
 */
export function resolveCommunity(profileDir, config = {}) {
  const builtin = readBuiltinManifest()
  const enabled = config.showModpackMarket !== false
  const apiVersion = Number(builtin.apiVersion) || COMMUNITY_API
  const external = readExternal(profileDir)
  if (external && external.apiVersion <= apiVersion) {
    return {
      id: COMMUNITY_ID,
      mode: 'external',
      apiVersion: external.apiVersion,
      version: String(external.raw.version || ''),
      enabled,
      routes: Array.isArray(builtin.routes) ? builtin.routes : [],
    }
  }
  return {
    id: COMMUNITY_ID,
    mode: 'builtin',
    apiVersion,
    version: '',
    enabled,
    ...(external ? { reason: '外部实现声明的 apiVersion 比宿主新（' + external.apiVersion + ' > ' + apiVersion + '），继续用内置实现' } : {}),
    routes: Array.isArray(builtin.routes) ? builtin.routes : [],
  }
}
