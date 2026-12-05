const fs = require('fs')
const p = 'D:/桌面/danika/dsh-dev/整合包/test/run.mjs'
let s = fs.readFileSync(p, 'utf8')
const from = `  assert(yml.includes('npmjs.com/package/dsh-modpack-kit'), '市场条目介绍里带 npm 链接')`
if (!s.includes(from)) throw new Error('锚点缺失')
s = s.replace(from, `  assert(yml.includes('npmjs.com/package/dsh-modpack-hub'), '市场条目介绍里带 npm 链接')
  assert(yml.includes('整合包工坊'), '市场介绍里要有中文名「整合包工坊」')
  assert(yml.includes('name: Vesna-Strivozha-cn/dsh-modpack-hub'), '市场条目的包名跟着改名')`)
fs.writeFileSync(p, s)
console.log('ok')
