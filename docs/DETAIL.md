# 整合包（dsh-modpack-kit）

> 谁说dsh不能整整合包呢？（你说这几个插件整一块不牛逼坏了）
>
> npm：https://www.npmjs.com/package/dsh-modpack-kit

类似 HMCL / PCL 的 DSH 整合包工具：把多个 DSH 插件连同各自的配置与数据打成一个 `.dshpack`，一次装好；纯净版 DSH 也能装。

## 能做什么

* **三种打包策略**：懒人包（带本体，离线可装）、轻量包（只记安装码，体积最小）、混合（按插件配置类型选择打包策略）。
* **逐插件定制**：「插件预设」或「自定义配置」，按条目回填、默认不覆盖本机文件，疑似凭据替换为 `${REDACTED}`。
* **强制检测**：打包前扫描风险与敏感信息（只留掩码），高风险停下等确认；安装前校验 sha256、兼容性与许可证。
* **和市场同源**：分类、搜索、分页、分组、版本与插件市场目录同步；没装市场也能打包与安装。
* **备份与取包**：平时可以把整合包当作插件组合的备份——迁移、备份或分享配置；取包支持文件/文件夹选择器、任意目录、已导入列表与链接，支持市场新版 AI 搜索。

想整社区资源奈何技术力不足，不定时更新咕咕咕。

## 安装码

```bash
dsh plugin --profile desktop add dsh-modpack-kit
```

不经过 npm，也可以直接从 GitHub 装：

```bash
dsh plugin --profile desktop add github:Vesna-Strivozha-cn/dsh-modpack-kit
```

重启 DSH 后左侧栏出现「整合包」；设置页与插件页里也能打开（三处各一个开关，至少留一处）。

## 打包策略

|策略|包里有什么|要联网|适合|
|-|-|-|-|
|懒人包 `full`|清单 + 插件本体 + 配置 + 数据 + 检测报告|可以不用|换机器、离线装、没装本插件的机器|
|轻量包 `lite`|清单 + 版本号|要|分享给别人、自己已有插件|
|混合 `hybrid`|能按版本装的只记版本，其余连本体|部分|体积和可装性兼顾|

打包界面就是三张卡片，按所选插件实时判定：不可选的灰显，点一下说明原因。版本号不打时候不鉴别：轻量包与混合包里「只记版本」的插件，直接记你本机（或市场目录里）那一版，打包过程不联网、不向 registry 校验；「市场版」这个身份要等安装时联网取包才确认。只有完整包（离线包）会真的下载并核对代码。

轻量包与混合包里「只记版本」的插件不写死版本号（`latest: true`）：安装时按名字从市场取最新一版，所以打包页看到的「市场最新」和装出来的是一版；只有完整包（和混合包里嵌了本体的那几个）才记具体版本。

## 功能简述

1. **选插件**：按市场分组折叠展示，组头「一键加入 / 清空本组」；未安装但市场里有的也能选。
2. **逐插件定**：来源（市场版 / 本机版）、「插件预设 / 自定义配置」。
3. **打包**：左下进度窗显示阶段与百分比，可并发打多个，也可中途终止（不留半成品）。
4. **拿到包**：完成后点「下载安装包」，或把生成的文件/链接发给别人。

## 整合包安装

* **裸 DSH**：解压后跑包内安装器，三种策略都适用。

  ```bash
  ./install.sh                                   # macOS / Linux
  node install/install.mjs --profile desktop      # Windows / 任意平台
  ```

  可选 `--dry-run`（只演练）、`--offline`（不联网）、`--no-bundles`（装好先不启用）、`--replace`（覆盖已装）。
* **在插件里导入**：可逐插件勾选，缺依赖 / 引擎不符的置顶显示，每个带配置的插件可选「包内配置 / 保持本机」，装后整体启用，装后同步市场分组。
* 已装的默认跳过，可选换成包内版本。

## 社区资源

**存放位置两条路**：默认把 `.dshpack` 放进目录仓库的 `packs/`（一次 PR 完事，但 Git 没有逐文件计数）；也可以选「放进我的 Release」——插件会确保你仓库里有那个 tag 的 Release，把包作为资产传上去，再向目录仓库提一个只含条目的 PR。目录构建时用 `GET /repos/<repo>/releases/tags/<tag>` 找到资产，核对大小与 sha256、读取 `download_count` 写进 `downloads`，客户端于是显示真实下载次数。

**一键上传**：那一栏右上角有「上传我的整合包」。填一次自己的 GitHub token（classic：`repo`；fine-grained：contents 与 pull requests 读写），之后选 `.dshpack`、选类型、填主页（可选）即可提交——插件在本地算 sha256、生成 `data/packs/<id>.json` 条目、fork `Vesna-Strivozha-cn/dsh-modpack-catalog`、在新分支提交两个文件并开 PR。全程只有本机的 GitHub 请求，不经过模型。token 只放内存（`POST /upload/token` → `setUploadToken`，不落盘、不在 settings、不会被抽进整合包），每次上传都要重填，任务结束在 `finally` 里 `clearUploadToken()` 立刻清掉。上传本身是任务队列里的 `upload` job：`POST /upload/submit` 直接回 202，进度与卡住原因都写进 job（左下角悬浮窗展示，完成给「打开 PR」，失败给「我已知晓」）。条目只写定位字段（id、类型、修改词条、文件名、sha256、日期），名称/作者/介绍/插件清单一律从包内 `dsh-modpack.json` 读。

界面不带语言切换，只提供中文。

* 体量词条：按插件总数自动判定（0-3 轻量 / 4-8 中型 / 9-12 大型 / 13+ 大宗），目录条目里存成 `tier`，客户端只用不猜。
* 水槽：构建时把包里每个插件映射到插件市场分类，跨 ≥3 类就强制 `category = 水槽`，避免「什么都有」的包被塞进单一场景。
* 条目字段：id / name / author / category / version / strategy（只收 lite）/ file / sha256 / size / createdAt / updatedAt / description{zh,en} / plugins[{name,version,description}] / downloads。
* downloads 指这个 .dshpack 安装文件本身被下载的次数；目录只存元数据、不搬文件。Git 仓库里的文件没有逐文件计数，作者不写这个字段时客户端显示「下载量未统计」，绝不用包里插件的 npm 下载量顶替；托管到 GitHub Release 并写 download_count 就会原样显示。
* 收录两种包：轻量包（条目写 `customization: "none"`，词条「无修改」）与混合包（`customization: "custom"`，词条「有自定义」）；完整包不收。这一栏必填，且必须与包内 `format` 对得上，否则构建失败。
* 上传时条目只写定位字段（id/类型/customization/文件名/sha256/日期）；介绍、名称、作者、插件清单全部取自包内 `dsh-modpack.json`，也就是打包那一刻填的内容——目录里显示什么，取决于打包时写了什么。
* 插件数只算清单里的顶层插件；壁纸引擎那类由插件自己带的组件不计入。
* 检索：目录 JSON 按文件的 mtime+size 做内存缓存，每条预算一份小写 searchText；命中查询时先做包含过滤再打分，服务端对同一组条件再缓存 20 秒。
* 分组写入：.dsh-market/state.json 里新增 groupOrigins（组名 → 创建它的包）；同名组属于别的包时依次试「名字 2」「名字 3」，安装日志会写明避让结果。
* 下载两条路：`POST /market/download { id, saveOnly: true }` 只把包写进 `pathsFor(config).packs`（名 `<包名 slug>-<sha256 前 8 位>.dshpack`，返回 `savedPath/savedName/savedDir`，不换 token）；不带 `saveOnly` 时照旧返回 token 走安装。安装成功后若设置里 `autoClearPack === true`，只删 `packs` 目录里这次用的那一份（`sourcePackFile` 且目录匹配）。
* `POST /packs/open`：按平台调 `explorer.exe` / `open` / `xdg-open` 打开下载目录，返回 `{ok, dir}`。
* 封面：上传接口收 `cover`（PNG/JPEG 的 data URL），上限 `COVER_MAX_BYTES = 300 KB`，超出报「封面太大：N KB，上限 300 KB（建议 512×512 以内）」；条目写 `cover: covers/<id>.<png|jpg>`，PR 里先推封面再推条目。客户端用 jsDelivr 或 raw 拼 `cover` 显示。
* 本地预览：`POST /market/preview` 把选好的包读成模拟条目（`id: "__local_preview__"`），只存内存；随后 `POST /market/download { id: "__local_preview__" }` 用这份字节走真实的下载/安装流程（`!isPreview` 守卫跳过目录条目的体积与 sha256 核对）。全程本地，不上传、不开 PR。
* 附属小插件：`lib/community.mjs` 的 `resolveCommunity(profileDir, config)` 给出 `{id, mode, apiVersion, version, enabled}`，内置清单位于 `community/manifest.json`（9 条路由、UI 面板名）；外部实现放 `<profile>/node_modules/dsh-modpack-community/community.json`，`apiVersion` 不得高于宿主。宿主用 `communityRoute()` 统一包住这 9 条路由：`config.showModpackMarket === false` 时回 404 并附提示，其余接口照常。
* 目录仓库：`Vesna-Strivozha-cn/dsh-modpack-catalog`（GitHub Actions `17 3 * * *` 一天一轮询）。
* 数据：`packs.json`（`schema: 1`、`builtAt`、`count`、`categories[{id,label,count}]`、`packs[]`）。jsDelivr `gh/<repo>@main/packs.json` 与 raw.githubusercontent 两个源都取一遍，按 `builtAt` 用更新的那份（jsDelivr 对 gh 的缓存可能落后一整天）；本地缓存在 `<home>/dsh-modpack/modpack-market/packs.cache.json`（连 `sourceBase` 一起存），TTL 按 `modpackRefreshHours`（默认 24 小时）。
* 条目：`id`、`name`、`author`、`category`、`version`、`strategy`（当前只收 `lite`）、`file`、`sha256`、`size`、`createdAt`、`description{zh,en}`、`plugins[{name,version,description}]`、`downloads`。
* 插件端路由：`GET /api/market`（摘要 + 首页 + 已装标记）、`POST /api/market/search`、`POST /api/market/sync`、`POST /api/market/download`。下载只认目录里的 id，取回字节后先对体积与 `sha256`，再 `inspectPackBuffer`、`rememberPending`，返回的 `token` 交安装页读取——与手动导入走同一条。
* 客户端：`MarketPanel`（列表 / 详情 / 规则三视图），下载后 `requestInstall()` 一次交接给 `InstallPanel`，后者照旧 `POST /api/inspect`；进度仍在左下角悬浮窗。
* 开关：`showModpackMarket`（默认 true）、`modpackRefreshHours`（1~168）。

### 上传与安装

上传流程：轻量包 → sha256/字节数 → fork 目录仓库 → `packs/` + `data/packs/<id>.json`（定位字段）→ 本地 `scripts/build.mjs` → PR；合并后每日 03:17 UTC 重建或 Actions 手动 dispatch。构建会打开包读 `dsh-modpack.json`：名称、作者、介绍、插件清单都以它为准，包里插件可写 `{ "name": "x", "latest": true }`（安装取市场最新）。

插件这一层可以直接装：`POST /dsh-modpack-kit/api/plugin/install`（body `{ name, version }`）——带版本时拼成 `名字@版本` 交给宿主 `pluginManager.installBundle`（拿不到服务就退回官方命令行），返回 `application` 与 `restartRequired`；界面每行右侧一个「安装 / 更新到 x.y.z / 重新安装」按钮，装完重拉一页让已装标记跟上。

### 详情里的「本机情况」

列表不判断装没装。点开某个整合包时，前端直接拿**目录条目**里的 `plugins` 跟 `status.installed` 对一遍，算出「已装 X / Y、缺哪几个」，再把目录里已经算好的 `hasSpecialConfig` / `configPlugins` / `hasData` / `redactedTotal` / `groups` 一起显示。**不下载包、不发额外请求、不改本机**——这些字段由目录仓库的 `scripts/build.mjs` 在构建时从包内 `dsh-modpack.json` 里算好写进 `packs.json`。

### 下载的包与安装页的「已下载」

`POST /market/download` 校验体积与 sha256、跑完 `inspectPackBuffer` 之后，除了在内存里留一份 token，还会把字节写进 `pathsFor(config).packs`，文件名是 `slug(包 id)-sha256 前 8 位.dshpack`（`mkdirSync` 递归建目录，同名且已存在就跳过）。返回里带 `savedPath / savedName / savedDir`。写盘失败只记一行日志，不影响这次安装。

安装页因此多一张「已下载的整合包」卡：`GET /packs` 列 `packs` 目录里的 `.dshpack`（`{name,size,mtime,path}`，按时间倒序），点「选择」直接 `POST /inspect {file: path}` 走同一条安装流程；点「删除」调 `POST /packs/remove {name}`——只接受纯文件名（带路径或 `..` 一律 400），删完回最新的目录列表。这张卡与「整合包所在的目录」那组输入框共用同一个状态，`packs` 目录可用设置里的 `packDir` 换。

### 封面裁切

上传页第 5 步是裁切器：`coverSrc` 存原图，`coverZoom`（1~3）与 `coverOffset`（像素）在 240×240 的框里拖拽缩放；`applyCover()` 用 canvas 按 `coverSize`（256 或 512）只画框里那块并 `toDataURL("image/png")`，超过 300 KB 直接拦下。提交时只带裁好的 data URL，`parseCover` 再校验一次；目录里存 `covers/<id>.png`。列表行与详情优先用 `coverImg()` 显示图片（内联 `data:` 封面直接画，仓库里的相对路径拼 CDN），没有封面才回落到分类色块 + 名字前两字。

### 预览放在社区列表里

上传页的「在列表里预览」调用 `POST /market/preview` 把包读进内存（`localPreview`），返回的模拟条目 id 是 `__local_preview__`。`ModpackBrowser` 用 `previewPack` 状态把这条拼到列表最前面（`rows = [previewPack, ...items]`），并渲染橙色「测试预览」标记与顶部说明条；`/market/download` 认得这个 id，直接拿内存里的字节走 sha256 校验、读包与安装，不落盘到目录仓库。离开页面再回来时预览条不会保留（它只活在这一屏），需要再点一次。

### 页面状态保留

离开「整合包」页签再回来，页面停在原处：当前页签、打包页的勾选与搜索条件、安装页填的来源与选项都在内存快照里（`pageUi` / `installDraft` / `packDraft` / `marketUi`）。唯一不保留的是上传用的 GitHub 凭据——上传页卸载时会 `POST /upload/token {token: ""}` 让服务端把内存里那份丢掉，下次进来必须重新填。

### 一键上传的顺序

先验包、再要凭据：类型 / 能不能读 / 体积 / 格式（只收 lite、hybrid）/ id 合法性都在本地判完，任何一条不过就直接 400，不碰 GitHub。过了以后才检查内存里有没有 token，然后建任务：登录名 → （可选）Release → fork → 分支 → 放包 → 写条目 → 开 PR，每一步都往进度窗写一句话。任务结束无论成败都清掉内存里的 token。

读包用 `inspectPackBuffer(bytes, { config, force: true, scanBeforeInstall: false, extraScanRules: … })`——第二个参数是 options，配置要挂在 options.config 上，否则设置里的扫描规则在「上传前读包」这一步不生效。类型白名单来自 `lib/modpack-catalog.mjs` 的 `CATEGORY_FALLBACK`，不要在服务端再抄一份。

选包的两种读法都落到同一处：`/upload/preview` 收 `{ base64, fileName }` 或 `{ file: 本机路径 }`，只读清单、不扫描、不要凭据，回名称/作者/简介/主页/插件数/sha256，另带 `pluginList`（每个插件的 `configMode`/`configKeys`/`dataIncluded`/`group`/`embedded`/`latest`）与 `summary`（`configMode`/`configCount`/`dataCount`/`redacted`/`groups`/`embeddedCount`）。界面上这几项可改，提交时带 `edits`；服务端在验完包之后调 `lib/repack.mjs` 的 `rewritePackManifest(bytes, edits)` 重写包内 `dsh-modpack.json`、`README.txt`、`integrity.json`，再用新字节重新读一遍，条目里的 sha256、size 与 PR 里的包文件都按改后的走。上传页本身按「凭据 / 选包 / 改词条 / 放在哪」四张步骤卡排布，选完包后另有一块可折叠的概况（`FoldBox`）逐条列插件。

## 与插件市场的兼容

||装了插件市场|没装|
|-|-|-|
|目录、分类、搜索、分页、分组|✅ 同一份数据|❌ 只列本机已装|
|市场版识别（装完显示「市场版」）|✅ 按 `名字@版本` 装|❌ 显示「本地安装」|
|AI 搜索（一句话让模型挑插件）|✅ 用市场自己的接口与模型|❌ 只做关键词搜索|
|打包与安装本身|✅|✅|

AI 搜索花的 token 记在插件市场那边（它用你在「设置 → 模型」里配的 Key），本插件只转请求，不读也不存 Key。建议装插件市场（`dshmarket`），但不是必须。

设置里还有两个与市场相关的小开关：「强制关闭侧栏里的插件市场显示」（只写市场自己的 `sidebar-entry`，不动整合包的三处入口）；本机装了「解除卡顿」（`dsh-unlag`）时页面会多一个按钮，点它调的是那个插件的刷新接口，悬浮写明来源。

## 安全与隐私

* 打包前**强制**扫描风险与敏感信息，只留掩码，扫描内容不落盘；命中高危先停在「等决定」，确认后从检测点续跑，不重复扫。
* 配置与数据快照里，键名或值像凭据的会替换成 `${REDACTED}`，命中路径写进包内说明；导入方需要自己重填。
* 安装前校验 sha256 完整性、依赖与引擎版本、许可证；缺 `integrity.json` 直接拦下。
* 包里的插件是第三方代码：只装你信任来源的包。

## 常见问题

* **registry 连不上 / 「下载超过上限」**：设置里把「版本清单上限」调大（默认 64 MB），或直接填确定的版本号；装包时勾「离线安装」也会跳过联网路径。
* **只记安装码的包在本机装不回来**：市场没有本插件上传无法正常依靠联网安装，请更换懒人包或混合包。
* **进度窗丢失/忘了在哪**：页面标签行右边有「召回进度窗」点击。
* **想先装上但是不启用插件**：打包/安装时关掉「装后整体启用」，或在安装器加 `--no-bundles`。

## 代码地图

`docs/CODE-MAP.md` 是给改代码的人的索引：功能 → 文件 → 符号 → grep 示例，路由表自动生成。`dev/tools/map.mjs` 重跑即可刷新。

## 实现要点（给改代码的人）

* 宿主侧：`index.js` 只做路由与任务队列，打包/安装的纯逻辑在 `lib/`（`pack` / `install` / `scan` / `manifest` / `market-catalog` / `registry` / `net` / `groups` / `zip` / `tar` / `semver` / `store` / `http`），前端全部在单文件 `client.js`。
* 安装优先走宿主 `pluginManager.installBundle`（失败自动退回命令行，日志里 `via=manager|cli`）；懒人包先按 `名字@版本` 装，拿到「市场版」身份，失败才退回包内 `file:` 副本并明确提示会显示成本地。
* 风险扫描按「文件内容 sha1」去重，命中只留掩码；zip 解压有输出上限（防 zip bomb），清单缺 `integrity.json` 直接阻断。
* 分组只读写 `<profile>/.dsh-market/state.json`：打包时把 `group` 写进清单，安装时同组合并成员、新组追加，没装市场只说一句不建目录。
* 装包含独立安装器 `assets/install-stub.mjs`：完整版先把插件复制到 `~/.dsh/dsh-modpack/vendor/<名字>-<hash>` 再 `file:` 安装（解压目录删了也不会断），已装默认跳过。
* 改完源码要 `node dev/tools/sync.cjs`（profile 里是硬链接拷贝，不是软链）再 `node dev/tools/verify.cjs`。

### 上传规则（两条路）

规则页的 MARKET_RULES 与目录仓库 README 同源，覆盖：

1. **插件内一键上传**：内存态 token（离开页面或上传结束即清）→ 选包（base64 或本机路径）→ 可选改名称/作者/简介/主页（写回包内清单并重算 sha256）→ 可选封面（canvas 裁 256/512，只传框内，300 KB 上限）→ 选目录仓库（插件算 sha256、写条目、fork、开 PR，带包 + 条目 + 可选封面）或自己的 Release（条目写 host/repo/tag，目录读资产 download_count）。
2. **手动 PR**：打包 → 算 sha256 与字节数 → fork + 分支 → `packs/`、`data/packs/<id>.json`、`covers/` → `node scripts/build.mjs` → PR → 每天 03:17 UTC 自动重建，或 Actions 手动 Run workflow。

条目只写定位字段；介绍、名称、作者、插件清单以包内 `dsh-modpack.json` 为准；轻量包 customization 为 none、混合包为 custom。

## 已知限制

* 只记安装码的包必须联网，且市场里得有那个版本；市场没收录的插件只能打懒人包或混合包。
* `file:` / `link:` 依赖在插件市场里一律显示「本地安装」，这是市场的判定方式，不是本插件能改的。
* 包内插件是第三方代码，扫描只能降低风险，不能保证安全。

## 合规

* 不提供绕过授权、破解或规避平台规则的任何能力；打包与安装都在本机 DSH 内完成，不上传配置与数据。
* 许可证：PolyForm Noncommercial 1.0.0，仅限非商业用途；商用请另行联系作者。

项目地址：[https://github.com/Vesna-Strivozha-cn/dsh-modpack-kit](https://github.com/Vesna-Strivozha-cn/dsh-modpack-kit) —— 如果它省了时间，欢迎点个 Star。
