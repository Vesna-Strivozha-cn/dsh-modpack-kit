# 代码地图（CODE-MAP）

> 给改代码的人：**先在这里定位，再用函数名 grep**。行号会随改动漂移，只信符号名；行号列仅供大致范围参考。
>
> 生成方式：`node dev/tools/map.mjs`（本仓库用 `ELECTRON_RUN_AS_NODE=1 "<DeepSeek Harness.exe>" dev/tools/map.mjs`）。加了大段代码后重跑一次即可刷新符号表。

## 0. 结构一句话

```
index.js            Host 侧：45 条路由 + 打包/安装/社区资源/插件管理编排 + 任务队列
client.js           客户端：打包 / 安装·导入 / 社区资源 / 插件管理 / 设置与记录 + 插件树浮层 + 悬浮进度窗
lib/*.mjs           纯逻辑（无 Cordis 依赖，可单独 node 跑）
community/          附属小插件「社区资源」：自己的 manifest.json + index.mjs（9 条接口）
annotate/           附属小插件「代码标注」：读全仓 @file 标注、跑自检（2 条接口）
plugin-tree/        附属小插件「插件树」：插件树与兼容树（2 条接口）
assets/install-stub.mjs  打进包里的独立安装器（裸 DSH 用）
test/*.mjs          单元 / 宿主集成 / 联网 / 假 React 渲染
dev/tools/*.mjs     一次性验证工具（基准、矩阵、沙箱、同步、校验、代码地图）
docs/DETAIL.md      插件详情页正文（locale 的 meta.detail 指向它）
docs/STATUS.md      交接卡：当前在做什么、下一步、卡点（每完成一个里程碑就重写）
```

## 1. 功能 → 去哪找

| 想改什么 | 先看 | 关键符号 | 常用 grep |
| --- | --- | --- | --- |
| 测试模式（只走流程） | `lib/testmode.mjs` | `testModeOn`、`playTestJob`、`testStepsFor` | `grep -n "function playTestJob" lib/testmode.mjs` |
| 配色 / 主题 | `lib/theme.mjs` | `THEME_PRESETS`、`themeOf`、`themeVars` | `grep -n "function themeVars" lib/theme.mjs` |
| 打包流程 / 三种策略 | `lib/pack.mjs` | `buildPack`、`strategy`、`embedded`、`tick` | `grep -n "function buildPack" lib/pack.mjs` |
| 包格式 / 清单字段 | `lib/manifest.mjs` | `buildManifest`、`normalizeManifest`、`normalizePlugin`、`buildReadme` | `grep -n "normalizePlugin" lib/manifest.mjs` |
| 安装（市场版优先 / 回退） | `lib/install.mjs` | `installPack`、`installSpec`、`preferMarketSpec`、`applyMarketGroups` | `grep -n "preferMarketSpec" lib/install.mjs` |
| 独立安装器（裸 DSH） | `assets/install-stub.mjs` | `resolveCli`、`vendorRoot`、`restoreConfigs`、`restoreGroups` | `grep -n "function vendorRoot" assets/install-stub.mjs` |
| 安全检测 / 风险分组 | `lib/scan.mjs` | `scanEntries`、`groupFindings`、`SECRET_PATTERNS` | `grep -n "function groupFindings" lib/scan.mjs` |
| 兼容性建议 | `lib/compat.mjs` | `checkCompatibility`、`canCarry` | `grep -n "canCarry" lib/compat.mjs` |
| 插件市场目录（分类/搜索） | `lib/market-catalog.mjs` | `syncCatalog`、`searchCatalog`、`catalogSummary` | `grep -n "function searchCatalog" lib/market-catalog.mjs` |
| 社区资源目录（自建仓库） | `lib/modpack-catalog.mjs` | `syncMarket`、`searchMarket`、`fetchMarketPack` | `grep -n "function searchMarket" lib/modpack-catalog.mjs` |
| 社区资源界面 | `client.js` | `MarketPanel`、`renderRow`、`requestInstall` | `grep -n "function MarketPanel" client.js` |
| 打包界面 / 策略卡片 | `client.js` | `PackPanel`、`computePlan` 的前端消费、`STRATEGY_INFO` | `grep -n "function PackPanel" client.js` |
| 安装界面 / 预览 | `client.js` | `InstallPanel`、`subscribeInstallRequest` | `grep -n "function InstallPanel" client.js` |
| 设置与记录 | `client.js` + `lib/store.mjs` | `SettingsPanel`、`DEFAULT_CONFIG`、`clampConfig`、`clearHistory` | `grep -n "function SettingsPanel" client.js` |
| 进度窗 / 任务队列 | `client.js` + `index.js` | `JobDock`、`clampDockPos`、`useJobs`；`createJob`、`pruneJobs`、`performPack` | `grep -n "function JobDock" client.js` |
| 进度曲线 / 截止时间 | `lib/progress.mjs` | `creepFraction`、`startCreep`、`withDeadline` | `grep -n "function creepFraction" lib/progress.mjs` |
| 打包策略可用性判定 | `index.js` | `computePlan`、`versionOf` | `grep -n "function computePlan" index.js` |
| 分组读写 / 重名避让 | `lib/groups.mjs` | `readMarketGroups`、`groupViews`、`applyMarketGroups` | `grep -n "applyMarketGroups" lib/groups.mjs` |
| 插件管理（列表 / 开关 / 更新 / 重装） | `lib/plugin-manager.mjs` + `client.js` | `listManaged`、`setPluginEnabled`、`reinstallPlugin`；`PluginManagerPanel` | `grep -n "function PluginManagerPanel" client.js` |
| 插件健康 / 兼容检查（红色词条与同类建议） | `lib/plugin-health.mjs` + `client.js` | `inspectPluginHealth`、`inspectAllPlugins`、`HEALTH_ISSUE_LABELS`；`healthGroups` | `grep -n "function inspectAllPlugins" lib/plugin-health.mjs` |
| 缺失前置依赖详情与一键补齐 | `lib/plugin-deps.mjs` + `lib/plugin-health.mjs` + `index.js` + `client.js` | `analyzePeerDependencies`、`inspectPeerNeeds`、`choosePeerVersion`、`resolvePeerTargets`、`fixPeerDependencies`；`/plugins/dependencies`、`/plugins/fix-dependencies`；`openDeps`、`fixDeps`、`depsBox` | `grep -n "function inspectPeerNeeds" lib/plugin-deps.mjs` |
| 更新检测（目录 + npm registry 纠偏） | `lib/update-check.mjs` + `lib/market-catalog.mjs` + `index.js` | `enrichUpdatesFromRegistry`、`syncCatalog`、`normalizeCatalog` | `grep -n "function enrichUpdatesFromRegistry" lib/update-check.mjs` |
| 一键更新（跳过停用与按路径装） | `lib/plugin-manager.mjs` + `index.js` + `client.js` | `updatableItems`、`updatePlugins`；`/plugins/update-all`；`bulkReady`、`askBulk` | `grep -n "plugins/update-all" index.js` |
| 插件行首图标 / 放大预览 | `lib/plugin-manager.mjs` + `index.js` + `client.js` | `pluginIcon`、`ICON_FILES`；`/plugins/icon`；`icons`、`setZoomIcon` | `grep -n "function pluginIcon" lib/plugin-manager.mjs` |
| 附属小插件清单（谁属于谁） | `lib/subplugins.mjs` + `client.js` | `SUBPLUGINS`、`listSubplugins`、`subEnabled`；`SubpluginList`、`SubpluginCard` | `grep -n "SUBPLUGINS" lib/subplugins.mjs` |
| 附属小插件的接口表 | `community/`、`annotate/`、`plugin-tree/` | 各自的 `manifest.json` 与 `index.mjs`（导出 `*Routes()`） | `grep -n "routes" annotate/index.mjs` |
| 代码标注 / 自检 | `lib/annotate.mjs` | `parseAnnotation`、`collectAnnotations`、`checkAnnotations` | `grep -n "function checkAnnotations" lib/annotate.mjs` |
| 插件树 / 兼容树（勾哪个看哪个） | `lib/plugin-graph.mjs` + `plugin-tree/` + `client.js` | `listTreeCandidates`、`buildRelations`、`compatOf`、`versionVerdict`；`PluginTreeOverlay` | `grep -n "function buildRelations" lib/plugin-graph.mjs` |
| 一键上传（GitHub） | `lib/github.mjs` | `whoAmI`、`ensureRelease`、`uploadReleaseAsset`、`openPackPullRequest` | `grep -n "function openPackPullRequest" lib/github.mjs` |
| 网络与主机白名单 | `lib/net.mjs` | `requestJson`、`requestBuffer`、`curlOnce` | `grep -n "function requestJson" lib/net.mjs` |
| 设置项默认值 | `lib/store.mjs` | `DEFAULT_CONFIG`、`clampConfig`、`loadConfig` | `grep -n "DEFAULT_CONFIG" lib/store.mjs` |

## 2. 路由表（`index.js`，共 45 条）

| 路由 | 行 |
| --- | --- |
| `status` | 447 |
| `settings` | 453 |
| `catalog` | 483 |
| `catalog/status` | 493 |
| `catalog/lookup` | 505 |
| `catalog/sync` | 516 |
| `catalog/search` | 527 |
| `market` | 562 |
| `market/search` | 580 |
| `market/sync` | 604 |
| `upload/status` | 618 |
| `upload/token` | 635 |
| `upload/preview` | 661 |
| `upload/submit` | 739 |
| `market/preview` | 993 |
| `market/download` | 1036 |
| `versions` | 1123 |
| `pack/plan` | 1453 |
| `plugin/install` | 1465 |
| `plugins` | 1513 |
| `plugins/check-updates` | 1589 |
| `plugins/toggle` | 1607 |
| `plugins/reveal` | 1630 |
| `plugins/icon` | 1642 |
| `plugins/update-all` | 1659 |
| `plugins/reinstall` | 1769 |
| `pack` | 1858 |
| `jobs/ack` | 1886 |
| `jobs/dismiss` | 1921 |
| `jobs/clear` | 1934 |
| `jobs/cancel` | 1953 |
| `jobs` | 1985 |
| `download` | 1992 |
| `save` | 2020 |
| `packs` | 2064 |
| `packs/open` | 2080 |
| `packs/remove` | 2095 |
| `pack/drop` | 2124 |
| `inspect` | 2189 |
| `install` | 2402 |
| `install/replace` | 2415 |
| `history` | 2441 |
| `history/clear` | 2447 |
| `history/remove` | 2453 |
| `plugin-summary` | 2461 |

> 全部挂在 `/dsh-modpack-kit/api/` 下；路由体统一 `if (!needPost(req, res)) return` + `await readJsonBody(req)`，不要再写 `fenced()`。

### 附属小插件声明的接口（13 条）

| 附属小插件 | 开关键 | 路由 |
| --- | --- | --- |
| `dsh-modpack-community` | `常开` | `market` |
| `dsh-modpack-community` | `常开` | `market/search` |
| `dsh-modpack-community` | `常开` | `market/sync` |
| `dsh-modpack-community` | `常开` | `market/download` |
| `dsh-modpack-community` | `常开` | `market/preview` |
| `dsh-modpack-community` | `常开` | `upload/status` |
| `dsh-modpack-community` | `常开` | `upload/token` |
| `dsh-modpack-community` | `常开` | `upload/preview` |
| `dsh-modpack-community` | `常开` | `upload/submit` |
| `dsh-modpack-annotate` | `showAnnotate` | `annotate/tree` |
| `dsh-modpack-annotate` | `showAnnotate` | `annotate/check` |
| `dsh-modpack-plugin-tree` | `showPluginTree` | `tree/plugins` |
| `dsh-modpack-plugin-tree` | `showPluginTree` | `tree/plugin` |

> 关掉某个附属小插件时，它这几条统一回 404（`subRoute` / `mountSubRoutes` 保证），主体照常。


## 3. 文件职责与符号

### `index.js`（2575 行）

Host 侧：所有 HTTP 路由、打包/安装/市场编排、任务队列与进度

- `runtimeFreshness` L63

### `client.js`（5864 行）

客户端：打包 / 安装·导入 / 社区资源 / 设置与记录 四块界面 + 悬浮进度窗

### `assets/install-stub.mjs`（438 行）

打进包里 install/install.mjs 的独立安装器（裸 DSH 也能装）

- `resolveCli` L87
- `vendorRoot` L134
- `copyTree` L146
- `readDependencies` L162
- `restoreConfigs` L252
- `stripBundles` L291
- `restoreGroups` L335
- `restoreData` L399

### `lib/agent-guard.mjs`（48 行）

更新/重装/启停前的 agent 守卫：只认 status === "running"，读不到 agents 服务就放行

- `runningAgentIds` L15（导出）
- `guardPayload` L35（导出）

### `lib/annotate.mjs`（173 行）

代码标注协议：解析每个源文件头部的 @file/@role/… 块，跑全仓自检

- `ANNOTATE_KEYS` L17（导出常量）
- `REQUIRED_KEYS` L20（导出常量）
- `splitList` L25
- `parseAnnotation` L36（导出）
- `readAnnotation` L84（导出）
- `walk` L96
- `runtimeFiles` L116（导出）
- `collectAnnotations` L128（导出）
- `checkAnnotations` L163（导出）

### `lib/classify.mjs`（117 行）

把插件名/描述映射到插件市场的 23 个分类（纯字符串匹配）

- `CATEGORIES` L23（导出常量）
- `hit` L62
- `classifyPlugin` L78（导出）
- `categoryLabel` L114（导出）

### `lib/community.mjs`（78 行）

附属小插件「社区资源」的登记与开关解析（内置清单 / 外部实现 / 是否启用）

- `COMMUNITY_ID` L23（导出常量）
- `COMMUNITY_API` L24（导出常量）
- `readBuiltinManifest` L28（导出）
- `readExternal` L36
- `resolveCommunity` L53（导出）

### `lib/compat.mjs`（125 行）

兼容性判定：peer 依赖、engines、license、版本差异；按打包策略给不同建议

- `versionOf` L23
- `checkCompatibility` L32（导出）

### `lib/github.mjs`（495 行）

GitHub 写接口：fork、Release 资产、改词条、开 PR（一键上传）

- `run` L25
- `ghFull` L45（导出）
- `gh` L106（导出）
- `parseHeaders` L112（导出）
- `isRetryableStatus` L123（导出）
- `retryDelayMs` L131（导出）
- `describeFailure` L144（导出）
- `withRetry` L164（导出）
- `defaultBranch` L183（导出）
- `checkToken` L189（导出）
- `whoAmI` L207（导出）
- `ensureFork` L213（导出）
- `openPackPullRequest` L239（导出）
- `encodePath` L341
- `entryFileName` L345（导出）
- `packFileName` L351（导出）
- `runRaw` L356
- `parseStatus` L369
- `findReleaseByTag` L384
- `ensureRelease` L404（导出）
- `uploadReleaseAsset` L424（导出）

### `lib/groups.mjs`（162 行）

读插件市场的分组（.dsh-market/state.json），装完后并入/重名避让

- `marketStatePath` L28（导出）
- `stringList` L32
- `readMarketGroups` L46（导出）
- `groupViews` L76（导出）
- `hasMarket` L91（导出）
- `applyMarketGroups` L108（导出）

### `lib/http.mjs`（52 行）

读请求体、发 JSON 响应、needPost 等方法判定

- `MAX_JSON_BODY` L17（导出常量）
- `MAX_DROP_BODY` L19（导出常量）
- `sendJson` L21（导出）
- `readBody` L42（导出常量）
- `readRawBody` L44（导出常量）
- `readJsonBody` L47（导出常量）
- `asJson` L49（导出）

### `lib/install.mjs`（713 行）

读包 → 扫描 → 按策略装（市场版优先 / 包内副本回退）→ 回填配置与分组

- `inspectPackBuffer` L65（导出）
- `readPackFromUrl` L138（导出）
- `pluginPayload` L146
- `materializePayload` L155（导出）
- `packDirOf` L178
- `installPack` L191（导出）

### `lib/manifest.mjs`（238 行）

dsh-modpack.json 的构造、归一化、校验与包内 README 生成

- `SCHEMA` L21（导出常量）
- `KIND` L22（导出常量）
- `MANIFEST_NAME` L23（导出常量）
- `sha256` L25（导出常量）
- `shortHash` L26（导出常量）
- `normalizePlugin` L32
- `normalizeManifest` L97（导出）
- `buildReadme` L160（导出）

### `lib/market-catalog.mjs`（456 行）

插件市场目录（分类 + 分页搜索 + 已装优先），数据源是 npm 包 dsh-plugin-catalog

- `CATEGORY_FALLBACK` L36（导出常量）
- `CATALOG_SOURCES` L63（导出常量）
- `PAGE_SIZE_DEFAULT` L68（导出常量）
- `catalogPaths` L73（导出）
- `categoriesOf` L81（导出）
- `normalizePlugin` L98
- `buildIndex` L134（导出）
- `readIndex` L154（导出）
- `writeIndex` L178（导出）
- `catalogSummary` L186（导出）
- `fetchSource` L218
- `syncCatalog` L233（导出）
- `relevance` L278
- `searchCatalog` L318（导出）
- `categoryMapFor` L424（导出）
- `lookupPlugins` L436（导出）

### `lib/modpack-catalog.mjs`（394 行）

社区资源目录（自建仓库 packs.json）：同步、缓存、检索、取包

- `MARKET_REPO` L42（导出常量）
- `MARKET_BRANCH` L43（导出常量）
- `MARKET_SOURCES` L45（导出常量）
- `CATEGORY_FALLBACK` L54（导出常量）
- `TIER_BANDS` L67（导出常量）
- `tierOf` L74（导出）
- `marketPaths` L80（导出）
- `readCache` L88
- `writeCache` L112
- `normalizeCatalog` L126
- `sourceBaseOf` L202
- `packFileUrl` L207（导出）
- `marketSummary` L219（导出）
- `syncMarket` L253（导出）
- `installedState` L289
- `relevance` L297
- `searchMarket` L321（导出）
- `fetchMarketPack` L374（导出）
- `findMarketPack` L387（导出）

### `lib/net.mjs`（179 行）

网络层：https 白名单、逐跳校验、体积上限、重试、curl 兜底

- `NET_DEFAULTS` L23（导出常量）
- `assertAllowedUrl` L34（导出）
- `netOptions` L50
- `parseCurlResponse` L60（导出）
- `curlOnce` L75
- `fetchOnce` L95
- `requestBuffer` L128（导出）
- `requestJson` L171（导出）

### `lib/pack.mjs`（677 行）

打包：收集插件 → 抓配置/数据 → 扫描 → 写清单与安装器 → 压 zip

- `collectFiles` L51（导出）
- `readInstalledPlugin` L93（导出）
- `REDACTED` L126（导出常量）
- `normalizeConfigKey` L128（导出）
- `redactConfig` L135（导出）
- `captureConfigs` L161（导出）
- `dataDirsFor` L207
- `scrubText` L235
- `captureData` L246（导出）
- `licenseId` L294
- `authorOf` L301
- `buildPack` L314（导出）

### `lib/plugin-graph.mjs`（471 行）

插件树与兼容树：按勾选的插件，从 package.json 声明、manifest、路由表构筑相关性节点与边，并给出版本兼容判定

- `SUB_FILES` L18（导出常量）
- `readJson` L20
- `readDeclarations` L29（导出）
- `readInstalledPackages` L53
- `hostOwnedPeer` L112
- `bundledDep` L117
- `versionVerdict` L135
- `listTreeCandidates` L150（导出）
- `recordOf` L202
- `buildRelations` L222（导出）

### `lib/plugin-manager.mjs`（857 行）

插件管理：已装列表（含分组/新版）、启用停用、重装（可保留配置）

- `isValidPluginName` L52（导出）
- `isValidVersion` L57（导出）
- `rowPackageName` L65
- `homeDirOf` L75
- `moduleIdOf` L84（导出）
- `patchEntriesOf` L105
- `patchEntries` L126
- `writeMarketDisabled` L146（导出）
- `listManaged` L175（导出）
- `setPluginEnabled` L301（导出）
- `resolveReinstallVersion` L367（导出）
- `patchBlockOf` L387（导出）
- `restorePatchBlock` L411（导出）
- `dropPatchEntries` L422（导出）
- `cliTail` L457
- `reinstallPlugin` L479（导出）
- `revealPluginDir` L608（导出）
- `pluginIcon` L646（导出）
- `snapshotManifest` L674
- `restoreManifest` L679
- `updatableItems` L688（导出）
- `updatePlugins` L697（导出）

### `lib/profile.mjs`（355 行）

读写 profile：已装列表、bundles、cordis.patch.yml、调官方 CLI

- `readJson` L28（导出）
- `readProfilePackage` L36（导出）
- `listInstalled` L40（导出）
- `dshVersion` L152（导出）
- `readBundles` L160（导出）
- `backup` L165
- `ensureBundles` L174（导出）
- `setBundles` L196（导出）
- `patchPath` L211（导出）
- `readPatch` L215（导出）
- `writePatch` L224（导出）
- `cliPath` L233
- `cliEntry` L240
- `quoteArg` L252
- `safeArg` L258
- `normalizePluginArgs` L263
- `decodeOutput` L275
- `runDshPlugin` L289（导出）

### `lib/progress.mjs`（106 行）

长任务进度：渐近爬升（永不停死）+ 整体截止时间（永不无限等）

- `creepFraction` L25（导出）
- `startCreep` L42（导出）
- `withDeadline` L83（导出）

### `lib/registry.mjs`（285 行）

从 npm 取版本清单与 tarball（三层退让 + curl 兜底）

- `fetchLimited` L32（导出常量）
- `fetchJson` L33（导出常量）
- `npmrcRegistry` L40
- `registriesFor` L58（导出）
- `validatePackageName` L67（导出）
- `metadataLimit` L83（导出）
- `probeRegistry` L101（导出）
- `npmMetadata` L116（导出）
- `pickVersion` L168（导出）
- `relativeTime` L185（导出）
- `downloadPackage` L196（导出）
- `fetchCatalog` L239（导出）
- `npmSearchCatalog` L254（导出）

### `lib/repack.mjs`（69 行）

轻量重打包：只改清单里几个字段，其余字节原样保留

- `rewritePackManifest` L22（导出）

### `lib/scan.mjs`（359 行）

安全检测：敏感信息 + 恶意代码痕迹；按来源分组；同内容去重

- `scanFileName` L78（导出）
- `maskSecret` L87
- `maskAll` L93
- `findingOf` L98
- `looksBinary` L110（导出）
- `extOf` L116
- `lineAt` L122
- `scanFile` L134（导出）
- `groupFindings` L205（导出）
- `severityRank` L247（导出）
- `scanEntries` L256（导出）
- `renderScanReport` L323（导出）

### `lib/semver.mjs`（148 行）

极小 semver 实现（判断兼容性用）

- `parseVersion` L21（导出）
- `compareVersions` L28（导出）
- `bound` L43
- `parseComparatorSet` L48
- `testBounds` L113
- `satisfies` L129（导出）

### `lib/store.mjs`（299 行）

本地状态：settings.json / history.json / 目录路径 / 默认配置与 clamp

- `dshHome` L25（导出）
- `pluginHome` L29（导出）
- `profileName` L38（导出）
- `profileDir` L44（导出）
- `HOSTS_VERSION` L48（导出常量）
- `NET_VERSION` L50（导出常量）
- `DEFAULT_CONFIG` L52（导出常量）
- `pathsFor` L133（导出）
- `clampConfig` L146（导出）
- `loadConfig` L208（导出）
- `writeJsonAtomic` L231（导出）
- `saveConfig` L238（导出）
- `readHistory` L244（导出）
- `appendHistory` L253（导出）
- `clearHistory` L261（导出）
- `removeHistory` L267（导出）
- `appendLog` L274（导出）
- `slugify` L284（导出）
- `ensureDir` L295（导出）

### `lib/subplugins.mjs`（142 行）

附属小插件登记表（社区资源 / 代码标注 / 插件树）：id、目录、开关键、清单与启用判定

- `SUBPLUGINS` L18（导出常量）
- `readSubManifest` L48（导出）
- `readSubManifests` L85（导出）
- `findSubplugin` L89（导出）
- `subEnabled` L96（导出）
- `listSubplugins` L106（导出）

### `lib/tar.mjs`（118 行）

读 .tgz（npm 包）

- `readString` L24
- `readOctal` L30
- `parsePax` L37
- `readTarball` L58（导出）
- `stripPackagePrefix` L108（导出）
- `tarLimits` L117（导出常量）

### `lib/testmode.mjs`（103 行）

测试模式：开着时把打包/下载/安装/更新/重装/启停/上传都变成只走流程（进度与弹窗照常）

- `TEST_PREFIX` L13（导出常量）
- `testModeOn` L16（导出）
- `testNote` L21（导出）
- `stepDelay` L26
- `TEST_STEPS` L36（导出常量）
- `testStepsFor` L57（导出）
- `playTestJob` L69（导出）
- `testPayload` L100（导出）

### `lib/theme.mjs`（219 行）

配色：四套预设（墨绿（默认、推荐）/雾蓝/暮紫/跟宿主）与自定义主色+附属色，算成 --mp-* CSS 变量（只作用于本插件界面）

- `THEME_PRESETS` L26（导出常量）
- `THEME_IDS` L61（导出常量）
- `DEFAULT_THEME_ID` L62（导出常量）
- `THEME_ALIASES` L64（导出常量）
- `isHexColor` L68（导出）
- `mix` L73
- `readableOn` L91（导出）
- `blend` L104
- `themeOf` L115（导出）
- `rgba` L148
- `themeVars` L161（导出）
- `themeActive` L197（导出）
- `themeCss` L201（导出）
- `themeOptions` L209（导出）

### `lib/yamlish.mjs`（419 行）

YAML 子集：只服务 cordis.patch.yml 的读写

- `stripComment` L26
- `parseDoubleQuoted` L40
- `parseSingleQuoted` L66
- `parseFlow` L71
- `parseScalar` L144
- `parseYaml` L274（导出）
- `emitScalar` L288（导出）
- `emitYaml` L299（导出）
- `splitTopLevelItems` L345（导出）
- `upsertPatchItem` L379（导出）
- `findPatchItem` L408（导出）

### `lib/zip.mjs`（267 行）

最小 ZIP 读写（node:zlib，无依赖）

- `dosTime` L40
- `dosToDate` L49
- `safeEntryName` L60（导出）
- `alreadyCompressed` L86（导出）
- `writeZip` L99（导出）
- `findEocd` L176
- `readZip` L194（导出）
- `readZipText` L261（导出）
- `zipLimits` L266（导出常量）

### `community/index.mjs`（30 行）

附属小插件「社区资源」的路由表（浏览 / 详情 / 下载 / 上传 / 封面）

- `COMMUNITY_ID` L28（导出常量）
- `COMMUNITY_API` L29（导出常量）

### `annotate/index.mjs`（63 行）

附属小插件「代码标注」的路由表（读全仓标注 / 跑自检）

- `ANNOTATE_ID` L16（导出常量）
- `ANNOTATE_API` L17（导出常量）
- `annotateRoutes` L23（导出）

### `plugin-tree/index.mjs`（72 行）

附属小插件「插件树」的路由表（插件树 / 兼容树，带 3 秒缓存）

- `TREE_ID` L17（导出常量）
- `TREE_API` L18（导出常量）
- `queryNames` L24
- `cacheKey` L34
- `treeRoutes` L50（导出）

## 4. 常见改动的连锁清单

- **加一个设置项**：`lib/store.mjs` 的 `DEFAULT_CONFIG` + `clampConfig` → `client.js` 的 `SettingsPanel`（控件 + `patch({...})`）→ README「能做什么 / 与插件市场」→ `docs/DETAIL.md` → `test/run.mjs` 断言默认值。
- **加一条路由**：`index.js` 里 `route("/dsh-modpack-kit/api/…")` → 客户端 `api("/…")` → `dev/tools/verify.cjs` 的路由数 → `test/host-smoke.mjs` 补一条 HTTP 用例。旧宿主没有该路由时会回 404/405，`client.js` 的 `api()` 会提示「重启 DSH」。
- **加一个社区资源字段**：`_market/modpack-catalog/scripts/build.mjs`（校验 + 输出）→ `lib/modpack-catalog.mjs` 的 `normalizeCatalog` → `client.js` 的 `renderRow` / 详情块 → `_market/modpack-catalog/README.md` 的条目格式表。
- **加一种打包策略或改策略判定**：`lib/pack.mjs`（`strategy` / `embedded`）→ `lib/manifest.mjs`（`format` 归一化）→ `index.js` 的 `computePlan` 与 `/pack/plan` → `client.js` 的 `STRATEGY_INFO` 与卡片 → `lib/install.mjs`（按 `embedded` 决定走市场版还是包内副本）→ 测试。
- **改界面文案**：`client.js` 里的中文字面量；`locale/zh.json`、`locale/en.json` 的 `meta.title/description`；`README.md`；`docs/DETAIL.md`；注意测试里有硬断言（例如旧名「整合包市场」不许出现）；市场介绍那段统一改 `docs/MARKET.txt`，再跑 `dev/tools/market-text.mjs` 同步。
- **加一个附属小插件**：`lib/subplugins.mjs` 的 `SUBPLUGINS` → 新目录的 `manifest.json`（id/apiVersion/configKey/routes）与 `index.mjs`（导出 `*Routes()`）→ `index.js` 的 `mountSubRoutes(...)` → `lib/store.mjs` 的 `DEFAULT_CONFIG` 加开关键 → `lib/plugin-graph.mjs` 的 `SUB_FILES` → `package.json` 的 `files` → `client.js` 的卡片与设置页。
- **给源文件加/改代码标注**：标注块在文件最上面的 `/** … */`（`@file` 必须等于相对路径，`@role/@risk/@touch` 必需），改完跑 `POST /api/annotate/check` 或 `lib/annotate.mjs` 的 `checkAnnotations()` 自检；新文件加进 `runtimeFiles` 的扫描范围即可。
- **看整套代码结构**：`docs/ANNOTATIONS.md`（`dev/tools/annotations.mjs` 生成，一页列出每个文件的职责 / 能力 / 改坏的后果），比翻源码快；它过期了 `test/run.mjs` 会红。
- **改完固定收尾**：`test/run.mjs`、`DSH_MODPACK_OFFLINE=1 test/host-smoke.mjs`、`dev/tools/sync.cjs`、`dev/tools/verify.cjs`、`dev/tools/map.mjs`（刷新本文件）；界面改动可用 `dev/tools/ui-preview.mjs` 导出 HTML 截图核对。

## 5. 检索示例

```bash
# 找某个函数在哪
grep -n "function MarketPanel" client.js
# 找某个路由
grep -n "/api/market" index.js
# 找某个设置键
grep -rn "showModpackMarket" --include=*.mjs --include=*.js .
# 找某段文案出现在哪些地方（改文案前必做）
grep -rn "进度在悬浮窗" --include=*.js --include=*.mjs --include=*.md .
```
