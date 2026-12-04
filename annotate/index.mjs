/**
 * @file annotate/index.mjs
 * @role 「代码标注」附属小插件：把源码头部的标注块读成结构，检查有没有漏标
 * @sub 对外两条接口, 独立运行不需要界面, 检查结果可直接当自检用
 * @exports ANNOTATE_ID, ANNOTATE_API, annotateRoutes
 * @api /dsh-modpack-kit/api/annotate/tree（GET）, /dsh-modpack-kit/api/annotate/check（POST）
 * @uses ../lib/annotate.mjs（解析与检查都在那儿，这里只做接口壳）
 * @reads 插件根下 index.js / client.js / lib / community / annotate / plugin-tree 的源码（只读）
 * @writes 不写任何文件
 * @risk 这层只读不写，但仍会读源码：路径来自宿主传入的 root，别改成从请求里取路径
 * @touch 加一条接口 → 同步 annotate/manifest.json 的 routes 与 docs/CODE-MAP.md
 * @since 0.2.6
 */
import { collectAnnotations, checkAnnotations } from '../lib/annotate.mjs'

export const ANNOTATE_ID = 'dsh-modpack-annotate'
export const ANNOTATE_API = 1

/**
 * 附属小插件的接口表。宿主（index.js）负责鉴权、方法校验与 JSON 包装，
 * 这里只返回「路径 → 干什么」，所以换宿主、换界面、甚至纯 curl 都能用。
 */
export function annotateRoutes({ root }) {
  return [
    {
      path: '/annotate/tree',
      methods: ['GET'],
      run: async () => {
        const summary = collectAnnotations(root)
        return {
          ok: true,
          counts: summary.counts,
          missing: summary.missing,
          problems: summary.problems,
          files: summary.files.map((item) => ({
            file: item.rel,
            lines: item.lines,
            role: item.role,
            sub: item.sub,
            exports: item.exports,
            api: item.api,
            uses: item.uses,
            reads: item.reads,
            writes: item.writes,
            risk: item.risk,
            touch: item.touch,
            since: item.since,
          })),
        }
      },
    },
    {
      path: '/annotate/check',
      methods: ['POST'],
      run: async () => {
        const result = checkAnnotations(root)
        // passed 是检查结果；外层 ok 留给「接口本身有没有跑通」，两者不能混
        return { passed: result.ok, checked: result.checked, annotated: result.annotated, missing: result.missing, problems: result.problems }
      },
    },
  ]
}
