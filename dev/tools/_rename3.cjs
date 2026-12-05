const fs = require('fs')
const ROOT = 'D:/桌面/danika/dsh-dev/整合包'
function edit(rel, pairs) {
  const p = ROOT + '/' + rel
  let s = fs.readFileSync(p, 'utf8')
  for (const [a, b] of pairs) {
    if (!s.includes(a)) throw new Error(rel + ' 锚点缺失: ' + a.slice(0, 50))
    s = s.split(a).join(b)
  }
  fs.writeFileSync(p, s)
  console.log('ok', rel)
}
edit('assets/install-stub.mjs', [['由 dsh-modpack-kit 打包时写入包内', '由 dsh-modpack-hub（整合包工坊）打包时写入包内']])
edit('lib/plugin-graph.mjs', [
  ["String(pkg.name || 'dsh-modpack-kit')", "String(pkg.name || 'dsh-modpack-hub')"],
  ["name: String(pkg.name || 'dsh-modpack-kit'),", "name: String(pkg.name || 'dsh-modpack-hub'),"],
])
// README 顶部加一段改名说明（面向已装用户）
let r = fs.readFileSync(ROOT + '/README.md', 'utf8')
const anchor = '> npm：https://www.npmjs.com/package/dsh-modpack-hub'
if (!r.includes(anchor)) throw new Error('README npm 行没找到')
r = r.replace(anchor, anchor + `

> 改过名：以前叫 \`dsh-modpack-kit\`，现在叫 \`dsh-modpack-hub\`（中文名「整合包工坊」）。接口前缀与本地状态目录仍是 \`dsh-modpack-kit\`，这是固定的内部命名，不用管它。已装旧包的，卸掉旧的再装新的即可，配置与下载都在原来的目录里。`)
fs.writeFileSync(ROOT + '/README.md', r)
console.log('ok README 改名说明')
