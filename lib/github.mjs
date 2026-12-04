/**
 * @file lib/github.mjs
 * @role GitHub 写接口：一键上传整合包（先 fork、建 Release、传资产、改词条、开 PR）
 * @sub 社区资源上传、GitHub
 * @exports gh / whoAmI / ensureFork / openPackPullRequest / entryFileName / packFileName / ensureRelease / uploadReleaseAsset
 * @reads 用户显式给的 token（只存内存）、目录仓库的文件列表
 * @risk token 只在内存里，任务结束必须清；本机直连 github.com 常被重置，写入一律走 POST 数据接口而不是 git push
 * @touch 改上传流程要同步 index.js 的 /upload/* 路由与 client.js 的上传面板；token 生命周期改动要复查 /upload/status
 * @since 0.2.6
 */

import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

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
  let branchReady = false
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const ref = await gh(token, 'GET', repoPath + '/git/ref/heads/main')
      const sha = ref.object.sha
      await gh(token, 'POST', repoPath + '/git/refs', { ref: 'refs/heads/' + branchName, sha })
      if (onStep) onStep('从 main 开了分支 ' + branchName)
      branchReady = true
      break
    } catch (error) {
      if (error.status === 422) {
        branchName = branchName + '-' + Date.now().toString(36).slice(-4)
        continue
      }
      throw error
    }
  }
  if (!branchReady) throw new Error('分支建不出来（连续 5 次撞名）：隔一分钟再传，或去 fork 里删几个旧分支')

  // GitHub 的 contents API 对「已存在的文件」要求带 sha；我们是在新分支上写新文件，
  // 撞名的唯一可能是 main 上已经有同名条目/包——提前查一次，给一句能照做的话。
  const ensureFresh = async (filePath, what) => {
    const encoded = String(filePath).split('/').map((part) => encodeURIComponent(part)).join('/')
    try {
      await gh(token, 'GET', repoPath + '/contents/' + encoded + '?ref=' + encodeURIComponent(branchName))
      throw new Error('目录里已经有' + what + '（' + filePath + '）：换一个包名（id 由文件名生成），或先去 ' + catalog + ' 删掉旧的那份再传')
    } catch (error) {
      if (error && error.status === 404) return
      throw error
    }
  }

  // 包放 Release 时 packPath 是空串：PR 里只带条目，包已经传进使用者自己的 Release
  if (packPath) {
    await ensureFresh(packPath, '这个包文件')

    if (onStep) onStep('正在放包文件（' + Math.round(packBase64.length * 0.75 / 1024) + ' KB）…')
    await gh(token, 'PUT', repoPath + '/contents/' + packPath, {
      message: 'catalog: add ' + packPath.split('/').pop(),
      content: packBase64,
      branch: branchName,
    })
  }

  // 封面：可选的第三份文件，放在 covers/ 下，条目里用 cover 指过来
  if (options.coverPath && options.coverBase64) {
    await ensureFresh(options.coverPath, '这张封面')
    if (onStep) onStep('正在放封面图（' + Math.round(options.coverBase64.length * 0.75 / 1024) + ' KB）…')
    await gh(token, 'PUT', repoPath + '/contents/' + options.coverPath, {
      message: 'catalog: add cover for ' + (options.packId || 'pack'),
      content: options.coverBase64,
      branch: branchName,
    })
  }

  if (onStep) onStep('正在写条目…')
  await ensureFresh(entryPath, '这个条目')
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

// 只给文件名：目录仓库里放在 packs/ 下，Release 里就是资产名。
// 不要在这里带 'packs/' —— 条目里的 file 字段只认裸文件名。
export function packFileName(id, strategy) {
  return id + '-' + strategy + '.dshpack'
}

/** 发一个二进制请求（Release 资产上传走 uploads.github.com，不能套 JSON 那套）。 */
function runRaw(args) {
  return new Promise((resolve, reject) => {
    const child = execFile('curl', args, { maxBuffer: 8 * 1024 * 1024, encoding: 'buffer' }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error('curl 失败：' + String(error.message || error) + ' ' + String((stderr || '').toString('utf8')).slice(0, 300)))
        return
      }
      resolve(stdout)
    })
    if (child.stdin) child.stdin.end()
  })
}

function parseStatus(out) {
  const text = out.toString('utf8')
  const index = text.lastIndexOf('\n')
  const body = index >= 0 ? text.slice(0, index) : ''
  const status = Number(index >= 0 ? text.slice(index + 1).trim() : '0')
  let data = null
  try { data = body ? JSON.parse(body) : null } catch { data = null }
  return { status, data, body }
}

/** 确保某个仓库里有一个叫 tag 的 Release（没有就建），返回 id。 */
export async function ensureRelease(token, repo, tag, name, onStep) {
  try {
    const found = await gh(token, 'GET', '/repos/' + repo + '/releases/tags/' + encodeURIComponent(tag))
    if (found && found.id) {
      if (onStep) onStep('已经有 Release ' + tag + '：' + (found.html_url || ''))
      return { id: found.id, tag, created: false, url: found.html_url || '' }
    }
  } catch (error) {
    if (error.status !== 404) throw error
  }
  const created = await gh(token, 'POST', '/repos/' + repo + '/releases', {
    tag_name: tag,
    name: name || tag,
    body: '由 dsh-modpack-kit 上传的整合包；这个 Release 的资产下载数就是「真实下载量」。',
    draft: false,
    prerelease: false,
  })
  if (onStep) onStep('建了 Release ' + tag + '：' + (created.html_url || ''))
  return { id: created.id, tag, created: true, url: created.html_url || '' }
}

/** 把包作为资产传进 Release（重名会先删旧的，免得一个 Release 里堆一串同名）。 */
export async function uploadReleaseAsset(token, repo, releaseId, name, buffer, onStep) {
  const uploadUrl = 'https://uploads.github.com/repos/' + repo + '/releases/' + releaseId + '/assets?name=' + encodeURIComponent(name)
  const post = async () => {
    const file = path.join(os.tmpdir(), 'dshpack-asset-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8) + '.bin')
    fs.writeFileSync(file, buffer)
    try {
      const out = await runRaw([
        '-sS', '--ssl-no-revoke', '-X', 'POST',
        '-H', 'accept: application/vnd.github+json',
        '-H', 'authorization: Bearer ' + token,
        '-H', 'user-agent: ' + USER_AGENT,
        '-H', 'x-github-api-version: 2022-11-28',
        '-H', 'content-type: application/octet-stream',
        '--data-binary', '@' + file,
        '-w', '\n%{http_code}',
        uploadUrl,
      ])
      return parseStatus(out)
    } finally {
      try { fs.rmSync(file, { force: true }) } catch {}
    }
  }
  let result = await post()
  if (result.status === 422) {
    // 同名资产已存在：删掉再传（GitHub 不允许覆盖资产）
    try {
      const rel = await gh(token, 'GET', '/repos/' + repo + '/releases/' + releaseId)
      const existing = (Array.isArray(rel.assets) ? rel.assets : []).find((asset) => asset.name === name)
      if (existing) {
        await gh(token, 'DELETE', '/repos/' + repo + '/releases/assets/' + existing.id)
        if (onStep) onStep('删掉同名旧资产，重新上传')
      }
    } catch {}
    result = await post()
  }
  if (result.status < 200 || result.status >= 300) {
    const message = (result.data && (result.data.message || result.data.error)) || result.body.slice(0, 300) || 'HTTP ' + result.status
    const error = new Error('上传 Release 资产失败（' + result.status + '）：' + message)
    error.status = result.status
    throw error
  }
  if (onStep) onStep('资产传好了：' + name + '（' + Math.round(buffer.length / 1024) + ' KB）')
  return {
    id: result.data && result.data.id,
    name,
    size: result.data && result.data.size,
    url: (result.data && result.data.browser_download_url) || '',
  }
}
