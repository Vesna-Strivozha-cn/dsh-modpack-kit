/**
 * 社区资源：作为「整合包」这个大插件的附属小插件运行。
 *
 * 为什么要单独一层：
 *  - 它的体量（目录缓存、上传、封面临时数据、预览字节）跟打包/安装那一半互不相干，
 *    关掉它不该影响主流程，主流程的改动也不该动它；
 *  - 但它又要跟主体「兼容融洽」：同一个 token 体系（宿主鉴权）、同一套插件来源、
 *    同样的五处口径（latest 版本、分组重名、上传、封面、预览）。
 *
 * 契约（apiVersion 1）：
 *  - 宿主在 `status.community` 里公开 { id, mode, apiVersion, version, enabled }；
 *  - 路由全部挂在 `/dsh-modpack-kit/api/{market,upload}/*` 下，关闭时统一回 404
 *    「社区资源已关闭」，而不是 405/500，界面据此提示去设置里打开；
 *  - 想用外部实现替换时，把包名 `dsh-modpack-community` 装进 profile，并在包根放
 *    `community.json`：{ "id": "dsh-modpack-community", "apiVersion": 1, "version": "x.y.z" }。
 *    宿主只认 apiVersion <= 自身支持的版本；更高的版本会留在 builtin 并在日志里说明。
 */
export const COMMUNITY_ID = 'dsh-modpack-community'
export const COMMUNITY_API = 1
