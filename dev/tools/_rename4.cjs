const fs = require('fs')
const ROOT = 'D:/桌面/danika/dsh-dev/整合包'
let g = fs.readFileSync(ROOT + '/lib/plugin-graph.mjs', 'utf8')
// 只用在这两处兜底名字上换新名；路由前缀（/dsh-modpack-kit/api）保持不动
g = g.split("pkg.name || 'dsh-modpack-kit'").join("pkg.name || 'dsh-modpack-hub'")
fs.writeFileSync(ROOT + '/lib/plugin-graph.mjs', g)
console.log('ok plugin-graph')
let r = fs.readFileSync(ROOT + '/README.md', 'utf8')
const anchor = '> npm：https://www.npmjs.com/package/dsh-modpack-hub'
if (!r.includes('改过名')) {
  if (!r.includes(anchor)) throw new Error('npm 行没找到')
  r = r.replace(anchor, anchor + `

> 改过名：以前叫 \`dsh-modpack-kit\`，现在叫 \`dsh-modpack-hub\`（中文名「整合包工坊」）。接口前缀与本地状态目录仍是 \`dsh-modpack-kit\`，这是固定的内部命名，不用管它。已装旧包的，卸掉旧的再装新的即可，配置与下载都在原来的目录里。`)
  fs.writeFileSync(ROOT + '/README.md', r)
  console.log('ok README')
} else console.log('skip README')
