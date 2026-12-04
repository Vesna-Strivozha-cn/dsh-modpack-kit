/**
 * @file plugin-tree/index.mjs
 * @role 「插件树」附属小插件：对外给出插件树与兼容树两份数据（都是按声明拼的，不跑别人代码）
 * @sub 两条只读接口, 3 秒缓存避免拖动时反复拼图, 数据只有节点与连线
 * @exports TREE_ID, TREE_API, treeRoutes
 * @api /dsh-modpack-kit/api/tree/plugin（GET）, /dsh-modpack-kit/api/tree/compat（GET）
 * @uses ../lib/plugin-graph.mjs（拼图全在那儿）, ../lib/subplugins.mjs（清单与开关）
 * @reads 本插件 package.json、三个附属小插件 manifest.json、<profile>/node_modules 下每个包的 package.json
 * @writes 不写任何文件
 * @risk 兼容判定只看声明；已装包多时（100+）每次重新扫 package.json 会慢，这里用 3 秒缓存顶住连续拖动
 * @touch 改节点字段 → 同步 client.js 的 PluginTree 渲染与 test/run.mjs 的断言
 * @since 0.2.6
 */
import { buildPluginTree, buildCompatTree } from '../lib/plugin-graph.mjs'

export const TREE_ID = 'dsh-modpack-plugin-tree'
export const TREE_API = 1

const TTL = 3000
let memo = { key: '', at: 0, value: null }

/**
 * 缓存键：插件根 + profile 目录 + 三个开关。开关变了要立刻重拼（树里要显示谁被关掉）。
 */
function cacheKey(root, profileDir, config) {
  return [root, profileDir || '', config.showModpackMarket === false ? 0 : 1, config.showAnnotate === false ? 0 : 1, config.showPluginTree === false ? 0 : 1].join('|')
}

/**
 * @param {{root: string, context: () => {profileDir: string, config: object}}} options
 *   context 每次请求都取一次：设置里改了开关、换了 profile，下一张树就应该反映出来。
 */
export function treeRoutes({ root, context }) {
  const read = (kind) => {
    const { profileDir, config } = context()
    const key = cacheKey(root, profileDir, config) + '|' + kind
    const now = Date.now()
    if (memo.key === key && now - memo.at < TTL) return memo.value
    const value = kind === 'compat' ? buildCompatTree(root, profileDir, config) : buildPluginTree(root, profileDir, config)
    memo = { key, at: now, value }
    return value
  }
  return [
    { path: '/tree/plugin', methods: ['GET'], run: async () => read('plugin') },
    { path: '/tree/compat', methods: ['GET'], run: async () => read('compat') },
  ]
}
