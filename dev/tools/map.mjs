import fs from 'node:fs'

const root = 'D:/桌面/danika/dsh-dev/整合包'
const libFiles = fs.readdirSync(root + '/lib').filter((f) => f.endsWith('.mjs')).sort()
const files = ['index.js', 'client.js', 'assets/install-stub.mjs', ...libFiles.map((f) => 'lib/' + f), 'community/index.mjs', 'annotate/index.mjs', 'plugin-tree/index.mjs']

const PURPOSE = {
  'index.js': 'Host 侧：所有 HTTP 路由、打包/安装/市场编排、任务并发与进度（下载/安装单通道串行，其余并行）',
  'client.js': '客户端：打包 / 安装·导入 / 社区资源 / 设置与记录 四块界面 + 悬浮进度窗',
  'assets/install-stub.mjs': '打进包里 install/install.mjs 的独立安装器（裸 DSH 也能装）',
  'lib/classify.mjs': '把插件名/描述映射到插件市场的 23 个分类（纯字符串匹配）',
  'lib/compat.mjs': '兼容性判定：peer 依赖、engines、license、版本差异；按打包策略给不同建议',
  'lib/groups.mjs': '读插件市场的分组（.dsh-market/state.json），装完后并入/重名避让',
  'lib/http.mjs': '读请求体、发 JSON 响应、needPost 等方法判定',
  'lib/install.mjs': '读包 → 扫描 → 按策略装（市场版优先 / 包内副本回退）→ 回填配置与分组',
  'lib/manifest.mjs': 'dsh-modpack.json 的构造、归一化、校验与包内 README 生成',
  'lib/market-catalog.mjs': '插件市场目录（分类 + 分页搜索 + 已装优先），数据源是 npm 包 dsh-plugin-catalog',
  'lib/modpack-catalog.mjs': '社区资源目录（自建仓库 packs.json）：同步、缓存、检索、取包',
  'lib/net.mjs': '网络层：https 白名单、逐跳校验、体积上限、重试、curl 兜底',
  'lib/pack.mjs': '打包：收集插件 → 抓配置/数据 → 扫描 → 写清单与安装器 → 压 zip',
  'lib/plugin-manager.mjs': '插件管理：已装列表（含分组/新版）、启用停用、重装（可保留配置）',
  'lib/plugin-deps.mjs': '缺失前置依赖：检查缺失/版本不足，合并多插件版本范围并通过官方 CLI 补齐',
  'lib/plugin-health.mjs': '插件健康体检：引擎/宿主 peer/缺失依赖/子包残留/宿主加载错误，聚合同类建议',
  'lib/update-check.mjs': '更新检测：市场目录 + npm registry 双源纠偏，按 semver 取较高版本',
  'lib/progress.mjs': '长任务进度：渐近爬升（永不停死）+ 整体截止时间（永不无限等）',
  'lib/profile.mjs': '读写 profile：已装列表、bundles、cordis.patch.yml、调官方 CLI',
  'lib/registry.mjs': '从 npm 取版本清单与 tarball（三层退让 + curl 兜底）',
  'lib/scan.mjs': '安全检测：敏感信息 + 恶意代码痕迹；按来源分组；同内容去重',
  'lib/semver.mjs': '极小 semver 实现（判断兼容性用）',
  'lib/store.mjs': '本地状态：settings.json / history.json / 目录路径 / 默认配置与 clamp',
  'lib/tar.mjs': '读 .tgz（npm 包）',
  'lib/testmode.mjs': '测试模式：开着时把打包/下载/安装/更新/重装/启停/上传都变成只走流程（进度与弹窗照常）',
  'lib/theme.mjs': '配色：四套预设（墨绿（默认、推荐）/雾蓝/暮紫/跟宿主）与自定义主色+附属色，算成 --mp-* CSS 变量（只作用于本插件界面）',
  'lib/yamlish.mjs': 'YAML 子集：只服务 cordis.patch.yml 的读写',
  'lib/zip.mjs': '最小 ZIP 读写（node:zlib，无依赖）',
  'lib/annotate.mjs': '代码标注协议：解析每个源文件头部的 @file/@role/… 块，跑全仓自检',
  'lib/subplugins.mjs': '附属小插件登记表（社区资源 / 插件树）：id、目录、开关键、清单与启用判定（代码标注是内部工具，不在表里）',
  'lib/agent-guard.mjs': '更新/重装/启停前的 agent 守卫：只认 status === "running"，读不到 agents 服务就放行',
  'lib/plugin-graph.mjs': '插件树与兼容树：按勾选的插件，从 package.json 声明、manifest、路由表构筑相关性节点与边，并给出版本兼容判定',
  'lib/community.mjs': '附属小插件「社区资源」的登记与开关解析（内置清单 / 外部实现 / 是否启用）',
  'lib/github.mjs': 'GitHub 写接口：fork、Release 资产、改词条、开 PR（一键上传）',
  'lib/repack.mjs': '轻量重打包：只改清单里几个字段，其余字节原样保留',
  'community/index.mjs': '附属小插件「社区资源」的路由表（浏览 / 详情 / 下载 / 上传 / 封面）',
  'annotate/index.mjs': '内部代码标注工具的路由表（读全仓标注 / 跑自检，由 index.js 直接挂载）',
  'plugin-tree/index.mjs': '附属小插件「插件树」的路由表（插件树 / 兼容树，带 3 秒缓存）',
}

const collect = (rel) => {
  const src = fs.readFileSync(root + '/' + rel, 'utf8')
  const lines = src.split('\n')
  const rows = []
  lines.forEach((line, i) => {
    let m
    if ((m = /^export\s+(?:async\s+)?function\s+([A-Za-z0-9_$]+)/.exec(line))) rows.push(`\`${m[1]}\` L${i + 1}（导出）`)
    else if ((m = /^export\s+const\s+([A-Za-z0-9_$]+)/.exec(line))) rows.push(`\`${m[1]}\` L${i + 1}（导出常量）`)
    else if ((m = /^(?:async\s+)?function\s+([A-Za-z0-9_$]+)/.exec(line))) rows.push(`\`${m[1]}\` L${i + 1}`)
  })
  return { lines: lines.length, rows }
}

const routes = []
fs.readFileSync(root + '/index.js', 'utf8').split('\n').forEach((line, i) => {
  const m = /^\s{2,4}(?:community)?[Rr]oute\('([^']+)',\s*(?:async\s*)?\(req,\s*res\)/.exec(line)
  if (m) routes.push({ path: m[1], line: i + 1 })
})

const md = []
md.push('# 代码地图（CODE-MAP）')
md.push('')
md.push('> 给改代码的人：**先在这里定位，再用函数名 grep**。行号会随改动漂移，只信符号名；行号列仅供大致范围参考。')
md.push('>')
md.push('> 生成方式：`node dev/tools/map.mjs`（本仓库用 `ELECTRON_RUN_AS_NODE=1 "<DeepSeek Harness.exe>" dev/tools/map.mjs`）。加了大段代码后重跑一次即可刷新符号表。')
md.push('')
md.push('## 0. 结构一句话')
md.push('')
md.push('```')
md.push('index.js            Host 侧：' + routes.length + ' 条路由 + 打包/安装/社区资源/插件管理编排 + 任务并发（下载安装单通道）')
md.push('client.js           客户端：打包 / 安装·导入 / 社区资源 / 插件管理 / 设置与记录 + 插件树浮层 + 悬浮进度窗')
md.push('lib/*.mjs           纯逻辑（无 Cordis 依赖，可单独 node 跑）')
md.push('community/          附属小插件「社区资源」：自己的 manifest.json + index.mjs（9 条接口）')
  md.push('annotate/           内部工具「代码标注」：读全仓 @file 标注、跑自检（2 条接口，不在附属小插件清单）')
md.push('plugin-tree/        附属小插件「插件树」：插件树与兼容树（2 条接口）')
md.push('assets/install-stub.mjs  打进包里的独立安装器（裸 DSH 用）')
md.push('test/*.mjs          单元 / 宿主集成 / 联网 / 假 React 渲染')
md.push('dev/tools/*.mjs     一次性验证工具（基准、矩阵、沙箱、同步、校验、代码地图）')
md.push('docs/DETAIL.md      插件详情页正文（locale 的 meta.detail 指向它）')
md.push('docs/STATUS.md      交接卡：当前在做什么、下一步、卡点（每完成一个里程碑就重写）')
md.push('```')
md.push('')
md.push('## 1. 功能 → 去哪找')
md.push('')
md.push('| 想改什么 | 先看 | 关键符号 | 常用 grep |')
md.push('| --- | --- | --- | --- |')
md.push('| 测试模式（只走流程） | `lib/testmode.mjs` | `testModeOn`、`playTestJob`、`testStepsFor` | `grep -n "function playTestJob" lib/testmode.mjs` |')
md.push('| 配色 / 主题 | `lib/theme.mjs` | `THEME_PRESETS`、`themeOf`、`themeVars` | `grep -n "function themeVars" lib/theme.mjs` |')
md.push('| 打包流程 / 三种策略 | `lib/pack.mjs` | `buildPack`、`strategy`、`embedded`、`tick` | `grep -n "function buildPack" lib/pack.mjs` |')
md.push('| 包格式 / 清单字段 | `lib/manifest.mjs` | `buildManifest`、`normalizeManifest`、`normalizePlugin`、`buildReadme` | `grep -n "normalizePlugin" lib/manifest.mjs` |')
md.push('| 安装（市场版优先 / 回退） | `lib/install.mjs` | `installPack`、`installSpec`、`preferMarketSpec`、`applyMarketGroups` | `grep -n "preferMarketSpec" lib/install.mjs` |')
md.push('| 独立安装器（裸 DSH） | `assets/install-stub.mjs` | `resolveCli`、`vendorRoot`、`restoreConfigs`、`restoreGroups` | `grep -n "function vendorRoot" assets/install-stub.mjs` |')
md.push('| 安全检测 / 风险分组 | `lib/scan.mjs` | `scanEntries`、`groupFindings`、`SECRET_PATTERNS` | `grep -n "function groupFindings" lib/scan.mjs` |')
md.push('| 兼容性建议 | `lib/compat.mjs` | `checkCompatibility`、`canCarry` | `grep -n "canCarry" lib/compat.mjs` |')
md.push('| 插件市场目录（分类/搜索） | `lib/market-catalog.mjs` | `syncCatalog`、`searchCatalog`、`catalogSummary` | `grep -n "function searchCatalog" lib/market-catalog.mjs` |')
md.push('| 社区资源目录（自建仓库） | `lib/modpack-catalog.mjs` | `syncMarket`、`searchMarket`、`fetchMarketPack` | `grep -n "function searchMarket" lib/modpack-catalog.mjs` |')
md.push('| 社区资源界面 | `client.js` | `MarketPanel`、`renderRow`、`requestInstall` | `grep -n "function MarketPanel" client.js` |')
md.push('| 打包界面 / 策略卡片 | `client.js` | `PackPanel`、`computePlan` 的前端消费、`STRATEGY_INFO` | `grep -n "function PackPanel" client.js` |')
md.push('| 安装界面 / 预览 | `client.js` | `InstallPanel`、`subscribeInstallRequest` | `grep -n "function InstallPanel" client.js` |')
md.push('| 设置与记录 | `client.js` + `lib/store.mjs` | `SettingsPanel`、`DEFAULT_CONFIG`、`clampConfig`、`clearHistory` | `grep -n "function SettingsPanel" client.js` |')
md.push('| 进度窗 / 任务并发 | `client.js` + `index.js` | `JobDock`、`clampDockPos`、`useJobs`；`createJob`、`installLane`、`runInInstallLane`、`cancelQueuedInstall`、`pruneJobs` | `grep -n "function JobDock" client.js` |')
md.push('| 进度曲线 / 截止时间 | `lib/progress.mjs` | `creepFraction`、`startCreep`、`withDeadline` | `grep -n "function creepFraction" lib/progress.mjs` |')
md.push('| 打包策略可用性判定 | `index.js` | `computePlan`、`versionOf` | `grep -n "function computePlan" index.js` |')
md.push('| 分组读写 / 重名避让 | `lib/groups.mjs` | `readMarketGroups`、`groupViews`、`applyMarketGroups` | `grep -n "applyMarketGroups" lib/groups.mjs` |')
md.push('| 插件管理（列表 / 开关 / 更新 / 重装） | `lib/plugin-manager.mjs` + `client.js` | `listManaged`、`setPluginEnabled`、`reinstallPlugin`；`PluginManagerPanel` | `grep -n "function PluginManagerPanel" client.js` |')
md.push('| 插件健康体检 / 缺失前置依赖 | `lib/plugin-health.mjs` + `lib/plugin-deps.mjs` + `index.js` + `client.js` | `inspectPluginHealth`、`analyzePeerDependencies`、`inspectPeerNeeds`、`fixPeerDependencies`；`/plugins/dependencies`、`/plugins/fix-dependencies` | `grep -n "function inspectPluginHealth" lib/plugin-health.mjs` |')
md.push('| 更新检测（双源纠偏 / 提醒范围） | `lib/update-check.mjs` + `lib/market-catalog.mjs` + `index.js` | `enrichUpdatesFromRegistry`、`applyUpdateCheckOverlay`、`updateReminderTargets` | `grep -n "function enrichUpdatesFromRegistry" lib/update-check.mjs` |')
md.push('| 一键更新（跳过停用与按路径装） | `lib/plugin-manager.mjs` + `index.js` + `client.js` | `updatableItems`、`updatePlugins`；`/plugins/update-all`；`bulkReady`、`askBulk` | `grep -n "plugins/update-all" index.js` |')
md.push('| 插件行首图标 / 放大预览 | `lib/plugin-manager.mjs` + `index.js` + `client.js` | `pluginIcon`、`ICON_FILES`；`/plugins/icon`；`icons`、`setZoomIcon` | `grep -n "function pluginIcon" lib/plugin-manager.mjs` |')
md.push('| 附属小插件清单（谁属于谁） | `lib/subplugins.mjs` + `client.js` | `SUBPLUGINS`、`listSubplugins`、`subEnabled`；`SubpluginList`、`SubpluginCard` | `grep -n "SUBPLUGINS" lib/subplugins.mjs` |')
  md.push('| 附属小插件的接口表 | `community/`、`plugin-tree/` | 各自的 `manifest.json` 与 `index.mjs`（导出 `*Routes()`） | `grep -n "routes" plugin-tree/index.mjs` |')
  md.push('| 代码标注 / 自检（内部工具） | `lib/annotate.mjs` + `annotate/index.mjs` | `parseAnnotation`、`collectAnnotations`、`checkAnnotations`、`annotateRoutes` | `grep -n "function checkAnnotations" lib/annotate.mjs` |')
md.push('| 插件树 / 兼容树（勾哪个看哪个） | `lib/plugin-graph.mjs` + `plugin-tree/` + `client.js` | `listTreeCandidates`、`buildRelations`、`compatOf`、`versionVerdict`；`PluginTreeOverlay` | `grep -n "function buildRelations" lib/plugin-graph.mjs` |')
md.push('| 一键上传（GitHub） | `lib/github.mjs` | `whoAmI`、`ensureRelease`、`uploadReleaseAsset`、`openPackPullRequest` | `grep -n "function openPackPullRequest" lib/github.mjs` |')
md.push('| 网络与主机白名单 | `lib/net.mjs` | `requestJson`、`requestBuffer`、`curlOnce` | `grep -n "function requestJson" lib/net.mjs` |')
md.push('| 设置项默认值 | `lib/store.mjs` | `DEFAULT_CONFIG`、`clampConfig`、`loadConfig` | `grep -n "DEFAULT_CONFIG" lib/store.mjs` |')
md.push('')
md.push('## 2. 路由表（`index.js`，共 ' + routes.length + ' 条）')
md.push('')
md.push('| 路由 | 行 |')
md.push('| --- | --- |')
for (const r of routes) md.push(`| \`${r.path.replace('/dsh-modpack-kit/api/', '')}\` | ${r.line} |`)
md.push('')
md.push('> 全部挂在 `/dsh-modpack-kit/api/` 下；路由体统一 `if (!needPost(req, res)) return` + `await readJsonBody(req)`，不要再写 `fenced()`。')
md.push('')
// 附属小插件的接口不在 index.js 里逐条写 route()，而是各自目录的 manifest.json 声明、由 mountSubRoutes 挂上
const subRoutes = []
for (const rel of ['community/manifest.json', 'plugin-tree/manifest.json']) {
  try {
    const manifest = JSON.parse(fs.readFileSync(root + '/' + rel, 'utf8'))
    for (const item of manifest.routes || []) subRoutes.push({ id: manifest.id, path: item, configKey: manifest.configKey })
  } catch { /* 没有 manifest 就跳过 */ }
}
if (subRoutes.length) {
  md.push('### 附属小插件声明的接口（' + subRoutes.length + ' 条）')
  md.push('')
  md.push('| 附属小插件 | 开关键 | 路由 |')
  md.push('| --- | --- | --- |')
  for (const item of subRoutes) md.push(`| \`${item.id}\` | \`${item.configKey || '常开'}\` | \`${String(item.path).replace('/dsh-modpack-kit/api/', '')}\` |`)
  md.push('')
  md.push('> 关掉某个附属小插件时，它这几条统一回 404（`subRoute` / `mountSubRoutes` 保证），主体照常。')
  md.push('')
}
md.push('')
md.push('## 3. 文件职责与符号')
md.push('')
for (const rel of files) {
  const { lines, rows } = collect(rel)
  md.push(`### \`${rel}\`（${lines} 行）`)
  md.push('')
  md.push(PURPOSE[rel] || '')
  md.push('')
  if (rows.length) {
    md.push(rows.map((r) => '- ' + r).join('\n'))
    md.push('')
  }
}
md.push('## 4. 常见改动的连锁清单')
md.push('')
md.push('- **加一个设置项**：`lib/store.mjs` 的 `DEFAULT_CONFIG` + `clampConfig` → `client.js` 的 `SettingsPanel`（控件 + `patch({...})`）→ README「能做什么 / 与插件市场」→ `docs/DETAIL.md` → `test/run.mjs` 断言默认值。')
md.push('- **加一条路由**：`index.js` 里 `route("/dsh-modpack-kit/api/…")` → 客户端 `api("/…")` → `dev/tools/verify.cjs` 的路由数 → `test/host-smoke.mjs` 补一条 HTTP 用例。旧宿主没有该路由时会回 404/405，`client.js` 的 `api()` 会提示「重启 DSH」。')
md.push('- **加一个社区资源字段**：`_market/modpack-catalog/scripts/build.mjs`（校验 + 输出）→ `lib/modpack-catalog.mjs` 的 `normalizeCatalog` → `client.js` 的 `renderRow` / 详情块 → `_market/modpack-catalog/README.md` 的条目格式表。')
md.push('- **加一种打包策略或改策略判定**：`lib/pack.mjs`（`strategy` / `embedded`）→ `lib/manifest.mjs`（`format` 归一化）→ `index.js` 的 `computePlan` 与 `/pack/plan` → `client.js` 的 `STRATEGY_INFO` 与卡片 → `lib/install.mjs`（按 `embedded` 决定走市场版还是包内副本）→ 测试。')
md.push('- **改界面文案**：`client.js` 里的中文字面量；`locale/zh.json`、`locale/en.json` 的 `meta.title/description`；`README.md`；`docs/DETAIL.md`；注意测试里有硬断言（例如旧名「整合包市场」不许出现）；市场介绍那段统一改 `docs/MARKET.txt`，再跑 `dev/tools/market-text.mjs` 同步。')
md.push('- **加一个附属小插件**：`lib/subplugins.mjs` 的 `SUBPLUGINS` → 新目录的 `manifest.json`（id/apiVersion/configKey/routes）与 `index.mjs`（导出 `*Routes()`）→ `index.js` 的 `mountSubRoutes(...)` → `lib/store.mjs` 的 `DEFAULT_CONFIG` 加开关键 → `lib/plugin-graph.mjs` 的 `SUB_FILES` → `package.json` 的 `files` → `client.js` 的卡片与设置页。')
md.push('- **给源文件加/改代码标注**：标注块在文件最上面的 `/** … */`（`@file` 必须等于相对路径，`@role/@risk/@touch` 必需），改完跑 `POST /api/annotate/check` 或 `lib/annotate.mjs` 的 `checkAnnotations()` 自检；新文件加进 `runtimeFiles` 的扫描范围即可。')
md.push('- **看整套代码结构**：`docs/ANNOTATIONS.md`（`dev/tools/annotations.mjs` 生成，一页列出每个文件的职责 / 能力 / 改坏的后果），比翻源码快；它过期了 `test/run.mjs` 会红。')
md.push('- **改完固定收尾**：`test/run.mjs`、`DSH_MODPACK_OFFLINE=1 test/host-smoke.mjs`、`dev/tools/sync.cjs`、`dev/tools/verify.cjs`、`dev/tools/map.mjs`（刷新本文件）；界面改动可用 `dev/tools/ui-preview.mjs` 导出 HTML 截图核对。')
md.push('')
md.push('## 5. 检索示例')
md.push('')
md.push('```bash')
md.push('# 找某个函数在哪')
md.push('grep -n "function MarketPanel" client.js')
md.push('# 找某个路由')
md.push('grep -n "/api/market" index.js')
md.push('# 找某个设置键')
md.push('grep -rn "showModpackMarket" --include=*.mjs --include=*.js .')
md.push('# 找某段文案出现在哪些地方（改文案前必做）')
md.push('grep -rn "进度在悬浮窗" --include=*.js --include=*.mjs --include=*.md .')
md.push('```')
md.push('')

fs.writeFileSync(root + '/docs/CODE-MAP.md', md.join('\n'), 'utf8')
console.log('wrote docs/CODE-MAP.md, routes=' + routes.length + ', files=' + files.length)
