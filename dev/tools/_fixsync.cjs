const fs = require('fs')
const ROOT = 'D:/桌面/danika/dsh-dev/整合包'
const p = ROOT + '/dev/tools/sync.cjs'
let s = fs.readFileSync(p, 'utf8')
const from = `const DEST = path.join(PROFILE, 'node_modules', pkg.name)`
if (!s.includes(from)) throw new Error('锚点缺失')
s = s.replace(from, `// 改名过渡：profile 里可能还挂着旧包名（dsh-modpack-kit）。找不到新名字的副本就退回旧名字，
// 这样本地验证还能继续；等主人按新名字重装之后自动就走新目录。
const LEGACY_NAME = 'dsh-modpack-kit'
const DEST = fs.existsSync(path.join(PROFILE, 'node_modules', pkg.name))
  ? path.join(PROFILE, 'node_modules', pkg.name)
  : path.join(PROFILE, 'node_modules', LEGACY_NAME)`)
fs.writeFileSync(p, s)
console.log('ok')
