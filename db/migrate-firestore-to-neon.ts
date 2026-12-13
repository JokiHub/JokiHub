import { cert, getApps, initializeApp } from 'firebase-admin/app'
import { getFirestore, type DocumentData } from 'firebase-admin/firestore'
import { getStorage } from 'firebase-admin/storage'
import { Pool } from 'pg'
import firebaseConfig from '../firebase-applet-config.json'

type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue }

function firestoreValue(value: unknown): JsonValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number') return value
  if (value instanceof Date) return value.toISOString()
  if (Buffer.isBuffer(value)) return value.toString('base64')
  if (Array.isArray(value)) return value.map(firestoreValue)
  if (value && typeof value === 'object') {
    const item = value as Record<string, unknown> & { toDate?: () => Date; path?: string }
    if (typeof item.toDate === 'function') return item.toDate().toISOString()
    if (typeof item.path === 'string' && item.constructor?.name === 'DocumentReference') return item.path
    return Object.fromEntries(Object.entries(item).map(([key, nested]) => [key, firestoreValue(nested)]))
  }
  return String(value)
}

async function copyDocument(pool: Pool, collection: string, id: string, data: DocumentData) {
  const safeData = firestoreValue(data)
  await pool.query(
    'INSERT INTO marketplace_docs (collection, doc_id, data, updated_at) VALUES ($1, $2, $3::jsonb, NOW()) ON CONFLICT (collection, doc_id) DO NOTHING',
    [collection, id, JSON.stringify(safeData)],
  )
}

async function main() {
  const databaseUrl = process.env.DATABASE_URL?.trim() || process.env.POSTGRES_URL?.trim()
  if (!databaseUrl) throw new Error('DATABASE_URL is required.')

  const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim()
  if (!serviceAccountJson) throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is required for the source export.')
  const serviceAccount = JSON.parse(serviceAccountJson) as {
    project_id?: string
    client_email?: string
    private_key?: string
  }
  if (!serviceAccount.project_id || !serviceAccount.client_email || !serviceAccount.private_key) {
    throw new Error('Firebase service account configuration is incomplete.')
  }

  const app = getApps()[0] ?? initializeApp({
    credential: cert({
      projectId: serviceAccount.project_id,
      clientEmail: serviceAccount.client_email,
      privateKey: serviceAccount.private_key.replace(/\\n/g, '\n'),
    }),
    projectId: serviceAccount.project_id || firebaseConfig.projectId,
    storageBucket: process.env.FIREBASE_STORAGE_BUCKET?.trim() || firebaseConfig.storageBucket || undefined,
  })
  const firestore = getFirestore(app)
  const pool = new Pool({ connectionString: databaseUrl, max: 4, connectionTimeoutMillis: 15000 })

  try {
    await pool.query('SELECT 1 FROM marketplace_docs LIMIT 0')
    await pool.query('SELECT 1 FROM marketplace_blobs LIMIT 0')

    const collections = await firestore.listCollections()
    let copiedDocuments = 0
    let skippedDocuments = 0
    let copiedBlobs = 0

    for (const collection of collections) {
      if (collection.id === 'privateBlobs') continue
      const snapshot = await collection.get()
      for (const doc of snapshot.docs) {
        const result = await pool.query(
          'INSERT INTO marketplace_docs (collection, doc_id, data, updated_at) VALUES ($1, $2, $3::jsonb, NOW()) ON CONFLICT (collection, doc_id) DO NOTHING',
          [collection.id, doc.id, JSON.stringify(firestoreValue(doc.data()))],
        )
        if (result.rowCount) copiedDocuments += 1
        else skippedDocuments += 1
      }
      console.log(`Migrated collection ${collection.id}: ${snapshot.size} source records.`)
    }

    const privateSnapshot = await firestore.collection('privateBlobs').get()
    const privateDocs = new Map(privateSnapshot.docs.map(doc => [doc.id, doc.data()]))
    const metadata = privateSnapshot.docs
      .map(doc => ({ id: doc.id, value: doc.data() }))
      .filter(item => typeof item.value.name === 'string' && Number.isSafeInteger(item.value.chunkCount))

    for (const item of metadata) {
      const name = String(item.value.name)
      const uploadId = String(item.value.uploadId || '')
      const chunkCount = Number(item.value.chunkCount)
      if (!uploadId || chunkCount < 1 || chunkCount > 10000 || !name || name.startsWith('/') || name.includes('..')) {
        throw new Error('A private file record has invalid migration metadata.')
      }
      const chunks: Buffer[] = []
      for (let index = 0; index < chunkCount; index += 1) {
        const chunk = privateDocs.get(`${item.id}_${uploadId}_${index}`)
        if (typeof chunk?.data !== 'string') throw new Error('A private file is missing one or more chunks.')
        chunks.push(Buffer.from(chunk.data, 'base64'))
      }
      const content = Buffer.concat(chunks)
      if (Number(item.value.size) !== content.length) throw new Error('A private file size did not match its metadata.')
      const result = await pool.query(
        'INSERT INTO marketplace_blobs (name, content_type, data_base64, size, updated_at) VALUES ($1, $2, $3, $4, NOW()) ON CONFLICT (name) DO NOTHING',
        [name, String(item.value.contentType || 'application/octet-stream'), content.toString('base64'), content.length],
      )
      if (result.rowCount) copiedBlobs += 1
    }

    const bucketName = process.env.FIREBASE_STORAGE_BUCKET?.trim() || firebaseConfig.storageBucket?.trim()
    if (bucketName) {
      const storageBucket = getStorage(app).bucket(bucketName)
      try {
        const [files] = await storageBucket.getFiles()
        for (const file of files) {
          const [content] = await file.download()
          const [fileMetadata] = await file.getMetadata()
          const result = await pool.query(
            'INSERT INTO marketplace_blobs (name, content_type, data_base64, size, updated_at) VALUES ($1, $2, $3, $4, NOW()) ON CONFLICT (name) DO NOTHING',
            [file.name, String(fileMetadata.contentType || 'application/octet-stream'), content.toString('base64'), content.length],
          )
          if (result.rowCount) copiedBlobs += 1
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : ''
        const code = error && typeof error === 'object' ? (error as { code?: unknown }).code : undefined
        if (code !== 404 && !message.includes('bucket does not exist') && !message.includes('Bucket name not specified')) throw error
        console.log('Firebase Storage bucket is unavailable; Firestore private-file fallback was used.')
      }
    }

    console.log(`Migrated ${copiedDocuments} documents; skipped ${skippedDocuments} existing documents; imported ${copiedBlobs} private files.`)
  } finally {
    await pool.end()
  }
}

main().catch(error => {
  console.error('Firestore to Neon migration failed:', error instanceof Error ? error.message : 'Unknown error')
  process.exitCode = 1
})
