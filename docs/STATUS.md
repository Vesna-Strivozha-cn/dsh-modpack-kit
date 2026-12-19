# 当前进度（交接卡）

> 只记现在，不记历史。历史在记忆库 `D:/桌面/danika/jiyi`，文件职责在 `docs/ANNOTATIONS.md`，代码位置在 `docs/CODE-MAP.md`。

## 一句话
插件「整合包工坊（npm 名 `dsh-modpack-kit`）」当前 **0.3.6**；2026-12-18 在 DSH **0.3.0-rc.4** 上完成真实宿主自检与端到端自检修复。工作树有未提交改动，**未上传、未 push、未发 npm / GitHub / 市场**。

## 本轮已完成（0.3.6）
- 版本号 0.3.5 → **0.3.6**：`package.json`、`README.md` 更新日志与 `README` 常见问题已同步；`package.json` keywords 补充插件管理器中英文搜索词。
- 设置页：移除顶部说明文字，章节快速跳转移入「设置」卡片内部；附属小插件与社区资源设置重整，删掉多余的刷新小时 / 下载文件夹 / `showSubplugins` / `modpackRefreshHours`；附属小插件开关改为服务端回包 + 本地乐观更新，修复设置页与插件管理状态不同步。
- 插件管理：启停以宿主 `listBundles` 为准，启停统一走后端并先同步宿主；宿主加载错误进入健康检查并用红色词条展示；`dsh-ops` 等启用但引擎不符会显示「启用 + 问题」；缺失前置依赖支持查看详情与一键补齐。
- 插件管理：每行「目录」改为「删除」（卸载并清理配置补丁 / profile 依赖与包列表 / 市场状态，保护整合包工坊自身与子包，有 agent 运行先确认）；插件管理页签行最右新增「查看插件目录」统一打开 `profile/node_modules`。
- 任务：全部任务支持并发，仅下载 / 安装类单独串行限制；禁用启用、检查更新、上传等立即执行；取消任务立即生效并结束子进程。
- 悬浮窗 / 更新提醒 / 安装导入 / 解除卡顿 / 通用容器查询 UI 适配均已完成（详见 README 0.3.6 条目）。
- 自检修复：`lib/semver.mjs` 预发布范围上界改为 `<下个版本-0` 并按数字段比较预发布，修复 `^0.2.x` 误接受 `0.3.0-rc.*`；`dev/tools/e2e-suite.mjs` 自动跳过当前 DSH 不兼容插件；`lib/install.mjs` 与 `assets/install-stub.mjs` 在 DSH 0.3.0-rc.4 兼容校验拦下时原样展示官方 `allow-version ... --accept-risk` 命令（不自动接受风险）。
- 文档：README 补充自检与兼容说明、风险命令常见问题；`docs/STATUS.md` 重写为本页。

## 验证记录（实际跑过）
- 真实宿主：DSH 0.3.0-rc.4 下 profile 已同步 0.3.6 并重载；插件页 / 插件管理正常显示（启用数、禁用数、版本 0.3.6、宿主启停状态），「解除卡顿」按钮触发 `dsh-unlag` 重载并在日志留下记录后页面恢复正常。
- 单元测试：`node test/run.mjs` **175/175 通过**（含删除插件、统一目录入口断言）。
- 端到端：`node dev/tools/e2e-suite.mjs` **14 项全部通过**（自动跳过 `dsh-plugin-memory@0.22.0`，随机种子 87087，desktop profile byte-identical）。
- 门禁：首次 `gates.cjs` 因 DSH 0.3.0-rc.4 兼容校验拒绝不兼容插件而失败，修复 semver 与过滤后已复跑；修改 README/package/STATUS 后需再跑一次 `dev/tools/gates.cjs --fast`（含 sync）确认。

## 下一步（待主人点名）
1. 主人审阅 README 与本轮改动；按需决定是否提交 / 上传 / 发版（**必须先问**）。
2. 如需发版：先备份（`dev/tools/backup.cjs`）→ 完整门禁 `dev/tools/gates.cjs` → npm / GitHub / 市场 PR。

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
3. 版本号不擅自升；当前为 **0.3.6**，本轮后续改动统一汇总到 0.3.6 条目。
4. 不自称「测过了」——只有跑过并贴出结果才算；界面改完要出图。
5. README 更新日志每个版本的字数尽量不超过 0.3.4 条目（当前上限约 674 字），新改动汇总进对应版本条目，不越写越长。
