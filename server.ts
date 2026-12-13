import { createServer } from 'node:http'
import path from 'node:path'
import { Readable } from 'node:stream'
import express from 'express'
import firebaseConfig from './firebase-applet-config.json' with { type: 'json' }
import apiHandler from './netlify/server/index.js'
import { configuration } from './netlify/server/market.js'
import { auth } from './src/lib/auth.js'

const port = Number(process.env.PORT) || 3000
const host = '0.0.0.0'
const isProd = process.env.NODE_ENV === 'production'

export const app = express()
app.set('trust proxy', true)

app.get('/.well-known/assetlinks.json', async (_req, res) => {
  const marketConfig = await configuration().catch(() => null)
  const pkg = (marketConfig?.androidPackageName || process.env.ANDROID_PACKAGE_NAME || 'id.jokihub.app').trim()
  const fps = (marketConfig?.androidSha256 || process.env.ANDROID_SHA256_FINGERPRINTS || '')
    .split(/[\s,;]+/)
    .map(s => s.trim().toUpperCase())
    .filter(s => /^([A-F0-9]{2}:){31}[A-F0-9]{2}$/.test(s))
  const payload = pkg && fps.length
    ? [{ relation: ['delegate_permission/common.handle_all_urls'], target: { namespace: 'android_app', package_name: pkg, sha256_cert_fingerprints: fps } }]
    : []
  res.setHeader('Cache-Control', 'public, max-age=300')
  res.json(payload)
})

app.get('/.netlify/images', (req, res, next) => {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url : ''
  if (!rawUrl.startsWith('/img/')) {
    res.status(404).end()
    return
  }
  const publicDir = path.resolve(process.cwd(), 'public')
  const target = path.resolve(publicDir, rawUrl.slice(1))
  if (!target.startsWith(publicDir + path.sep)) {
    res.status(403).end()
    return
  }
  res.sendFile(target, err => {
    if (err) next()
  })
})

app.all('/__/auth/*splat', async (req, res) => {
  const projectId = process.env.FIREBASE_PROJECT_ID?.trim() || firebaseConfig.projectId?.trim()
  if (!projectId) {
    res.status(404).end()
    return
  }
  try {
    const targetUrl = `https://${projectId}.firebaseapp.com${req.originalUrl}`
    const headers = new Headers()
    for (const [key, value] of Object.entries(req.headers)) {
      if (!value || ['host', 'connection', 'content-length', 'accept-encoding'].includes(key.toLowerCase())) continue
      headers.set(key, Array.isArray(value) ? value.join(', ') : value)
    }
    const hasBody = req.method !== 'GET' && req.method !== 'HEAD'
    const init: RequestInit & { duplex?: 'half' } = {
      method: req.method,
      headers,
      redirect: 'manual',
    }
    if (hasBody) {
      init.body = Readable.toWeb(req) as unknown as BodyInit
      init.duplex = 'half'
    }
    const upstream = await fetch(targetUrl, init)
    res.status(upstream.status)
    const setCookies = typeof upstream.headers.getSetCookie === 'function' ? upstream.headers.getSetCookie() : []
    upstream.headers.forEach((val, key) => {
      const lower = key.toLowerCase()
      if (['set-cookie', 'content-encoding', 'content-length', 'transfer-encoding'].includes(lower)) return
      res.setHeader(key, val)
    })
    if (setCookies.length) res.setHeader('set-cookie', setCookies)
    if (!upstream.body) {
      res.end()
      return
    }
    const stream = Readable.fromWeb(upstream.body as unknown as import('node:stream/web').ReadableStream)
    stream.on('error', () => { if (!res.writableEnded) res.end() })
    stream.pipe(res)
  } catch {
    if (!res.headersSent) res.status(502).end()
  }
})

app.all('/api/auth/*splat', express.raw({ type: 'application/json', limit: '16kb' }), async (req, res, next) => {
  if (['/api/auth/config', '/api/auth/session', '/api/auth/tiktok', '/api/auth/tiktok/callback'].includes(req.path)) {
    next()
    return
  }

  try {
    const proto = req.get('x-forwarded-proto')?.split(',')[0]?.trim() || req.protocol || 'http'
    const reqHost = req.get('x-forwarded-host')?.split(',')[0]?.trim() || req.get('host') || `localhost:${port}`
    const fullUrl = `${proto}://${reqHost}${req.originalUrl}`
    const headers = new Headers()
    for (const [key, value] of Object.entries(req.headers)) {
      if (value === undefined || ['host', 'connection', 'content-length', 'accept-encoding'].includes(key.toLowerCase())) continue
      if (Array.isArray(value)) for (const item of value) headers.append(key, item)
      else headers.set(key, value)
    }
    const hasBody = req.method !== 'GET' && req.method !== 'HEAD'
    const body = Buffer.isBuffer(req.body) ? req.body : undefined
    const init: RequestInit & { duplex?: 'half' } = { method: req.method, headers }
    if (hasBody && body) {
      init.body = body as unknown as BodyInit
      init.duplex = 'half'
    }
    const response = await auth.handler(new Request(fullUrl, init))
    res.status(response.status)
    const setCookies = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : []
    response.headers.forEach((value, key) => {
      if (key.toLowerCase() !== 'set-cookie') res.setHeader(key, value)
    })
    if (setCookies.length) res.setHeader('set-cookie', setCookies)
    if (!response.body) {
      res.end()
      return
    }
    const stream = Readable.fromWeb(response.body as unknown as import('node:stream/web').ReadableStream)
    stream.on('error', () => { if (!res.writableEnded) res.end() })
    stream.pipe(res)
  } catch (error) {
    console.error('Better Auth adapter error', error instanceof Error ? error.message : 'Unknown error')
    if (!res.headersSent) res.status(503).json({ error: 'Layanan autentikasi sedang tidak tersedia.' })
    else if (!res.writableEnded) res.end()
  }
})

app.all('/api/*splat', async (req, res) => {
  try {
    const proto = req.get('x-forwarded-proto')?.split(',')[0]?.trim() || req.protocol || 'http'
    const reqHost = req.get('x-forwarded-host')?.split(',')[0]?.trim() || req.get('host') || `localhost:${port}`
    const fullUrl = `${proto}://${reqHost}${req.originalUrl}`

    const headers = new Headers()
    for (const [key, value] of Object.entries(req.headers)) {
      if (value === undefined) continue
      if (Array.isArray(value)) {
        for (const v of value) headers.append(key, v)
      } else {
        headers.set(key, value)
      }
    }

    const controller = new AbortController()
    req.on('close', () => {
      if (!res.writableEnded) controller.abort()
    })

    const hasBody = req.method !== 'GET' && req.method !== 'HEAD'
    const init: RequestInit & { duplex?: 'half' } = {
      method: req.method,
      headers,
      signal: controller.signal,
    }
    if (hasBody) {
      init.body = Readable.toWeb(req) as unknown as BodyInit
      init.duplex = 'half'
    }

    const webRequest = new Request(fullUrl, init)
    const webResponse = await apiHandler(webRequest, {
      deploy: { context: isProd ? 'production' : 'dev' },
    })

    res.status(webResponse.status)
    const setCookies = typeof webResponse.headers.getSetCookie === 'function'
      ? webResponse.headers.getSetCookie()
      : []
    webResponse.headers.forEach((value: string, key: string) => {
      if (key.toLowerCase() !== 'set-cookie') res.setHeader(key, value)
    })
    if (setCookies.length) res.setHeader('set-cookie', setCookies)

    if (!webResponse.body) {
      res.end()
      return
    }

    const nodeStream = Readable.fromWeb(webResponse.body as unknown as import('node:stream/web').ReadableStream)
    nodeStream.on('error', () => {
      if (!res.writableEnded) res.end()
    })
    nodeStream.pipe(res)
  } catch (error) {
    console.error('API adapter error', error)
    if (!res.headersSent) {
      res.status(500).json({ error: 'Terjadi kesalahan pada server.' })
    } else if (!res.writableEnded) {
      res.end()
    }
  }
})

async function start() {
  if (isProd) {
    const distDir = path.resolve(process.cwd(), 'dist')
    app.use(express.static(distDir, {
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('index.html') || filePath.endsWith('sw.js')) {
          res.setHeader('Cache-Control', 'no-cache')
        }
      },
    }))
    app.get('*splat', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache')
      res.sendFile(path.join(distDir, 'index.html'))
    })
  } else {
    const viteClientShim = `
const sheetsMap = new Map();
const linkSheetsMap = new Map();
if (typeof document !== 'undefined') {
  document.querySelectorAll('style[data-vite-dev-id]').forEach((el) => {
    sheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
  document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
    linkSheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
}
export function updateStyle(id, content) {
  if (linkSheetsMap.has(id)) return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
  } else {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return { data: {}, accept() {}, acceptExports() {}, dispose() {}, prune() {}, invalidate() {}, decline() {}, on() {}, off() {}, send() {} };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== '.' && url[0] !== '/') return url;
  const pathname = url.replace(/[?#].*$/, '');
  const parsed = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (parsed.search ? '&' + parsed.search.slice(1) : '') + (parsed.hash || '');
}
export class ErrorOverlay {}
`
    app.get('/@vite/client', (_req, res) => {
      res.type('application/javascript; charset=utf-8')
      res.setHeader('Cache-Control', 'no-store')
      res.send(viteClientShim)
    })
    const { createServer: createViteServer } = await import('vite')
    const vite = await createViteServer({
      appType: 'spa',
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: false,
        ws: false,
      },
    })
    app.use(vite.middlewares)
  }

  const httpServer = createServer(app)
  httpServer.listen(port, host, () => {
    console.log(`JokiHub listening on http://${host}:${port}`)
  })
}

if (process.env.VERCEL !== '1') void start()
