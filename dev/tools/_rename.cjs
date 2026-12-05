const fs = require('fs')
const ROOT = 'D:/桌面/danika/dsh-dev/整合包'
const OLD = 'dsh-modpack-kit'
const NEW = 'dsh-modpack-hub'
const files = ['package.json', 'README.md', 'docs/DETAIL.md', 'docs/MARKET.txt', 'dev/marketplace-awesome-dsh-plugin.yml', 'lib/manifest.mjs', 'lib/github.mjs']
for (const rel of files) {
  const p = ROOT + '/' + rel
  let s = fs.readFileSync(p, 'utf8')
  const before = s
  // 文档/文案/仓库地址里的产品名统一换新；接口前缀（/dsh-modpack-kit/api）与状态目录保持不动
  s = s.split('/dsh-modpack-kit/api').join('@@PREFIX@@')
  s = s.split('/dsh-modpack-kit').join('/' + NEW)
  s = s.split('dsh-modpack-kit').join(NEW)
  s = s.split('@@PREFIX@@').join('/dsh-modpack-kit/api')
  if (s !== before) { fs.writeFileSync(p, s); console.log('renamed', rel) } else console.log('skip', rel)
}
