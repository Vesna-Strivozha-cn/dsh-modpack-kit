/**
 * @file index.js
 * @role 宿主半边：注册所有 /dsh-modpack-kit/api/* 路由、跑打包/安装/重装任务队列、给悬浮窗供数据、挂载附属小插件与内部标注工具的路由表
 * @sub 打包、安装、插件管理（含与插件市场同步的分组管理）、社区资源、代码标注（内部工具）、插件树、任务队列、悬浮窗数据、agent 守卫（更新/重装/启停前问一句）
 * @exports api:route / api:createJob / api:publicJob / api:pruneJobs / api:mountSubRoutes / api:subRoute
 * @reads profile（.dsh/profiles/<名字>）、插件自己的 config.json 与 packs/、各附属小插件的 manifest.json
 * @writes 只写插件自己的状态目录与整合包文件；装插件、改启用态一律交给 lib/install.mjs 与 lib/plugin-manager.mjs
 * @risk 路由名与 client.js 里的 api() 调用必须一一对应，改一个不改另一个就是 404；任务队列的状态机（running/paused/done/failed/cancelled）被悬浮窗与测试同时盯着
 * @touch 改路由要同步 client.js、test/host-smoke.mjs、dev/tools/verify.cjs 的路由清单与 docs/CODE-MAP.md；改任务字段要同步 publicJob 与客户端的 JobDock；
 *   动「哪些操作要先问 agent」要同步 lib/agent-guard.mjs 与 client.js 的 withAgentConfirm
 * @since 0.3.0
 */

/**
 * dsh-modpack-kit —— Host 侧。
 *
 * 改之前先看 docs/CODE-MAP.md（功能 → 符号 → grep 示例；路由表也在那里自动生成）。
 * 路由体写法：if (!needPost(req, res)) return + await readJsonBody(req)，不要再包 fenced()。
 *
 * 只做四件事：把本机状况喂给页面、在内存里打包、在安装前把包拆开看清楚、调官方 CLI 装。
 * 所有网络请求走 lib/registry 的白名单与体积上限；所有文件写入落在 <DSH_HOME>/dsh-modpack。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
import { randomBytes, createHash } from 'node:crypto'
import { loadConfig, saveConfig, pathsFor, profileName, readHistory, appendHistory, clearHistory, removeHistory, appendLog, ensureDir, slugify, DEFAULT_CONFIG } from './lib/store.mjs'
import { listInstalled, dshVersion, readProfilePackage, readBundles, runDshPlugin } from './lib/profile.mjs'
import { startCreep } from './lib/progress.mjs'
import { downloadPackage, npmMetadata, npmLatestVersion, pickVersion, fetchLimited, relativeTime, probeRegistry } from './lib/registry.mjs'
import { buildPack, PackRefused } from './lib/pack.mjs'
import { inspectPackBuffer, installPack, readPackFromUrl } from './lib/install.mjs'
import { checkCompatibility } from './lib/compat.mjs'
import { readMarketGroups, groupViews, mutateMarketGroups } from './lib/groups.mjs'
import { classifyPlugin } from './lib/classify.mjs'
import { groupFindings } from './lib/scan.mjs'
import { catalogSummary, searchCatalog, syncCatalog, categoryMapFor, lookupPlugins } from './lib/market-catalog.mjs'
import { CATEGORY_FALLBACK, marketSummary, searchMarket, syncMarket, findMarketPack, fetchMarketPack } from './lib/modpack-catalog.mjs'
import { resolveCommunity } from './lib/community.mjs'
import { findSubplugin, subEnabled, listSubplugins } from './lib/subplugins.mjs'
import { guardPayload, runningAgentIds as guardIds } from './lib/agent-guard.mjs'
import { listManaged, setPluginEnabled, reinstallPlugin, removePlugin, resolveReinstallVersion, revealPluginDir, revealPluginsRoot, isValidPluginName, isValidVersion, pluginIcon, updatableItems, updatePlugins, applyUpdateCheckOverlay } from './lib/plugin-manager.mjs'
import { enrichUpdatesFromRegistry } from './lib/update-check.mjs'
import { inspectPeerNeeds, fixPeerDependencies } from './lib/plugin-deps.mjs'
import { compareVersions } from './lib/semver.mjs'
import { whoAmI, openPackPullRequest, entryFileName, packFileName, ensureRelease, uploadReleaseAsset } from './lib/github.mjs'
import { themeActive, themeOf, themeVars, themeOptions } from './lib/theme.mjs'
import { parseYaml } from './lib/yamlish.mjs'
import { readPatch } from './lib/profile.mjs'
import { buildReadme } from './lib/manifest.mjs'
import { rewritePackManifest } from './lib/repack.mjs'
import { testModeOn, playTestJob, testNote, testStepsFor } from './lib/testmode.mjs'
import { sendJson as json, readRawBody, readJsonBody, MAX_DROP_BODY } from './lib/http.mjs'

const VERSION = (() => {
  try { return JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version || '0.0.0' } catch { return '0.0.0' }
})()
// 插件自己的根目录：附属小插件读源码标注、读清单都从这里出发（不许由请求决定）
const ROOT = path.dirname(fileURLToPath(import.meta.url))
// 这份代码是什么时候被加载进进程的：客户端用「磁盘文件比它新」来判断要不要提示重启。
const LOADED_AT = Date.now()
// 只看自己这层的入口文件，够用来判断「磁盘上有人改过、但这一份还是旧的」
const RUNTIME_FILES = ['index.js', 'client.js', 'lib/subplugins.mjs', 'lib/theme.mjs', 'community/index.mjs', 'annotate/index.mjs', 'plugin-tree/index.mjs']

function runtimeFreshness() {
  let newest = 0
  let newestFile = ''
  for (const rel of RUNTIME_FILES) {
    try {
      const st = fs.statSync(path.join(ROOT, rel))
      if (st.mtimeMs > newest) { newest = st.mtimeMs; newestFile = rel }
    } catch {}
  }
  return { loadedAt: LOADED_AT, newestMtime: Math.round(newest), newestFile, stale: newest > LOADED_AT + 1500 }
}
const PENDING_TTL = 30 * 60 * 1000
const PENDING_MAX = 4
const PENDING_BYTES = 512 * 1024 * 1024


export default {
  name: 'dsh-modpack-kit',
  inject: ['webServer'],
  apply(ctx) {
    let config = loadConfig()
    // 最近一次「检查更新」的结果（含 npm registry 的较新版本）；插件列表接口会把它叠到目录结果上，
    // 否则刷新页面后 npm 侧查到的更新又显示不出来了。
    let lastUpdateCheck = null
    let pending = new Map()
    const disposers = []
    const log = (...args) => { try { console.log('[dsh-modpack-kit]', ...args) } catch {} }

    const profileDir = () => pathsFor(config).profile
    // 宿主插件管理（DSH 官方）实时状态：listBundles 里有真实 enabled 与加载错误。
    // 拿不到服务（例如宿主旧版）时返回空数组，调用方退回本地文件判断。
    const hostBundles = async () => {
      try {
        const pm = ctx.get('pluginManager')
        if (!pm || typeof pm.listBundles !== 'function') return []
        const rows = await pm.listBundles()
        return Array.isArray(rows) ? rows : []
      } catch { return [] }
    }

    const snapshot = () => {
      const dir = profileDir()
      let installed = []
      let version = ''
      let bundles = []
      let error = ''
      try {
        installed = listInstalled(dir)
        version = dshVersion(dir)
        bundles = readBundles(readProfilePackage(dir))
      } catch (e) {
        error = String((e && e.message) || e)
      }
      let catalog = null
      try { catalog = catalogSummary(config) } catch {}
      // 词条分类以插件市场为准；市场目录里没有的（本机私有插件）才退回本地猜测
      let marketCategories = {}
      try { marketCategories = categoryMapFor(config, installed.map((p) => p.name)) } catch {}
      // 只列 profile 直接声明的插件；插件自带的内部子包由父包带进来，单独列出会被重复打包
      const direct = installed.filter((p) => p.isPlugin && p.isDirect)
      // 插件市场的分组（只读人家 profile 下的 state.json）：整理信息，不决定启用状态
      let groups = []
      let ungrouped = direct.map((p) => p.name)
      let groupSource = 'none'
      try {
        const market = readMarketGroups(dir)
        const views = groupViews(direct, market)
        // 分组只用来整理与批量勾选，不再在组头算兼容：装之前的兼容检查有单独的列表
        groups = views.groups.map((group) => ({ name: group.name, members: group.members, missing: group.missing }))
        ungrouped = views.ungrouped
        groupSource = market.present ? 'market' : 'none'
      } catch {}
      return {
        ok: !error,
        error,
        version,
        platform: process.platform,
        node: process.version,
        electron: process.versions.electron || '',
        dshVersion: version,
        pluginVersion: VERSION,
        // 测试模式：界面据此在顶部挂一个橙色标记，免得有人以为真装了东西
        testMode: testModeOn(config),
        runningAgents: guardIds(ctx.get('agents')).ids,
        agentGuardAvailable: guardIds(ctx.get('agents')).available,
        // 配色：id + 两个实色 + 算好的 CSS 变量，界面直接挂到 :root 上。
        // native（跟宿主黑白）时 vars 是空的，界面据此什么都不注入。
        theme: (() => {
          const theme = themeOf(config)
          // 界面风格选「经典（改版前）」时干脆不给变量：客户端就算漏判也注入不了颜色
          return { ...theme, vars: config.uiStyle === 'classic' ? {} : themeVars(theme), themed: themeActive(theme, config.uiStyle) }
        })(),
        themePresets: themeOptions(),
        // 界面风格：classic = 改版前的界面（客户端据此不注入配色、设置页回平铺列表）
        uiStyle: config.uiStyle === 'classic' ? 'classic' : 'new',
        profile: profileName(config),
        paths: pathsFor(config),
        catalog,
        // 社区资源（自建目录）：只读缓存，界面拿摘要与首页；真正的搜索走 /market/search
        modpackMarket: (() => {
          try { return marketSummary(config) } catch { return { present: false, stale: true, count: 0, categories: [], repo: '' } }
        })(),
        // 附属小插件：mode=builtin 表示用插件内置实现；profile 里装了声明兼容的外部实现时是 external
        community: (() => {
          try { return resolveCommunity(dir, config) } catch { return null }
        })(),
        // 附属小插件清单：本插件下面挂着谁、各自几个接口、是内置还是外部实现、开没开
        subplugins: (() => {
          try { return listSubplugins(ROOT, dir, config) } catch { return [] }
        })(),
        // 磁盘上的文件是不是比运行中的这份新：界面据此提示「重启 DSH 才生效」
        runtime: (() => {
          try { return runtimeFreshness() } catch { return null }
        })(),
        placements: {
          settings: config.showInSettings !== false,
          sidebar: config.showInSidebar !== false,
          pluginsTab: config.showInPluginsTab === true,
        },
        installedTotal: installed.length,
        // 插件自带的内部子包（由父包依赖一起装进来）与残留包不单独列；只给数字，界面上说明一句
        installedHidden: installed.filter((p) => p.isPlugin && !p.isDirect).length,
        installedOrphans: installed.filter((p) => !p.isDirect && p.isOrphan).length,
        // 只列 profile 直接声明的插件；插件自带的内部子包（如壁纸引擎的 fonts/fx/glass…）由父包带进来，
        // 单独列出来会被重复打包、重复安装。
        installed: direct.map((p) => ({
          name: p.name,
          version: p.version,
          description: p.description || '',
          category: marketCategories[p.name] || classifyPlugin({ name: p.name, description: p.description || '' }).id,
          dirName: p.dirName,
          isBundle: p.isBundle,
          hasClient: p.hasClient,
          hasPatch: p.hasPatch,
          size: p.size,
        })),
        // 插件市场的分组：只是「哪些插件一起看」的整理信息，默认勾选逻辑完全不变
        groups,
        ungrouped,
        groupSource,
        market: (() => {
          const hit = installed.find((p) => p.name === 'dshmarket' || p.name === '@dsh-market/client')
          return { installed: Boolean(hit), name: hit ? hit.name : 'dshmarket', version: hit ? hit.version : '' }
        })(),
        bundled: bundles,
        config,
        defaults: DEFAULT_CONFIG,
        history: readHistory().slice(-12).reverse(),
      }
    }

    // DSH 路由的鉴权由宿主 webServer 负责（auth 默认 required，通过后把 peer 作为第三个参数传入）。
    // 本插件的接口全部是会改本机/联网的动作，只允许本机主人使用：带分享身份的访问一律拒绝。
    function route(pathname, handler) {
      disposers.push(ctx.webServer.register({
        kind: 'exact',
        path: pathname,
        auth: 'required',
        handler: async (req, res, peer) => {
          const principal = peer && peer.principal ? peer.principal : null
          if (!principal || principal.kind !== 'owner') {
            json(res, 403, { ok: false, code: 'forbidden', error: '只允许本机主人访问' })
            return
          }
          try {
            await handler(req, res)
          } catch (error) {
            const code = error && error.statusCode ? error.statusCode : 500
            try { json(res, code, { ok: false, error: String((error && error.message) || error) }) } catch {}
          }
        },
      }))
    }

    // —— 有 agent 在跑时先问一句（与插件市场 agents.js 同语义：只认 status === 'running'，
    //    服务读不到就当作没有在跑的，别把所有更新都堵死）——
    // 判定在 lib/agent-guard.mjs，这里只把 409 写回去。
    const blockedByAgents = (res, body, what) => {
      const payload = guardPayload(ctx.get('agents'), body, what)
      if (!payload) return false
      json(res, 409, payload)
      return true
    }

    const needPost = (req, res) => {
      if (req.method === 'POST') return true
      json(res, 405, { ok: false, error: '只接受 POST' })
      return false
    }

    // 社区资源是「整合包」的附属小插件：关掉它的时候，那几条接口统一回 404
    // （不是 405/500），界面据此提示「去设置里打开」，主体照常。
    // 附属小插件统一走这里：谁被关掉，谁的接口就统一回 404（不是 405/500），
    // 界面据此提示「去设置 → 附属小插件里打开」，主体照常跑。
    // 名字里的括注（「社区资源（整合包的附属小插件）」）是给人看的全名，报错里只留短名。
    const subLabel = (manifest) => {
      const raw = String((manifest && (manifest.label || manifest.name)) || '这个附属小插件')
      return raw.replace(/（[^）]*）/gu, '').replace(/\([^)]*\)/gu, '').trim() || '这个附属小插件'
    }
    const subRoute = (id, pathname, handler) => route(pathname, async (req, res) => {
      let manifest = null
      try { manifest = findSubplugin(ROOT, id) } catch { manifest = null }
      if (manifest && !subEnabled(manifest, config)) {
        json(res, 404, { ok: false, error: subLabel(manifest) + '已关闭（附属小插件没启用）：在设置 → 附属小插件里打开' })
        return
      }
      await handler(req, res)
    })

    const communityRoute = (pathname, handler) => subRoute('dsh-modpack-community', pathname, handler)

    // 插件树这个附属小插件自己带接口表；宿主只负责鉴权、方法校验与 JSON 包装。
    // 它的实现按需加载：启动时只读 manifest（几百字节）来登记路由，
    // 第一次真的有人调接口时才 import（插件树那条会顺带拉进 lib/plugin-graph.mjs）。
    const subEngines = new Map()
    const subTable = (id) => {
      if (!subEngines.has(id)) {
        const builders = {
          'dsh-modpack-plugin-tree': () => import('./plugin-tree/index.mjs').then((mod) => mod.treeRoutes({ root: ROOT, context: () => ({ profileDir: profileDir(), config }) })),
        }
        const build = builders[id]
        if (!build) return null
        const promise = build().catch((error) => {
          subEngines.delete(id)
          throw error
        })
        subEngines.set(id, promise)
      }
      return subEngines.get(id)
    }
    const mountLazySub = (id) => {
      const manifest = (() => { try { return findSubplugin(ROOT, id) } catch { return null } })()
      const listed = manifest && Array.isArray(manifest.routes) ? manifest.routes : []
      for (const fullPath of listed) {
        route(fullPath, async (req, res) => {
          const now = (() => { try { return findSubplugin(ROOT, id) } catch { return null } })()
          if (now && !subEnabled(now, config)) {
            json(res, 404, { ok: false, error: subLabel(now) + '已关闭（附属小插件没启用）：在设置 → 附属小插件里打开' })
            return
          }
          const table = await subTable(id)
          const item = (table || []).find((one) => one.path === fullPath || '/dsh-modpack-kit/api' + one.path === fullPath)
          if (!item) {
            json(res, 404, { ok: false, error: '这个附属小插件没有登记这条接口：' + fullPath })
            return
          }
          const methods = Array.isArray(item.methods) && item.methods.length ? item.methods : ['GET']
          if (!methods.includes(req.method)) {
            json(res, 405, { ok: false, error: '只接受 ' + methods.join(' / ') })
            return
          }
          const data = await item.run(req, res)
          if (!res.writableEnded) json(res, 200, { ok: true, ...(data && typeof data === 'object' ? data : { data }) })
        })
      }
    }
    mountLazySub('dsh-modpack-plugin-tree')

    // 代码标注（annotate/）是内部开发/查改工具，不属于用户可见的附属小插件：
    // 不列进 SUBPLUGINS、不占设置开关、不出现在插件树；接口仍保留并按需加载，供自检脚本/测试直接调用。
    let annotateEngine = null
    const annotateTable = () => {
      if (!annotateEngine) {
        annotateEngine = import('./annotate/index.mjs').then((mod) => mod.annotateRoutes({ root: ROOT })).catch((error) => {
          annotateEngine = null
          throw error
        })
      }
      return annotateEngine
    }
    const serveAnnotate = async (req, res, pathname, methods) => {
      if (!methods.includes(req.method)) {
        json(res, 405, { ok: false, error: '只接受 ' + methods.join(' / ') })
        return
      }
      const table = await annotateTable()
      const item = (table || []).find((one) => one.path === pathname)
      if (!item) {
        json(res, 404, { ok: false, error: '内部标注工具没有登记这条接口：' + pathname })
        return
      }
      const data = await item.run(req, res)
      if (!res.writableEnded) json(res, 200, { ok: true, ...(data && typeof data === 'object' ? data : { data }) })
    }
    route('/dsh-modpack-kit/api/annotate/tree', async (req, res) => {
      await serveAnnotate(req, res, '/annotate/tree', ['GET'])
    })
    route('/dsh-modpack-kit/api/annotate/check', async (req, res) => {
      await serveAnnotate(req, res, '/annotate/check', ['POST'])
    })

    function pendingBytes() {
      let total = 0
      for (const item of pending.values()) total += item.buffer ? item.buffer.length : 0
      return total
    }

    function rememberPending(fileName, payload) {
      const size = payload && payload.buffer ? payload.buffer.length : 0
      // 按条数与总字节双重淘汰：4 个 256MB 的包不该常驻 1GB
      while (pending.size > 0 && (pending.size >= PENDING_MAX || pendingBytes() + size > PENDING_BYTES)) {
        const oldest = [...pending.entries()].sort((a, b) => a[1].at - b[1].at)[0]
        pending.delete(oldest[0])
      }
      const token = randomBytes(12).toString('hex')
      pending.set(token, { at: Date.now(), fileName, ...payload })
      return token
    }

    function sweeper() {
      const now = Date.now()
      for (const [token, item] of pending) if (now - item.at > PENDING_TTL) pending.delete(token)
    }

    // 读 profile 里的插件清单要遍历几百个包的 package.json，刷新时连着调十几次很慢：
    // 这里按 profile 目录的 mtime 记住上一次结果，目录没变就直接复用（插件增删会改 mtime）
    let installedMemo = { key: '', at: 0, value: [] };
    const installedOrEmpty = () => {
      let key = '';
      try {
        const dir = profileDir();
        const stat = fs.statSync(path.join(dir, 'package.json'));
        key = dir + '|' + stat.mtimeMs + '|' + stat.size;
      } catch { key = ''; }
      const now = Date.now();
      if (key && installedMemo.key === key && now - installedMemo.at < 5000) return installedMemo.value;
      let value = [];
      try { value = listInstalled(profileDir()) } catch { value = []; }
      installedMemo = { key, at: now, value };
      return value;
    };

    // 三种策略能不能选：按「这次勾了哪些插件」实时算，客户端拿去做卡片灰显与原因弹窗；
    // 打包时也再算一遍，挡住「界面上换了插件、策略却没跟着变」的情况。
    const computePlan = (selection) => {
      const installed = installedOrEmpty()
      // spec 可能是 名字@版本，也可能是纯版本；统一抠出版本号再判能不能按版本装
      const versionOf = (item, entry) => {
        const spec = String(item.spec || '')
        const fromSpec = spec.includes('@') && !spec.startsWith('@') ? spec.slice(spec.lastIndexOf('@') + 1) : spec
        const candidates = [item.version, fromSpec, entry && entry.version]
        for (const value of candidates) {
          const text = String(value || '')
          if (/^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/u.test(text) && text !== '0.0.0') return text
        }
        return ''
      }
      const rows = selection.map((item) => {
        const name = String(item.name || '')
        const entry = installed.find((p) => p.name === name)
        const version = versionOf(item, entry)
        const local = Boolean(entry)
        const market = item.source === 'npm' || item.source === 'market'
        const custom = item.choice === 'custom'
        return { name, version, semver: Boolean(version), local, market, custom }
      })
      const noCode = rows.filter((r) => !r.local && r.market)
      const noVersion = rows.filter((r) => !r.semver)
      const customRows = rows.filter((r) => r.custom)
      const names = (list) => list.slice(0, 6).map((r) => r.name).join('、') + (list.length > 6 ? ' 等 ' + list.length + ' 个' : '')
      const liteBlockers = []
      if (noVersion.length) liteBlockers.push({ kind: 'version', text: '这些插件没有确定的版本号，安装时找不到对应的包：' + names(noVersion) })
      if (customRows.length) liteBlockers.push({ kind: 'config', text: '给这些插件选了「自定义配置」，轻量包只记版本、带不走配置与数据：' + names(customRows) + '（改回「插件预设」，或换完整包 / 混合包）' })
      const hybridBlockers = []
      const noCodeNoVersion = noVersion.filter((r) => !r.local)
      if (noCodeNoVersion.length) hybridBlockers.push({ kind: 'version', text: '这些插件没有确定的版本号，本机又没装、取不到代码：' + names(noCodeNoVersion) })
      const strategies = [
        {
          id: 'full',
          title: '完整包（懒人包）',
          online: false,
          ok: true,
          reason: '',
          blockers: [],
          note: '插件本体一起装进包，不联网也能装；有网时优先按市场版本装（profile 依赖是 ^版本，插件市场认成市场版），离线才退回包内副本、显示本地安装。允许带自定义配置与数据。',
        },
        {
          id: 'lite',
          title: '轻量包（轻量包）',
          online: true,
          ok: liteBlockers.length === 0,
          reason: liteBlockers.map((b) => b.text).join('；'),
          blockers: liteBlockers,
          note: '只记 名字@版本，体积最小；安装时必须联网从市场取包，不带自定义配置与数据。',
        },
        {
          id: 'hybrid',
          title: '混合包（轻量为主 + 必要的完整）',
          online: true,
          ok: hybridBlockers.length === 0,
          reason: hybridBlockers.map((b) => b.text).join('；'),
          blockers: hybridBlockers,
          note: '能按版本装的就只记 名字@版本（安装时联网取包）；没有确定版本、或者要带走本机改动的插件，连代码一起打进来（这部分安装时不用联网）。配置/数据/补丁片段照样带。',
        },
      ]
      if (noCode.length > 0) strategies[0].note += '（其中 ' + names(noCode) + ' 本机没有代码，打包时要联网取一次）'
      return { strategies, plugins: rows, counts: { selected: rows.length, custom: customRows.length, noVersion: noVersion.length, localOnly: rows.filter((r) => r.local).length } }
    }

    const compatFor = (manifest) => checkCompatibility(manifest.plugins, {
      format: manifest && manifest.format,
      installed: installedOrEmpty(),
      dshVersion: (() => { try { return dshVersion(profileDir()) } catch { return '' } })(),
      nodeVersion: process.versions.node,
      config,
    })

    // —— 概览 ——
    route('/dsh-modpack-kit/api/status', async (req, res) => {
      if (req.method !== 'GET') { json(res, 405, { ok: false }); return }
      json(res, 200, snapshot())
    })

    // —— 设置 ——
    route('/dsh-modpack-kit/api/settings', async (req, res) => {
      if (req.method === 'GET') {
        json(res, 200, { ok: true, config, defaults: DEFAULT_CONFIG, subplugins: (() => { try { return listSubplugins(ROOT, profileDir(), config) } catch { return [] } })() })
        return
      }
      if (!needPost(req, res)) return
      const body = await readJsonBody(req, null)
      if (!body || typeof body !== 'object') { json(res, 400, { ok: false, error: '请求体不是对象' }); return }
      const patch = body.patch && typeof body.patch === 'object' ? body.patch : body
      const next = { ...config }
      for (const key of Object.keys(DEFAULT_CONFIG)) {
        if (Object.prototype.hasOwnProperty.call(patch, key)) next[key] = patch[key]
      }
      // 三处显示位全关 = 插件没有入口了，拦掉
      if (next.showInSettings === false && next.showInSidebar === false && next.showInPluginsTab === false) {
        json(res, 400, { ok: false, error: '三处显示至少留一处，否则就没有入口能关回来了' })
        return
      }
      config = saveConfig(next)
      // 改完立刻把配色也算回去：界面拿这一份就地重挂主题变量，不用等下一次 /status
      const themeNow = themeOf(config)
      json(res, 200, {
        ok: true,
        config,
        subplugins: (() => { try { return listSubplugins(ROOT, profileDir(), config) } catch { return [] } })(),
        uiStyle: config.uiStyle === 'classic' ? 'classic' : 'new',
        theme: { ...themeNow, vars: config.uiStyle === 'classic' ? {} : themeVars(themeNow), themed: themeActive(themeNow, config.uiStyle) },
        themed: themeActive(themeNow, config.uiStyle),
        themePresets: themeOptions(),
      })
    })

    // —— 插件目录：分类、词条、分页搜索都照插件市场的来 ——
    // 首屏只要「已装 + 分类」，不再整份目录下发；搜索走服务端分页，一次一页。
    route('/dsh-modpack-kit/api/catalog', async (req, res) => {
      if (req.method !== 'GET') { json(res, 405, { ok: false }); return }
      const installedList = installedOrEmpty().filter((p) => p.isPlugin && p.isDirect).map((p) => ({
        name: p.name, version: p.version, isBundle: p.isBundle, hasClient: p.hasClient, description: p.description || '',
      }))
      let catalog = null
      try { catalog = catalogSummary(config) } catch (e) { catalog = { present: false, error: String((e && e.message) || e) } }
      json(res, 200, { ok: true, catalog, installed: installedList, categories: catalog ? catalog.categories : [] })
    })

    route('/dsh-modpack-kit/api/catalog/status', async (req, res) => {
      if (req.method !== 'GET') { json(res, 405, { ok: false }); return }
      try {
        const summary = catalogSummary(config)
        // 没有或者过期了就在后台自己去补，不让页面等
        if (!summary.present || summary.stale) ensureCatalog(false)
        json(res, 200, { ok: true, ...summary, pageSize: config.catalogPageSize, refreshHours: config.catalogRefreshHours })
      } catch (e) {
        json(res, 500, { ok: false, error: String((e && e.message) || e) })
      }
    })

    route('/dsh-modpack-kit/api/catalog/lookup', async (req, res) => {
      if (!needPost(req, res)) return
      const body = await readJsonBody(req)
      const names = Array.isArray(body.names) ? body.names.filter((n) => typeof n === 'string').slice(0, 400) : []
      try {
        json(res, 200, { ok: true, items: lookupPlugins(config, names) })
      } catch (e) {
        json(res, 200, { ok: false, error: String((e && e.message) || e), items: {} })
      }
    })

    route('/dsh-modpack-kit/api/catalog/sync', async (req, res) => {
      if (!needPost(req, res)) return
      const body = await readJsonBody(req)
      const hours = Math.max(1, Number(config.catalogRefreshHours) || 24)
      const result = await syncCatalog(config, { force: body.force === true, maxAgeMs: hours * 3600 * 1000 })
      if (result.ok && !result.skipped) appendLog(`目录同步 ${result.count} 条（${result.source}，${Math.round((result.ms || 0) / 100) / 10}s）`)
      json(res, result.ok ? 200 : 502, { ...result, catalog: (() => { try { return catalogSummary(config) } catch { return null } })() })
    })

    // 同一个词来回翻页、切分类时不必重算：结果只跟目录、已装清单和参数有关，留 20 秒
    const searchCache = new Map()
    route('/dsh-modpack-kit/api/catalog/search', async (req, res) => {
      if (!needPost(req, res)) return
      const body = await readJsonBody(req)
      const localPlugins = installedOrEmpty().filter((p) => p.isPlugin && p.isDirect)
      const localCategories = categoryMapFor(config, localPlugins.map((p) => p.name))
      const installed = localPlugins.map((p) => ({
        name: p.name, version: p.version, description: p.description || '',
        // 和市场侧统一用同一套 23 类，否则按 theme/memory 筛时本机独有的插件会被漏掉
        category: localCategories[p.name] || classifyPlugin({ name: p.name, description: p.description || '' }).id,
      }))
      const cacheKey = JSON.stringify([body.query || '', body.category || 'all', Number(body.page) || 1, Number(body.pageSize) || 0, body.sort || '', installed.length])
      const cached = searchCache.get(cacheKey)
      if (cached && Date.now() - cached.at < 20000) {
        json(res, 200, cached.data)
        return
      }
      try {
        const data = searchCatalog(config, {
          query: body.query,
          category: body.category,
          page: body.page,
          pageSize: body.pageSize,
          sort: body.sort,
          installed,
        })
        searchCache.set(cacheKey, { at: Date.now(), data })
        if (searchCache.size > 40) searchCache.delete(searchCache.keys().next().value)
        json(res, 200, data)
      } catch (e) {
        json(res, 500, { ok: false, error: String((e && e.message) || e), items: [] })
      }
    })

    // —— 社区资源（自建目录） ——
    // 只做三件事：读目录、检索、取包；校验/扫描/安装全部复用 /inspect 与 /install 那条老路。
    communityRoute('/dsh-modpack-kit/api/market', async (req, res) => {
      if (req.method !== 'GET') { json(res, 405, { ok: false }); return }
      let summary = null
      try { summary = marketSummary(config) } catch (e) { summary = { present: false, stale: true, count: 0, categories: [], error: String((e && e.message) || e) } }
      // 没目录、或过期了：后台自己去拉，页面先拿空壳（首屏不该被网络拖住）
      if (!summary.present || summary.stale) ensureMarket(false)
      const installed = new Set(installedOrEmpty().filter((p) => p.isPlugin).map((p) => p.name))
      let first = { items: [], total: 0, hasMore: false }
      if (summary.present) {
        try {
          first = searchMarket(config, { page: 1, pageSize: config.catalogPageSize, installed })
        } catch (e) { first = { items: [], total: 0, hasMore: false, error: String((e && e.message) || e) } }
      }
      json(res, 200, { ok: true, summary, ...first, page: 1, pageSize: config.catalogPageSize })
    })

    // 社区资源的检索同样按 key 缓存 20 秒：连按几个键不该每次都重新打分
    const marketSearchCache = new Map()
    communityRoute('/dsh-modpack-kit/api/market/search', async (req, res) => {
      if (!needPost(req, res)) return
      const body = await readJsonBody(req)
      const installed = installedOrEmpty().filter((p) => p.isPlugin).map((p) => p.name)
      const cacheKey = JSON.stringify([body.query || '', body.category || 'all', body.sort || 'new', body.page || 1, body.pageSize || 20, installed.length])
      const cached = marketSearchCache.get(cacheKey)
      if (cached && Date.now() - cached.at < 20000) { json(res, 200, cached.data); return }
      try {
        const data = searchMarket(config, {
          query: body.query,
          category: body.category,
          page: body.page,
          pageSize: Number(body.pageSize) || config.catalogPageSize,
          sort: body.sort,
          installed,
        })
        marketSearchCache.set(cacheKey, { at: Date.now(), data })
        if (marketSearchCache.size > 40) marketSearchCache.delete(marketSearchCache.keys().next().value)
        json(res, 200, data)
      } catch (e) {
        json(res, 200, { ok: false, error: String((e && e.message) || e), items: [], total: 0 })
      }
    })

    communityRoute('/dsh-modpack-kit/api/market/sync', async (req, res) => {
      if (!needPost(req, res)) return
      const body = await readJsonBody(req)
      try {
        const result = await syncMarket(config, { force: body.force === true })
        if (result.ok && !result.skipped) appendLog('modpack market synced: ' + result.count + ' packs / ' + result.source)
        const installed = installedOrEmpty().filter((p) => p.isPlugin).map((p) => p.name)
        const first = result.ok ? searchMarket(config, { page: 1, pageSize: config.catalogPageSize, installed }) : null
        json(res, 200, { ok: result.ok, error: result.error || '', summary: marketSummary(config), ...(first || { items: [], total: 0, hasMore: false }) })
      } catch (e) {
        json(res, 200, { ok: false, error: String((e && e.message) || e) })
      }
    })

    communityRoute('/dsh-modpack-kit/api/upload/status', async (req, res) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        json(res, 405, { ok: false, error: '只接受 GET' })
        return
      }
      const token = readUploadToken()
      json(res, 200, {
        ok: true,
        configured: Boolean(token),
        login: uploadWho ? uploadWho.login : '',
        repo: UPLOAD_REPO,
        maxBytes: UPLOAD_MAX_BYTES,
        memoryOnly: true,
      })
    })

    // 保存 / 清除 GitHub 凭据：只放内存，不落盘、不进 settings；上传结束立刻丢
    communityRoute('/dsh-modpack-kit/api/upload/token', async (req, res) => {
      if (!needPost(req, res)) return
      const body = (await readJsonBody(req)) || {}
      const token = String(body.token || '').trim()
      if (!token) {
        setUploadToken('')
        json(res, 200, { ok: true, configured: false, memoryOnly: true })
        return
      }
      if (!/^[A-Za-z0-9_]{20,}$/u.test(token)) {
        json(res, 400, { ok: false, error: '看起来不像 GitHub token（应是 ghp_ 或 github_pat_ 开头的一长串）' })
        return
      }
      try {
        const user = await whoAmI(token)
        setUploadToken(token)
        uploadWho = user
        appendLog('upload token verified for ' + user.login)
        json(res, 200, { ok: true, configured: true, login: user.login, memoryOnly: true })
      } catch (error) {
        json(res, 400, { ok: false, error: '这个 token 用不了：' + String((error && error.message) || error) })
      }
    })

    // 上传前的「读一眼」：把包内清单读出来填到可编辑的输入框里。
    // 只读清单、不扫描、不要凭据；参数（类型/格式/大小）仍由 submit 再判一次。
    communityRoute('/dsh-modpack-kit/api/upload/preview', async (req, res) => {
      if (!needPost(req, res)) return
      const body = (await readJsonBody(req, {}, 48 * 1024 * 1024)) || {}
      let got
      try {
        got = readUploadBytes(body)
      } catch (error) {
        json(res, 400, { ok: false, error: String((error && error.message) || error) })
        return
      }
      try {
        const inspected = await inspectPackBuffer(got.bytes, {
          config,
          force: true,
          scanBeforeInstall: false,
          extraScanRules: Array.isArray(config.extraScanRules) ? config.extraScanRules : [],
        })
        const manifest = inspected.manifest || {}
        const pluginList = (manifest.plugins || []).map((plugin) => ({
          name: plugin.name,
          version: plugin.latest === true ? '' : String(plugin.version || ''),
          latest: plugin.latest === true,
          group: plugin.group || '',
          configMode: plugin.configMode === 'custom' ? 'custom' : 'preset',
          configIncluded: plugin.configIncluded === true,
          configKeys: Array.isArray(plugin.configRedacted) ? plugin.configRedacted.length : 0,
          dataIncluded: plugin.dataIncluded === true,
          dataRedacted: Number(plugin.dataRedacted || 0),
          embedded: plugin.embedded === true,
        }))
        const withConfig = pluginList.filter((item) => item.configMode === 'custom' || item.configIncluded)
        const withData = pluginList.filter((item) => item.dataIncluded)
        json(res, 200, {
          ok: true,
          fileName: got.fileName,
          size: got.bytes.length,
          sha256: createHash('sha256').update(got.bytes).digest('hex'),
          format: manifest.format,
          fields: {
            name: String(manifest.name || ''),
            author: String(body.author || manifest.author || ''),
            description: String(manifest.description || ''),
            homepage: String(manifest.homepage || ''),
          },
          plugins: pluginList.length,
          pluginList,
          summary: {
            configMode: withConfig.length > 0 ? 'custom' : 'preset',
            configCount: withConfig.length,
            dataCount: withData.length,
            redacted: pluginList.reduce((sum, item) => sum + item.configKeys + item.dataRedacted, 0),
            groups: [...new Set(pluginList.map((item) => item.group).filter(Boolean))],
            embeddedCount: pluginList.filter((item) => item.embedded).length,
          },
        })
      } catch (error) {
        json(res, 400, { ok: false, error: '读不了这个包：' + String((error && error.message) || error) })
      }
    })

    // 上传的字节：页面直接选文件时走 base64；从「浏览文件夹」挑的走本机路径。
    // 两条都限死在 UPLOAD_MAX_BYTES，路径只认 .dshpack 且必须是文件。
    const readUploadBytes = (body) => {
      const b64 = String((body && body.base64) || '').replace(/^data:[^,]+,/u, '')
      if (b64) return { bytes: Buffer.from(b64, 'base64'), fileName: String((body && body.fileName) || '').trim() }
      const raw = String((body && body.file) || '').trim()
      if (!raw) throw new Error('缺 base64 或 file（先把包选上）')
      const target = path.resolve(raw)
      if (!target.toLowerCase().endsWith('.dshpack')) throw new Error('只认 .dshpack 整合包')
      let stat
      try { stat = fs.statSync(target) } catch { throw new Error('这个路径读不到：' + target) }
      if (!stat.isFile()) throw new Error('这个路径不是文件：' + target)
      if (stat.size > UPLOAD_MAX_BYTES) throw new Error('包超过 32 MB：目录不收这么大的，完整包请放发布页')
      return { bytes: fs.readFileSync(target), fileName: path.basename(target) }
    }

    // 一键上传：收包 → 校验（只收轻量/混合）→ fork/分支 → 放包与条目 → 开 PR
    // 顺序：先把包本身验完（不需要凭据），再要 token——这样参数错误不会白白消耗一次 GitHub 调用
    communityRoute('/dsh-modpack-kit/api/upload/submit', async (req, res) => {
      if (!needPost(req, res)) return
      const body = (await readJsonBody(req, {}, 48 * 1024 * 1024)) || {}
      let bytes = Buffer.alloc(0)
      let fileName = String(body.fileName || '').trim()
      try {
        const got = readUploadBytes(body)
        bytes = got.bytes
        fileName = fileName || got.fileName
      } catch (error) {
        json(res, 400, { ok: false, error: String((error && error.message) || error) })
        return
      }
      const edits = body.edits && typeof body.edits === 'object' ? body.edits : {}
      const category = String(body.category || '').trim()
      const homepage = String(body.homepage || '').trim()
      // 放哪：默认把包放进目录仓库（零额外步骤，但没有逐文件下载计数）；
      // host=release 时放到使用者自己的 GitHub Release 里，那边资产自带 download_count，
      // 目录构建时读出来就是「真实下载量」。
      const host = body.host === 'release' ? 'release' : 'repo'
      // 演练：把整套检查（类型、读包、改词条、封面、条目拼装）真跑一遍，
      // 但不碰 GitHub、不开 PR、不需要凭据。用来验实现，也方便先看条目长什么样。
      // 测试模式：上传一律按「演练」处理，连凭据都不读
      const dryRun = body.dryRun === true || testModeOn(config)
      const ownerRepo = String(body.repo || '').trim()
      const tag = String(body.tag || '').trim()

      if (!fileName) {
        json(res, 400, { ok: false, error: '缺文件名：页面会从选择的文件里带过来' })
        return
      }
      if (!category) {
        json(res, 400, { ok: false, error: '选一个类型（工作办公 / 性能优化 / 界面美化 / 实用功能 / 开发调试 / 娱乐休闲 / 学习资料 / 其它 / 水槽）' })
        return
      }
      const allowedCategories = new Set(CATEGORY_FALLBACK.map((item) => item.label))
      if (!allowedCategories.has(category)) {
        json(res, 400, { ok: false, error: '不认识的类型「' + category + '」：可选 ' + Array.from(allowedCategories).join(' / ') })
        return
      }
      if (!bytes.length) {
        json(res, 400, { ok: false, error: '包是空的' })
        return
      }
      if (bytes.length > UPLOAD_MAX_BYTES) {
        json(res, 400, { ok: false, error: '包超过 32 MB：目录不收这么大的，完整包请放发布页' })
        return
      }
      let inspected
      try {
        // 注意：inspectPackBuffer 的第二个参数是 options，config 要挂在 options.config 上。
        // 之前这里直接传了 config，导致 maxPackBytes / extraScanRules 全被忽略。
        inspected = await inspectPackBuffer(bytes, {
          config,
          force: true,
          scanBeforeInstall: false,
          extraScanRules: Array.isArray(config.extraScanRules) ? config.extraScanRules : [],
        })
      } catch (error) {
        json(res, 400, { ok: false, error: '读不了这个包：' + String((error && error.message) || error) })
        return
      }
      // 「名称 / 作者 / 简介 / 主页」允许在上传前自己改：目录只认包里的清单，
      // 所以改的时候是原地改写包内的 dsh-modpack.json（顺带重写 README.txt 与 integrity.json），
      // 而不是在条目里另存一份覆盖字段——这样别人装到的包和目录里显示的也是改后的内容。
      let edited = null
      if (Object.keys(edits).length > 0) {
        try {
          const result = rewritePackManifest(bytes, edits)
          if (result.changed) {
            bytes = result.buffer
            edited = result.patch
            inspected = await inspectPackBuffer(bytes, {
              config,
              force: true,
              scanBeforeInstall: false,
              extraScanRules: Array.isArray(config.extraScanRules) ? config.extraScanRules : [],
            })
          }
        } catch (error) {
          json(res, 400, { ok: false, error: '改清单时出错了：' + String((error && error.message) || error) })
          return
        }
      }
      const manifest = inspected.manifest || {}
      const strategy = String(manifest.format || 'lite')
      if (strategy !== 'lite' && strategy !== 'hybrid') {
        json(res, 400, { ok: false, error: '目录只收轻量包与混合包；这个是完整包（' + strategy + '）' })
        return
      }
      const slug = String(fileName).replace(/\.dshpack$/iu, '').toLowerCase().replace(/[^a-z0-9-]+/gu, '-').replace(/^-+|-+$/gu, '')
      const id = slug.length >= 3 && slug.length <= 40 ? slug : ('pack-' + Date.now().toString(36))
      if (!/^[a-z0-9][a-z0-9-]{2,40}$/u.test(id)) {
        json(res, 400, { ok: false, error: '文件名转不出合法的 id（要 3~40 位小写字母数字短横线），把包名改成英文再试' })
        return
      }
      const file = packFileName(id, strategy)
      const sha = inspected.integrity && inspected.integrity.sha256
        ? inspected.integrity.sha256
        : createHash('sha256').update(bytes).digest('hex')
      const today = new Date().toISOString().slice(0, 10)
      const releaseRepo = ownerRepo
      const releaseTag = tag || ('packs-' + id)
      if (host === 'release') {
        if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u.test(releaseRepo)) {
          json(res, 400, { ok: false, error: '要放 Release 的话，得先填你自己的仓库（owner/name）' })
          return
        }
        if (!/^[A-Za-z0-9._-]{1,60}$/u.test(releaseTag)) {
          json(res, 400, { ok: false, error: 'tag 只能用字母、数字、点、下划线与短横线（1~60 位）' })
          return
        }
      }
    // 封面图：只认 png/jpeg 的 data URL，大小限住，别让一张图把 PR 撑成几十 MB
    const COVER_DATA_RE = /^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/=]+$/u
const COVER_MAX_BYTES = 300 * 1024
    const parseCover = (value) => {
      const text = String(value || '')
      const match = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/u.exec(text)
      if (!match) throw new Error('封面只认 PNG 或 JPG')
      const coverBytes = Buffer.from(match[2], 'base64')
      if (coverBytes.length === 0) throw new Error('封面是空的')
      if (coverBytes.length > COVER_MAX_BYTES) {
        throw new Error('封面太大：' + Math.round(coverBytes.length / 1024) + ' KB，上限 300 KB（建议 512×512 以内）')
      }
      return { ext: match[1] === 'jpeg' ? 'jpg' : 'png', bytes: coverBytes }
    }

      let coverPath = ''
      if (body.cover) {
        const cover = parseCover(body.cover)
        coverPath = 'covers/' + id + '.' + cover.ext
      }
      const entry = {
        id,
        category,
        customization: strategy === 'lite' ? 'none' : 'custom',
        ...(coverPath ? { cover: coverPath } : {}),
        file,
        sha256: sha,
        size: bytes.length,
        createdAt: today,
        updatedAt: today,
        homepage,
        ...(host === 'release'
          ? { host: 'release', repo: releaseRepo, tag: releaseTag }
          : { repo: UPLOAD_REPO }),
      }
      // 包验完了才要凭据：没填 token 时上面的错误都已经返回，不会走到这里。
      // 演练模式不需要凭据。
      const token = dryRun ? '' : readUploadToken()
      if (!dryRun && !token) {
        json(res, 400, { ok: false, error: '还没有 GitHub 凭据：先在上传页填一次 token（只存在内存里，不会被抄进整合包）' })
        return
      }
      // 上传也走任务队列：进度显示在左下角悬浮窗，出错也停在那一行等你点「我已知晓」
      const job = createJob('upload', (dryRun ? '演练上传「' : '上传整合包「') + (manifest.name || id) + '」')
      const steps = []
      const push = (text, pct) => {
        if (job.cancelled) {
          const stop = new Error('已取消')
          stop.name = 'JobCancelled'
          throw stop
        }
        if (text) steps.push(text)
        if (typeof pct === 'number') job.pct = pct
        job.note = steps[steps.length - 1] || job.note
        job.updatedAt = new Date().toISOString()
      }
      push('读取包与清单', 10)
      ;(async () => {
      try {
        if (dryRun) {
          push('类型 / 读包 / 格式检查通过（' + strategy + '）', 30)
          if (edited) push('会按你改的内容重写清单：' + Object.keys(edited).join('、'), 45)
          if (coverPath) push('会放封面：' + coverPath, 55)
          if (host === 'release') push('会放 Release：' + releaseRepo + ' · ' + releaseTag, 65)
          else push('会把包写进 packs/' + file, 65)
          push('会写条目 ' + entryFileName(id) + '（sha256 ' + sha.slice(0, 12) + '…）', 85)
          if (job.cancelled || job.status === 'cancelled') {
            const stop = new Error('已取消')
            stop.name = 'JobCancelled'
            throw stop
          }
          job.status = 'done'
          job.pct = 100
          job.note = '演练完成：没有真的上传'
          job.data = { dryRun: true, entry, steps }
          return
        }
        const user = await whoAmI(token)
        push('登录为 ' + user.login + (user.scopes && user.scopes.length ? '（权限：' + user.scopes.join(',') + '）' : ''), 20)
        // 能读到权限且明确没有 repo/public_repo 时提前说清楚：省得跑到最后一步才 403
        if (user.writable === false) {
          push('这个 token 没有写权限（' + (user.scopes.join(',') || '无 scopes') + '）：开 PR 多半会被拒，建议换一个带 repo 的 token', 25)
        }
        if (!uploadWho) uploadWho = user
        if (edited) push('按你改的内容重写清单：' + Object.keys(edited).join('、'), 15)
        if (host === 'release') {
          push('准备 Release', 35)
          const release = await ensureRelease(token, releaseRepo, releaseTag, manifest.name || id, (text) => push(text, 45))
          const asset = await uploadReleaseAsset(token, releaseRepo, release.id, file, bytes, (text) => push(text, 60))
          push('下载地址：' + (asset.url || ('https://github.com/' + releaseRepo + '/releases/download/' + releaseTag + '/' + file)), 70)
        }
        const pr = await openPackPullRequest({
          token,
          catalog: UPLOAD_REPO,
          login: user.login,
          branch: 'add-pack-' + id + '-' + Date.now().toString(36).slice(-4),
          // 条目里的 file 是裸文件名，仓库里落在 packs/ 下
          packPath: host === 'release' ? '' : 'packs/' + file,
          packBase64: host === 'release' ? '' : base64,
          entryPath: entryFileName(id),
          ...(coverPath ? { coverPath, coverBase64: (body.cover ? String(body.cover).split(',')[1] : ''), packId: id } : {}),
          entryText: JSON.stringify(entry, null, 2) + '\n',
          title: 'catalog: add ' + (manifest.name || id),
          body: [
            '新增整合包：**' + (manifest.name || id) + '**',
            '',
            '- 类型：' + category,
            '- 格式：' + strategy + '（' + (entry.customization === 'custom' ? '有自定义' : '无修改') + '）',
            '- 插件：' + ((manifest.plugins || []).length) + ' 个',
            '- sha256：' + sha,
            '- 存放：' + (host === 'release' ? 'GitHub Release（' + releaseRepo + ' · ' + releaseTag + '）' : '目录仓库 packs/'),
            '',
            '由 dsh-modpack-kit 的上传页自动生成。',
          ].join('\n'),
          onStep: (text) => push(text, job.pct < 70 ? 75 : 85),
        })
        if (job.cancelled || job.status === 'cancelled') {
          const stop = new Error('已取消')
          stop.name = 'JobCancelled'
          throw stop
        }
        appendLog('upload ' + id + ' -> PR #' + pr.number)
        job.status = 'done'
        job.pct = 100
        job.note = 'PR 开好了：#' + pr.number
        job.data = { pr, entry, steps }
      } catch (error) {
        if (error && error.name === 'JobCancelled') {
          job.status = 'cancelled'
          job.note = '已取消（没有开 PR）'
          job.error = '已取消'
        } else {
          job.status = 'failed'
          job.note = '卡住了'
          job.error = String((error && error.message) || error)
        }
        job.data = { steps, entry, id }
      } finally {
        // 用后即刻清除：不管成没成，内存里的 token 都不留
        clearUploadToken()
        job.finishedAt = job.finishedAt || new Date().toISOString()
        job.updatedAt = job.finishedAt
      }
      })()
      json(res, 202, { ok: true, async: true, job: publicJob(job), entryId: id })
    })

    // 本地预览：把刚选好的包临时当成社区目录里的一条，
    // 让「预览」能真的走一遍下载 → 读包 → 安装，全程不联网、不开 PR。
    let localPreview = null
    const PREVIEW_ID = '__local_preview__'
    communityRoute('/dsh-modpack-kit/api/market/preview', async (req, res) => {
      if (!needPost(req, res)) return
      const body = await readJsonBody(req, {}, MAX_DROP_BODY)
      try {
        const gotBytes = readUploadBytes(body)
        const bytes = gotBytes.bytes
        const inspected = inspectPackBuffer(bytes, {
          config,
          force: true,
          scanBeforeInstall: false,
          extraScanRules: Array.isArray(config.extraScanRules) ? config.extraScanRules : [],
        })
        const manifest = inspected.manifest
        const count = Array.isArray(manifest.plugins) ? manifest.plugins.length : 0
        localPreview = { bytes, manifest, at: Date.now() }
        const sha256 = createHash('sha256').update(bytes).digest('hex')
        json(res, 200, {
          ok: true,
          pack: {
            id: PREVIEW_ID,
            name: String(body.name || manifest.name || '本地预览包'),
            author: String(manifest.author || ''),
            description: { zh: String(body.description || manifest.description || ''), en: '' },
            category: String(body.category || '其它'),
            strategy: manifest.format === 'hybrid' ? 'hybrid' : 'lite',
            pluginCount: count,
            tier: count >= 13 ? 'huge' : count >= 9 ? 'large' : count >= 4 ? 'medium' : 'small',
            plugins: (manifest.plugins || []).map((p) => ({ name: p.name, version: p.version || '', latest: p.latest === true })),
            cover: COVER_DATA_RE.test(String(body.cover || '')) ? String(body.cover) : '',
            file: PREVIEW_ID + '.dshpack',
            sha256,
            size: bytes.length,
            local: true,
            pluginsDetail: manifest.plugins || [],
          },
        })
      } catch (e) {
        json(res, 200, { ok: false, error: String((e && e.message) || e) })
      }
    })

    // 下载一个整合包：只认目录里登记过的条目，sha256 必须对得上，
    // 下完直接在内存里交给原来的 inspect（安全检测、兼容、许可证那一套原样走）。
    communityRoute('/dsh-modpack-kit/api/market/download', async (req, res) => {
      if (!needPost(req, res)) return
      const body = await readJsonBody(req)
      const saveOnly = body.saveOnly === true
      const isPreview = body.id === PREVIEW_ID
      const found = isPreview
        ? (localPreview
            ? {
                ok: true,
                pack: {
                  id: PREVIEW_ID,
                  name: localPreview.manifest.name || '本地预览包',
                  sha256: createHash('sha256').update(localPreview.bytes).digest('hex'),
                },
              }
            : { ok: false, error: '还没有可以预览的包：先在「上传我的整合包」里选一个，再点预览' })
        : findMarketPack(config, body.id)
      if (!found.ok) { json(res, 200, { ok: false, error: found.error }); return }
      const pack = found.pack
      try {
        const fetched = isPreview ? { url: 'local://' + PREVIEW_ID, buffer: localPreview.bytes } : await fetchMarketPack(config, pack)
        const bytes = fetched.buffer
        if (pack.size > 0 && bytes.length !== pack.size) {
          throw new Error('包体积和目录里登记的不一致（登记 ' + pack.size + ' 字节，实际 ' + bytes.length + ' 字节）')
        }
        const actual = createHash('sha256').update(bytes).digest('hex')
        if (!isPreview && pack.sha256 && actual !== pack.sha256) {
          throw new Error('sha256 对不上：目录登记 ' + pack.sha256.slice(0, 12) + '…，实际 ' + actual.slice(0, 12) + '…')
        }
        const inspected = inspectPackBuffer(bytes, {
          config,
          force: body.force === true,
          scanBeforeInstall: config.scanBeforeInstall !== false,
          extraScanRules: Array.isArray(config.extraScanRules) ? config.extraScanRules : [],
        })
        const fileName = slugify(inspected.manifest.name || pack.id, 'pack') + '.dshpack'
        const token = saveOnly ? '' : rememberPending(fileName, { buffer: bytes, manifest: inspected.manifest, report: inspected.report, scan: inspected.scan })
        appendLog('market ' + (saveOnly ? 'save' : 'download') + ' ' + pack.id + ' ' + bytes.length + ' bytes')
        // 下载的包也留一份在插件自己的 packs 目录里：安装页能直接再选它，
        // 关掉 DSH 之后那些内存里的 token 就没了，磁盘上这份还在。
        const packsDir = pathsFor(config).packs
        let savedPath = ''
        let savedName = ''
        try {
          fs.mkdirSync(packsDir, { recursive: true })
          const base = slugify(inspected.manifest.name || pack.name || pack.id || 'pack', 'pack')
          const wantName = base + '-' + String(actual).slice(0, 8) + '.dshpack'
          const target = path.join(packsDir, wantName)
          if (!fs.existsSync(target)) fs.writeFileSync(target, bytes)
          savedPath = target
          savedName = wantName
          appendLog('market save ' + wantName + ' ' + bytes.length + ' bytes')
        } catch (e) {
          // 存不下不影响这次安装：token 里还有字节，装完再说
          appendLog('market save failed: ' + String((e && e.message) || e))
        }
        if (saveOnly) {
          json(res, 200, { ok: true, savedOnly: true, savedPath, savedName, savedDir: packsDir, size: bytes.length, packId: pack.id, packName: pack.name, sha256: actual })
          return
        }
        json(res, 200, {
          ok: true,
          token,
          fileName,
          savedPath,
          savedName,
          savedDir: packsDir,
          size: bytes.length,
          packId: pack.id,
          packName: pack.name,
          url: fetched.url,
          manifest: inspected.manifest,
          integrity: inspected.integrity,
          scan: inspected.scan,
          scanGroups: groupFindings(inspected.scan.findings, inspected.manifest.plugins),
          report: inspected.report,
          blockingReasons: inspected.blockingReasons,
          notes: inspected.notes,
          compat: compatFor(inspected.manifest),
        })
      } catch (e) {
        json(res, 200, { ok: false, error: String((e && e.message) || e) })
      }
    })


    // —— 查某个包的可用版本 ——
    route('/dsh-modpack-kit/api/versions', async (req, res) => {
      if (!needPost(req, res)) return
      const body = await readJsonBody(req)
      const name = String(body.name || '')
      try {
        const { meta, registry } = await npmMetadata(name, config, { full: true })
        const versions = Object.keys((meta && meta.versions) || {})
          .map((v) => ({ version: v, time: (meta.time && meta.time[v]) || '', deprecated: Boolean(meta.versions[v] && meta.versions[v].deprecated) }))
          .reverse()
        json(res, 200, { ok: true, name, registry, versions: versions.slice(0, 60), relative: relativeTime })
      } catch (e) {
        json(res, 200, { ok: false, error: String((e && e.message) || e) })
      }
    })

    // —— 打包（支持后台任务：悬浮窗要进度，且允许同时打多个包） ——
    const jobs = new Map()
    let jobSeq = 0
    // 任务记录默认留到 DSH 下次启动（或点「清空进程」），切页面、换入口都不丢。
    // 设置里给 jobKeepSeconds 正数才按秒自动清；0 = 不按时间清。
    const FAILED_KEEP = 15 * 1000
    const RUNNING_STALE = 10 * 60 * 1000
    const keepMs = () => {
      const seconds = Number(config.jobKeepSeconds)
      return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 0
    }
    const heartbeatAge = (job, now) => {
      const stamp = Date.parse(job.updatedAt || job.finishedAt || job.startedAt || '') || 0
      return stamp > 0 ? now - stamp : 0
    }
    // 卡住的 running（进程还在但心跳没了）：标成失败，让它走失败那条清理路径
    const reapStuck = (job, now) => {
      if (job.status !== 'running') return
      // 排队等下载/安装通道的任务不是在卡：排队期间不算心跳超时
      if (job.queued) return
      if (heartbeatAge(job, now) <= RUNNING_STALE) return
      job.status = 'failed'
      job.error = '卡住了：很久没有新进度，已自动收掉'
      job.note = '已自动收掉'
      job.finishedAt = new Date().toISOString()
      job.updatedAt = job.finishedAt
    }
    const pruneJobs = () => {
      const now = Date.now()
      const keep = keepMs()
      for (const [id, job] of jobs) {
        reapStuck(job, now)
        // 停在风险点等你决定的，一直留着
        if (job.status === 'paused') continue
        if (job.status === 'running') continue
        // keep === 0：一直留到重启或手动清空（主人要求切界面、退出面板都不丢）
        if (keep <= 0) continue
        const age = heartbeatAge(job, now)
        const limit = job.status === 'done' || job.status === 'acked' ? keep : Math.min(keep, FAILED_KEEP)
        if (age > limit) jobs.delete(id)
      }
      for (const id of [...jobs.keys()]) {
        if (jobs.size <= 200) break
        const job = jobs.get(id)
        if (job.status === 'running' || job.status === 'paused') continue
        jobs.delete(id)
      }
    }
    const createJob = (kind, label, options = {}) => {
      // 下载/安装类任务走单独的单并发通道（install）；其它任务都可并行，互不排队。
      const lane = options && options.lane
        ? String(options.lane)
        : (kind === 'install' || kind === 'reinstall' ? 'install' : 'parallel')
      const job = {
        id: 'job_' + (++jobSeq).toString(36) + '_' + Date.now().toString(36),
        kind,
        label,
        lane,
        queued: false,
        status: 'running',
        pct: 0,
        note: '准备中',
        startedAt: new Date().toISOString(),
        // 最近一次有动静的时间：用来判断「还活着」还是「卡住了」
        updatedAt: new Date().toISOString(),
        finishedAt: '',
        error: '',
        data: null,
        // 分步骤的任务（重装插件）用它显示「做到哪一步了」；别的任务留空数组
        steps: [],
        // 风险停下来的任务：保留原始请求，等你选「立即停止」还是「我知道在干什么」
        risk: null,
        body: null,
        // 取消时要立刻做的清理（比如掐掉子进程）；路由投递时可选登记
        onCancel: null,
      }
      // 进度只升不降：任务跑着的时候，后写的低值一律忽略。
      // 以前「检查更新」同步到 88 之后又写 60，看起来像重来了一遍；
      // 现在爬升器与真实事件同时写也不会打架。
      let lastPct = 0
      Object.defineProperty(job, 'pct', {
        configurable: true,
        enumerable: true,
        get: () => lastPct,
        set: (value) => {
          const n = Number(value)
          if (!Number.isFinite(n)) return
          const clamped = Math.max(0, Math.min(100, n))
          if (job.status === 'running' && clamped < lastPct) return
          lastPct = clamped
        },
      })
      jobs.set(job.id, job)
      pruneJobs()
      return job
    }
    // 下载/安装通道：同一时刻只跑一个真实下载/安装任务，其余排队；取消排队中的任务要立刻从队列摘掉。
    const installLane = { active: null, queue: [] }
    const cancelQueuedInstall = (job) => {
      if (!job || !job.queued) return false
      const at = installLane.queue.findIndex((entry) => entry.job === job)
      if (at < 0) return false
      const [entry] = installLane.queue.splice(at, 1)
      job.queued = false
      if (entry.resolve) entry.resolve(false)
      return true
    }
    const releaseInstallSlot = (entry) => {
      if (installLane.active !== entry) return
      while (installLane.queue.length) {
        const next = installLane.queue.shift()
        const job = next.job
        if (job && (job.cancelled || job.status !== 'running')) {
          job.queued = false
          if (next.resolve) next.resolve(false)
          continue
        }
        installLane.active = next
        if (job) {
          job.queued = false
          job.updatedAt = new Date().toISOString()
          if (job.status === 'running' && (!job.note || /^排队中/u.test(job.note))) job.note = '开始执行'
        }
        if (next.resolve) next.resolve(true)
        return
      }
      installLane.active = null
    }
    const runInInstallLane = async (job, action) => {
      if (job && job.lane !== 'install') return action()
      const entry = { job: job || null, resolve: null }
      if (!installLane.active) {
        installLane.active = entry
        if (job) job.queued = false
      } else {
        if (job) {
          job.queued = true
          job.note = '排队中：等待前一个下载/安装任务完成'
          job.updatedAt = new Date().toISOString()
        }
        const acquired = await new Promise((resolve) => {
          entry.resolve = resolve
          installLane.queue.push(entry)
        })
        if (!acquired) return undefined
      }
      try {
        return await action()
      } finally {
        releaseInstallSlot(entry)
      }
    }
    const publicJob = (job) => ({
      id: job.id,
      kind: job.kind,
      label: job.label,
      lane: job.lane || 'parallel',
      queued: Boolean(job.queued),
      status: job.status,
      pct: job.pct,
      note: job.note,
      startedAt: job.startedAt,
      finishedAt: job.finishedAt,
      error: job.error,
      data: job.data,
      steps: Array.isArray(job.steps) ? job.steps : [],
      risk: job.risk,
      // 只有「可确认继续」的风险任务才给「我知道在干什么」；停下来的任务都能删
      canAck: Boolean(job.risk && job.risk.needsAck && job.status === 'paused'),
      canDismiss: job.status !== 'running',
    })

    class JobCancelled extends Error {}
    const performPack = async (body, job, resume = null) => {
      const selection = Array.isArray(body.selection) ? body.selection : []
      const options = body.options && typeof body.options === 'object' ? body.options : {}
      const dir = profileDir()
      const installed = installedOrEmpty()
      const dshVersionNow = (() => { try { return dshVersion(dir) } catch { return '' } })()
      // 市场目录里能查到的插件：风险项默认放行，但需调用方 acknowledge
      let trusted = []
      try {
        const look = lookupPlugins(config, selection.map((item) => String(item.name || '')).filter(Boolean))
        trusted = Object.keys(look || {})
      } catch { trusted = [] }
      const onProgress = (event) => {
        if (!job) return
        if (job.cancelled) throw new JobCancelled('已取消')
        job.pct = event.pct
        job.note = event.note || job.note
      }
      try {
        const result = await buildPack({
          selection: selection.map((item) => {
            const name = String(item.name || '')
            const entry = installed.find((p) => p.name === name)
            if (entry && entry.isDirect === false) {
              // 插件自带的内部子包（例如壁纸引擎的 fonts/fx/glass…）会随父包一起装，
              // 单独打包会让它被重复安装；既没人声明、也不在依赖树里的残包同理不单独打。
              const why = entry.transitiveOf
                ? '是「' + entry.transitiveOf + '」的内部组件，会随父包一起装上'
                : '不在 profile 的依赖清单里（像是删插件后留下的残包），重新装一次它所属的插件即可'
              throw new Error('「' + name + '」' + why + '，不能单独打包')
            }
            const here = Boolean(entry)
            // 市场里没装的插件也能打包：本机没有这份代码，就从 registry 按版本取包
            const source = item.source === 'npm' || item.source === 'market' || !here ? 'npm' : 'profile'
            // 每个插件自带「插件预设 / 自定义配置」：自定义 = 带本机配置与数据快照，
            // 本机来源的还连带本机代码改动（旧字段 mode 的 local）。老客户端只发 mode 也认。
            const choice = item.choice === 'preset' || item.choice === 'custom'
              ? item.choice
              : item.configMode === 'preset' || item.mode === 'base' || item.mode === 'preset'
                ? 'preset'
                : item.configMode === 'custom' || item.mode === 'local' || item.mode === 'custom'
                  ? 'custom'
                  : (source === 'profile' ? 'custom' : 'preset')
            return {
              name,
              source,
              spec: item.spec ? String(item.spec) : (source === 'npm' ? String(item.version || '') : ''),
              mode: choice === 'custom' ? 'local' : 'base',
              configMode: choice,
              group: item.group ? String(item.group).slice(0, 40) : '',
              download: (spec) => downloadPackage(name, spec || item.spec || String(item.version || ''), config),
            }
          }),
          options: {
            strategy: (() => {
              const raw = String(options.strategy || options.format || '').toLowerCase()
              if (raw === 'lite' || raw === 'hybrid' || raw === 'full') return raw
              return options.includePayload === false ? 'lite' : 'full'
            })(),
            includePayload: options.includePayload !== false,
            includeConfig: options.includeConfig !== false,
            includeLocalEdits: options.includeLocalEdits === true,
            confirmLicense: options.confirmLicense === true,
            force: options.force === true,
            acknowledge: options.acknowledge === true,
            trusted,
            keepLocal: options.keepLocal !== false,
            scanBeforePack: true,
            onProgress,
            name: String(options.name || 'DSH 整合包'),
            description: String(options.description || ''),
            author: String(options.author || ''),
            license: String(options.license || ''),
            homepage: String(options.homepage || ''),
            extensions: options.extensions && typeof options.extensions === 'object' ? options.extensions : {},
            resume: resume && typeof resume === 'object' ? resume : null,
          },
          context: {
            config,
            profileDir: dir,
            dshVersion: dshVersionNow,
            installed,
            pluginVersion: VERSION,
            extraScanRules: Array.isArray(config.extraScanRules) ? config.extraScanRules : [],
            parsePatch: parseYaml,
            patchText: readPatch(dir),
          },
        })
        const token = rememberPending(result.fileName, { buffer: result.buffer, manifest: result.manifest, report: result.report, scan: result.scan })
        appendHistory({ at: new Date().toISOString(), kind: 'pack', name: result.manifest.name, format: result.manifest.format, plugins: result.manifest.plugins.map((p) => p.name + '@' + p.version), size: result.size, high: result.scan.counts.high }, config.historyLimit)
        return {
          ok: true,
          token,
          fileName: result.fileName,
          size: result.size,
          manifest: result.manifest,
          scan: result.scan,
          scanGroups: result.scanGroups,
          report: result.report,
          notes: result.notes,
          compat: checkCompatibility(result.manifest.plugins, { installed, dshVersion: dshVersionNow, nodeVersion: process.versions.node, config, format: result.manifest && result.manifest.format }),
        }
      } catch (error) {
        if (error instanceof JobCancelled) {
          // 取消发生在内存里：没有写入任何文件，直接丢弃缓冲
          return { ok: false, cancelled: true, error: '已取消（未生成文件，本地没有残留）' }
        }
        if (error instanceof PackRefused) {
          const scanGroups = (() => { try { return error.scan ? groupFindings(error.scan.findings, (selection || []).map((item) => ({ name: String(item.name || '') }))) : [] } catch { return [] } })()
          return {
            ok: false,
            refused: true,
            needsAck: error.needsAck === true,
            trustedOnly: error.trustedOnly === true,
            error: error.message,
            scan: error.scan,
            scanGroups,
            checkpoint: error.checkpoint || null,
          }
        }
        return { ok: false, error: String((error && error.message) || error) }
      }
    }

    // 任务收尾：只有「能确认继续」的风险才停下等你点一下；其余情况照旧判失败
    const finishPackJob = (job, payload) => {
      if (job.status === 'cancelled' || job.cancelled) {
        job.status = 'cancelled'
        job.note = job.note && job.note !== '正在停止…' ? job.note : '已终止'
        job.error = job.error || '已终止'
        job.finishedAt = job.finishedAt || new Date().toISOString()
        job.updatedAt = job.finishedAt
        return
      }
      if (payload && payload.ok !== true && payload.refused === true) {
        const counts = (payload.scan && payload.scan.counts) || {}
        job.risk = {
          high: counts.high || 0,
          medium: counts.medium || 0,
          low: counts.low || 0,
          needsAck: payload.needsAck === true,
          trustedOnly: payload.trustedOnly === true,
          message: payload.error || '检测到风险',
          // 只留分组摘要，不给界面塞整份 findings
          groups: Array.isArray(payload.scanGroups)
            ? payload.scanGroups.map((g) => ({
              plugin: g.plugin || '',
              label: g.label,
              origin: g.origin,
              counts: g.counts,
              samples: Array.isArray(g.findings)
                ? g.findings.slice(0, 4).map((f) => ({ label: f.label, severity: f.severity, file: f.file, line: f.line }))
                : [],
            }))
            : [],
        }
        job.finishedAt = new Date().toISOString()
        job.updatedAt = job.finishedAt
        if (payload.needsAck === true) {
          job.status = 'paused'
          job.note = '检测到风险，等你决定'
          job.pct = Math.min(job.pct || 0, 66)
          job.checkpoint = payload.checkpoint || null
        } else {
          // 市场目录里查不到：没有「我知道在干什么」这条路，直接判失败
          job.status = 'failed'
          job.error = payload.error || '检测到风险'
          job.note = '检测到风险，已拒绝出包'
          job.data = payload
        }
        return
      }
      job.status = payload && payload.ok ? 'done' : payload && payload.cancelled === true ? 'cancelled' : 'failed'
      job.data = payload
      job.pct = payload && payload.ok ? 100 : job.pct
      job.note = payload && payload.ok ? '完成' : ((payload && payload.error) || '已停止')
      // 失败/取消也把原因放进 error，进度窗那一行能直接看到为什么卡住
      if (!(payload && payload.ok)) job.error = (payload && payload.error) || job.note
      job.finishedAt = new Date().toISOString()
      job.updatedAt = job.finishedAt
    }
    // 长任务统一挂一个爬升器：网络下载、pnpm 写入、大包解压这类阶段没有真实分母，
    // 进度只靠事件的话会长时间停在同一格。爬升只往上抬（10 → 95），事件给了更高值就以事件为准。
    const attachCreep = (job, from = 10) => startCreep({ job, from, to: 95, intervalMs: 1200 })
    const startPackJob = (body, label) => {
      const job = createJob('pack', label || ('打包「' + String((body.options && body.options.name) || 'DSH 整合包') + '」'))
      if (!testModeOn(config)) attachCreep(job, 3)
      if (testModeOn(config)) {
        // 测试模式：不打包、不联网、不写文件，只把流程与进度演一遍（见 lib/testmode.mjs）
        playTestJob(job, testStepsFor('pack'), { action: '打包', cancelled: () => Boolean(job.cancelled), data: { selection: Array.isArray(body.selection) ? body.selection : [] } })
        return job
      }
      // 留一份原始请求：风险停下来之后，界面上点「我知道在干什么」要能照原样再跑一次
      try {
        job.body = JSON.parse(JSON.stringify({
          selection: Array.isArray(body.selection) ? body.selection : [],
          options: body.options && typeof body.options === 'object' ? body.options : {},
        }))
      } catch { job.body = null }
      // 烟测用：假 ctx 里整包是同步 CPU 活，会在微任务里一口气跑完，
      // 「正在跑的任务不能删」这类用例没有观察窗口。仅当显式设了环境变量才延后开跑。
      const testDelay = Number(process.env.DSH_MODPACK_TEST_JOB_DELAY_MS || 0)
      const run = testDelay > 0
        ? new Promise((resolve) => setTimeout(resolve, testDelay)).then(() => performPack(body, job))
        : performPack(body, job)
      run
        .then((payload) => finishPackJob(job, payload))
        .catch((error) => {
          const stopped = Boolean(job.cancelled) || (error && error.name === 'JobCancelled')
          job.status = stopped ? 'cancelled' : 'failed'
          job.error = stopped ? '已终止' : String((error && error.message) || error)
          job.note = stopped ? '已终止' : '失败'
          job.finishedAt = new Date().toISOString()
          job.updatedAt = job.finishedAt
        })
      return job
    }

    // 三种打包策略能不能选：客户端据此把卡片画成可点/灰掉，灰掉时给出原因。
    route('/dsh-modpack-kit/api/pack/plan', async (req, res) => {
      if (!needPost(req, res)) return
      {
        const body = await readJsonBody(req)
        const selection = Array.isArray(body.selection) ? body.selection : []
        if (selection.length === 0) return json(res, 400, { ok: false, error: '还没选插件' })
        return json(res, 200, { ok: true, ...computePlan(selection) })
      }
    })

    // 社区资源 → 插件 这一层的「装 / 更新」：跟插件市场同一个来源（npm 上的 name@version），
    // 优先交给宿主的插件管理器；管理器不在时退回官方命令行。装完插件市场认的就是市场版。
    route('/dsh-modpack-kit/api/plugin/install', async (req, res) => {
      if (!needPost(req, res)) return
      const body = await readJsonBody(req)
      const name = typeof body.name === 'string' ? body.name.trim() : ''
      if (!/^(?:@[A-Za-z0-9][A-Za-z0-9._-]*\/)?[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(name)) {
        json(res, 400, { ok: false, error: '插件名不合法' })
        return
      }
      const version = typeof body.version === 'string' ? body.version.trim() : ''
      const wanted = /^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?$/u.test(version) ? name + '@' + version : name
      if (testModeOn(config)) {
        json(res, 200, { ok: true, test: true, note: testNote('安装插件'), spec: wanted, application: 'restart-required', restartRequired: true, error: '', output: '' })
        return
      }
      if (blockedByAgents(res, body, '安装这个插件')) return
      const manager = ctx.get('pluginManager')
      try {
        if (manager && typeof manager.installBundle === 'function') {
          const change = await runInInstallLane(null, () => manager.installBundle(wanted, { enabled: true }))
          const application = String((change && change.application) || '')
          appendLog('plugin ' + wanted + ' via=manager application=' + application)
          json(res, 200, {
            ok: application !== 'failed' && application !== 'cancelled',
            spec: wanted,
            application,
            restartRequired: application === 'restart-required',
            error: change && change.error ? String((change.error && change.error.code) || change.error) : '',
            output: change && change.packageResult ? String(change.packageResult.output || '').slice(-800) : '',
          })
          return
        }
        const profile = profileName(config)
        const result = await runInInstallLane(null, () => runDshPlugin(profile, ['add', wanted], { timeoutMs: 300000 }))
        const code = result && typeof result.code === 'number' ? result.code : 1
        appendLog('plugin ' + wanted + ' via=cli exit=' + code)
        json(res, 200, {
          ok: code === 0,
          spec: wanted,
          application: code === 0 ? 'restart-required' : 'failed',
          restartRequired: code === 0,
          error: code === 0 ? '' : String((result && result.output) || '').slice(-800),
        })
      } catch (error) {
        json(res, 500, { ok: false, spec: wanted, error: String((error && error.message) || error), hint: '命令行这条路失败时，也可以在插件市场里装；两边来源一样。' })
      }
    })

    // —— 插件管理：列表 / 启用禁用 / 重装 ——
    // 数据是「已装插件 + 插件市场那份状态」，市场不在也能用（停用退回配置层）。
    route('/dsh-modpack-kit/api/plugins', async (req, res) => {
      if (req.method !== 'GET') { json(res, 405, { ok: false, error: '只支持 GET' }); return }
      try {
        const view = listManaged(profileDir(), config, { hostBundles: await hostBundles() })
        applyUpdateCheckOverlay(view, lastUpdateCheck)
        json(res, 200, { ok: true, ...view, profile: profileName(config) })
      } catch (error) {
        json(res, 500, { ok: false, error: String((error && error.message) || error) })
      }
    })

    // 分组 CRUD 的本地兜底：市场在跑时客户端优先走 /dsh-market/groups（同步市场内存），
    // 市场没装或旧版没有分组接口时才落到这里直接写 .dsh-market/state.json。
    route('/dsh-modpack-kit/api/plugins/groups', async (req, res) => {
      if (!needPost(req, res)) return
      try {
        const body = await readJsonBody(req).catch(() => ({}))
        const dir = profileDir()
        const before = listManaged(dir, config, { hostBundles: await hostBundles() })
        const installed = new Set((before.items || []).filter((item) => item.isDirect !== false).map((item) => item.name))
        const looksTheme = (item) => /theme|skin|主题|外观/i.test(String(item.name || '') + ' ' + String(item.title || '') + ' ' + String(item.category || ''))
        const themes = new Set((before.items || []).filter(looksTheme).map((item) => item.name))
        const result = mutateMarketGroups(dir, body, { installed, themes })
        if (!result.ok) { json(res, 400, { ok: false, error: result.error || '分组操作失败' }); return }
        const fresh = listManaged(dir, config, { hostBundles: await hostBundles() })
        applyUpdateCheckOverlay(fresh, lastUpdateCheck)
        json(res, 200, {
          ok: true,
          groups: fresh.groups,
          groupMembers: fresh.groupMembers,
          groupMissing: fresh.groupMissing,
          groupOrder: fresh.groups,
          items: fresh.items,
          counts: fresh.counts,
        })
      } catch (error) {
        json(res, 500, { ok: false, error: String((error && error.message) || error) })
      }
    })

    // 缺失/版本不满足的前置依赖明细：按插件分组，区分「本机没装」与「装了但版本不够高」
    route('/dsh-modpack-kit/api/plugins/dependencies', async (req, res) => {
      if (!needPost(req, res)) return
      const body = await readJsonBody(req).catch(() => ({}))
      const names = Array.isArray(body && body.plugins) ? body.plugins.map((name) => String(name || '').trim()).filter(Boolean) : []
      try {
        const dir = profileDir()
        const view = listManaged(dir, config, { hostBundles: await hostBundles() })
        const titles = new Map((view.items || []).map((item) => [item.name, item.title || item.name]))
        const report = inspectPeerNeeds(dir, { plugins: names, titles })
        json(res, 200, { ok: true, ...(testModeOn(config) ? { test: true, note: testNote('查看缺失前置') } : {}), ...report })
      } catch (error) {
        json(res, 500, { ok: false, error: String((error && error.message) || error) })
      }
    })

    // 一键补齐前置：按勾选的 {plugin, peer} 解析版本（同一 peer 合并范围）后调官方 CLI 安装
    route('/dsh-modpack-kit/api/plugins/fix-dependencies', async (req, res) => {
      if (!needPost(req, res)) return
      const body = await readJsonBody(req)
      if (blockedByAgents(res, body, '补齐依赖')) return
      const selections = (Array.isArray(body.selections) ? body.selections : [])
        .map((row) => ({ plugin: String((row && row.plugin) || '').trim(), peer: String((row && row.peer) || '').trim() }))
        .filter((row) => row.plugin && row.peer)
      if (selections.length === 0) {
        json(res, 400, { ok: false, error: '没有选择要补齐的前置依赖' })
        return
      }
      if (testModeOn(config)) {
        json(res, 200, {
          ok: true, test: true, note: testNote('补齐前置依赖'),
          selections, targets: selections.map((row) => ({ ...row, version: 'test' })),
          results: selections.map((row) => ({ ...row, ok: true, test: true, version: 'test' })),
          errors: [], restartRequired: true, summary: '测试模式：未真的安装前置依赖',
        })
        return
      }
      try {
        const dir = profileDir()
        const result = await runInInstallLane(null, () => fixPeerDependencies({
          profileDir: dir,
          profile: profileName(config),
          config,
          selections,
          onProgress: (line) => { try { appendLog('peer fix ' + line) } catch {} },
        }))
        appendLog('peers fix ' + result.summary + ' :: ' + (result.results || []).map((row) => row.spec + '=' + (row.ok ? 'ok' : 'fail')).join(','))
        json(res, 200, result)
      } catch (error) {
        json(res, 500, { ok: false, error: String((error && error.message) || error) })
      }
    })

    // 检查更新：强制同步一次插件市场目录（不强制会命中 6 小时缓存，等于没查），再逐个比对版本。
    // 页面第一次打开会自动调一次，可更新那一栏也能手动点。
    // 检查更新：只有这一个入口。启动时自动跑一次、页面里手动点也走这里，
    // 同一时刻只允许一个「检查插件更新」任务在跑（重复触发直接复用现有任务，
    // 以前自动 + 手动会各起一个任务，悬浮窗和页面各显示一个进度，看起来像重复了）。
    // 返回 { job, reused }
    const startUpdateCheck = ({ auto = false } = {}) => {
      for (const existing of jobs.values()) {
        if (existing.kind === 'update' && existing.status === 'running') return { job: existing, reused: true }
      }
      const job = createJob('update', '检查插件更新')
      // 同步市场目录是网络活，放后台跑：接口立刻把任务回给前端，进度和「终止」都走 /jobs。
      // 以前 await 在请求里，界面卡在 10% 且点「终止」只能干等——请求挂着根本没人看 job.cancelled。
      void (async () => {
        try {
          job.pct = 10
          job.note = auto ? '启动后自动检查插件更新（正在同步市场目录）' : '正在同步插件市场目录'
          if (job.cancelled) throw new JobCancelled('已取消')
          // 同步阶段没有真实分母：用渐近曲线往上爬（10 → 85，永远不会到 85 以上），
          // 同时给整个同步加一道 45 秒的整体截止时间——以前这里是 Math.min(88, …) 线性加，
          // 撞上限之后进度条就不动了，看着就是「卡在 88%」。
          // 进度交给渐近爬升；整体截止时间由 syncCatalog 自己持有（45 秒），
          // 这里不再套第二层 withDeadline——两层各算一遍容易把「谁超时」的判断搞乱。
          // shouldStop 让「终止」能立刻把计时器停掉。
          const stopCreep = startCreep({
            job,
            from: 10,
            to: 85,
            shouldStop: () => job.cancelled || job.status !== 'running',
            note: (seconds) => '正在同步插件市场目录（已等 ' + seconds + ' 秒）',
          })
          let synced = null
          try {
            synced = await syncCatalog(config, { force: true })
          } catch (error) {
            // syncCatalog 正常不会抛，兜住任何意外，保证界面拿到的是「用缓存继续」而不是死等
            synced = { ok: false, error: String((error && error.message) || error) }
          } finally {
            stopCreep()
          }
          if (job.cancelled) throw new JobCancelled('已取消')
          // 比对阶段同样没有真实分母（本机 100 多个插件要逐个读 package.json、查目录缓存），
          // 那就继续慢慢爬，而不是直接写死 88 停在那儿——那正是「卡 88%」的观感来源。
          const syncTimedOut = Boolean(synced && synced.timedOut)
          const compareNote = syncTimedOut
            ? '目录同步超时，用本机缓存比对'
            : (synced && synced.ok === false ? '市场目录同步失败，用本机缓存比对' : '正在比对版本')
          const stopCompare = startCreep({
            job,
            from: Number(job.pct || 0),
            to: 97,
            shouldStop: () => job.cancelled || job.status !== 'running',
            note: (seconds) => compareNote + '（已等 ' + seconds + ' 秒）',
          })
          let view = null
          let registryStats = null
          try {
            view = listManaged(profileDir(), config, { hostBundles: await hostBundles() })
            // 目录里可能还没跟上新发布的版本（CDN 缓存 / 目录缺字段），再直接问一次 npm registry：
            // 短超时、限并发，失败就只用目录结果，不让检查更新整个失败。
            if (!job.cancelled) {
              try {
                const enriched = await enrichUpdatesFromRegistry(view, config, {})
                registryStats = enriched.stats
              } catch (error) {
                registryStats = { ok: false, checked: 0, updated: 0, failed: 0, timedOut: false, ms: 0, errors: [String((error && error.message) || error)] }
              }
            }
          } finally {
            stopCompare()
          }
          if (job.cancelled) throw new JobCancelled('已取消')
          const updates = view.items
            .filter((item) => item.isDirect !== false && item.hasUpdate)
            .map((item) => ({ name: item.name, version: item.version, latestVersion: item.latestVersion, enabled: item.enabled !== false, source: item.source, updateSource: item.updateSource || 'market' }))
          if (job.cancelled || job.status === 'cancelled') throw new JobCancelled('已取消')
          job.pct = 100
          job.status = 'done'
          const reminded = updates.filter((item) => item.enabled !== false)
          job.note = reminded.length ? '有 ' + reminded.length + ' 个启用的插件可以更新' : (updates.length ? '可更新的 ' + updates.length + ' 个插件都已禁用，不提醒' : '都是最新版')
          job.data = { updates, auto, checkedAt: new Date().toISOString(), sources: ['market', 'npm'], registry: registryStats, catalog: { ok: !(synced && synced.ok === false), timedOut: syncTimedOut, skipped: Boolean(synced && synced.skipped), count: (synced && synced.count) || 0, source: (synced && synced.source) || '', ms: (synced && synced.ms) || 0, error: (synced && synced.error) || '' } }
          lastUpdateCheck = { checkedAt: job.data.checkedAt, updates }
        } catch (error) {
          job.pct = 100
          if (error && error.name === 'JobCancelled') {
            job.status = 'cancelled'
            job.note = '已终止（目录没同步完，没改任何插件）'
          } else {
            job.status = 'failed'
            job.error = String((error && error.message) || error)
            job.note = '检查更新失败：' + job.error
          }
        } finally {
          job.finishedAt = new Date().toISOString()
        }
      })()
      return { job, reused: false }
    }

    route('/dsh-modpack-kit/api/plugins/check-updates', async (req, res) => {
      if (!needPost(req, res)) return
      const body = await readJsonBody(req).catch(() => ({}))
      const auto = body && body.auto === true
      if (auto && autoSyncDone.updates) {
        json(res, 200, { ok: true, skipped: true, reason: '本次启动已经自动查过一次更新', note: '要再查请点「检查更新」' })
        return
      }
      if (auto) autoSyncDone.updates = true
      if (testModeOn(config)) {
        const view = listManaged(profileDir(), config, { hostBundles: await hostBundles() })
        json(res, 200, { ok: true, test: true, note: testNote('检查插件更新'), checked: view.items.length, updates: [], testedAt: new Date().toISOString() })
        return
      }
      const { job, reused } = startUpdateCheck({ auto })
      json(res, 200, { ok: true, job: publicJob(job), accepted: true, reused })
    })

    route('/dsh-modpack-kit/api/plugins/toggle', async (req, res) => {
      if (!needPost(req, res)) return
      const body = await readJsonBody(req)
      if (blockedByAgents(res, body, '启停')) return
      const name = typeof body.name === 'string' ? body.name.trim() : ''
      if (!isValidPluginName(name)) { json(res, 400, { ok: false, error: '插件名不合法' }); return }
      if (typeof body.enabled !== 'boolean') { json(res, 400, { ok: false, error: 'enabled 要给 true 或 false' }); return }
      if (testModeOn(config)) {
        json(res, 200, { ok: true, test: true, note: testNote(body.enabled ? '启用插件' : '停用插件'), name, enabled: body.enabled, restartRequired: true })
        return
      }
      try {
        // 先让宿主官方插件管理执行启停：兼容性/受保护校验由它负责，
        // 不兼容的插件（例如 dsh-ops）会被直接拒绝，不会先写坏 bundles 再显示「已启用」。
        let hostSynced = false
        try {
          const pm = ctx.get('pluginManager')
          const rows = pm && typeof pm.listBundles === 'function' ? await pm.listBundles() : []
          const hostRow = (Array.isArray(rows) ? rows : []).find((row) => row && row.name === name) || null
          if (hostRow && typeof pm.setBundleEnabled === 'function') {
            await pm.setBundleEnabled(name, body.enabled)
            hostSynced = true
          }
        } catch (hostError) {
          const message = String((hostError && hostError.message) || hostError)
          json(res, 400, {
            ok: false,
            name,
            error: '宿主插件管理拒绝了这次' + (body.enabled ? '启用' : '停用') + '：' + message,
            hint: '不兼容或受保护的插件不能在这里启用；没有改动任何文件。',
          })
          return
        }
        const changed = setPluginEnabled(profileDir(), name, body.enabled)
        // 启用时立刻重新检测健康问题：若存在兼容/依赖问题，前端按启用插件的方式显示红色词条。
        let health = null
        if (body.enabled) {
          const view = listManaged(profileDir(), config, { hostBundles: await hostBundles() })
          const row = view.items.find((item) => item.name === name) || null
          if (row) health = { health: row.health || 'ok', issues: row.issues || [], suggestion: row.suggestion || '' }
        }
        json(res, 200, { ok: true, hostSynced, ...changed, health })
      } catch (error) {
        json(res, 400, {
          ok: false,
          name,
          error: String((error && error.message) || error),
          hint: '停用状态写在插件市场那份名单里（没装市场就写配置层），下次启动 DSH 才生效。',
        })
      }
    })

    route('/dsh-modpack-kit/api/plugins/reveal', async (req, res) => {
      if (!needPost(req, res)) return
      const body = await readJsonBody(req)
      const name = typeof body.name === 'string' ? body.name.trim() : ''
      try {
        json(res, 200, { ok: true, ...revealPluginDir(profileDir(), name) })
      } catch (error) {
        json(res, 400, { ok: false, error: String((error && error.message) || error) })
      }
    })

    // 统一查看所有插件所在的目录（profile/node_modules）
    route('/dsh-modpack-kit/api/plugins/reveal-root', async (req, res) => {
      if (!needPost(req, res)) return
      await readJsonBody(req)
      try {
        json(res, 200, { ok: true, ...revealPluginsRoot(profileDir()) })
      } catch (error) {
        json(res, 400, { ok: false, error: String((error && error.message) || error) })
      }
    })

    // 删除插件：卸载并移除插件文件，同时清掉配置块、profile 依赖/bundles 与市场状态
    route('/dsh-modpack-kit/api/plugins/remove', async (req, res) => {
      if (!needPost(req, res)) return
      const body = await readJsonBody(req)
      if (blockedByAgents(res, body, '删除插件')) return
      const name = typeof body.name === 'string' ? body.name.trim() : ''
      if (!isValidPluginName(name)) { json(res, 400, { ok: false, error: '插件名不合法' }); return }
      if (name === 'dsh-modpack-kit') { json(res, 400, { ok: false, error: '不能删除整合包工坊自己' }); return }
      const dir = profileDir()
      let current = null
      try {
        current = listManaged(dir, config, { hostBundles: await hostBundles() }).items.find((item) => item.name === name) || null
      } catch { current = null }
      if (!current) { json(res, 404, { ok: false, error: '本机没有这个插件：' + name }); return }
      if (current.isDirect === false) {
        json(res, 400, { ok: false, error: '这是别的插件的子包，请删除父插件：' + (current.transitiveOf || '父插件') })
        return
      }
      const job = createJob('remove', '删除 ' + name, { lane: 'install' })
      const plan = [
        ['read', '读取插件信息'],
        ['remove', '卸载并移除插件文件'],
        ['cleanup', '清理配置与依赖登记'],
        ['done', '收尾'],
      ]
      job.steps = plan.map(([key, label]) => ({ key, label, state: 'pending', note: '' }))
      job.note = '准备删除 ' + name
      const markStep = (key) => {
        const at = job.steps.findIndex((step) => step.key === key)
        if (at < 0) return
        job.steps.forEach((step, index) => {
          if (index < at && step.state !== 'done') step.state = 'done'
          if (index === at && step.state === 'pending') step.state = 'running'
        })
      }
      if (testModeOn(config)) {
        playTestJob(job, testStepsFor('remove'), {
          action: '删除',
          cancelled: () => Boolean(job.cancelled),
          data: { name, fromVersion: current.version || '' },
        })
        json(res, 200, { ok: true, job: publicJob(job), name, test: true })
        return
      }
      json(res, 200, { ok: true, job: publicJob(job), name })
      ;(async () => {
        await runInInstallLane(job, async () => {
          try {
            const result = await removePlugin({
              profileDir: dir,
              profile: profileName(config),
              name,
              config,
              manager: (() => { try { return ctx.get('pluginManager') } catch { return undefined } })(),
              isCancelled: () => Boolean(job.cancelled),
              onProgress: (info) => {
                if (job.cancelled) return
                job.pct = Math.max(job.pct || 0, Number(info.pct) || 0)
                job.note = String(info.note || job.note)
                job.updatedAt = new Date().toISOString()
                if (info.step) markStep(info.step)
              },
            })
            if (job.cancelled || job.status === 'cancelled') {
              const running = job.steps.find((step) => step.state === 'running')
              if (running) { running.state = 'cancelled'; running.note = '已终止' }
              job.status = 'cancelled'
              job.note = '已终止'
              job.data = result
              return
            }
            job.steps = job.steps.map((step) => ({ ...step, state: step.state === 'pending' || step.state === 'running' ? 'done' : step.state }))
            job.status = 'done'
            job.pct = 100
            job.note = result.note || ('已删除 ' + name)
            job.data = result
          } catch (error) {
            const message = String((error && error.message) || error)
            const cancelled = Boolean(job.cancelled) || /已取消/u.test(message)
            const running = job.steps.find((step) => step.state === 'running')
            if (running) {
              running.state = cancelled ? 'cancelled' : 'failed'
              running.note = message.slice(0, 200)
            }
            job.status = cancelled ? 'cancelled' : 'failed'
            job.error = message
            job.note = cancelled ? '已取消' : message.slice(0, 160)
          } finally {
            job.finishedAt = new Date().toISOString()
            job.updatedAt = job.finishedAt
          }
        })
      })()
    })

    // 行首图标：只从已装插件的包里读（市场装的也是 npm 包），不联网。
    route('/dsh-modpack-kit/api/plugins/icon', (req, res) => {
      if (req.method !== 'GET') { json(res, 405, { ok: false, error: '只支持 GET' }); return }
      let name = ''
      try {
        const url = new URL(String(req.url || '/'), 'http://dsh.local')
        name = String(url.searchParams.get('name') || '').trim()
      } catch { name = '' }
      if (!isValidPluginName(name)) { json(res, 400, { ok: false, error: '插件名不合法' }); return }
      try {
        const icon = pluginIcon(profileDir(), name)
        json(res, 200, { ok: true, name: icon.name, mime: icon.mime, file: icon.file, size: icon.size, dataUrl: 'data:' + icon.mime + ';base64,' + icon.base64 })
      } catch (error) {
        json(res, 404, { ok: false, name, error: String((error && error.message) || error) })
      }
    })

    // 一键更新：可更新 + 启用中 + 不是按路径装的，才算进来；停用的一律不跟着批量动。
    route('/dsh-modpack-kit/api/plugins/update-all', async (req, res) => {
      if (!needPost(req, res)) return
      const body = await readJsonBody(req)
      if (blockedByAgents(res, body, '批量更新')) return
      const dir = profileDir()
      let items = []
      try {
        // 与 GET /plugins 同一份叠加：npm registry 纠偏出的更新也必须能被一键更新选中。
        items = applyUpdateCheckOverlay(listManaged(dir, config, { hostBundles: await hostBundles() }), lastUpdateCheck).items
      } catch (error) {
        json(res, 500, { ok: false, error: String((error && error.message) || error) })
        return
      }
      const wanted = Array.isArray(body.names) ? body.names.map((name) => String(name || '').trim()).filter(Boolean) : []
      let targets = wanted.length ? [] : updatableItems(items)
      if (wanted.length) {
        // 点名更新：启用、停用都算，只要它是市场/registry 来源且有更新
        // （停用的插件更新完仍保持停用，不会顺手给人启用）
        for (const item of items) {
          if (!wanted.includes(item.name)) continue
          if (!item.hasUpdate || item.installSpec || item.isDirect === false) continue
          targets.push(item)
        }
        // 点名更新时允许 git / 直链 tar 来源：更新方式是按原 spec 重新拉一次
        // （注册表来源的插件不在 wanted 里时不会被动到）
        for (const item of items) {
          if (!wanted.includes(item.name)) continue
          if (targets.some((row) => row.name === item.name)) continue
          const kind = String(item.installKind || '')
          if (kind !== 'git' && kind !== 'archive' && kind !== 'url') continue
          if (item.isDirect === false) continue
          targets.push({ ...item, latest: '', spec: item.installSpec })
        }
      }
      if (!targets.length) {
        json(res, 400, {
          ok: false,
          error: '没有可更新的插件',
          hint: wanted.length ? '选中的插件没有可更新的版本，或按路径装的不走市场更新。' : '停用的插件、按路径装的插件默认不参与批量更新；可在行尾单独点「更新」。',
        })
        return
      }
      const job = createJob('update', '一键更新 ' + targets.length + ' 个插件', { lane: 'install' })
      if (testModeOn(config)) {
        const picked = new Set(targets.map((item) => item.name))
        const skipped = items.filter((item) => item.hasUpdate && !picked.has(item.name)).map((item) => item.name)
        playTestJob(job, testStepsFor('update'), {
          action: '更新',
          cancelled: () => Boolean(job.cancelled),
          data: { updated: targets.map((item) => ({ name: item.name, from: item.version, to: item.latest })), failed: [], skipped },
        })
        json(res, 200, { ok: true, job: publicJob(job), names: targets.map((item) => item.name), test: true })
        return
      }
      job.steps = targets.map((item) => ({ key: item.name, label: item.name + (item.latest ? ' → ' + item.latest : ''), state: 'pending', note: '' }))
      job.note = '准备更新 ' + targets.length + ' 个插件'
      const targetNames = new Set(targets.map((item) => item.name))
      job.data = { names: targets.map((item) => item.name), skipped: items.filter((item) => item.hasUpdate && !targetNames.has(item.name)).map((item) => item.name) }
      json(res, 200, { ok: true, job: publicJob(job), names: targets.map((item) => item.name) })
      ;(async () => {
        await runInInstallLane(job, async () => {
          let current = ''
          try {
          const result = await updatePlugins({
            profileDir: dir,
            profile: profileName(config),
            config,
            manager: (() => { try { return ctx.get('pluginManager') } catch { return undefined } })(),
            targets: targets.map((item) => ({ name: item.name, latest: item.latest, latestVersion: item.latestVersion, spec: item.spec || (item.installSpec && item.installSpec) || '' })),
            isCancelled: () => Boolean(job.cancelled),
            onProgress: (info) => {
              if (job.cancelled) return
              job.pct = Math.max(job.pct || 0, Number(info.pct) || 0)
              job.note = String(info.note || job.note)
              job.updatedAt = new Date().toISOString()
              if (info.step && info.step !== current) {
                const at = job.steps.findIndex((step) => step.key === info.step)
                if (at >= 0) {
                  job.steps.forEach((step, index) => {
                    if (index < at && step.state !== 'done' && step.state !== 'failed') step.state = 'done'
                  })
                  const row = job.steps[at]
                  if (row.state === 'pending') row.state = 'running'
                }
                current = info.step
              }
            },
          })
          const failedNames = new Set((result.results || []).filter((row) => !row.ok).map((row) => row.name))
          job.steps = job.steps.map((step) => (
            failedNames.has(step.key)
              ? { ...step, state: 'failed', note: ((result.results || []).find((row) => row.name === step.key) || {}).error || '' }
              : { ...step, state: 'done' }
          ))
          if (job.cancelled || job.status === 'cancelled') {
            const running = job.steps.find((step) => step.state === 'running')
            if (running) { running.state = 'cancelled'; running.note = '已终止' }
            job.status = 'cancelled'
            job.note = '已终止（后面的插件没再更新）'
            job.error = job.error || '已终止'
            job.data = { ...result, cancelled: true }
            return
          }
          job.status = 'done'
          job.pct = 100
          job.note = result.failed
            ? '更新完成：' + result.updated + ' 个装上、' + result.failed + ' 个失败' + (result.unverified ? '、' + result.unverified + ' 个版本没变' : '')
            : result.unverified
              ? '更新完成：' + result.updated + ' 个装上，其中 ' + result.unverified + ' 个版本没变（仍在可更新里）'
              : '全部更新完成（' + result.updated + ' 个，版本都核对过）'
          job.data = {
            ...result,
            skipped: (job.data && job.data.skipped) || [],
            // 装完的真实版本：界面按这个把「已经真更新掉的」从可更新里摘掉
            verifiedNames: (result.results || []).filter((row) => row.ok && row.verified).map((row) => row.name),
            unverifiedNames: (result.results || []).filter((row) => row.ok && row.verified === false).map((row) => row.name),
          }
          } catch (error) {
          const message = String((error && error.message) || error)
          const running = job.steps.find((step) => step.state === 'running')
          const cancelled = Boolean(job.cancelled) || (error && error.name === 'JobCancelled')
          if (running) { running.state = cancelled ? 'cancelled' : 'failed'; running.note = cancelled ? '已终止' : message.slice(0, 200) }
          job.status = cancelled ? 'cancelled' : 'failed'
          job.error = message
          job.note = cancelled ? '已终止' : message.slice(0, 160)
          } finally {
            job.finishedAt = new Date().toISOString()
            job.updatedAt = job.finishedAt
          }
        })
      })()
    })

    route('/dsh-modpack-kit/api/plugins/reinstall', async (req, res) => {
      if (!needPost(req, res)) return
      const body = await readJsonBody(req)
      if (blockedByAgents(res, body, '重装')) return
      const name = typeof body.name === 'string' ? body.name.trim() : ''
      if (!isValidPluginName(name)) { json(res, 400, { ok: false, error: '插件名不合法' }); return }
      const wanted = typeof body.version === 'string' ? body.version.trim() : ''
      if (wanted && !isValidVersion(wanted)) { json(res, 400, { ok: false, error: '版本号要给完整 semver（例如 1.2.3）' }); return }
      const keepConfig = body.keepConfig !== false
      const dir = profileDir()
      let current = null
      try {
        current = listManaged(dir, config, { hostBundles: await hostBundles() }).items.find((item) => item.name === name) || null
      } catch { current = null }
      if (!current) { json(res, 404, { ok: false, error: '本机没有这个插件：' + name }); return }
      const target = wanted || resolveReinstallVersion(current)
      const job = createJob('reinstall', '重装 ' + name + (target ? '@' + target : ''))
      const plan = [
        ['read', '读取当前状态'],
        ['config', keepConfig ? '保留本机配置' : '清掉本机配置'],
        ['remove', '卸载旧版本'],
        ['install', '安装' + (target ? ' ' + target : ' 最新版')],
        ['restore', '恢复启用状态'],
        ['done', '收尾'],
      ]
      job.steps = plan.map(([key, label]) => ({ key, label, state: 'pending', note: '' }))
      job.note = '准备重装 ' + name
      const markStep = (key) => {
        const at = job.steps.findIndex((step) => step.key === key)
        if (at < 0) return
        job.steps.forEach((step, index) => {
          if (index < at && step.state !== 'done') step.state = 'done'
          if (index === at && step.state === 'pending') step.state = 'running'
        })
      }
      if (testModeOn(config)) {
        // 测试模式：步骤清单照旧显示，但一条也不执行（不卸载、不安装、不动配置）
        playTestJob(job, testStepsFor('reinstall'), { action: '重装', cancelled: () => Boolean(job.cancelled), data: { name, target, keepConfig } })
        json(res, 200, { ok: true, job: publicJob(job), target, test: true })
        return
      }
      json(res, 200, { ok: true, job: publicJob(job), target })
      ;(async () => {
        await runInInstallLane(job, async () => {
          try {
          const result = await reinstallPlugin({
            profileDir: dir,
            profile: profileName(config),
            name,
            version: target || undefined,
            keepConfig,
            config,
            manager: (() => { try { return ctx.get('pluginManager') } catch { return undefined } })(),
            isCancelled: () => Boolean(job.cancelled),
            onProgress: (info) => {
              if (job.cancelled) return
              job.pct = Math.max(job.pct || 0, Number(info.pct) || 0)
              job.note = String(info.note || job.note)
              job.updatedAt = new Date().toISOString()
              if (info.step) markStep(info.step)
            },
          })
          if (job.cancelled || job.status === 'cancelled') {
            const running = job.steps.find((step) => step.state === 'running')
            if (running) { running.state = 'cancelled'; running.note = '已终止' }
            job.status = 'cancelled'
            job.note = result && result.toVersion
              ? '已终止；插件已装回 ' + name + ' → ' + result.toVersion
              : '已终止'
            job.data = result
            return
          }
          job.steps = job.steps.map((step) => ({ ...step, state: step.state === 'pending' || step.state === 'running' ? 'done' : step.state }))
          job.status = 'done'
          job.pct = 100
          // 重装同理：以磁盘版本为准，命令行说成功不算
          job.note = result.verified === false
            ? '装回来了，但版本没变：' + name + ' 仍是 ' + (result.toVersion || '未知') + '（可能被 lockfile 或缓存挡住）'
            : '已重装 ' + name + (result.toVersion ? ' → ' + result.toVersion : '')
          job.data = result
          } catch (error) {
          const message = String((error && error.message) || error)
          const cancelled = Boolean(job.cancelled) || /已取消/u.test(message)
          const running = job.steps.find((step) => step.state === 'running')
          if (running) {
            running.state = cancelled ? 'cancelled' : 'failed'
            running.note = message.slice(0, 200)
          }
          job.status = cancelled ? 'cancelled' : 'failed'
          job.error = message
          job.note = cancelled ? '已取消' : message.slice(0, 160)
          } finally {
            job.finishedAt = new Date().toISOString()
            job.updatedAt = job.finishedAt
          }
        })
      })()
    })

    route('/dsh-modpack-kit/api/pack', async (req, res) => {
      if (!needPost(req, res)) return
      const body = await readJsonBody(req)
      const selection = Array.isArray(body.selection) ? body.selection : []
      if (selection.length === 0) { json(res, 400, { ok: false, error: '没有选择任何插件' }); return }
      const strategy = String((body.options && body.options.strategy) || 'full')
      if (strategy === 'lite' || strategy === 'hybrid') {
        const plan = computePlan(selection)
        const chosen = plan.strategies.find((entry) => entry.id === strategy)
        if (chosen && chosen.ok === false) {
          json(res, 400, { ok: false, error: '这个打包策略现在不适用：' + chosen.reason, plan })
          return
        }
      }
      if (body.async === true || body.background === true) {
        const job = startPackJob(body)
        json(res, 200, { ok: true, async: true, job: publicJob(job) })
        return
      }
      if (testModeOn(config)) {
        json(res, 200, { ok: true, test: true, note: testNote('打包'), selection: [], groups: [] })
        return
      }
      const payload = await performPack(body, null)
      json(res, 200, payload)
    })

    // 风险停下来之后：只有「我知道在干什么」，点它就在同一个任务里接着跑完
    route('/dsh-modpack-kit/api/jobs/ack', async (req, res) => {
      if (!needPost(req, res)) return
      const body = await readJsonBody(req)
      const job = jobs.get(String(body.id || ''))
      if (!job) { json(res, 404, { ok: false, error: '没有这个任务（可能已完成并过期）' }); return }
      if (!job.risk) { json(res, 400, { ok: false, error: '这个任务没有风险项，不需要确认' }); return }
      if (job.risk.needsAck !== true) { json(res, 400, { ok: false, error: '这些风险不在插件市场目录里，没法确认继续' }); return }
      if (job.status === 'running') { json(res, 409, { ok: false, error: '任务还在跑，等它到风险点再说' }); return }
      if (job.status !== 'paused') { json(res, 400, { ok: false, error: '这个任务已经收尾了，不能再确认' }); return }
      // 同一个任务接着跑：复用停下来的那份检测结果，进度从检测点继续，不重新检测
      const checkpoint = job.checkpoint || null
      job.checkpoint = null
      job.status = 'running'
      job.cancelled = false
      job.acked = true
      // 确认过了就不该再吓人：红字（risk）撤掉，只留 status 与进度
      job.risk = null
      job.error = ''
      job.note = checkpoint ? '已确认风险，从检测点继续' : '已确认风险，继续完成'
      job.pct = Math.min(job.pct || 0, 66)
      job.finishedAt = ''
      const source = job.body || { selection: [] }
      const replay = { selection: source.selection || [], options: { ...(source.options || {}), acknowledge: true } }
      performPack(replay, job, checkpoint)
        .then((payload) => finishPackJob(job, payload))
        .catch((error) => {
          job.status = 'failed'
          job.error = String((error && error.message) || error)
          job.note = '失败'
          job.finishedAt = new Date().toISOString()
          job.updatedAt = job.finishedAt
        })
      json(res, 200, { ok: true, job: publicJob(job) })
    })

    route('/dsh-modpack-kit/api/jobs/dismiss', async (req, res) => {
      if (!needPost(req, res)) return
      const body = await readJsonBody(req)
      const id = String(body.id || '')
      const job = jobs.get(id)
      if (!job) { json(res, 404, { ok: false, error: '没有这个任务（可能已经删了）' }); return }
      if (job.status === 'running') { json(res, 400, { ok: false, error: '还在跑，先终止再删' }); return }
      jobs.delete(id)
      json(res, 200, { ok: true, removed: id })
    })

    // 清空进程：除了「正在跑」与「停在风险点等决定」，其余一律删——
    // 完成的、失败的、取消的、超上限卡住的、以及假 running（心跳停了）都带走。
    route('/dsh-modpack-kit/api/jobs/clear', async (req, res) => {
      if (!needPost(req, res)) return
      const removed = []
      const now = Date.now()
      for (const [id, job] of [...jobs.entries()]) {
        if (job.status === 'paused') continue
        if (job.status === 'running') {
          // 还活着的不动；心跳停了的先标成失败，再按收尾清掉
          reapStuck(job, now)
          if (job.status === 'running') continue
        }
        // 卡住的 running：没有文件落盘（包在内存里组装），直接摘掉即可
        jobs.delete(id)
        removed.push(id)
      }
      pruneJobs()
      json(res, 200, { ok: true, removed, jobs: [...jobs.values()].map(publicJob) })
    })

    route('/dsh-modpack-kit/api/jobs/cancel', async (req, res) => {
      if (!needPost(req, res)) return
      const body = await readJsonBody(req)
      const job = jobs.get(String(body.id || ''))
      if (!job) { json(res, 404, { ok: false, error: '没有这个任务（可能已完成并过期）' }); return }
      if (job.status !== 'running') {
        // 停在风险点的任务：立即停止就是把它标成已停止，不留文件
        if (job.status === 'paused') {
          job.checkpoint = null
          job.status = 'cancelled'
          job.note = '已停止（未生成文件，本地没有残留）'
          job.finishedAt = job.finishedAt || new Date().toISOString()
          json(res, 200, { ok: true, job: publicJob(job) })
          return
        }
        json(res, 200, { ok: true, already: true, job: publicJob(job) })
        return
      }
      job.cancelled = true
      cancelQueuedInstall(job)
      if (typeof job.onCancel === 'function') {
        try { job.onCancel() } catch {}
      }
      // 只读任务（检查更新）随时可以立刻停：它不写盘、不改插件，没必要等网络回来
      if (job.kind === 'update' && job.data === null) {
        job.status = 'cancelled'
        job.pct = 100
        job.note = '已终止（目录没同步完，没改任何插件）'
        job.finishedAt = new Date().toISOString()
        json(res, 200, { ok: true, job: publicJob(job), stopped: true })
        return
      }
      // 其它任务也立刻收尾：界面不用再干等「正在停止…」，后台进程由 onCancel / isCancelled 掐掉
      job.status = 'cancelled'
      job.pct = 100
      job.note = '已终止'
      job.error = job.error || '已终止'
      job.finishedAt = new Date().toISOString()
      job.updatedAt = job.finishedAt
      json(res, 200, { ok: true, job: publicJob(job) })
    })

    route('/dsh-modpack-kit/api/jobs', (req, res) => {
      if (req.method !== 'GET') { json(res, 405, { ok: false, error: '只支持 GET' }); return }
      pruneJobs()
      json(res, 200, { ok: true, jobs: [...jobs.values()].map(publicJob) })
    })

    // —— 下载 / 落盘 ——
    route('/dsh-modpack-kit/api/download', async (req, res) => {
      if (!needPost(req, res)) return
      const body = await readJsonBody(req)
      const safeName0 = String(body.fileName || 'pack.dshpack').replace(/[^\w.\-]+/gu, '_')
      if (testModeOn(config)) {
        // 测试模式：不吐真实包体，给一份能存下来的占位文件，保存对话框、文件名、大小照走
        const fake = Buffer.from('测试模式：这份「' + safeName0 + '」只是流程占位，里面没有真的整合包数据。\n', 'utf8')
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Disposition': 'attachment; filename="' + safeName0 + '"',
          'Content-Length': fake.length,
          'Cache-Control': 'no-store',
        })
        res.end(fake)
        return
      }
      const item = pending.get(String(body.token || ''))
      if (!item) { json(res, 404, { ok: false, error: '打包结果已过期，请重新打包' }); return }
      const safeName = String(body.fileName || item.fileName || 'pack.dshpack').replace(/[^\w.\-]+/gu, '_')
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': 'attachment; filename="' + safeName + '"',
        'Content-Length': item.buffer.length,
        'Cache-Control': 'no-store',
      })
      res.end(item.buffer)
    })

    route('/dsh-modpack-kit/api/save', async (req, res) => {
      if (!needPost(req, res)) return
      const body = await readJsonBody(req)
      if (testModeOn(config)) {
        const fakeName = slugify(body.fileName || 'test-pack', 'pack') + '.dshpack'
        json(res, 200, { ok: true, test: true, note: testNote('保存'), path: path.join(pathsFor(config).packs, fakeName), size: 0 })
        return
      }
      const item = pending.get(String(body.token || ''))
      if (!item) { json(res, 404, { ok: false, error: '打包结果已过期，请重新打包' }); return }
      const paths = pathsFor(config)
      ensureDir(paths.packs)
      const fileName = slugify(body.fileName || item.fileName.replace(/\.dshpack$/u, ''), 'pack') + '.dshpack'
      const target = path.join(paths.packs, fileName)
      fs.writeFileSync(target, item.buffer)
      pending.delete(String(body.token || ''))
      json(res, 200, { ok: true, path: target, size: item.buffer.length })
    })

    // 列某个目录下的整合包：GET 读本插件自己的 packs 目录，POST { dir } 读你指定的目录
    const listPacks = (dir) => {
      const items = []
      let error = ''
      try {
        const stat = fs.statSync(dir)
        if (!stat.isDirectory()) error = '这个路径不是目录'
      } catch (e) {
        error = '这个目录读不到（不存在或没有权限）'
      }
      if (!error) {
        try {
          for (const dirent of fs.readdirSync(dir, { withFileTypes: true })) {
            if (!dirent.isFile() || !dirent.name.toLowerCase().endsWith('.dshpack')) continue
            const stat = fs.statSync(path.join(dir, dirent.name))
            items.push({ name: dirent.name, size: stat.size, mtime: stat.mtime.toISOString(), path: path.join(dir, dirent.name) })
          }
        } catch (e) {
          error = String((e && e.message) || e)
        }
      }
      items.sort((a, b) => (a.mtime < b.mtime ? 1 : -1))
      return { error, items }
    }

    route('/dsh-modpack-kit/api/packs', async (req, res) => {
      if (req.method === 'GET') {
        const dir = pathsFor(config).packs
        const listed = listPacks(dir)
        json(res, 200, { ok: !listed.error, dir, items: listed.items, error: listed.error })
        return
      }
      if (req.method !== 'POST') { json(res, 405, { ok: false }); return }
      const body = await readJsonBody(req)
      const raw = String(body.dir || '').trim()
      const dir = raw ? path.resolve(raw) : pathsFor(config).packs
      const listed = listPacks(dir)
      json(res, 200, { ok: !listed.error, dir, items: listed.items, error: listed.error })
    })

    // 打开插件自己的 packs 目录（设置里那个按钮）
    route('/dsh-modpack-kit/api/packs/open', async (req, res) => {
      if (!needPost(req, res)) return
      const dir = pathsFor(config).packs
      try {
        ensureDir(dir)
        if (process.platform === 'win32') spawn('explorer.exe', [dir], { detached: true, stdio: 'ignore' }).unref()
        else if (process.platform === 'darwin') spawn('open', [dir], { detached: true, stdio: 'ignore' }).unref()
        else spawn('xdg-open', [dir], { detached: true, stdio: 'ignore' }).unref()
      } catch (e) {
        json(res, 500, { ok: false, error: '打不开目录：' + ((e && e.message) || e) })
        return
      }
      json(res, 200, { ok: true, dir })
    })
    // 删掉插件自己 packs 目录里的一个包（安装页「已下载」那张卡用）
    route('/dsh-modpack-kit/api/packs/remove', async (req, res) => {
      if (!needPost(req, res)) return
      const body = await readJsonBody(req)
      const raw = String(body.name || '').trim()
      // 只认「纯粹的文件名」：带目录、带 .. 一律拒，别让它变成越界删除
      if (!raw || raw !== path.basename(raw) || /[\\/]/u.test(raw) || !raw.toLowerCase().endsWith('.dshpack')) {
        json(res, 400, { ok: false, error: '只删 packs 目录里的 .dshpack 文件名（不能带路径）' })
        return
      }
      const name = raw
      const dir = pathsFor(config).packs
      if (testModeOn(config)) {
        json(res, 200, { ok: true, test: true, note: testNote('删除安装包'), dir, items: listPacks(dir).items })
        return
      }
      const target = path.join(dir, name)
      if (path.dirname(target) !== path.resolve(dir)) { json(res, 400, { ok: false, error: '不在插件自己的 packs 目录里' }); return }
      try {
        fs.rmSync(target, { force: true })
        appendLog('packs remove ' + name)
      } catch (e) {
        json(res, 500, { ok: false, error: String((e && e.message) || e) })
        return
      }
      const listed = listPacks(dir)
      json(res, 200, { ok: true, dir, items: listed.items, error: listed.error })
    })

    // 拖到界面上的整合包：原始字节能走就走原始字节，走不通再走 base64 JSON
    route('/dsh-modpack-kit/api/pack/drop', async (req, res) => {
      if (!needPost(req, res)) return
      let bytes = null
      const contentType = String(req.headers['content-type'] || '').toLowerCase()
      try {
        if (contentType.includes('application/json')) {
          // 有些环境不许 POST 二进制，界面会退回 base64：这里同样收
          const body = await readJsonBody(req, {}, MAX_DROP_BODY)
          const raw = typeof body.data === 'string' ? body.data : ''
          if (!raw) { json(res, 400, { ok: false, error: '没有收到整合包内容' }); return }
          bytes = Buffer.from(raw, 'base64')
        } else {
          bytes = await readRawBody(req)
        }
      } catch (error) {
        json(res, 413, { ok: false, error: String((error && error.message) || error) })
        return
      }
      if (!bytes || bytes.length < 32) { json(res, 400, { ok: false, error: '这个文件看起来不是整合包（太小了）' }); return }
      try {
        const inspected = inspectPackBuffer(bytes, {
          config,
          scanBeforeInstall: config.scanBeforeInstall !== false,
          extraScanRules: Array.isArray(config.extraScanRules) ? config.extraScanRules : [],
        })
        const fileName = slugify(inspected.manifest.name || 'dropped', 'pack') + '.dshpack'
        const token = rememberPending(fileName, { buffer: bytes, manifest: inspected.manifest, report: inspected.report, scan: inspected.scan })
        json(res, 200, {
          ok: true,
          token,
          fileName,
          size: bytes.length,
          manifest: inspected.manifest,
          integrity: inspected.integrity,
          scan: inspected.scan,
          scanGroups: groupFindings(inspected.scan.findings, inspected.manifest.plugins),
          report: inspected.report,
          blockingReasons: inspected.blockingReasons,
          notes: inspected.notes,
          compat: compatFor(inspected.manifest),
        })
      } catch (error) {
        json(res, 200, { ok: false, error: String((error && error.message) || error) })
      }
    })

    async function inspectInput(body) {
      if (body.url) {
        const buffer = await readPackFromUrl(String(body.url), config, fetchLimited)
        return inspectPackBuffer(buffer, { config, force: body.force === true, scanBeforeInstall: config.scanBeforeInstall !== false, extraScanRules: Array.isArray(config.extraScanRules) ? config.extraScanRules : [] })
      }
      if (body.token) {
        const item = pending.get(String(body.token))
        if (!item) throw new Error('打包结果已过期，请重新打包')
        return inspectPackBuffer(item.buffer, { config, force: body.force === true, scanBeforeInstall: config.scanBeforeInstall !== false, extraScanRules: Array.isArray(config.extraScanRules) ? config.extraScanRules : [] })
      }
      if (body.file) {
        const target = path.isAbsolute(String(body.file)) ? String(body.file) : path.join(pathsFor(config).packs, path.basename(String(body.file)))
        if (!target.endsWith('.dshpack')) throw new Error('只读取 .dshpack 文件')
        return inspectPackBuffer(fs.readFileSync(target), { config, force: body.force === true, scanBeforeInstall: config.scanBeforeInstall !== false, extraScanRules: Array.isArray(config.extraScanRules) ? config.extraScanRules : [] })
      }
      throw new Error('需要 url、token 或 file 之一')
    }

    // —— 预览 ——
    route('/dsh-modpack-kit/api/inspect', async (req, res) => {
      if (!needPost(req, res)) return
      const body = await readJsonBody(req)
      try {
        const inspected = await inspectInput(body)
        const compat = compatFor(inspected.manifest)
        json(res, 200, {
          ok: true,
          manifest: inspected.manifest,
          integrity: inspected.integrity,
          scan: inspected.scan,
          scanGroups: groupFindings(inspected.scan.findings, inspected.manifest.plugins),
          report: inspected.report,
          blockingReasons: inspected.blockingReasons,
          notes: inspected.notes,
          compat,
          readme: buildReadme(inspected.manifest),
        })
      } catch (error) {
        json(res, 200, { ok: false, error: String((error && error.message) || error) })
      }
    })

    // —— 安装 ——
    // —— 安装：先跳过本机已装的，装完其余再问要不要替换 ——
    const pendingInstalls = new Map()
    const rememberInstall = (inspected) => {
      const token = 'inst_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36)
      pendingInstalls.set(token, { inspected, at: Date.now() })
      // 上限 4 份、30 分钟过期：别让内存一直攒着包
      for (const [key, item] of pendingInstalls) {
        if (pendingInstalls.size <= 4) break
        if (key === token) continue
        pendingInstalls.delete(key)
      }
      for (const [key, item] of pendingInstalls) {
        if (Date.now() - item.at > 30 * 60 * 1000) pendingInstalls.delete(key)
      }
      return token
    }

    const installOptionsOf = (body) => ({
      force: body.force === true,
      keepLocal: body.keepLocal !== false,
      applyConfig: body.applyConfig !== false,
      dryRun: body.dryRun === true,
      // 是否登记 bundle：请求里给了就听请求的，没给就听设置里的 enableOnInstall（默认关）。
      enableBundles: typeof body.enableBundles === 'boolean' ? body.enableBundles : config.enableOnInstall === true,
      // 默认：本机已装（同名或同插件不同版本）先跳过，其余照装，最后再问
      deferExisting: body.deferExisting !== false && body.replaceExisting !== true,
      replaceExisting: body.replaceExisting === true,
      only: Array.isArray(body.only) && body.only.length > 0 ? body.only.map(String) : null,
      // 联网且有插件市场时优先按市场版本装（默认开；请求里能逐次关掉）
      preferMarket: typeof body.preferMarket === 'boolean' ? body.preferMarket : config.preferMarketOnInstall !== false,
      // 离线安装：true = 不问 registry 直接用包里自带的；不给 = 由 installPack 先探一下网络决定
      offline: typeof body.offline === 'boolean' ? body.offline : undefined,
    })

    const runInstall = async (inspected, body, job) => {
      const options = installOptionsOf(body)
      const push = (pct, note) => {
        if (!job) return
        if (job.cancelled) throw new JobCancelled('已取消')
        job.pct = pct
        job.note = note || job.note
        job.updatedAt = new Date().toISOString()
      }
      const scanGroups = groupFindings(inspected.scan.findings, inspected.manifest.plugins)
      if (inspected.blockingReasons.length > 0 && !options.force) {
        return {
          ok: false,
          refused: true,
          error: inspected.blockingReasons.join('；'),
          integrity: inspected.integrity,
          scan: inspected.scan,
          scanGroups,
          report: inspected.report,
        }
      }
      push(12, '开始安装')
      const result = await installPack({
        manifest: inspected.manifest,
        entries: inspected.entries,
        config,
        options: { preferMarketOnInstall: options.preferMarketOnInstall !== false || config.preferMarketOnInstall !== false, ...options, onProgress: (event) => push(event.pct, event.note) },
        context: {
          profileDir: profileDir(),
          // 离线判断：registry 探不通就直接用包里自带的，别让每个插件都等超时
          probeRegistry: () => probeRegistry(config),
          // 优先用宿主自带的插件管理器（pnpm、激活、重启判定都由它负责）；
          // 服务不在或调用抛错时 installPack 会自动退回 dsh 命令行。
          installBundle: (() => {
            const manager = ctx.get('pluginManager')
            if (!manager || typeof manager.installBundle !== 'function') return undefined
            return (spec, opts) => manager.installBundle(spec, opts)
          })(),
          // 联网且市场可用时，优先按市场版本装（能用就返回 name@version，用不了返回 null 走包内）
          resolveMarket: async (plugin) => {
            try {
              const { meta } = await npmMetadata(plugin.name, config, { version: plugin.version || plugin.spec || '' })
              const version = pickVersion(meta, plugin.version || plugin.spec || '') || pickVersion(meta, '')
              if (!version) return null
              appendLog('market ' + plugin.name + '@' + version + ' 优先于包内 ' + (plugin.version || '（未标版本）'))
              return { spec: plugin.name + '@' + version, version }
            } catch (error) {
              appendLog('market miss ' + plugin.name + ': ' + String((error && error.message) || error))
              return null
            }
          },
          // 轻量包：只把条目取回内存（不落临时目录），扫描与安装都在内存里完成
          resolveSourceEntries: async (plugin) => {
            const downloaded = await downloadPackage(plugin.name, plugin.version || plugin.requested || '', config)
            appendLog('resolve ' + plugin.name + '@' + downloaded.version + ' from ' + downloaded.registry + ' (memory, ' + downloaded.entries.length + ' files)')
            return downloaded.entries
          },
          resolveSource: async (plugin, packRoot) => {
            const downloaded = await downloadPackage(plugin.name, plugin.version || plugin.requested || '', config)
            const target = path.join(packRoot, 'plugins', plugin.dirName || plugin.name)
            ensureDir(target)
            for (const entry of downloaded.entries) {
              const dest = path.join(target, entry.name)
              if (!path.resolve(dest).startsWith(path.resolve(target) + path.sep)) continue
              ensureDir(path.dirname(dest))
              fs.writeFileSync(dest, entry.data)
            }
            appendLog('resolve ' + plugin.name + '@' + downloaded.version + ' from ' + downloaded.registry)
            return target
          },
        },
      })
      appendHistory({ at: new Date().toISOString(), kind: 'install', name: inspected.manifest.name, format: inspected.manifest.format, ok: result.ok, pack: inspected.manifest.name, actions: result.actions.length }, config.historyLimit)
      const token = rememberInstall(inspected)
      return {
        ok: result.ok,
        ...result,
        token,
        manifest: inspected.manifest,
        scan: inspected.scan,
        scanGroups,
        report: inspected.report,
        integrity: inspected.integrity,
      }
    }

    const performInstall = async (body, job) => {
      try {
        const push = (pct, note) => {
          if (!job) return
          if (job.cancelled) throw new JobCancelled('已取消')
          job.pct = pct
          job.note = note || job.note
        }
        push(4, '读取整合包')
        const inspected = await inspectInput(body)
        if (testModeOn(config)) {
          // 测试模式：包是真读的（校验 / 扫描 / 清单都照跑，只读不写），安装这一步只演
          if (job) {
            await playTestJob(job, testStepsFor('install'), { action: '安装', cancelled: () => Boolean(job.cancelled), data: { manifest: inspected.manifest && inspected.manifest.name, items: [] } })
          }
          return {
            ok: true,
            test: true,
            note: testNote('安装'),
            actions: [],
            manifest: inspected.manifest,
            scan: inspected.scan,
            integrity: inspected.integrity,
            report: inspected.report,
          }
        }
        const payload = await runInstall(inspected, body, job)
        // 装完按设置把这份安装包清掉：只删插件自己 packs 目录里的文件，别的路径不碰
        if (payload && payload.ok && config.autoClearPack === true) {
          const want = String(body.sourcePackFile || '')
          const packsDir = path.resolve(pathsFor(config).packs)
          if (want) {
            const target = path.resolve(want)
            if (path.dirname(target) === packsDir && target.toLowerCase().endsWith('.dshpack')) {
              try { fs.rmSync(target, { force: true }); appendLog('auto clear pack ' + path.basename(target)) } catch (e) { appendLog('auto clear failed: ' + ((e && e.message) || e)) }
            }
          }
        }
        return payload
      } catch (error) {
        if (error instanceof JobCancelled) return { ok: false, cancelled: true, error: '已取消（没有改动 profile）' }
        return { ok: false, error: String((error && error.message) || error) }
      }
    }

    const finishInstallJob = (job, payload) => {
      if (job.status === 'cancelled' || job.cancelled) {
        job.status = 'cancelled'
        job.note = job.note && job.note !== '正在停止…' ? job.note : '已终止'
        job.error = job.error || '已终止'
        job.finishedAt = job.finishedAt || new Date().toISOString()
        job.updatedAt = job.finishedAt
        return
      }
      job.status = payload && payload.ok ? 'done' : payload && payload.cancelled === true ? 'cancelled' : 'failed'
      job.data = payload
      job.pct = payload && payload.ok ? 100 : job.pct
      job.note = payload && payload.ok ? '完成' : ((payload && payload.error) || '已停止')
      if (!(payload && payload.ok)) job.error = (payload && payload.error) || job.note
      job.finishedAt = new Date().toISOString()
      job.updatedAt = job.finishedAt
    }

    const startInstallJob = (body, label) => {
      const job = createJob('install', label || '安装整合包')
      runInInstallLane(job, async () => {
        const payload = await performInstall(body, job)
        finishInstallJob(job, payload)
      })
        .catch((error) => {
          const stopped = Boolean(job.cancelled) || (error && error.name === 'JobCancelled')
          job.status = stopped ? 'cancelled' : 'failed'
          job.error = String((error && error.message) || error)
          job.note = stopped ? '已终止' : '失败'
          job.finishedAt = new Date().toISOString()
          job.updatedAt = job.finishedAt
        })
      return job
    }

    route('/dsh-modpack-kit/api/install', async (req, res) => {
      if (!needPost(req, res)) return
      const body = await readJsonBody(req)
      if (!testModeOn(config) && blockedByAgents(res, body, '安装整合包')) return
      if (body.async === true || body.background === true) {
        const job = startInstallJob(body, body.label ? String(body.label) : undefined)
        json(res, 200, { ok: true, async: true, job: publicJob(job) })
        return
      }
      const payload = await runInInstallLane(null, () => performInstall(body, null))
      json(res, 200, payload)
    })

    // 装完的追问：把刚才跳过的那些换成包内版本
    route('/dsh-modpack-kit/api/install/replace', async (req, res) => {
      if (!needPost(req, res)) return
      const body = await readJsonBody(req)
      const token = String(body.token || '')
      const item = pendingInstalls.get(token)
      if (!item) { json(res, 400, { ok: false, error: '这次安装的上下文已过期，请重新读一遍整合包' }); return }
      const names = Array.isArray(body.names) && body.names.length > 0 ? body.names.map(String) : null
      if (!testModeOn(config) && blockedByAgents(res, body, '替换为包内版本')) return
      if (body.async === true || body.background === true) {
        const job = createJob('install', '替换为包内版本' + (names ? '（' + names.length + ' 个）' : ''))
        runInInstallLane(job, async () => {
          const payload = await runInstall(item.inspected, { ...body, replaceExisting: true, keepLocal: false, only: names }, job)
          finishInstallJob(job, payload)
        })
          .catch((error) => {
            const stopped = Boolean(job.cancelled) || (error && error.name === 'JobCancelled')
            job.status = stopped ? 'cancelled' : 'failed'
            job.error = String((error && error.message) || error)
            job.note = stopped ? '已终止' : '失败'
            job.finishedAt = new Date().toISOString()
            job.updatedAt = job.finishedAt
          })
        json(res, 200, { ok: true, async: true, job: publicJob(job) })
        return
      }
      const payload = await runInInstallLane(null, () => runInstall(item.inspected, { ...body, replaceExisting: true, keepLocal: false, only: names }, null))
      json(res, 200, payload)
    })

    // —— 历史 ——
    route('/dsh-modpack-kit/api/history', async (req, res) => {
      if (req.method !== 'GET') { json(res, 405, { ok: false }); return }
      json(res, 200, { ok: true, items: readHistory().slice().reverse() })
    })

    // 清空最近记录（文件留着，只是写空）
    route('/dsh-modpack-kit/api/history/clear', async (req, res) => {
      if (!needPost(req, res)) return
      json(res, 200, { ok: true, items: clearHistory() })
    })

    // 删掉某一条：按 at 时间戳匹配
    route('/dsh-modpack-kit/api/history/remove', async (req, res) => {
      if (!needPost(req, res)) return
      const body = await readJsonBody(req)
      const items = removeHistory(body.at)
      appendLog('history remove ' + String((body && body.at) || '') + ' left=' + items.length)
      json(res, 200, { ok: true, items })
    })

    route('/dsh-modpack-kit/api/plugin-summary', async (req, res) => {
      if (req.method !== 'GET') { json(res, 405, { ok: false }); return }
      const installed = installedOrEmpty()
      json(res, 200, { ok: true, items: installed.map((p) => ({ name: p.name, version: p.version, size: p.size, isBundle: p.isBundle, hasClient: p.hasClient })) })
    })

    // —— 目录：启动后自己补一次（不阻塞启动）；太旧了在问状态时补一次 ——
    let catalogJob = null
    let lastAutoTry = 0
    // 自动同步在一次 DSH 启动里只做一次（第一次进插件时），之后要再同步只能手动点。
    // 不这样做的话，过期判断 + 每次进页面都会去敲网络，用户看到的就是「一直在同步」。
    const autoSyncDone = { catalog: false, market: false, updates: false }
    // 启动后自动查一次更新：把等待挪到用户看不到的时候（先等 8 秒避开启用/加载高峰）。
    // 关掉本插件、测试模式、或本次启动已经查过，都不再跑。
    const scheduleStartupCheck = () => {
      if (config.enabled === false || testModeOn(config) || autoSyncDone.updates) return
      autoSyncDone.updates = true
      const timer = setTimeout(() => {
        try {
          if (config.enabled === false || testModeOn(config)) return
          startUpdateCheck({ auto: true })
        } catch (error) {
          appendLog('startup update check failed: ' + String((error && error.message) || error))
        }
      }, 8000)
      if (timer && typeof timer.unref === 'function') timer.unref()
    }
    scheduleStartupCheck()
    const ensureCatalog = (force) => {
      if (catalogJob) return catalogJob
      if (force !== true) {
        // 这次启动已经自动同步过（成功失败都算），就不再自动来第二次
        if (autoSyncDone.catalog) return Promise.resolve({ ok: false, skipped: true, reason: '本次启动已同步过目录' })
        autoSyncDone.catalog = true
      }
      // 自动尝试十分钟内只来一次，避免没网时每个请求都去敲一遍
      if (force !== true && Date.now() - lastAutoTry < 10 * 60 * 1000) return Promise.resolve({ ok: false, skipped: true })
      if (force !== true) lastAutoTry = Date.now()
      const hours = Math.max(1, Number(config.catalogRefreshHours) || 24)
      catalogJob = syncCatalog(config, { force: force === true, maxAgeMs: hours * 3600 * 1000 })
        .then((result) => {
          if (result && result.ok && !result.skipped) {
            appendLog(`目录自动更新 ${result.count} 条（${result.source}，${Math.round((result.ms || 0) / 100) / 10}s）`)
          } else if (result && !result.ok) {
            log('catalog sync failed:', result.error)
          }
          return result
        })
        .catch((error) => {
          log('catalog sync failed:', String((error && error.message) || error))
          return { ok: false, error: String((error && error.message) || error) }
        })
        .finally(() => { catalogJob = null })
      return catalogJob
    }

    // ---- 一键上传：GitHub 凭据只存本机，不进 settings，也不会被抽进整合包 ----
    const UPLOAD_REPO = 'Vesna-Strivozha-cn/dsh-modpack-catalog'
    const UPLOAD_MAX_BYTES = 32 * 1024 * 1024
    // 凭据只在内存里活着：不落盘、不进 settings、不进日志。
    // 每次上传都要重新填一次；上传结束（成功或失败）立刻丢掉。
    let uploadToken = ''
    let uploadWho = null
    const setUploadToken = (token) => {
      uploadToken = String(token || '').trim()
      if (!uploadToken) uploadWho = null
    }
    const clearUploadToken = () => {
      uploadToken = ''
      uploadWho = null
    }
    const readUploadToken = () => uploadToken

    // 社区资源也照这个套路：启动补一次、过期在后台补、十分钟内失败不重敲
    let marketJob = null
    let lastMarketTry = 0
    const ensureMarket = (force) => {
      if (marketJob) return marketJob
      if (force !== true) {
        if (autoSyncDone.market) return Promise.resolve({ ok: false, skipped: true, reason: '本次启动已同步过整合包目录' })
        autoSyncDone.market = true
      }
      if (force !== true && Date.now() - lastMarketTry < 10 * 60 * 1000) return Promise.resolve({ ok: false, skipped: true })
      if (force !== true) lastMarketTry = Date.now()
      const hours = Math.max(1, Number(config.catalogRefreshHours) || 24)
      marketJob = syncMarket(config, { force: force === true, maxAgeMs: hours * 3600 * 1000 })
        .then((result) => {
          if (result && result.ok && !result.skipped) appendLog(`整合包目录更新 ${result.count} 个（${result.source}）`)
          else if (result && !result.ok) log('modpack market sync failed:', result.error)
          return result
        })
        .catch((error) => {
          log('modpack market sync failed:', String((error && error.message) || error))
          return { ok: false, error: String((error && error.message) || error) }
        })
        .finally(() => { marketJob = null })
      return marketJob
    }

    log('routes ready')
    // 启动时不主动联网：等第一次进插件（页面问状态）时再同步一次，且这次启动只同步这一次。
    // 想立刻刷新就在界面里点「更新目录 / 检查更新」，那是手动，不受这个限制。
    ctx.effect(() => {
      const timer = setInterval(sweeper, 60 * 1000)
      if (typeof timer.unref === 'function') timer.unref()
      return () => {
        clearInterval(timer)
        pending.clear()
        for (const dispose of disposers) { try { dispose() } catch {} }
      }
    }, 'dsh-modpack-kit:routes')
  },
}
