import { createServer } from 'node:http'
import path from 'node:path'
import { Readable } from 'node:stream'
import express from 'express'
import apiHandler from './netlify/server/index'

const port = Number(process.env.PORT) || 3000
const host = '0.0.0.0'
const isProd = process.env.NODE_ENV === 'production'

const app = express()
app.set('trust proxy', true)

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
  const projectId = process.env.FIREBASE_PROJECT_ID?.trim()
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
    webResponse.headers.forEach((value, key) => {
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
    app.use(express.static(distDir))
    app.get('*splat', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'))
    })
  } else {
    const { createServer: createViteServer } = await import('vite')
    const vite = await createViteServer({
      appType: 'spa',
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: false,
      },
    })
    app.use(vite.middlewares)
  }

  const httpServer = createServer(app)
  httpServer.listen(port, host, () => {
    console.log(`JokiHub listening on http://${host}:${port}`)
  })
}

void start()
