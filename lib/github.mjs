import { execFile } from 'node:child_process'

/**
 * 只做 GitHub API 的那点事：用 curl 发请求（本机 Node 的 fetch 走代理会证书失败，
 * curl 带 --ssl-no-revoke 是唯一稳的路子）。所有函数都返回解析后的 JSON。
 */

const API = 'https://api.github.com'
const USER_AGENT = 'dsh-modpack-kit'

function run(args, input) {
  return new Promise((resolve, reject) => {
    const child = execFile('curl', args, { maxBuffer: 64 * 1024 * 1024, encoding: 'buffer' }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error('curl 失败：' + String(error.message || error) + ' ' + String((stderr || '').toString('utf8')).slice(0, 300)))
        return
      }
      resolve(stdout)
    })
    if (input !== undefined && child.stdin) {
      child.stdin.end(input)
    }
  })
}

/** 调一次 API。method 大写，body 是对象或 undefined。 */
export async function gh(token, method, path, body) {
  if (!token) throw new Error('还没有 GitHub 凭据：先在社区资源的上传页里填一次 token')
  const args = [
    '-sS',
    '--ssl-no-revoke',
    '-X', method,
    '-H', 'accept: application/vnd.github+json',
    '-H', 'authorization: Bearer ' + token,
    '-H', 'user-agent: ' + USER_AGENT,
    '-H', 'x-github-api-version: 2022-11-28',
    '-w', '\n%{http_code}',
    API + path,
  ]
  let input
  if (body !== undefined) {
    args.push('-H', 'content-type: application/json', '--data-binary', '@-')
    input = JSON.stringify(body)
  }
  const out = (await run(args, input)).toString('utf8')
  const index = out.lastIndexOf('\n')
  const text = index >= 0 ? out.slice(0, index) : ''
  const status = Number(index >= 0 ? out.slice(index + 1).trim() : '0')
  let data = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = null
  }
  if (status < 200 || status >= 300) {
    const message = (data && (data.message || data.error)) || text.slice(0, 300) || 'HTTP ' + status
    const error = new Error('GitHub 接口返回 ' + status + '：' + message)
    error.status = status
    error.data = data
    throw error
  }
  return data
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** 拿到当前 token 是谁。 */
export async function whoAmI(token) {
  const user = await gh(token, 'GET', '/user')
  return { login: user.login, name: user.name || '' }
}

/** 确保 fork 存在（已存在就直接用），返回 fork 的 owner/name。 */
export async function ensureFork(token, catalog, login, onStep) {
  const [owner, name] = String(catalog).split('/')
  const forkPath = '/repos/' + login + '/' + name
  try {
    const repo = await gh(token, 'GET', forkPath)
    if (onStep) onStep('已经有 fork：' + login + '/' + name)
    return { owner: login, name, exists: true, parent: repo.parent ? repo.parent.full_name : catalog }
  } catch (error) {
    if (error.status !== 404) throw error
  }
  if (onStep) onStep('正在 fork 目录仓库…')
  await gh(token, 'POST', '/repos/' + owner + '/' + name + '/forks', {})
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await sleep(1500)
    try {
      const repo = await gh(token, 'GET', forkPath)
      if (onStep) onStep('fork 好了：' + login + '/' + name)
      return { owner: login, name, exists: false, parent: repo.parent ? repo.parent.full_name : catalog }
    } catch (error) {
      if (error.status !== 404) throw error
    }
  }
  throw new Error('fork 建好后十分钟内还没出现，去 GitHub 网页上看一眼再重试')
}

/** 在一棵新分支上放两个新文件（包 + 条目），然后开 PR。 */
export async function openPackPullRequest(options) {
  const { token, catalog, login, branch, packPath, packBase64, entryPath, entryText, title, body, onStep } = options
  const [upstreamOwner, upstreamName] = String(catalog).split('/')
  const fork = await ensureFork(token, catalog, login, onStep)
  const repoPath = '/repos/' + fork.owner + '/' + fork.name

  // 分支：已存在就换一个后缀，避免顶掉上一轮
  let branchName = branch
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const ref = await gh(token, 'GET', repoPath + '/git/ref/heads/main')
      const sha = ref.object.sha
      await gh(token, 'POST', repoPath + '/git/refs', { ref: 'refs/heads/' + branchName, sha })
      if (onStep) onStep('从 main 开了分支 ' + branchName)
      break
    } catch (error) {
      if (error.status === 422) {
        branchName = branchName + '-' + Date.now().toString(36).slice(-4)
        continue
      }
      throw error
    }
  }

  if (onStep) onStep('正在放包文件（' + Math.round(packBase64.length * 0.75 / 1024) + ' KB）…')
  await gh(token, 'PUT', repoPath + '/contents/' + packPath, {
    message: 'catalog: add ' + packPath.split('/').pop(),
    content: packBase64,
    branch: branchName,
  })

  if (onStep) onStep('正在写条目…')
  await gh(token, 'PUT', repoPath + '/contents/' + entryPath, {
    message: 'catalog: add entry ' + entryPath.split('/').pop(),
    content: Buffer.from(entryText, 'utf8').toString('base64'),
    branch: branchName,
  })

  if (onStep) onStep('正在开 PR…')
  const pr = await gh(token, 'POST', '/repos/' + upstreamOwner + '/' + upstreamName + '/pulls', {
    title,
    head: fork.owner + ':' + branchName,
    base: 'main',
    body,
  })
  return { url: pr.html_url, number: pr.number, branch: branchName, fork: fork.owner + '/' + fork.name }
}

export function entryFileName(id) {
  return 'data/packs/' + id + '.json'
}

export function packFileName(id, strategy) {
  return 'packs/' + id + '-' + strategy + '.dshpack'
}
