const fs = require('fs')
const p = 'D:/桌面/danika/dsh-dev/整合包/README.md'
let s = fs.readFileSync(p, 'utf8')
const anchor = '* `dev/tools/sync.cjs` 同步到 profile 副本，`dev/tools/verify.cjs` 逐字节核对'
if (!s.includes(anchor)) throw new Error('锚点缺失')
s = s.replace(anchor, anchor + '\n* `dev/tools/gates.cjs` 一条命令跑完全部门禁（单测 / 烟测 / lint / 文案 / 标注 / 同步 / 路由；`--fast` 跳过端到端）')
fs.writeFileSync(p, s)
console.log('ok')
