/**
 * dsh-plugin-file-preview — Node 端（Host 侧）
 *
 * 通过 webServer service 注册一个 HTTP 路由，供 Client 端 fetch 会话产出文件的
 * 内容做内嵌预览。只允许读取「客户端提供的 cwd 目录树内」的相对路径文件，
 * 拒绝绝对路径与 `..` 逃逸。
 */

import { resolve, isAbsolute, extname, basename, sep, join, dirname } from 'node:path'
import { createReadStream } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { platform } from 'node:os'

export const name = 'dsh-plugin-file-preview'
export const inject = ['webServer']

/** 常见可预览类型的 MIME 映射（其余回退 octet-stream）。 */
const MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.pdf': 'application/pdf',
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.markdown': 'text/markdown; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jsonl': 'application/x-ndjson; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.ts': 'text/typescript; charset=utf-8',
  '.tsx': 'text/typescript; charset=utf-8',
  '.jsx': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.scss': 'text/x-scss; charset=utf-8',
  '.less': 'text/x-less; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.tsv': 'text/tab-separated-values; charset=utf-8',
  '.xml': 'text/xml; charset=utf-8',
  '.yaml': 'text/yaml; charset=utf-8',
  '.yml': 'text/yaml; charset=utf-8',
  '.toml': 'text/toml; charset=utf-8',
  '.py': 'text/x-python; charset=utf-8',
  '.sh': 'text/x-sh; charset=utf-8',
  '.bash': 'text/x-sh; charset=utf-8',
  '.zsh': 'text/x-sh; charset=utf-8',
  '.sql': 'text/x-sql; charset=utf-8',
  '.java': 'text/x-java; charset=utf-8',
  '.c': 'text/x-c; charset=utf-8',
  '.h': 'text/x-c; charset=utf-8',
  '.cpp': 'text/x-c++; charset=utf-8',
  '.hpp': 'text/x-c++; charset=utf-8',
  '.go': 'text/x-go; charset=utf-8',
  '.rs': 'text/x-rust; charset=utf-8',
  '.rb': 'text/x-ruby; charset=utf-8',
  '.php': 'text/x-php; charset=utf-8',
  '.swift': 'text/x-swift; charset=utf-8',
  '.kt': 'text/x-kotlin; charset=utf-8',
  '.dart': 'text/x-dart; charset=utf-8',
  '.lua': 'text/x-lua; charset=utf-8',
  '.r': 'text/x-r; charset=utf-8',
  '.ipynb': 'application/x-ipynb+json; charset=utf-8',
  '.log': 'text/plain; charset=utf-8',
  '.diff': 'text/x-diff; charset=utf-8',
  '.patch': 'text/x-diff; charset=utf-8',
  '.env': 'text/plain; charset=utf-8',
  '.ini': 'text/plain; charset=utf-8',
  '.conf': 'text/plain; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.zip': 'application/zip',
  '.gz': 'application/gzip',
  '.tar': 'application/x-tar'
}

/** HTML 转义。 */
function esc(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

/** 把 xlsx 解析出的行数组渲染为 HTML 表格（限制行列，防止超大文件拖垮页面）。 */
function rowsToHtml(rows) {
  const maxRows = 200
  const maxCols = 30
  const body = rows
    .slice(0, maxRows)
    .map((row) => {
      const cells = (row || []).slice(0, maxCols)
      return '<tr>' + cells.map((c) => '<td>' + esc(c) + '</td>').join('') + '</tr>'
    })
    .join('')
  return '<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;font:12px/1.5 -apple-system,"PingFang SC",sans-serif;background:#fff;color:#1f2328}table{border-collapse:collapse;width:100%}td{border:1px solid #e4e6e8;padding:4px 8px;white-space:nowrap;max-width:320px;overflow:hidden;text-overflow:ellipsis}tr:nth-child(even) td{background:#f7f8fa}</style></head><body><table>' + body + '</table></body></html>'
}

/** 拒绝明显不安全的路径段（绝对路径、上层逃逸、Windows 盘符）。 */
function isUnsafePath(rel) {
  if (!rel || rel.length === 0) return true
  if (isAbsolute(rel)) return true
  if (/^[a-zA-Z]:[\\/]/.test(rel)) return true
  // 归一化后检查是否逃出 cwd
  const parts = rel.split(/[\\/]/)
  for (const part of parts) {
    if (part === '..' || part === '.') return true
  }
  return false
}

export function apply(ctx) {
  const webServer = ctx.get('webServer')
  if (!webServer) {
    // 不抛错：webServer 缺失时面板的 fetch 会失败，但不应拖垮整个 bundle
    console.warn('[dsh-plugin-file-preview] webServer service 不可用，文件预览路由未注册')
    return
  }

  const handler = (req, res) => {
    void (async () => {
      try {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1')
        const cwd = url.searchParams.get('cwd') ?? ''
        const rel = url.searchParams.get('path') ?? ''

        const isAbs = isAbsolute(rel)
        let abs
        if (isAbs) {
          // 绝对路径：deliverables 记录的路径可能是绝对的，直接解析（resolve 会规范化 ..）
          abs = resolve(rel)
          // 拒绝根目录与隐藏系统目录之外的危险目标：仅允许存在用户主目录下的路径
          if (!abs.startsWith(resolve(process.env.HOME || '/') + sep)) {
            res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' })
            res.end('forbidden: 仅允许读取用户主目录内的文件')
            return
          }
        } else {
          if (!cwd || isUnsafePath(rel)) {
            res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' })
            res.end('bad request: 需要 cwd 与非绝对路径 path')
            return
          }
          const root = resolve(cwd)
          abs = resolve(root, rel)
          // 双重校验：解析后的绝对路径必须仍位于 cwd 树内
          if (abs !== root && !abs.startsWith(root + sep)) {
            res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' })
            res.end('forbidden: 路径超出工作区')
            return
          }
        }

        const st = await stat(abs)
        if (!st.isFile()) {
          res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
          res.end('not found: 不是文件')
          return
        }

        const ext = extname(abs).toLowerCase()
        // xlsx/xls：解析为 HTML 表格预览（read-excel-file，profile 已装）
        if (ext === '.xlsx' || ext === '.xls') {
          try {
            const { readFile: rf } = await import('node:fs/promises')
            const mod = await import('read-excel-file/node')
            const readXlsx = mod.default ?? mod
            const buf = await rf(abs)
            const rows = await readXlsx(buf, { sheet: 1 })
            const html = rowsToHtml(rows)
            res.writeHead(200, {
              'content-type': 'text/html; charset=utf-8',
              'cache-control': 'no-store',
              'x-file-preview-name': encodeURIComponent(basename(abs))
            })
            res.end(html)
            return
          } catch (parseErr) {
            // 解析失败：回退为原始字节下载
            console.warn('[dsh-plugin-file-preview] xlsx 解析失败:', parseErr?.message)
          }
        }
        const mime = MIME[ext] ?? 'application/octet-stream'
        res.writeHead(200, {
          'content-type': mime,
          'content-length': st.size,
          'cache-control': 'no-store',
          'x-file-preview-name': encodeURIComponent(basename(abs))
        })
        createReadStream(abs).pipe(res)
      } catch (error) {
        try {
          res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
          res.end('not found: ' + String(error?.message ?? error))
        } catch {
          /* 响应已发送 */
        }
      }
    })()
  }

  // ---- /dsh-file-preview/list：列出 cwd 下最近修改的文件（排除噪音目录） ----
  const SKIP_DIRS = new Set(['node_modules', '.git', '.hg', '.svn', 'dist', 'build', '.cache', '__pycache__', '.venv', 'venv'])

  // baseRoot = 最外层 cwd；current = 当前遍历目录。path 始终相对 baseRoot 输出。
  async function walkRecent(baseRoot, current, depth, out, limit) {
    if (depth > 6 || out.length >= limit) return
    let entries
    try {
      entries = await readdir(current, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue
      const full = join(current, entry.name)
      try {
        if (entry.isDirectory()) {
          await walkRecent(baseRoot, full, depth + 1, out, limit)
        } else if (entry.isFile()) {
          const st = await stat(full)
          const rel = full.slice(baseRoot.length + 1).split(sep).join('/')
          out.push({ path: rel, mtime: st.mtimeMs, size: st.size })
        }
      } catch {
        /* 跳过不可读项 */
      }
    }
  }

  const listHandler = (req, res) => {
    void (async () => {
      try {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1')
        const cwd = url.searchParams.get('cwd') ?? ''
        if (!cwd) {
          res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' })
          res.end('bad request: 需要 cwd')
          return
        }
        const root = resolve(cwd)
        const files = []
        await walkRecent(root, root, 0, files, 80)
        files.sort((a, b) => b.mtime - a.mtime)
        const body = JSON.stringify({ ok: true, cwd: root, files })
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        res.end(body)
      } catch (error) {
        try {
          res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' })
          res.end('list failed: ' + String(error?.message ?? error))
        } catch {
          /* 响应已发送 */
        }
      }
    })()
  }

  // ---- /dsh-file-preview/reveal：在系统文件管理器中显示文件所在文件夹 ----
  const revealHandler = (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const cwd = url.searchParams.get('cwd') ?? ''
      const rel = url.searchParams.get('path') ?? ''
      if (!cwd || isUnsafePath(rel)) {
        res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' })
        res.end('bad request: 需要 cwd 与非绝对路径 path')
        return
      }
      const root = resolve(cwd)
      const abs = resolve(root, rel)
      if (abs !== root && !abs.startsWith(root + sep)) {
        res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' })
        res.end('forbidden: 路径超出工作区')
        return
      }
      // 按平台选择「在文件夹中显示」命令
      let cmd, args
      if (platform() === 'darwin') {
        cmd = 'open'; args = ['-R', abs]               // Finder 中显示文件
      } else if (platform() === 'win32') {
        cmd = 'explorer'; args = ['/select,', abs]     // 资源管理器中选中
      } else {
        cmd = 'xdg-open'; args = [dirname(abs)]        // 打开所在目录
      }
      execFile(cmd, args, { timeout: 10000 }, (error) => {
        if (error) {
          try {
            res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' })
            res.end('reveal failed: ' + String(error.message ?? error))
          } catch { /* 响应已发送 */ }
          return
        }
        try {
          res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, revealed: abs }))
        } catch { /* 响应已发送 */ }
      })
    } catch (error) {
      try {
        res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' })
        res.end('reveal failed: ' + String(error?.message ?? error))
      } catch { /* 响应已发送 */ }
    }
  }

  const dispose = webServer.register({
    kind: 'exact',
    path: '/dsh-file-preview/read',
    handler
  })

  const disposeList = webServer.register({
    kind: 'exact',
    path: '/dsh-file-preview/list',
    handler: listHandler
  })

  const disposeReveal = webServer.register({
    kind: 'exact',
    path: '/dsh-file-preview/reveal',
    handler: revealHandler
  })

  // cordis 清理钩子：优先 on('dispose')，否则返回 disposer
  const cleanup = () => {
    try { dispose() } catch { /* 已移除 */ }
    try { disposeList() } catch { /* 已移除 */ }
    try { disposeReveal() } catch { /* 已移除 */ }
  }
  if (typeof ctx.on === 'function') {
    ctx.on('dispose', cleanup)
  } else {
    return cleanup
  }
}
