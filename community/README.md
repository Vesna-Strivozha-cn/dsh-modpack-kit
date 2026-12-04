# 社区资源：附属小插件

这一层是「整合包」大插件的附属件，跟壁纸引擎那种「主插件 + 内部组件」的分法一样：

- **互不影响**：目录缓存、上传任务、封面、预览字节都在自己这一层，关掉只是不显示那一栏、接口统一回 404，打包/安装/进度窗照常。
- **兼容融洽**：鉴权、插件来源（`名字@版本`）、五处口径（latest 版本、分组重名、上传六步、封面限制、本地预览）都跟主体一致。

## 契约（apiVersion 1）

宿主在 `GET /dsh-modpack-kit/api/status` 的 `community` 字段里公开：

```json
{ "id": "dsh-modpack-community", "mode": "builtin", "apiVersion": 1, "version": "0.2.5", "enabled": true }
```

- `mode: "builtin"`：用插件内置的实现（当前情况）。
- `mode: "external"`：profile 里装了一个声明兼容的外部实现，宿主优先用它。
- 接口一律挂在 `/dsh-modpack-kit/api/{market,upload}/*`；关闭（设置里关「显示『社区资源』这一栏」）时统一回
  `404 { ok: false, error: "社区资源已关闭（小插件没启用）：在设置里打开「显示『社区资源』这一栏」" }`。

## 想接自己的实现

在 profile 的 `node_modules` 里放一个包名 `dsh-modpack-community` 的包，根目录写 `community.json`：

```json
{ "id": "dsh-modpack-community", "apiVersion": 1, "version": "0.3.0" }
```

宿主只认 `apiVersion <= 1`；更高版本会继续用内置实现，并在日志里写一行说明（不会崩）。

## 改这里的规矩

- 只改 `community/` 与 `client.js` 里带 `[小插件]` 标记的那几段，别把打包/安装的逻辑挪进来。
- 改完跑 `dev/tools/sync.cjs`、`dev/tools/verify.cjs`（路由数、文件数都要对得上），再跑 `dev/tools/map.mjs` 刷新代码地图。
