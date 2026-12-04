/**
 * @file plugin-tree/index.mjs
 * @role 「插件树」附属小插件：给出「某个插件」的候选清单、相关性树与兼容树（全按声明拼，不跑别人代码）
 * @sub 三条只读接口, 3 秒缓存避免拖动时反复拼图, 勾选多个插件就多根展开
 * @exports TREE_ID, TREE_API, treeRoutes
 * @api /dsh-modpack-kit/api/tree/plugins（GET）, /dsh-modpack-kit/api/tree/plugin?names=a,b（GET）, /dsh-modpack-kit/api/tree/compat?names=a,b（GET）
 * @uses ../lib/plugin-graph.mjs（拼图全在那儿）, ../lib/market-catalog.mjs（市场里支持哪些插件）
 * @reads 本插件 package.json、三个附属小插件 manifest.json、<profile>/node_modules 下每个包的 package.json、市场目录缓存（只读）
 * @writes 不写任何文件
 * @risk 兼容判定只看声明；已装包多时（100+）每次重新扫 package.json 会慢，这里用 3 秒缓存顶住连续拖动
 * @touch 改节点字段 → 同步 client.js 的 PluginTreeOverlay 渲染与 test/run.mjs 的断言
 * @since 0.3.0
 */
import { buildRelations, compatOf, listTreeCandidates } from '../lib/plugin-graph.mjs'
import { readIndex } from '../lib/market-catalog.mjs'

export const TREE_ID = 'dsh-modpack-plugin-tree'
export const TREE_API = 1

const TTL = 3000
const memo = new Map()

/** 勾了谁很重要：同一个缓存里不能把 A 的树当成 B 的。 */
function queryNames(req) {
  try {
    const url = new URL(String((req && req.url) || '/'), 'http://dsh.local')
    const raw = url.searchParams.get('names') || ''
    return raw.split(',').map((item) => item.trim()).filter(Boolean).slice(0, 12)
  } catch {
    return []
  }
}

function cacheKey(root, profileDir, config, kind, names) {
  return [
    root,
    profileDir || '',
    kind,
    names.join(','),
    config.showModpackMarket === false ? 0 : 1,
    config.showAnnotate === false ? 0 : 1,
    config.showPluginTree === false ? 0 : 1,
  ].join('|')
}

/**
 * @param {{root: string, context: () => {profileDir: string, config: object}}} options
 *   context 每次请求都取一次：设置里改了开关、换了 profile，下一张树就应该反映出来。
 */
export function treeRoutes({ root, context }) {
  const read = (kind, names) => {
    const { profileDir, config } = context()
    const key = cacheKey(root, profileDir, config, kind, names)
    const now = Date.now()
    const hit = memo.get(key)
    if (hit && now - hit.at < TTL) return hit.value
    let value
    if (kind === 'plugins') {
      value = listTreeCandidates(root, profileDir, config, readIndex(config))
    } else if (kind === 'compat') {
      value = compatOf(buildRelations(root, profileDir, config, names))
    } else {
      value = buildRelations(root, profileDir, config, names)
    }
    memo.set(key, { at: now, value })
    for (const [oldKey, row] of memo) if (now - row.at > TTL * 4) memo.delete(oldKey)
    return value
  }
  return [
    { path: '/tree/plugins', methods: ['GET'], run: async (req) => read('plugins', queryNames(req)) },
    { path: '/tree/plugin', methods: ['GET'], run: async (req) => read('relations', queryNames(req)) },
    { path: '/tree/compat', methods: ['GET'], run: async (req) => read('compat', queryNames(req)) },
  ]
}
