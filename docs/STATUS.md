# 当前进度（交接卡）

> 给「下一个我」看的：这个文件只记**现在**，不记历史。每完成一个里程碑就重写一次，别在对话里攒状态。
> 历史与教训在 `log`（记忆库 `D:/桌面/danika/jiyi`）、文件职责在 `docs/ANNOTATIONS.md`、代码位置在 `docs/CODE-MAP.md`。

## 一句话
插件「整合包工坊（npm 名 `dsh-modpack-kit`）」当前 **0.3.5**；2026-12-15 在 DSH **0.3.0-rc.2** 上完成真实宿主自检与多轮真机复核。0.3.4 已发布内容见 README 更新日志；0.3.4 之后的改动统一汇入 0.3.5：网页端拖入 `.dshpack` 识别、安装页移除演练选项与内嵌插件管理、版本来源按包类型灰显、设置页移除位置并合并社区资源设置、附属小插件清单默认折叠、悬浮窗纯秒数计时与无任务隐藏 0%。**未上传、未发 npm/GitHub/市场**；源码改动后需运行 `sync.cjs` 同步到本机 profile，再完全退出重开 DSH 复核。

## 工作树追加（2026-12-15，未升版本、未上传）
- 安装 / 导入页移除「只演练不落地」开关：安装按钮固定为「安装这个整合包」，不再提供演练按钮；旧草稿中的 `dryRun` 在初始化时删除，提交安装请求前再 delete 一次，防止残留字段被带进接口；上传页的「演练一次（不真上传）」是另一项功能，保留不动；验证：单测通过、快速门禁通过；未升版本、未上传。
- 整合包工坊支持拖入 `.dshpack` 自动识别，且仅网页端开放：新增 `isDesktopClient()`（Electron UA / `window.process.versions.electron`），本地桌面客户端不注册 window 拖放监听、不显示「整合包拖到这里」识别区，下载目录空提示也不显示拖入提示；网页端仍为 window 捕获层接住 `dragenter / dragover / dragleave / drop`，`preventDefault()` 并设 `dropEffect = "copy"`，整页显示青绿色半透明底、虚线边框识别区，松手切到「安装 / 导入」页经 `offerDroppedPack` → `pickFile` 识别；验证：单测通过、快速门禁通过；未升版本、未上传。
- 安装 / 导入页：「从本机文件读取」只切到本地文件来源并显示目录与文件列表，不主动弹出文件选择器；「选择文件…」按钮移到本地文件区显式点击，目录浏览与已下载整合包列表保留；验证：单测通过；未升版本、未上传。
- 悬浮窗数字：没有进行中任务时不显示 0%；折叠状态可见的百分比与胶囊计数改为不加粗；验证：单测通过；未升版本、未上传。
- 悬浮窗计时：移到顶部简述与任务名左侧后隔两格（2ch），格式改为纯秒数如 `220s`；验证：单测通过；未升版本、未上传。
- 设置页移除「位置」区块：去掉位置卡片（profile / 整合包 / 缓存与暂存路径及卸载提示）与对应章节跳转，其它设置不动；验证：单测通过；未升版本、未上传。
- 设置页社区资源分支并入附属小插件：移除独立的「社区资源（附属功能）」设置卡片与章节跳转；把显示开关、自动更新小时、装完自动清除安装包、打开整合包下载文件夹与目录仓库说明收进「附属小插件」里的社区资源卡；「社区资源」功能页与接口保持不变；验证：单测 169/169 通过；未升版本、未上传。
- 设置页「附属小插件」清单改为折叠/展开：`SubpluginList` 走通用 `FoldBox`，默认收起，标题行显示总数与启用数，点标题或「展开」才列出每个附属件卡片，折叠时保留一行摘要；同时移除「在这里显示附属小插件清单」开关，清单常驻显示、只靠折叠收起；验证：单测 168/168 通过；未升版本、未上传。
- 安装 / 导入页「版本来源」选项按整合包类型可用性处理：
  - 由原来的下拉改为三个常驻按钮；读完包后按 `manifest.format` 与每个插件的 `embedded` 标记实时判断：完整包三种来源都可用；混合包可用「联网优先市场版 / 只用包内版本」，但有插件不带本体时「离线安装」灰显禁用；轻量包只带版本号，只能联网安装，「只用包内版本 / 离线安装」灰显禁用；
  - 不可用按钮保持显示，但灰色半透明、`disabled` 不可点击，悬停与下方提示写明不可用原因；换了包类型后若原选项不再可用，自动收回到「联网优先市场版」；
  - 验证：单测 167/167 通过；未升版本、未上传。
- 安装 / 导入页「检测这个包」选项收拢：
  - 原来 7 个开关里「联网优先市场版 / 离线安装」收进一个「版本来源」下拉（联网优先市场版 / 只用包内版本 / 离线安装），「保留本地已有 / 回填包内配置」收进一个「配置回填」下拉（不回填 / 补空缺保留本机 / 用包内覆盖），并保留后端原有选项字段与语义；
  - 「安装后整体启用」「安装后同步插件市场分组」「忽略阻断」收进默认折叠的「高级选项」，标题旁显示当前状态；阻断提示同步改为引导展开高级选项；
  - 预览里单个插件的「包内配置 / 保持本机」改为显式覆盖：未点选时跟随上方配置回填（补缺 / 覆盖），再点一次可恢复跟随；
  - 验证：单测 166/166 通过；安装页预览图 `C:/Users/ADMIN/install-light.png`、`C:/Users/ADMIN/install-dark.png`。未升版本、未上传。
- 嵌入宿主插件页 / 设置页 UI 适配：
  - 曾尝试强制嵌入页与设置页忽略本插件主题（`hostNative`），真机复核发现设置里的「界面风格 / 配色与外观」等任意外观选项点了都无效果，已撤回该覆盖；
  - 现在所有 surface 都尊重用户选择：`Page` 恢复正常传 `themeOn` / `plain`，主题变量由 `applyThemeVars` 统一注入，选「跟 DSH 原生」时仍通过 `HOST_VARS` 映射宿主变量；
  - 保留通用适配修复：`ADAPTIVE_CSS` 统一 `box-sizing:border-box`、`max-width:100%`；窄容器下工具栏环境信息换整行、按钮同排，`解除卡顿` 并入工具栏，「刷新」不再被裁掉；卡片底色仍整片同色。
  - `dev/tools/ui-preview.mjs` 修复 HTML 序列化时 `className` 被丢弃的问题，预览才真正应用自适应 CSS；已出修复后预览图 `C:/Users/ADMIN/fixed-settings-dusk-light.png`、`fixed-settings-dusk-dark.png`、`fixed-manager-forest-light.png`、`fixed-manager-720.png`。
- 验证：单测 166/166 通过；快速门禁 7 项全过。未升版本、未上传。
- 悬浮窗等待提示「已等 X 秒」改为纯数字计时，避免长文案造成宽度抖动；相关预览与测试同步通过。

## 0.3.4 后续改动（2026-12-15，统一并入 0.3.4，未再升版本）

### 进程终止与停用插件更新（并入 0.3.4）
- 进程终止 / 悬浮窗：
  - `lib/profile.mjs` `runDshPlugin` 支持 `isCancelled` / `signal` 轮询取消，Windows 用 `taskkill /T /F` 结束进程树，取消抛 `JobCancelled` 并清理 timer；
  - `lib/plugin-manager.mjs` 的更新 / 重装循环响应取消并立刻收手；
  - `index.js` 的 `/jobs/cancel` 对 running 任务立刻置 `cancelled`、`pct=100`、`note/error='已终止'` 并调用 `onCancel`；各任务收尾统一保留取消状态，不再把已取消改回完成；更新 / 重装 / 安装 / 上传 / 检查更新都接入；
  - `client.js` 终止按钮即时提示「已终止」。
- 插件更新误走重装：
  - `index.js` update-all 显式点名（`names`）时允许停用插件更新（仍排除按路径安装的），更新后保持停用；
  - `client.js` 行内「更新」改为 `startUpdateOne()` 直接调用 `/plugins/update-all`（不卸载、不改配置、不动启停状态），重装仍保留独立入口；
  - 补两条测试：取消真杀子进程并抛 `JobCancelled`；任务状态机与行内更新断言（单测 166/166）。
- 版本与文档：版本保持 **0.3.4**，相关改动统一并入 README 的 0.3.4 条目；`docs/STATUS.md` 已更新。

### 缺失前置依赖详情与一键补齐（并入 0.3.4）
- 缺失前置依赖详情与一键补齐：
  - `lib/plugin-health.mjs` 新增 `analyzePeerDependencies`：优先读取插件自身 `node_modules`、再看 profile 已装包，区分 `host-provided` / `satisfied` / `missing` / `version-mismatch` / `optional-missing`；宿主自带 `react` / `react-dom` / `@deepseek-ai/*` 等不再误报，仅版本不满足单独报 `peer-conflict`；
  - 新增 `lib/plugin-deps.mjs`：`inspectPeerNeeds` 按插件返回缺失/版本不足明细与统计，`choosePeerVersion` / `resolvePeerTargets` 合并多插件声明的版本范围并选最高稳定版，`fixPeerDependencies` 通过官方 CLI 补齐并核对结果；
  - `index.js` 新增 `POST /dsh-modpack-kit/api/plugins/dependencies`（明细）与 `POST /dsh-modpack-kit/api/plugins/fix-dependencies`（一键补齐，受 agent 守卫保护）；
  - `client.js` 红色健康警告新增「查看详情」，弹窗按插件列出缺失的前置、标出「本机未安装 / 版本不足（已安装）」，支持勾选、全选与「一键补齐已选」，补齐后自动刷新列表与明细；
  - 健康词条按依赖名拆分并保留 `dependencies` 明细，避免不同前置合并丢信息；`docs/CODE-MAP.md`、`docs/ANNOTATIONS.md` 同步更新；
  - 单一前置被多个插件要求时先合并范围再安装；补齐接口与明细接口均返回说明性的 `notes` 与状态计数。
- 版本与文档：版本保持 **0.3.4**，相关改动统一并入 README 的 0.3.4 条目；测试新增缺失前置/版本不足/宿主自带/可选/范围合并/接口与界面断言。

## 0.3.4 初版完成（2026-12-15，基于 0.3.3）
- 更新检测：
  - `lib/market-catalog.mjs`：目录同步改为 CDN + npm registry 双源合并（任一失败保留另一源）；`normalizePlugin` 兼容扁平 `plugins.json`（无 `versions` 数组时取包自身 `version`），并用 semver 比较；
  - `lib/update-check.mjs`：`enrichUpdatesFromRegistry` 在目录缺版本/缓存滞后时直接查 npm registry 纠偏，按 semver 取较高版本，失败不抹掉已有结果；
  - 停用与按路径安装的插件也能进入「可更新」并标注「不参与批量」；
  - 检查更新进度改为渐近爬升 + 整体截止时间（`lib/progress.mjs`），后台任务可取消。
  - 修复一键更新选中 npm 纠偏结果时后端报「没有可更新的插件」：`applyUpdateCheckOverlay` 统一叠加到 `GET /plugins` 与 `POST /plugins/update-all`。
- 插件管理：
  - 与宿主 `pluginManager` / `dsh.profile.bundles` 同步状态，显示来源（市场 / npm / Git / 本地）、子包归属、残留包；
  - 新增 `lib/plugin-health.mjs`：引擎版本、宿主 peer 不兼容、子包未随主包、残留 / 重复、缺失依赖等问题用红色词条「⚠ …」标注；同类问题聚合为红色建议组（`healthGroups`），列出受影响插件与统一建议。
- UI 适配（通用处理方式）：
  - 新增 `ADAPTIVE_CSS` + `AdaptiveStyle`：`.mp-root` 用 CSS container query，在 760px / 520px 容器宽度断点重排页签、面板、市场侧栏、搜索栏、插件管理行与设置网格；不再按入口写死像素；窄栏下市场侧栏变成顶部横向切换条；
  - className 已挂到 `Home`、`MarketPanel`、`PluginBrowser`、`ModpackBrowser`、`PluginManagerPanel`、`SettingsPanel`。
- 悬浮窗（进度窗）：
  - `useJobs` 内容未变不重渲染，页面回到前台立即补拉；展开列表按「进行中 → 等决定 → 失败 / 取消 → 完成」排序，暂停 / 待确认任务也会弹出并计数；清空只清收尾任务。
- 卡片底色：
  - `localThemeVars` 在设置卡片色后，页面底、渐变、卡片、边框、悬停、文字全部从卡片色派生，消除「外圈白、内部黑」不同步；未设卡片色维持原浅色渐变。
- 版本与文案：
  - `package.json` 版本 0.3.4；`README.md` 更新日志写入 0.3.4，并把 0.1.x 与 0.2.x 的零散改动各合并为一个大类；
  - `docs/CODE-MAP.md` 补上 `lib/plugin-health.mjs`、`lib/update-check.mjs` 两行；`docs/ANNOTATIONS.md` 已重新生成（36/36）。

## 验证记录（实际跑过，进程取消与依赖补齐轮）
- 单元测试：`node test/run.mjs` 166/166 通过（新增取消子进程与任务状态机断言）。
- 门禁：`dev/tools/gates.cjs --fast` 7 项全过（单测 166/166、宿主烟测 50 项、lint、市场文案、源码标注 37/37、同步、路由核对 58/58）；`sync.cjs` 已把 0.3.4 源码同步到本机 profile（需主人完全退出重开 DSH 后加载新代码）。
- 新增测试覆盖：取消会真正杀子进程并抛 `JobCancelled`；`/jobs/cancel` 对 running 立即生效；行内更新不卸载、停用插件也可单独更新。

## 历史验证记录（0.3.4 初版轮）
- 真实宿主自检（2026-12-15，DSH 0.3.0-rc.2，Window `整合包工坊插件更新与界面适配修复`）：重启后插件 0.3.3 正常加载，侧栏入口进入、设置页、插件管理页均正常打开；点「检查更新」查到 4 个可更新（`dsh-dafeiyu-life`、`dsh-mobile-plugin`、`dsh-plugin-memory` 等，均为停用/不参与批量），证明真实宿主下检测和界面可用。
- 单元 / 烟测门禁：`dev/tools/gates.cjs --fast` 7 项全过（单测 162/162、宿主烟测 50 项、lint、市场文案、源码标注 36/36、同步 57 文件、路由核对 57/57）。
- UI 出图：`Home` 在 420px 容器宽下页签与内容换行正常；`PluginManagerPanel` 420px 下红色健康词条与同类建议组显示、行内操作换行；预览图在 `C:/Users/ADMIN/preview-420.png`、`C:/Users/ADMIN/manager-420.png`。
- 尚未做：0.3.4 在 DSH 真机重启后的界面 / 接口复核（当前宿主进程仍是启动时读入的 0.3.3 代码，页面顶部提示「插件文件已更新」）。

## 下一步（待主人点名）
1. 主人完全退出并重新打开 DSH（不是只关窗口），复核 0.3.4 真机界面（宽 / 窄窗口）、插件管理红色词条、检查更新与悬浮窗。
2. 复核 0.3.4 进程终止（更新 / 重装 / 检查更新）真机交互，以及停用插件行内「更新」不再弹重装。
3. 若主人要发版：先备份（`dev/tools/backup.cjs`）→ 按主人确认的完整门禁 `dev/tools/gates.cjs` → npm / GitHub / 市场 PR（**必须先问**）。

## 已知限制 / 契约
- `engines.dsh` 单独决定兼容性；当前 `^0.3.0-rc.2`。
- 宿主路由 `auth` 默认 `required`，通过后给 handler 第三参 `peer`；`peer.principal.kind === 'owner'` 才是主人。
- HMR 下 `pluginManager.installBundle` 对已装包返回 `already-installed`，重装必须先 `removeBundle`；更新失败宿主会自动恢复旧版。
- 进程内代码是启动时读入的；改完源码先同步（gates 会跑 sync），DSH 界面出现橙色「插件文件已更新」条提示完全退出重开。
- lint 要求：`client.js` 里字面颜色必须写成 `var(--mp-*, 兜底)` 或带 `// lint-allow-color`；跨文件不得出现 ≥5 行重复块（`lib/theme.mjs` 与 `client.js` 的计算已拆成不同实现）。

## 常用命令
```bash
cd "D:/桌面/danika/dsh-dev/整合包"
# 门禁（单测 / 烟测 / lint / 文案 / 标注 / 同步 / 路由，约 1 分钟；加 --fast 跳过 e2e）
ELECTRON_RUN_AS_NODE=1 "/d/大肥鱼/DeepSeek Harness.exe" dev/tools/gates.cjs --fast
# 完整门禁（含 e2e）
ELECTRON_RUN_AS_NODE=1 "/d/大肥鱼/DeepSeek Harness.exe" dev/tools/gates.cjs
# 出预览图（改界面后核对用；Edge 无头截图需 --no-sandbox --user-data-dir）
ELECTRON_RUN_AS_NODE=1 "/d/大肥鱼/DeepSeek Harness.exe" dev/tools/ui-preview.mjs SettingsPanel mist out.html
```

## 硬规矩（主人定的）
1. 新增功能做完要补 **UI 美化适配 + 代码标注**（文件头 `@file/@role/@api/@risk/@touch`，并同步 `docs/ANNOTATIONS.md`）。
2. 没有明确要求**一律不上传**（npm / GitHub push / 市场 PR / 目录条目 / Release）。
3. 版本号不擅自升；当前固定为 **0.3.5**，之后的改动统一汇总到 0.3.5 这一条里，不再单独升版本号。
4. 不自称「测过了」——只有跑过并贴出结果才算；界面改完要出图。
