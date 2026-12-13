import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Request, Response } from 'express'
import { app } from '../server.js'

export const config = { api: { bodyParser: false } }

const INTERNAL_ROUTE_PARAM = '__v0_route'
const ASSET_LINKS_ROUTE = '.well-known/assetlinks.json'

export default function handler(req: IncomingMessage, res: ServerResponse) {
  const requestUrl = new URL(req.url || '/', `https://${req.headers.host || 'localhost'}`)
  const route = requestUrl.searchParams.get(INTERNAL_ROUTE_PARAM)

  if (route === null || route.startsWith('/') || route.includes('\\')) {
    res.statusCode = 400
    res.end('Invalid API route')
    return
  }

  const segments = route.split('/')
  if (segments.some(segment => segment === '.' || segment === '..')) {
    res.statusCode = 400
    res.end('Invalid API route')
    return
  }

  requestUrl.searchParams.delete(INTERNAL_ROUTE_PARAM)
  requestUrl.searchParams.delete('path')
  const path = route === ASSET_LINKS_ROUTE
    ? `/${ASSET_LINKS_ROUTE}`
    : route
      ? `/api/${route}`
      : '/api'
  const query = requestUrl.searchParams.toString()
  req.url = query ? `${path}?${query}` : path

  app(req as Request, res as Response)
}
