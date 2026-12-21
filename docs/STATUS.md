# 当前进度（交接卡）

> 只记现在，不记历史。历史在记忆库 `D:/桌面/danika/jiyi`，文件职责在 `docs/ANNOTATIONS.md`，代码位置在 `docs/CODE-MAP.md`。

## 一句话
插件「整合包工坊（npm 名 `dsh-modpack-kit`）」当前 **0.4.0**；2026-12-18 在 DSH **0.3.0-rc.4** 上完成真实宿主自检与端到端自检修复。**2026-12-21 已上传**：GitHub `main` 提交 `4e80aac`、npm 发布 `dsh-modpack-kit@0.4.0`；按主人要求不加市场截图，市场 PR 未做。

## 本轮已完成（0.4.0）
- 版本号 0.3.6 → **0.4.0**：`package.json` 与 `README.md` 同步；README 前半部分按当前整体功能重写（核心能力、安装、打包 / 安装、插件管理、社区资源、附属小插件、兼容表、安全、FAQ、开发）；更新日志新增 0.4.0 条目，并把 0.3.0–0.3.6 全部改动合并为一条 **0.3.x** 大类（保留 0.2.x / 0.1.x）。
- 设置页：移除顶部说明文字，章节快速跳转移入「设置」卡片内部；附属小插件与社区资源设置重整，删掉多余的刷新小时 / 下载文件夹 / `showSubplugins` / `modpackRefreshHours`；附属小插件开关改为服务端回包 + 本地乐观更新，修复设置页与插件管理状态不同步。
- 插件管理：启停以宿主 `listBundles` 为准，启停统一走后端并先同步宿主；宿主加载错误进入健康检查并用红色词条展示；`dsh-ops` 等启用但引擎不符会显示「启用 + 问题」；缺失前置依赖支持查看详情与一键补齐。
- 插件管理：每行「目录」改为「删除」（卸载并清理配置补丁 / profile 依赖与包列表 / 市场状态，保护整合包工坊自身与子包，有 agent 运行先确认）；插件管理页签行最右新增「查看插件目录」统一打开 `profile/node_modules`。
- 插件管理：新增与插件市场同源的分组管理（新建 / 重命名 / 删除 / 增删成员 / 整组启停），写操作优先走 `/dsh-market/groups` 并直接读 `.dsh-market/state.json`，两边改动同步；同步移植到独立插件「插件管理」。
- 任务：全部任务支持并发，仅下载 / 安装类单独串行限制；禁用启用、检查更新、上传等立即执行；取消任务立即生效并结束子进程。
- 悬浮窗 / 更新提醒 / 安装导入 / 解除卡顿 / 通用容器查询 UI 适配均已完成（详见 README 0.3.6 条目）。
- 自检修复：`lib/semver.mjs` 预发布范围上界改为 `<下个版本-0` 并按数字段比较预发布，修复 `^0.2.x` 误接受 `0.3.0-rc.*`；`dev/tools/e2e-suite.mjs` 自动跳过当前 DSH 不兼容插件；`lib/install.mjs` 与 `assets/install-stub.mjs` 在 DSH 0.3.0-rc.4 兼容校验拦下时原样展示官方 `allow-version ... --accept-risk` 命令（不自动接受风险）。
- 文档：README 补充自检与兼容说明、风险命令常见问题；`docs/STATUS.md` 重写为本页。

## 验证记录（实际跑过）
- 真实宿主：DSH 0.3.0-rc.4 下 profile 已同步 0.3.6 并重载；插件页 / 插件管理正常显示（启用数、禁用数、版本 0.3.6、宿主启停状态），「解除卡顿」按钮触发 `dsh-unlag` 重载并在日志留下记录后页面恢复正常。
- 单元测试：`node test/run.mjs` **177/177 通过**（含分组管理与删除 / 统一目录入口断言）；独立插件 `node --test test/backend.test.mjs` **15/15 通过**（含分组管理路由测试）。
- 端到端：`node dev/tools/e2e-suite.mjs` **14 项全部通过**（自动跳过 `dsh-plugin-memory@0.22.0`，随机种子 87087，desktop profile byte-identical）。
- 门禁：`dev/tools/gates.cjs --fast` 在 0.4.0 README / package / STATUS 更新后复跑 **7 项全过**（单测 177/177、宿主烟测 50 项、lint、市场文案、源码标注、sync、路由核对）。

## 下一步（待主人点名）
1. 0.4.0 已发布；后续任何上传 / 发版 / 市场 PR 都必须先得到主人明确要求。
2. 下次发版：先备份（`dev/tools/backup.cjs`）→ 完整门禁 `dev/tools/gates.cjs` → GitHub / npm；npm 发布需主人在安全密钥页完成 2FA 验证。

## 已知限制 / 契约
- `engines.dsh` 为 `^0.3.0-rc.2`；DSH 0.3.0-rc.4 起安装前会主动拦截不兼容插件，需要用户按提示 `allow-version ... --accept-risk`。
- `lib/semver.mjs` 与 DSH 一样：显式 `<0.3.0` 不接受 `0.3.0-rc.*`，`^0.2.x` 上界为 `<0.3.0-0`。
- 宿主路由默认 `auth: required`，`peer.principal.kind === 'owner'` 才是主人。
- 进程内代码是启动时读入的；改源码后运行 `node dev/tools/sync.cjs`，再在 DSH 里点「解除卡顿」或完全退出重开。
- lint：`client.js` 字面颜色必须 `var(--mp-*, 兜底)` 或带 `// lint-allow-color`；跨文件不得出现 ≥5 行重复块。

## 常用命令
```bash
cd "D:/桌面/danika/dsh-dev/整合包"
ELECTRON_RUN_AS_NODE=1 "/d/大肥鱼/DeepSeek Harness.exe" dev/tools/gates.cjs --fast
ELECTRON_RUN_AS_NODE=1 "/d/大肥鱼/DeepSeek Harness.exe" dev/tools/gates.cjs
node test/run.mjs
node dev/tools/e2e-suite.mjs
node dev/tools/sync.cjs
node dev/tools/verify.cjs
```

## 硬规矩
1. 新增功能做完要补 UI 美化适配 + 代码标注（文件头 `@file/@role/@api/@risk/@touch`，同步 `docs/ANNOTATIONS.md`）。
2. 没有明确要求一律不上传（npm / GitHub push / 市场 PR / 目录条目 / Release）。
3. 版本号不擅自升；当前为 **0.4.0**，本轮后续改动统一汇总到 0.4.0 条目。
4. 不自称「测过了」——只有跑过并贴出结果才算；界面改完要出图。
5. README 更新日志每个版本的字数尽量不超过 0.3.4 条目（当前上限约 674 字），新改动汇总进对应版本条目，不越写越长。
