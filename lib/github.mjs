/**
 * @file lib/github.mjs
 * @role GitHub 写接口：一键上传整合包（先 fork、建 Release、传资产、改词条、开 PR）；失败分类、重试与限流处理都在这里
 * @sub 社区资源上传、GitHub
 * @exports gh / ghFull / whoAmI / checkToken / defaultBranch / ensureFork / openPackPullRequest / entryFileName / packFileName / ensureRelease / uploadReleaseAsset / withRetry / isRetryableStatus / retryDelayMs / parseHeaders / describeFailure
 * @reads 用户显式给的 token（只存内存）、目录仓库的文件列表
 * @risk token 只在内存里，任务结束必须清；本机直连 github.com 常被重置，写入一律走 POST 数据接口而不是 git push
 * @touch 改上传流程要同步 index.js 的 /upload/* 路由与 client.js 的上传面板；token 生命周期改动要复查 /upload/status
 * @since 0.3.0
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

/**
 * 调一次 API 并保留响应头。
 * 为什么要读头：限流与权限都写在头里（x-ratelimit-remaining / x-ratelimit-reset /
 * retry-after / x-oauth-scopes），只看 body 的话 403 只能给一句含糊的失败。
 */
export async function ghFull(token, method, apiPath, body) {
  if (!token) throw new Error('还没有 GitHub 凭据：先在社区资源的上传页里填一次 token')
  const headerFile = path.join(os.tmpdir(), 'dsh-gh-h-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8) + '.txt')
  const args = [
    '-sS',
    '--ssl-no-revoke',
    '-X', method,
    '-H', 'accept: application/vnd.github+json',
    '-H', 'authorization: Bearer ' + token,
    '-H', 'user-agent: ' + USER_AGENT,
    '-H', 'x-github-api-version: 2022-11-28',
    '-D', headerFile,
    '-w', '\n%{http_code}',
    API + apiPath,
  ]
  let input
  if (body !== undefined) {
    args.push('-H', 'content-type: application/json', '--data-binary', '@-')
    input = JSON.stringify(body)
  }
  let out = ''
  let curlError = null
  try {
    out = (await run(args, input)).toString('utf8')
  } catch (error) {
    curlError = error
  }
  let headers = {}
  try {
    headers = parseHeaders(fs.readFileSync(headerFile, 'utf8'))
  } catch {}
  try { fs.rmSync(headerFile, { force: true }) } catch {}

  const index = out.lastIndexOf('\n')
  const text = index >= 0 ? out.slice(0, index) : ''
  const status = Number(index >= 0 ? out.slice(index + 1).trim() : '0')
  let data = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = null
  }
  if (curlError) {
    const error = new Error('连 GitHub 失败：' + String((curlError && curlError.message) || curlError))
    error.retryable = true
    error.status = 0
    throw error
  }
  if (status < 200 || status >= 300) {
    const message = (data && (data.message || data.error)) || text.slice(0, 300) || 'HTTP ' + status
    const error = new Error(describeFailure(status, message, headers))
    error.status = status
    error.data = data
    error.headers = headers
    error.retryable = isRetryableStatus(status, headers)
    throw error
  }
  return { status, data, headers }
}

/** 调一次 API，只要 body。 */
export async function gh(token, method, apiPath, body) {
  const result = await ghFull(token, method, apiPath, body)
  return result.data
}

/** 把响应头解析成小写键的对象（同名头多次出现取最后一个）。 */
export function parseHeaders(text) {
  const headers = {}
  for (const line of String(text || '').split(/\r?\n/u)) {
    const match = /^([A-Za-z0-9-]+):\s*(.*)$/u.exec(line.trim())
    if (!match) continue
    headers[match[1].toLowerCase()] = match[2].trim()
  }
  return headers
}

/** 这些情况值得再试一次：网关/超时/限流。4xx 里只有 429 与「剩余为 0 的 403」算。 */
export function isRetryableStatus(status, headers) {
  const h = headers || {}
  if (status === 0 || status === 429 || status === 502 || status === 503 || status === 504) return true
  if (status === 403 && String(h['x-ratelimit-remaining'] || '') === '0') return true
  return false
}

/** 限流时等多久：优先 retry-after，其次 x-ratelimit-reset，最后退避。 */
export function retryDelayMs(headers, attempt) {
  const h = headers || {}
  const retryAfter = Number(h['retry-after'] || '')
  if (Number.isFinite(retryAfter) && retryAfter > 0) return Math.min(30000, retryAfter * 1000)
  const reset = Number(h['x-ratelimit-reset'] || '')
  if (Number.isFinite(reset) && reset > 0) {
    const wait = reset * 1000 - Date.now()
    if (wait > 0) return Math.min(30000, wait + 500)
  }
  return Math.min(8000, 600 * Math.pow(2, attempt))
}

/** 给 4xx 补一句能照做的说明，而不是只回 GitHub 的原文。 */
export function describeFailure(status, message, headers) {
  const h = headers || {}
  const text = String(message || '')
  if (status === 401) return 'token 无效或已过期（HTTP 401）：重新生成一个，勾上 repo（公开仓库可用 public_repo）'
  if (status === 403) {
    const remaining = String(h['x-ratelimit-remaining'] || '')
    if (remaining === '0') {
      const reset = Number(h['x-ratelimit-reset'] || '')
      const when = Number.isFinite(reset) && reset > 0 ? new Date(reset * 1000).toLocaleTimeString() : '稍后'
      return 'GitHub 限流了（HTTP 403）：这个 token 这小时的额度用完，大约 ' + when + ' 之后恢复'
    }
    const scopes = String(h['x-oauth-scopes'] || '')
    return 'GitHub 拒绝（HTTP 403）：' + text + (scopes ? '（这个 token 的权限：' + scopes + '）' : '（多半是 token 没勾 repo / public_repo）')
  }
  if (status === 404) return 'GitHub 找不到这个资源（HTTP 404）：' + text
  if (status === 422) return 'GitHub 说这次请求不合法（HTTP 422）：' + text
  return 'GitHub 接口返回 ' + status + '：' + text
}

/** 带重试的调用：网络抖动、5xx、限流都重试，最多 3 次。 */
export async function withRetry(fn, options) {
  const attempts = Math.max(1, Number((options && options.attempts) || 3))
  const onRetry = options && options.onRetry
  let last = null
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await fn(attempt)
    } catch (error) {
      last = error
      if (!error || !error.retryable || attempt === attempts - 1) throw error
      const wait = retryDelayMs(error.headers, attempt)
      if (onRetry) onRetry(attempt + 1, wait, error)
      await sleep(wait)
    }
  }
  throw last || new Error('重试失败')
}

/** 某个仓库的默认分支（目录仓库以后换成分支名也不用改代码）。 */
export async function defaultBranch(token, repo) {
  const info = await withRetry(() => gh(token, 'GET', '/repos/' + repo))
  return String((info && info.default_branch) || 'main')
}

/** 看一眼 token 是谁、有哪些权限，能写不能写。 */
export async function checkToken(token) {
  const result = await withRetry(() => ghFull(token, 'GET', '/user'))
  const scopes = String((result.headers && result.headers['x-oauth-scopes']) || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
  const writable = scopes.includes('repo') || scopes.includes('public_repo') || scopes.includes('admin:org')
  return {
    login: String((result.data && result.data.login) || ''),
    name: String((result.data && result.data.name) || ''),
    scopes,
    writable,
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** 拿到当前 token 是谁（顺带把权限一起带回来，上传前后都能提示）。 */
export async function whoAmI(token) {
  const info = await checkToken(token)
  return { login: info.login, name: info.name, scopes: info.scopes, writable: info.writable }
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
  await withRetry(() => gh(token, 'POST', '/repos/' + owner + '/' + name + '/forks', {}))
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await sleep(1500)
    try {
      const repo = await withRetry(() => gh(token, 'GET', forkPath))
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
  // 目录仓库默认分支可能是 main 也可能是别的：以仓库自己的 default_branch 为准，
  // 别写死（写死会在换分支的仓库上直接 404）。分类仓库与 fork 各取一次。
  const baseName = await defaultBranch(token, catalog)

  // 分支：已存在就换一个后缀，避免顶掉上一轮
  let branchName = branch
  let branchReady = false
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const ref = await withRetry(() => gh(token, 'GET', repoPath + '/git/ref/heads/' + encodeURIComponent(baseName)))
      const sha = ref.object.sha
      await withRetry(() => gh(token, 'POST', repoPath + '/git/refs', { ref: 'refs/heads/' + branchName, sha }))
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
  const upstreamPath = '/repos/' + upstreamOwner + '/' + upstreamName
  const ensureFresh = async (filePath, what) => {
    const encoded = String(filePath).split('/').map((part) => encodeURIComponent(part)).join('/')
    // 两个地方都要看：自己的 fork（可能落后上游）与上游本体。只看 fork 会漏掉
    // 「别人刚合并、我 fork 还没同步」的同名条目，PR 提交后才撞车。
    for (const where of [{ repo: repoPath, ref: branchName, label: '你的 fork' }, { repo: upstreamPath, ref: baseName, label: '目录仓库' }]) {
      try {
        await withRetry(() => gh(token, 'GET', where.repo + '/contents/' + encoded + '?ref=' + encodeURIComponent(where.ref)))
        throw new Error(where.label + '里已经有' + what + '（' + filePath + '）：换一个包名（id 由文件名生成），或先去 ' + catalog + ' 删掉旧的那份再传')
      } catch (error) {
        if (error && error.status === 404) continue
        throw error
      }
    }
  }

  // 包放 Release 时 packPath 是空串：PR 里只带条目，包已经传进使用者自己的 Release
  if (packPath) {
    await ensureFresh(packPath, '这个包文件')

    if (onStep) onStep('正在放包文件（' + Math.round(packBase64.length * 0.75 / 1024) + ' KB）…')
    await withRetry(() => gh(token, 'PUT', repoPath + '/contents/' + encodePath(packPath), {
      message: 'catalog: add ' + packPath.split('/').pop(),
      content: packBase64,
      branch: branchName,
    }))
  }

  // 封面：可选的第三份文件，放在 covers/ 下，条目里用 cover 指过来
  if (options.coverPath && options.coverBase64) {
    await ensureFresh(options.coverPath, '这张封面')
    if (onStep) onStep('正在放封面图（' + Math.round(options.coverBase64.length * 0.75 / 1024) + ' KB）…')
    await withRetry(() => gh(token, 'PUT', repoPath + '/contents/' + encodePath(options.coverPath), {
      message: 'catalog: add cover for ' + (options.packId || 'pack'),
      content: options.coverBase64,
      branch: branchName,
    }))
  }

  if (onStep) onStep('正在写条目…')
  await ensureFresh(entryPath, '这个条目')
  await withRetry(() => gh(token, 'PUT', repoPath + '/contents/' + encodePath(entryPath), {
    message: 'catalog: add entry ' + entryPath.split('/').pop(),
    content: Buffer.from(entryText, 'utf8').toString('base64'),
    branch: branchName,
  }))

  if (onStep) onStep('正在开 PR…')
  // 幂等：同一个 head 分支已经有开着的 PR 时，GitHub 回 422。
  // 这时候直接把那条 PR 找回来返回，而不是让整次上传判失败（用户会以为没传上去）。
  try {
    const pr = await withRetry(() => gh(token, 'POST', upstreamPath + '/pulls', {
      title,
      head: fork.owner + ':' + branchName,
      base: baseName,
      body,
    }))
    return { url: pr.html_url, number: pr.number, branch: branchName, fork: fork.owner + '/' + fork.name, reused: false }
  } catch (error) {
    const message = String((error && error.message) || '')
    if (!message.includes('422')) throw error
    const list = await withRetry(() => gh(token, 'GET', upstreamPath + '/pulls?state=open&head=' + encodeURIComponent(fork.owner + ':' + branchName)))
    const existing = Array.isArray(list) ? list[0] : null
    if (!existing) throw error
    if (onStep) onStep('这条分支已经有 PR #' + existing.number + '，直接用它')
    return { url: existing.html_url, number: existing.number, branch: branchName, fork: fork.owner + '/' + fork.name, reused: true }
  }
}

/** 把仓库内路径逐段编码：文件名里可能有中文或空格，直接拼进 URL 会 404。 */
function encodePath(filePath) {
  return String(filePath).split('/').map((part) => encodeURIComponent(part)).join('/')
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

/**
 * 按 tag 找 Release。GitHub 在「刚建完 Release」的一小段时间里，
 * releases/tags/<tag> 可能仍然 404（最终一致），所以这里查几次；
 * 还找不到就退回列表扫描——参考 softprops/action-gh-release 的处理顺序。
 */
async function findReleaseByTag(token, repo, tag) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const found = await withRetry(() => gh(token, 'GET', '/repos/' + repo + '/releases/tags/' + encodeURIComponent(tag)))
      if (found && found.id) return found
    } catch (error) {
      if (error.status !== 404) throw error
    }
    if (attempt < 2) await sleep(400)
  }
  try {
    const list = await withRetry(() => gh(token, 'GET', '/repos/' + repo + '/releases?per_page=30'))
    const hit = (Array.isArray(list) ? list : []).find((item) => item && item.tag_name === tag)
    return hit || null
  } catch {
    return null
  }
}

/** 确保某个仓库里有一个叫 tag 的 Release（没有就建），返回 id。 */
export async function ensureRelease(token, repo, tag, name, onStep) {
  const found = await findReleaseByTag(token, repo, tag)
  if (found && found.id) {
    if (onStep) onStep('已经有 Release ' + tag + '：' + (found.html_url || ''))
    return { id: found.id, tag, created: false, url: found.html_url || '' }
  }
  const created = await withRetry(() => gh(token, 'POST', '/repos/' + repo + '/releases', {
    tag_name: tag,
    name: name || tag,
    body: '由 dsh-modpack-kit 上传的整合包；这个 Release 的资产下载数就是「真实下载量」。',
    draft: false,
    prerelease: false,
  }))
  if (onStep) onStep('建了 Release ' + tag + '：' + (created.html_url || ''))
  // 建完再核一次，确认按 tag 能查回来（否则后面传资产会因为 id 对不上白跑）
  const confirmed = await findReleaseByTag(token, repo, tag)
  return { id: (confirmed && confirmed.id) || created.id, tag, created: true, url: created.html_url || '' }
}

/** 把包作为资产传进 Release（重名会先删旧的，免得一个 Release 里堆一串同名）。 */
export async function uploadReleaseAsset(token, repo, releaseId, name, buffer, onStep) {
  // label 用文件名：Release 页面上显示的就是这个名字（不设的话 GitHub 只显示资产名，
  // 带空格或中文时很难认）。参考 action-gh-release 的 label 处理。
  const uploadUrl = 'https://uploads.github.com/repos/' + repo + '/releases/' + releaseId + '/assets?name=' + encodeURIComponent(name) + '&label=' + encodeURIComponent(name)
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
  const findAsset = async () => {
    const rel = await withRetry(() => gh(token, 'GET', '/repos/' + repo + '/releases/' + releaseId))
    return (Array.isArray(rel.assets) ? rel.assets : []).find((asset) => asset.name === name) || null
  }

  let result = await post()
  if (result.status === 422) {
    // 同名资产已存在：删掉再传（GitHub 不允许覆盖资产）。
    // 先刷新一次资产列表再找——并发上传时手里那份可能已经过期。
    try {
      const existing = await findAsset()
      if (existing) {
        await withRetry(() => gh(token, 'DELETE', '/repos/' + repo + '/releases/assets/' + existing.id))
        if (onStep) onStep('删掉同名旧资产，重新上传')
      }
    } catch {}
    result = await post()
  }
  if (result.status < 200 || result.status >= 300) {
    const message = (result.data && (result.data.message || result.data.error)) || result.body.slice(0, 300) || 'HTTP ' + result.status
    const error = new Error(describeFailure(result.status, '上传 Release 资产失败：' + message))
    error.status = result.status
    error.retryable = isRetryableStatus(result.status, {})
    throw error
  }
  if (onStep) onStep('资产传好了：' + name + '（' + Math.round(buffer.length / 1024) + ' KB）')
  // 传完再确认一次真的在列表里：大文件刚传完时列表可能还没更新，
  // 这时候就把「下载地址」给出去，用户点开是 404。查几次再决定。
  let confirmed = null
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      confirmed = await findAsset()
    } catch {
      confirmed = null
    }
    if (confirmed) break
    await sleep(500)
  }
  const finalAsset = confirmed || (result.data || {})
  return {
    id: finalAsset.id,
    name,
    size: finalAsset.size,
    url: finalAsset.browser_download_url || '',
    verified: Boolean(confirmed),
  }
}
