const fs = require('fs')
const p = 'D:/桌面/danika/dsh-dev/整合包/dev/tools/verify.cjs'
let s = fs.readFileSync(p, 'utf8')
const from = `const DEST = path.join(PROFILE, 'node_modules', pkg.name)`
if (!s.includes(from)) throw new Error('锚点缺失')
s = s.replace(from, `// 与 sync.cjs 同一条过渡逻辑：profile 里还挂着旧包名时也照样校验
const LEGACY_NAME = 'dsh-modpack-kit'
const DEST = fs.existsSync(path.join(PROFILE, 'node_modules', pkg.name))
  ? path.join(PROFILE, 'node_modules', pkg.name)
  : path.join(PROFILE, 'node_modules', LEGACY_NAME)`)
fs.writeFileSync(p, s)
console.log('ok')
