# 当前进度（交接卡）

> 给「下一个我」看的：这个文件只记**现在**，不记历史。每完成一个里程碑就重写一次，别在对话里攒状态。
> 历史与教训在 `log`（记忆库 `D:/桌面/danika/jiyi`）、文件职责在 `docs/ANNOTATIONS.md`、代码位置在 `docs/CODE-MAP.md`。

## 一句话
插件「整合包工坊（npm 名 `dsh-modpack-kit`）」当前 **0.3.3**；2026-12-15 已按 DSH **0.3.0-rc.2** 完成兼容修复并提交本地 `main`（`18c010c`），门禁全绿；**版本号不擅自升、未获明确要求不上传**。等待主人重启 DSH 后做真实宿主自检。

## 最近完成（2026-12-15，提交 `18c010c`）
- `package.json` 增加 `engines.dsh: "^0.3.0-rc.2"`（保留 node）。
- 删除已废弃的 `ctx.get('connection').isTrusted/requestRejection`；所有路由改为 `ctx.webServer.register({ kind:'exact', path, auth:'required', handler })`，并在 handler 第三参 `peer` 校验 `peer.principal.kind === 'owner'`（非主人 403）。
- 删除已移除的 `settings.plugins.tab` 槽位注册；其余入口（侧栏/设置/插件页）正常。
- 更新/重装接入宿主 `pluginManager`：更新用 `updateBundle(name, to, options)`；重装先 `removeBundle(name)` 再 `installBundle(...)`；自插件 `dsh-modpack-kit` 仍走 CLI；失败回滚/诊断，成功核对磁盘版本并恢复 `cordis.patch.yml` 配置块。
- 测试：`test/run.mjs` 162/162、`test/host-smoke.mjs` 50 项、完整 `dev/tools/gates.cjs` 8 项全过（含 e2e 14 项、lint、市场文案、源码标注 34/34、sync、verify）。

## 下一步（待主人点名）
1. 主人重启后通知做真实宿主自检（DSH 0.3.0-rc.2 下加载、侧栏/设置/插件树、更新/重装路径）。
2. 若主人要发版：先备份（`dev/tools/backup.cjs`）→ 按主人定的版本号 → 跑 `gates.cjs` → npm/GitHub/市场 PR（**必须先问**）。
3. 剩余可继续打磨的界面/插件树细节，看主人指示。

## 已知限制 / 契约
- `engines.dsh` 单独决定兼容性；当前 `^0.3.0-rc.2`。
- 宿主路由 `auth` 默认 `required`，通过后给 handler 第三参 `peer`；`peer.principal.kind === 'owner'` 才是主人。旧 `connection` 认证接口在 0.3.0-rc.2 已移除。
- HMR 下 `pluginManager.installBundle` 对已装包返回 `already-installed`，重装必须先 `removeBundle`；更新失败宿主会自动恢复旧版。
- 宿主变量名写错会静默透明：新增 `--dsw-alias-*` 前先 grep 宿主安装包，lint 有白名单兜底。
- 进程内代码是启动时读入的；改完源码先 `sync.cjs`，DSH 界面出现橙色「插件文件已更新」条提示重启/重载。

## 常用命令
```bash
cd "D:/桌面/danika/dsh-dev/整合包"
# 门禁（单测 / 烟测 / lint / 文案 / 标注 / 同步 / 路由，约 27 秒；加 --fast 跳过 e2e）
ELECTRON_RUN_AS_NODE=1 "/d/大肥鱼/DeepSeek Harness.exe" dev/tools/gates.cjs --fast
# 完整门禁（含 e2e，约 190 秒）
ELECTRON_RUN_AS_NODE=1 "/d/大肥鱼/DeepSeek Harness.exe" dev/tools/gates.cjs
# 出预览图（改界面后核对用；Edge 必须旧 --headless + --virtual-time-budget）
ELECTRON_RUN_AS_NODE=1 "/d/大肥鱼/DeepSeek Harness.exe" dev/tools/ui-preview.mjs SettingsPanel mist out.html
```

## 硬规矩（主人定的）
1. 新增功能做完要补 **UI 美化适配 + 代码标注**（文件头 `@file/@role/@api/@risk/@touch`，并同步 `docs/ANNOTATIONS.md`）。
2. 没有明确要求**一律不上传**（npm / GitHub push / 市场 PR / 目录条目 / Release）。
3. 版本号不擅自升；当前 **0.3.3**。
4. 不自称「测过了」——只有跑过并贴出结果才算；界面改完要出图。
