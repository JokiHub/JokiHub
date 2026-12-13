import 'dotenv/config'
import { Pool } from 'pg'

type Doc = { collection: string; doc_id: string; data: Record<string, unknown> }
type Row = Record<string, unknown>
type Target = { table: string; fields: string[]; required: string[]; unique?: string[][] }

const targets: Record<string, Target> = {
  accounts: {
    table: 'accounts',
    fields: ['id', 'email', 'name', 'slug', 'bio', 'role', 'suspended', 'kyc', 'kycUpdated', 'kycFullName', 'kycAddress', 'kycPostalCode', 'kycNik', 'kycDocument', 'kycDocumentType', 'kycRejection', 'kycReviewerId', 'referralCode', 'referredBy', 'bank', 'banks', 'phone', 'whatsapp', 'telegram', 'depositFeeBps', 'withdrawalFeeBps', 'lastAlertId', 'advertised', 'merchantAdCreated', 'merchantMinDeposit', 'merchantMinWithdrawal', 'available', 'held', 'lastSeenAt', 'lastActiveAt', 'roleUpdatedAt', 'provider', 'signupBonusPaid', 'signupBonusAmount', 'signupBonusPaidAt', 'boosterSignupBonusPaid', 'boosterSignupBonusAmount', 'boosterSignupBonusPaidAt', 'createdAt'],
    required: ['email', 'slug', 'referralCode'],
    unique: [['email'], ['slug'], ['referralCode'], ['kycNik']],
  },
  listings: {
    table: 'listings',
    fields: ['id', 'sellerId', 'game', 'category', 'title', 'description', 'price', 'durationHours', 'active', 'listingType', 'bannerType', 'bannerUpdatedAt', 'promotedAt', 'promotedUntil', 'createdAt'],
    required: ['sellerId'],
  },
  settings: {
    table: 'market_settings',
    fields: ['id', 'feeBps', 'referralBps', 'cashEnabled', 'merchantMinDeposit', 'roleSwitchDays', 'bank', 'banks', 'adminAccountId', 'adminPhone', 'adminWhatsapp', 'adminTelegram', 'adminEmail', 'signupBonusEnabled', 'signupBonusAmount', 'signupBonusStartDate', 'signupBonusEndDate', 'boosterSignupBonusEnabled', 'boosterSignupBonusAmount', 'boosterSignupBonusStartDate', 'boosterSignupBonusEndDate', 'adPromoEnabled', 'adPromoPrice', 'adPromoDurationHours', 'promo', 'customDomain', 'customAuthDomain', 'androidPackageName', 'androidSha256'],
    required: ['id'],
  },
  transactions: {
    table: 'transactions',
    fields: ['id', 'key', 'kind', 'status', 'requesterId', 'partnerId', 'operatorId', 'listingId', 'listingType', 'title', 'detail', 'amount', 'holderId', 'beneficiaryId', 'fee', 'commission', 'referrerId', 'bank', 'banks', 'phone', 'durationHours', 'workDeadline', 'proofType', 'proofDigest', 'proofReviewedAt', 'bankReference', 'expiresAt', 'createdAt', 'updatedAt'],
    required: ['kind', 'requesterId', 'key'],
    unique: [['requesterId', 'key'], ['proofDigest'], ['bankReference']],
  },
  ledger: {
    table: 'ledger',
    fields: ['id', 'transactionId', 'accountId', 'event', 'available', 'held', 'createdAt'],
    required: ['event'],
  },
  activity: {
    table: 'activity',
    fields: ['id', 'accountId', 'transactionId', 'kind', 'label', 'createdAt'],
    required: ['accountId', 'kind'],
  },
  messages: {
    table: 'messages',
    fields: ['id', 'transactionId', 'authorId', 'body', 'createdAt'],
    required: ['transactionId', 'authorId'],
  },
  reviews: {
    table: 'reviews',
    fields: ['transactionId', 'buyerId', 'sellerId', 'rating', 'body', 'createdAt'],
    required: ['transactionId', 'buyerId', 'sellerId'],
  },
  tickets: {
    table: 'tickets',
    fields: ['id', 'accountId', 'subject', 'body', 'reply', 'closed', 'createdAt'],
    required: ['accountId'],
  },
}

const aliases: Record<string, Record<string, string>> = {
  accounts: { id: 'id', created: 'createdAt' },
  listings: { id: 'id', created: 'createdAt' },
  transactions: { id: 'id', key: 'key', created: 'createdAt', updated: 'updatedAt' },
  ledger: { id: 'id', created: 'createdAt', available: 'available', held: 'held' },
  activity: { id: 'id', created: 'createdAt' },
  messages: { id: 'id', created: 'createdAt' },
  reviews: { id: 'transactionId', created: 'createdAt' },
  tickets: { id: 'id', created: 'createdAt' },
}

const snake = (key: string) => key.replace(/[A-Z]/g, letter => `_${letter.toLowerCase()}`)
const columnName = (table: string, field: string) => {
  if (table === 'transactions' && field === 'key') return 'request_key'
  if (table === 'ledger' && field === 'available') return 'available_delta'
  if (table === 'ledger' && field === 'held') return 'held_delta'
  return snake(field)
}
const jsonCollections = new Set(['accounts', 'listings', 'settings', 'transactions', 'ledger', 'activity', 'messages', 'reviews', 'tickets'])
const dateFields = new Set(['kycUpdated', 'lastSeenAt', 'lastActiveAt', 'roleUpdatedAt', 'signupBonusPaidAt', 'boosterSignupBonusPaidAt', 'bannerUpdatedAt', 'promotedAt', 'promotedUntil', 'workDeadline', 'proofReviewedAt', 'expiresAt', 'createdAt', 'updatedAt', 'created', 'updated'])

function projectDocument(doc: Doc): { target: Target; row: Row } | null {
  const target = targets[doc.collection]
  if (!target) return null
  const aliasesForCollection = aliases[doc.collection] || {}
  const row: Row = {}
  const known = new Set<string>()
  if (doc.collection === 'settings') {
    row.id = 1
    known.add('id')
  }
  for (const field of target.fields) {
    const sourceKey = Object.keys(doc.data).find(key => (aliasesForCollection[key] || key) === field)
    let value = sourceKey ? doc.data[sourceKey] : undefined
    if ((field === 'id' || field === 'transactionId') && doc.collection !== 'settings') value ??= doc.doc_id
    if (field === 'key') value ??= ''
    if (value === undefined) continue
    if (['id', 'transactionId', 'key', 'requesterId', 'partnerId', 'operatorId', 'listingId', 'holderId', 'beneficiaryId', 'referrerId', 'accountId', 'sellerId', 'buyerId', 'authorId'].includes(field) && value !== null) value = String(value)
    if (['available', 'held', 'price', 'amount', 'fee', 'commission', 'merchantMinDeposit', 'merchantMinWithdrawal', 'signupBonusAmount', 'boosterSignupBonusAmount', 'lastAlertId', 'depositFeeBps', 'withdrawalFeeBps', 'durationHours', 'rating'].includes(field) && value !== null) {
      const number = Number(value)
      if (!Number.isSafeInteger(number)) throw new Error(`Invalid numeric field in ${doc.collection}`)
      value = number
    }
    if (dateFields.has(field) && value !== null) {
      if (value === '') value = null
      else if (!Number.isFinite(new Date(String(value)).getTime())) throw new Error(`Invalid date field in ${doc.collection}`)
    }
    row[columnName(target.table, field)] = value
    if (sourceKey) known.add(sourceKey)
  }
    const requiredMissing = target.required.some(field => row[columnName(target.table, field)] === undefined || row[columnName(target.table, field)] === null)

  if (requiredMissing) throw new Error(`Required field missing in ${doc.collection}`)
  const metadata = Object.fromEntries(Object.entries(doc.data).filter(([key]) => !known.has(key)))
  row.metadata = metadata
  return { target, row }
}

function duplicateCount(rows: Array<{ target: Target; row: Row }>) {
  const seen = new Set<string>()
  let duplicates = 0
  for (const { target, row } of rows) {
    for (const group of target.unique || []) {
      const values = group.map(field => row[columnName(target.table, field)])
      if (values.some(value => value === undefined || value === null || value === '')) continue
      const key = `${target.table}:${group.join(',')}:${JSON.stringify(values)}`
      if (seen.has(key)) duplicates += 1
      seen.add(key)
    }
  }
  return duplicates
}

async function main() {
  const connectionString = process.env.DATABASE_URL?.trim() || process.env.POSTGRES_URL?.trim() || process.env.POSTGRES_PRISMA_URL?.trim()
  if (!connectionString) throw new Error('DATABASE_URL is required.')
  const apply = process.argv.includes('--apply')
  const pool = new Pool({ connectionString, max: 2, connectionTimeoutMillis: 15000 })
  try {
    const { rows: docs } = await pool.query<Doc>('SELECT collection, doc_id, data FROM public.marketplace_docs ORDER BY collection, doc_id')
    const counts = new Map<string, number>()
    const converted: Array<{ target: Target; row: Row }> = []
    const auxiliary: Doc[] = []
    let invalid = 0
    for (const doc of docs) {
      counts.set(doc.collection, (counts.get(doc.collection) || 0) + 1)
      if (jsonCollections.has(doc.collection)) {
        try {
          const convertedDoc = projectDocument(doc)
          if (convertedDoc) converted.push(convertedDoc)
        } catch {
          invalid += 1
        }
      } else {
        auxiliary.push(doc)
      }
    }
    const duplicates = duplicateCount(converted)
    const sourceAccounts = converted.filter(item => item.target.table === 'accounts')
    const sourceLedger = converted.filter(item => item.target.table === 'ledger')
    const accountLedger = sourceLedger.filter(item => item.row.account_id !== null && item.row.account_id !== undefined)
    const sourceTransactions = converted.filter(item => item.target.table === 'transactions')
    const sumField = (items: Array<{ row: Row }>, field: string) => items.reduce((sum, item) => sum + Number(item.row[field] || 0), 0)
    const existingCounts: Record<string, number> = {}
    for (const table of [...new Set(Object.values(targets).map(target => target.table))]) {
      const result = await pool.query<{ count: string }>(`SELECT count(*)::text AS count FROM public.${table}`)
      existingCounts[table] = Number(result.rows[0]?.count || 0)
    }
    const sourceBalance = { available: sumField(sourceAccounts, 'available'), held: sumField(sourceAccounts, 'held') }
    const ledgerBalance = { available: sumField(sourceLedger, 'available_delta'), held: sumField(sourceLedger, 'held_delta') }
    const accountLedgerBalance = { available: sumField(accountLedger, 'available_delta'), held: sumField(accountLedger, 'held_delta') }
    const balanceMismatch = sourceBalance.available !== accountLedgerBalance.available || sourceBalance.held !== accountLedgerBalance.held
    const statusCounts: Record<string, number> = {}
    for (const item of sourceTransactions) {
      const status = String(item.row.status || 'pending')
      statusCounts[status] = (statusCounts[status] || 0) + 1
    }
    console.log(JSON.stringify({
      mode: apply ? 'apply' : 'dry-run',
      sourceDocuments: Object.fromEntries([...counts.entries()].sort(([a], [b]) => a.localeCompare(b))),
      relationalRows: Object.fromEntries(Object.keys(targets).map(collection => [collection, converted.filter(item => item.target.table === targets[collection].table).length])),
      auxiliaryRows: auxiliary.length,
      invalidRows: invalid,
      duplicateUniqueKeys: duplicates,
      existingRowsByTable: existingCounts,
      sourceBalances: sourceBalance,
      sourceLedgerTotals: { allEntries: { availableDelta: ledgerBalance.available, heldDelta: ledgerBalance.held }, accountEntries: accountLedgerBalance },
      balanceMismatch,
      sourceTransactionStatuses: statusCounts,
    }, null, 2))

    if (!apply) return
    if (invalid || duplicates || balanceMismatch) throw new Error('Backfill halted: resolve invalid rows, unique-key conflicts, or balance mismatches before applying.')

    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      for (const { target, row } of converted) {
        const columns = Object.keys(row)
        const params = columns.map(column => row[column])
        const placeholders = columns.map((column, index) => column === 'banks' || column === 'metadata' ? `$${index + 1}::jsonb` : `$${index + 1}`)
        for (let index = 0; index < columns.length; index += 1) {
          if (columns[index] === 'banks' || columns[index] === 'metadata') params[index] = JSON.stringify(params[index])
        }
        await client.query(
          `INSERT INTO public.${target.table} (${columns.join(', ')}) VALUES (${placeholders.join(', ')}) ON CONFLICT DO NOTHING`,
          params,
        )
      }
      for (const doc of auxiliary) {
        await client.query(
          'INSERT INTO public.marketplace_keys (namespace, key, data) VALUES ($1, $2, $3::jsonb) ON CONFLICT (namespace, key) DO NOTHING',
          [doc.collection, doc.doc_id, JSON.stringify(doc.data)],
        )
      }
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {})
      throw error
    } finally {
      client.release()
    }
    console.log('Backfill transaction committed. Source documents remain unchanged.')
  } finally {
    await pool.end()
  }
}

main().catch(error => {
  console.error('Relational backfill stopped:', error instanceof Error ? error.message : 'Unknown error')
  process.exitCode = 1
})
