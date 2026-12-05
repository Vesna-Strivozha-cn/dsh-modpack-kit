# 当前进度（交接卡）

> 给「下一个我」看的：这个文件只记**现在**，不记历史。每完成一个里程碑就重写一次，别在对话里攒状态。
> 历史与教训在 `log`（记忆库 `D:\桌面\danika\jiyi`）、文件职责在 `docs/ANNOTATIONS.md`、代码位置在 `docs/CODE-MAP.md`。

## 一句话
插件「整合包工坊（npm 名 `dsh-modpack-kit`）」0.3.0 已发布并上架市场（PR #21243 已合并），当前在 0.3.0 内继续打磨界面与插件树，**版本号不升、不擅自上传**。

## 正在做
- 无进行中的半成品。最近三条改动都在本地 `main`：
  - `469f992` 卡片底色可单独设、原生模式补面板卡、启停走市场热切换（当场生效）
  - `01068bb` `dev/tools/gates.cjs` 一条命令跑完全部门禁
  - 自定义配色（最多存两套，`themeId: saved:1 / saved:2`）

## 下一步（待主人点名）
1. 界面细节按截图继续磨（社区 / 插件管理 / 插件树）。
2. 插件树：节点固定后「只看这条线」的归纳是否还缺过滤项。
3. 若主人要发版：先备份（`dev/tools/backup.cjs`）→ 升版本 → `gates.cjs` → GitHub + npm → 市场 PR（**必须先问**）。

## 卡点 / 已知限制
- 宿主变量名写错不会报错、只会静默透明：新增 `--dsw-alias-*` 前先 `grep -a -- "--dsw-alias-[a-zA-Z0-9-]*" /d/大肥鱼/resources/app.asar`，lint 有白名单兜底。
- 插件启停只有走 `/dsh-market/toggle` 才当场生效；市场缺席时退回写配置文件，必须重启。
- 进程内代码是启动时读入的：改完必须**完全退出 DSH 再开**，界面上的橙色「插件文件已更新」条就是这个提示。

## 常用命令
```bash
# 门禁（单测 / 烟测 / lint / 文案 / 标注 / 同步 / 路由，约 27 秒）
ELECTRON_RUN_AS_NODE=1 "/d/大肥鱼/DeepSeek Harness.exe" dev/tools/gates.cjs --fast
# 出预览图（改界面后核对用；Edge 必须旧 --headless + --virtual-time-budget）
ELECTRON_RUN_AS_NODE=1 "/d/大肥鱼/DeepSeek Harness.exe" dev/tools/ui-preview.mjs SettingsPanel mist out.html
```

## 硬规矩（主人定的）
1. 新增功能做完要补 **UI 美化适配 + 代码标注**。
2. 没有明确要求**一律不上传**（npm / GitHub / 市场 PR / 目录条目 / Release）。
3. 版本号不擅自升；当前 **0.3.0**。
4. 不自称「测过了」——只有跑过并贴出结果才算。
