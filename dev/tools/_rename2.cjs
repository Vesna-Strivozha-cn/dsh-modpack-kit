const fs = require('fs')
const ROOT = 'D:/桌面/danika/dsh-dev/整合包'
function edit(rel, pairs) {
  const p = ROOT + '/' + rel
  let s = fs.readFileSync(p, 'utf8')
  for (const [a, b] of pairs) {
    if (!s.includes(a)) throw new Error(rel + ' 锚点缺失: ' + a.slice(0, 40))
    s = s.split(a).join(b)
  }
  fs.writeFileSync(p, s)
  console.log('ok', rel)
}
edit('README.md', [['# 整合包（dsh-modpack-hub）', '# 整合包工坊（dsh-modpack-hub）']])
edit('docs/DETAIL.md', [['# 整合包（dsh-modpack-hub）', '# 整合包工坊（dsh-modpack-hub）']])
// 市场介绍：中文名放最前面，英文也一样；接口前缀 / 状态目录不动
const mk = fs.readFileSync(ROOT + '/docs/MARKET.txt', 'utf8')
const zhLine = mk.split('\n').find((l) => l.startsWith('（你说这几个插件整一块'))
if (!zhLine) throw new Error('MARKET zh 行没找到')
const zhNew = '整合包工坊（dsh-modpack-hub）：' + zhLine
console.log('zh 长度', zhNew.length)
let out = mk.split(zhLine).join(zhNew)
fs.writeFileSync(ROOT + '/docs/MARKET.txt', out)
