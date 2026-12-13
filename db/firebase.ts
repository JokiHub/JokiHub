import { createHash, randomUUID } from 'node:crypto'
import { PassThrough, Readable } from 'node:stream'
import { cert, getApps, initializeApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { getFirestore } from 'firebase-admin/firestore'
import { getStorage } from 'firebase-admin/storage'
import { isSqlConfigured, pool } from '../src/db/index.js'
import { adminAuth as appletAdminAuth } from '../src/lib/firebase-admin.js'

function normalizePrivateKey(key: string | undefined) {
  if (!key) return undefined
  let cleaned = key.trim()
  if ((cleaned.startsWith('"') && cleaned.endsWith('"')) || (cleaned.startsWith("'") && cleaned.endsWith("'"))) {
    cleaned = cleaned.slice(1, -1)
  }
  return cleaned.replace(/\\n/g, '\n')
}

function hasAdminCredentials() {
  if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim()) return true
  const projectId = process.env.FIREBASE_PROJECT_ID?.trim()
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim()
  const privateKey = normalizePrivateKey(process.env.FIREBASE_PRIVATE_KEY)
  return Boolean(projectId && clientEmail && privateKey)
}

function createCredential() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim()
  if (raw) {
    const parsed = JSON.parse(raw) as { project_id?: string; client_email?: string; private_key?: string }
    return cert({
      projectId: parsed.project_id,
      clientEmail: parsed.client_email,
      privateKey: normalizePrivateKey(parsed.private_key),
    })
  }
  const projectId = process.env.FIREBASE_PROJECT_ID?.trim()
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim()
  const privateKey = normalizePrivateKey(process.env.FIREBASE_PRIVATE_KEY)
  return cert({ projectId, clientEmail, privateKey })
}

type DocRecord = Record<string, unknown>
type QueryFilter = { field: string; op: string; value: unknown }
type QueryOrder = { field: string; dir: 'asc' | 'desc' }

function applyFiltersAndSort<T extends { id: string; data: DocRecord }>(
  rows: T[],
  filters: QueryFilter[],
  orders: QueryOrder[],
  maxCount?: number,
): T[] {
  let items = rows
  for (const f of filters) {
    items = items.filter(({ data }) => {
      const v = data[f.field]
      if (f.op === '==') return v === f.value
      if (f.op === '>') return Number(v) > Number(f.value) || String(v) > String(f.value)
      if (f.op === '>=') return Number(v) >= Number(f.value) || String(v) >= String(f.value)
      if (f.op === '<') return String(v) < String(f.value)
      if (f.op === '<=') return String(v) <= String(f.value)
      if (f.op === 'in' && Array.isArray(f.value)) return f.value.includes(v)
      return true
    })
  }
  for (const o of orders) {
    items = [...items].sort((a, b) => {
      const av = a.data[o.field] as string | number
      const bv = b.data[o.field] as string | number
      if (av === bv) return 0
      const cmp = av < bv ? -1 : 1
      return o.dir === 'desc' ? -cmp : cmp
    })
  }
  if (maxCount !== undefined) items = items.slice(0, maxCount)
  return items
}

function createInMemoryFirestore() {
  const collections = new Map<string, Map<string, DocRecord>>()
  const getCol = (name: string) => {
    let col = collections.get(name)
    if (!col) {
      col = new Map()
      collections.set(name, col)
    }
    return col
  }

  class DocRef {
    constructor(public readonly collectionName: string, public readonly id: string) {}
    get ref() { return this }
    async get() {
      const data = getCol(this.collectionName).get(this.id)
      return {
        id: this.id,
        ref: this,
        exists: data !== undefined,
        data: () => (data ? structuredClone(data) : undefined),
      }
    }
    async set(data: DocRecord) {
      getCol(this.collectionName).set(this.id, structuredClone(data))
    }
    async update(data: DocRecord) {
      const col = getCol(this.collectionName)
      const prev = col.get(this.id) || {}
      col.set(this.id, { ...prev, ...structuredClone(data) })
    }
    async delete() {
      getCol(this.collectionName).delete(this.id)
    }
  }

  class QueryRef {
    constructor(
      private readonly collectionName: string,
      private readonly filters: QueryFilter[] = [],
      private readonly orders: QueryOrder[] = [],
      private readonly maxCount?: number,
    ) {}
    where(field: string, op: string, value: unknown) {
      return new QueryRef(this.collectionName, [...this.filters, { field, op, value }], this.orders, this.maxCount)
    }
    orderBy(field: string, dir: 'asc' | 'desc' = 'asc') {
      return new QueryRef(this.collectionName, this.filters, [...this.orders, { field, dir }], this.maxCount)
    }
    limit(n: number) {
      return new QueryRef(this.collectionName, this.filters, this.orders, n)
    }
    async get() {
      const col = getCol(this.collectionName)
      const raw = [...col.entries()].map(([id, data]) => ({ id, ref: new DocRef(this.collectionName, id), data }))
      const items = applyFiltersAndSort(raw, this.filters, this.orders, this.maxCount)
      const docs = items.map(item => ({ id: item.id, ref: item.ref, exists: true, data: () => structuredClone(item.data) }))
      return { empty: docs.length === 0, size: docs.length, docs }
    }
  }

  return {
    collection(name: string) {
      return {
        doc: (id: string) => new DocRef(name, id),
        where: (field: string, op: string, value: unknown) => new QueryRef(name).where(field, op, value),
        orderBy: (field: string, dir: 'asc' | 'desc' = 'asc') => new QueryRef(name).orderBy(field, dir),
        limit: (n: number) => new QueryRef(name).limit(n),
        get: () => new QueryRef(name).get(),
      }
    },
    async runTransaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      const tx = {
        get: (target: DocRef | QueryRef) => target.get(),
        set: (ref: DocRef, data: DocRecord) => { void ref.set(data); return tx },
        update: (ref: DocRef, data: DocRecord) => { void ref.update(data); return tx },
        delete: (ref: DocRef) => { void ref.delete(); return tx },
      }
      return fn(tx)
    },
  }
}

function createInMemoryStorage() {
  const files = new Map<string, Buffer>()
  return {
    bucket: () => ({
      file: (name: string) => ({
        exists: async () => [files.has(name)] as [boolean],
        save: async (buf: Buffer) => { files.set(name, Buffer.from(buf)) },
        createReadStream: () => Readable.from(files.get(name) || Buffer.alloc(0)),
        delete: async () => { files.delete(name) },
      }),
    }),
  }
}

function buildSqlQuery(collectionName: string, filters: QueryFilter[]) {
  const params: unknown[] = [collectionName]
  const clauses = ['collection = $1']
  const sqlOperators: Record<string, string> = { '==': '=', '>': '>', '>=': '>=', '<': '<', '<=': '<=' }
  for (const f of filters) {
    const operator = sqlOperators[f.op]
    if (operator && (typeof f.value === 'string' || typeof f.value === 'boolean' || typeof f.value === 'number')) {
      const fieldIdx = params.push(f.field)
      const valIdx = params.push(String(f.value))
      clauses.push(`jsonb_extract_path_text(data, $${fieldIdx}) ${operator} $${valIdx}`)
    }
  }
  return {
    sql: `SELECT doc_id, data FROM marketplace_docs WHERE ${clauses.join(' AND ')}`,
    params,
  }
}

function createPostgresFirestore() {
  class PgDocRef {
    constructor(public readonly collectionName: string, public readonly id: string) {}
    get ref() { return this }
    async get() {
      const res = await pool.query<{ data: DocRecord }>(
        'SELECT data FROM marketplace_docs WHERE collection = $1 AND doc_id = $2',
        [this.collectionName, this.id],
      )
      const data = res.rows[0]?.data
      return {
        id: this.id,
        ref: this,
        exists: data !== undefined,
        data: () => (data ? structuredClone(data) : undefined),
      }
    }
    async set(data: DocRecord) {
      await pool.query(
        'INSERT INTO marketplace_docs (collection, doc_id, data, updated_at) VALUES ($1, $2, $3::jsonb, NOW()) ON CONFLICT (collection, doc_id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()',
        [this.collectionName, this.id, JSON.stringify(data)],
      )
    }
    async update(data: DocRecord) {
      await pool.query(
        'INSERT INTO marketplace_docs (collection, doc_id, data, updated_at) VALUES ($1, $2, $3::jsonb, NOW()) ON CONFLICT (collection, doc_id) DO UPDATE SET data = marketplace_docs.data || EXCLUDED.data, updated_at = NOW()',
        [this.collectionName, this.id, JSON.stringify(data)],
      )
    }
    async delete() {
      await pool.query(
        'DELETE FROM marketplace_docs WHERE collection = $1 AND doc_id = $2',
        [this.collectionName, this.id],
      )
    }
  }

  class PgQueryRef {
    constructor(
      public readonly collectionName: string,
      public readonly filters: QueryFilter[] = [],
      public readonly orders: QueryOrder[] = [],
      public readonly maxCount?: number,
    ) {}
    where(field: string, op: string, value: unknown) {
      return new PgQueryRef(this.collectionName, [...this.filters, { field, op, value }], this.orders, this.maxCount)
    }
    orderBy(field: string, dir: 'asc' | 'desc' = 'asc') {
      return new PgQueryRef(this.collectionName, this.filters, [...this.orders, { field, dir }], this.maxCount)
    }
    limit(n: number) {
      return new PgQueryRef(this.collectionName, this.filters, this.orders, n)
    }
    async get() {
      const { sql, params } = buildSqlQuery(this.collectionName, this.filters)
      const res = await pool.query<{ doc_id: string; data: DocRecord }>(sql, params)
      const raw = res.rows.map(row => ({
        id: row.doc_id,
        ref: new PgDocRef(this.collectionName, row.doc_id),
        data: row.data,
      }))
      const items = applyFiltersAndSort(raw, this.filters, this.orders, this.maxCount)
      const docs = items.map(item => ({ id: item.id, ref: item.ref, exists: true, data: () => structuredClone(item.data) }))
      return { empty: docs.length === 0, size: docs.length, docs }
    }
  }

  return {
    collection(name: string) {
      return {
        doc: (id: string) => new PgDocRef(name, id),
        where: (field: string, op: string, value: unknown) => new PgQueryRef(name).where(field, op, value),
        orderBy: (field: string, dir: 'asc' | 'desc' = 'asc') => new PgQueryRef(name).orderBy(field, dir),
        limit: (n: number) => new PgQueryRef(name).limit(n),
        get: () => new PgQueryRef(name).get(),
      }
    },
    async runTransaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      const client = await pool.connect()
      type PendingOp = { type: 'set' | 'update' | 'delete'; col: string; id: string; data?: DocRecord }
      const pendingOps: PendingOp[] = []
      const staged = new Map<string, DocRecord | null>()
      const keyOf = (col: string, id: string) => `${col}\0${id}`

      try {
        await client.query('BEGIN')
        await client.query('SELECT pg_advisory_xact_lock(918273645)')

        const tx = {
          async get(target: PgDocRef | PgQueryRef) {
            if (target instanceof PgDocRef) {
              const key = keyOf(target.collectionName, target.id)
              if (staged.has(key)) {
                const stagedVal = staged.get(key)
                return {
                  id: target.id,
                  ref: target,
                  exists: stagedVal !== null && stagedVal !== undefined,
                  data: () => (stagedVal ? structuredClone(stagedVal) : undefined),
                }
              }
              const res = await client.query<{ data: DocRecord }>(
                'SELECT data FROM marketplace_docs WHERE collection = $1 AND doc_id = $2',
                [target.collectionName, target.id],
              )
              const data = res.rows[0]?.data
              return {
                id: target.id,
                ref: target,
                exists: data !== undefined,
                data: () => (data ? structuredClone(data) : undefined),
              }
            }

            const { sql, params } = buildSqlQuery(target.collectionName, target.filters)
            const res = await client.query<{ doc_id: string; data: DocRecord }>(sql, params)
            const byId = new Map<string, DocRecord>()
            for (const row of res.rows) byId.set(row.doc_id, row.data)
            const prefix = `${target.collectionName}\0`
            for (const [k, v] of staged.entries()) {
              if (!k.startsWith(prefix)) continue
              const docId = k.slice(prefix.length)
              if (v === null) byId.delete(docId)
              else byId.set(docId, v)
            }
            const raw = [...byId.entries()].map(([id, data]) => ({
              id,
              ref: new PgDocRef(target.collectionName, id),
              data,
            }))
            const items = applyFiltersAndSort(raw, target.filters, target.orders, target.maxCount)
            const docs = items.map(item => ({ id: item.id, ref: item.ref, exists: true, data: () => structuredClone(item.data) }))
            return { empty: docs.length === 0, size: docs.length, docs }
          },
          set(ref: PgDocRef, data: DocRecord) {
            const copy = structuredClone(data)
            staged.set(keyOf(ref.collectionName, ref.id), copy)
            pendingOps.push({ type: 'set', col: ref.collectionName, id: ref.id, data: copy })
            return tx
          },
          update(ref: PgDocRef, patch: DocRecord) {
            const copy = structuredClone(patch)
            const key = keyOf(ref.collectionName, ref.id)
            const existing = staged.get(key)
            if (existing) staged.set(key, { ...existing, ...copy })
            pendingOps.push({ type: 'update', col: ref.collectionName, id: ref.id, data: copy })
            return tx
          },
          delete(ref: PgDocRef) {
            staged.set(keyOf(ref.collectionName, ref.id), null)
            pendingOps.push({ type: 'delete', col: ref.collectionName, id: ref.id })
            return tx
          },
        }

        const result = await fn(tx)

        for (const op of pendingOps) {
          if (op.type === 'set') {
            await client.query(
              'INSERT INTO marketplace_docs (collection, doc_id, data, updated_at) VALUES ($1, $2, $3::jsonb, NOW()) ON CONFLICT (collection, doc_id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()',
              [op.col, op.id, JSON.stringify(op.data)],
            )
          } else if (op.type === 'update') {
            await client.query(
              'INSERT INTO marketplace_docs (collection, doc_id, data, updated_at) VALUES ($1, $2, $3::jsonb, NOW()) ON CONFLICT (collection, doc_id) DO UPDATE SET data = marketplace_docs.data || EXCLUDED.data, updated_at = NOW()',
              [op.col, op.id, JSON.stringify(op.data)],
            )
          } else {
            await client.query(
              'DELETE FROM marketplace_docs WHERE collection = $1 AND doc_id = $2',
              [op.col, op.id],
            )
          }
        }

        await client.query('COMMIT')
        return result
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {})
        throw error
      } finally {
        client.release()
      }
    },
  }
}

function createPostgresBucket() {
  return {
    file(name: string) {
      return {
        async save(buf: Buffer, opts?: { resumable?: boolean; metadata?: { contentType?: string } }) {
          const contentType = opts?.metadata?.contentType || 'application/octet-stream'
          await pool.query(
            'INSERT INTO marketplace_blobs (name, content_type, data_base64, size, updated_at) VALUES ($1, $2, $3, $4, NOW()) ON CONFLICT (name) DO UPDATE SET content_type = EXCLUDED.content_type, data_base64 = EXCLUDED.data_base64, size = EXCLUDED.size, updated_at = NOW()',
            [name, contentType, buf.toString('base64'), buf.length],
          )
        },
        async exists(): Promise<[boolean]> {
          const res = await pool.query('SELECT 1 FROM marketplace_blobs WHERE name = $1', [name])
          return [(res.rowCount ?? 0) > 0]
        },
        createReadStream() {
          const out = new PassThrough()
          void (async () => {
            try {
              const res = await pool.query<{ data_base64: string }>(
                'SELECT data_base64 FROM marketplace_blobs WHERE name = $1',
                [name],
              )
              const b64 = res.rows[0]?.data_base64
              if (!b64) {
                out.destroy(new Error('Document not found'))
                return
              }
              out.end(Buffer.from(b64, 'base64'))
            } catch (error) {
              out.destroy(error as Error)
            }
          })()
          return out
        },
        async delete() {
          await pool.query('DELETE FROM marketplace_blobs WHERE name = $1', [name])
        },
      }
    },
  }
}

const BLOB_CHUNK_BYTES = 512 * 1024
let storageBucketUnavailableUntil = 0
let loggedStorageFallback = false

function isStorageUnavailableError(error: unknown) {
  if (!error || typeof error !== 'object') return false
  const e = error as { code?: unknown; status?: unknown; message?: unknown }
  const msg = typeof e.message === 'string' ? e.message : ''
  return (
    e.code === 404 ||
    e.status === 404 ||
    msg.includes('does not exist') ||
    msg.includes('Bucket name not specified') ||
    msg.includes('storage.googleapis.com') ||
    msg.includes('has not been used') ||
    msg.includes('notFound') ||
    msg.includes('billing')
  )
}

function createSmartBucket(
  fs: ReturnType<typeof getFirestore>,
  getRawBucket: () => ReturnType<ReturnType<typeof getStorage>['bucket']>,
) {
  const col = () => fs.collection('privateBlobs')
  const keyFor = (name: string) => createHash('sha256').update(name).digest('hex')

  async function saveToFirestore(name: string, buf: Buffer, contentType?: string) {
    const key = keyFor(name)
    const metaRef = col().doc(key)
    const oldSnap = await metaRef.get()
    const oldData = oldSnap.exists ? (oldSnap.data() as { uploadId?: string; chunkCount?: number } | undefined) : undefined

    const uploadId = randomUUID()
    const chunks: Buffer[] = []
    for (let offset = 0; offset < buf.length; offset += BLOB_CHUNK_BYTES) {
      chunks.push(buf.subarray(offset, offset + BLOB_CHUNK_BYTES))
    }
    if (chunks.length === 0) chunks.push(Buffer.alloc(0))

    await Promise.all(
      chunks.map((chunk, index) =>
        col().doc(`${key}_${uploadId}_${index}`).set({
          blobId: key,
          uploadId,
          index,
          data: chunk.toString('base64'),
        }),
      ),
    )

    await metaRef.set({
      name,
      uploadId,
      chunkCount: chunks.length,
      size: buf.length,
      contentType: contentType || 'application/octet-stream',
      updatedAt: new Date().toISOString(),
    })

    if (oldData?.uploadId && oldData.chunkCount) {
      const cleanup = Array.from({ length: oldData.chunkCount }, (_, i) =>
        col().doc(`${key}_${oldData.uploadId}_${i}`).delete().catch(() => {}),
      )
      void Promise.all(cleanup)
    }
  }

  async function existsInFirestore(name: string) {
    const snap = await col().doc(keyFor(name)).get()
    return snap.exists
  }

  async function readFromFirestore(name: string) {
    const key = keyFor(name)
    const metaSnap = await col().doc(key).get()
    if (!metaSnap.exists) return null
    const meta = metaSnap.data() as { uploadId?: string; chunkCount?: number } | undefined
    if (!meta?.uploadId || !meta.chunkCount) return null
    const chunkSnaps = await Promise.all(
      Array.from({ length: meta.chunkCount }, (_, i) => col().doc(`${key}_${meta.uploadId}_${i}`).get()),
    )
    const parts: Buffer[] = []
    for (const snap of chunkSnaps) {
      const data = snap.data()?.data
      if (typeof data !== 'string') return null
      parts.push(Buffer.from(data, 'base64'))
    }
    return Buffer.concat(parts)
  }

  async function deleteFromFirestore(name: string) {
    const key = keyFor(name)
    const metaRef = col().doc(key)
    const metaSnap = await metaRef.get()
    if (!metaSnap.exists) return
    const meta = metaSnap.data() as { uploadId?: string; chunkCount?: number } | undefined
    if (meta?.uploadId && meta.chunkCount) {
      await Promise.all(
        Array.from({ length: meta.chunkCount }, (_, i) => col().doc(`${key}_${meta.uploadId}_${i}`).delete().catch(() => {})),
      )
    }
    await metaRef.delete().catch(() => {})
  }

  function markStorageUnavailable() {
    storageBucketUnavailableUntil = Date.now() + 60_000
    if (!loggedStorageFallback) {
      loggedStorageFallback = true
      console.warn('[JokiHub] Firebase Storage bucket unavailable; using private Firestore blob storage fallback.')
    }
  }

  return {
    file(name: string) {
      const rawFile = () => getRawBucket().file(name)
      return {
        async save(buf: Buffer, opts?: { resumable?: boolean; metadata?: { contentType?: string } }) {
          if (Date.now() >= storageBucketUnavailableUntil) {
            try {
              await rawFile().save(buf, opts)
              return
            } catch (error) {
              if (!isStorageUnavailableError(error)) throw error
              markStorageUnavailable()
            }
          }
          await saveToFirestore(name, buf, opts?.metadata?.contentType)
        },
        async exists(): Promise<[boolean]> {
          if (Date.now() >= storageBucketUnavailableUntil) {
            try {
              const [found] = await rawFile().exists()
              if (found) return [true]
            } catch (error) {
              if (!isStorageUnavailableError(error)) throw error
              markStorageUnavailable()
            }
          }
          return [await existsInFirestore(name)]
        },
        createReadStream() {
          const out = new PassThrough()
          void (async () => {
            try {
              if (Date.now() >= storageBucketUnavailableUntil) {
                try {
                  const file = rawFile()
                  const [found] = await file.exists()
                  if (found) {
                    const src = file.createReadStream()
                    src.on('error', err => out.destroy(err))
                    src.pipe(out)
                    return
                  }
                } catch (error) {
                  if (!isStorageUnavailableError(error)) {
                    out.destroy(error as Error)
                    return
                  }
                  markStorageUnavailable()
                }
              }
              const buf = await readFromFirestore(name)
              if (!buf) {
                out.destroy(new Error('Document not found'))
                return
              }
              out.end(buf)
            } catch (error) {
              out.destroy(error as Error)
            }
          })()
          return out
        },
        async delete() {
          if (Date.now() >= storageBucketUnavailableUntil) {
            await rawFile().delete().catch(() => {})
          }
          await deleteFromFirestore(name)
        },
      }
    },
  }
}

let firestoreInstance: ReturnType<typeof getFirestore>
let adminAuthInstance: ReturnType<typeof getAuth>
let storageInstance: ReturnType<typeof getStorage>
let bucketFn: () => ReturnType<ReturnType<typeof getStorage>['bucket']>

if (isSqlConfigured()) {
  firestoreInstance = createPostgresFirestore() as unknown as ReturnType<typeof getFirestore>
  adminAuthInstance = appletAdminAuth
  const pgBucket = createPostgresBucket()
  storageInstance = { bucket: () => pgBucket } as unknown as ReturnType<typeof getStorage>
  bucketFn = () => pgBucket as unknown as ReturnType<ReturnType<typeof getStorage>['bucket']>
} else if (hasAdminCredentials()) {
  const app = getApps()[0] ?? initializeApp({
    credential: createCredential(),
    storageBucket: process.env.FIREBASE_STORAGE_BUCKET?.trim() || undefined,
    projectId: process.env.FIREBASE_PROJECT_ID?.trim() || undefined,
  })
  firestoreInstance = getFirestore(app)
  adminAuthInstance = getAuth(app)
  storageInstance = getStorage(app)
  const smartBucket = createSmartBucket(
    firestoreInstance,
    () => storageInstance.bucket(process.env.FIREBASE_STORAGE_BUCKET?.trim() || undefined),
  )
  bucketFn = () => smartBucket as unknown as ReturnType<ReturnType<typeof getStorage>['bucket']>
} else {
  console.warn('[AI Studio] Cloud SQL & Firebase Admin credentials not configured — using in-memory stub')
  firestoreInstance = createInMemoryFirestore() as unknown as ReturnType<typeof getFirestore>
  adminAuthInstance = appletAdminAuth
  const memStorage = createInMemoryStorage()
  storageInstance = memStorage as unknown as ReturnType<typeof getStorage>
  bucketFn = memStorage.bucket as unknown as () => ReturnType<ReturnType<typeof getStorage>['bucket']>
}

export const firestore = firestoreInstance
export const adminAuth = adminAuthInstance
export const storage = storageInstance
export const bucket = bucketFn
export type FirestoreTx = Parameters<Parameters<typeof firestore.runTransaction>[0]>[0]
