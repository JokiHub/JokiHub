import { createHash, createHmac, randomUUID, timingSafeEqual, randomInt } from 'node:crypto'
import { asc, count, eq } from 'drizzle-orm'
import { Readable } from 'node:stream'
import { bucket, firestore } from '../../db/index.js'
import { db, isSqlConfigured } from '../../src/db/index.js'
import { accounts as sqlAccounts, activity as sqlActivity, ledger as sqlLedger } from '../../src/db/schema.js'
import { type Account, type Actor, Problem, announce, configuration, ensure, fresh, getSignupBonusState, hasSignupBonusCapacity, id, isMissingIndexError, locked, recordSignupBonus, staff, text } from './market.js'

const documentLimit = 3 * 1024 * 1024
const previewLifetime = 120
const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10]
const documentPath = (production: boolean, docId: string) => `${production ? 'identity-documents' : 'identity-documents-preview'}/${docId}`
const version = (document: string) => createHash('sha256').update(document).digest('hex')
const signature = (document: string, viewer: string, owner: string, expires: number, production: boolean) =>
  createHmac('sha256', document).update(`${viewer}:${owner}:${expires}:${production}`).digest()

export async function verificationQueue(actor: Actor) {
  if (!actor.admin) return []
  if (isSqlConfigured()) {
    const rows = await db.select().from(sqlAccounts)
      .where(eq(sqlAccounts.kyc, 'pending'))
      .orderBy(asc(sqlAccounts.kycUpdated))
      .limit(100)
    return rows
      .filter(acc => !!acc.kycDocument && ['user', 'booster', 'merchant'].includes(acc.role))
      .map(acc => ({
        id: acc.id,
        name: acc.name,
        role: acc.role,
        fullName: acc.kycFullName,
        address: acc.kycAddress,
        postalCode: acc.kycPostalCode,
        nik: acc.kycNik,
        submitted: acc.kycUpdated?.toISOString() || null,
      }))
  }
  let rows: Account[]
  try {
    const snap = await firestore.collection('accounts')
      .where('kyc', '==', 'pending')
      .orderBy('kycUpdated', 'asc')
      .limit(100)
      .get()
    rows = snap.docs.map(doc => doc.data() as Account)
  } catch (error) {
    if (!isMissingIndexError(error)) throw error
    const snap = await firestore.collection('accounts')
      .where('kyc', '==', 'pending')
      .get()
    rows = snap.docs
      .map(doc => doc.data() as Account)
      .sort((a, b) => (a.kycUpdated || '').localeCompare(b.kycUpdated || ''))
      .slice(0, 100)
  }
  return rows
    .filter(acc => !!acc.kycDocument && ['user', 'booster', 'merchant'].includes(acc.role))
    .map(acc => ({
      id: acc.id,
      name: acc.name,
      role: acc.role,
      fullName: acc.kycFullName,
      address: acc.kycAddress,
      postalCode: acc.kycPostalCode,
      nik: acc.kycNik,
      submitted: acc.kycUpdated,
    }))
}

async function uploadIdentityRelational(actor: Actor, fullName: string, address: string, postalCode: string, nik: string, buffer: Buffer, type: string, production: boolean) {
  const document = randomUUID()
  const file = bucket().file(documentPath(production, document))
  let saved = false
  let previousDocument: string | null = null
  try {
    await file.save(buffer, { resumable: false, metadata: { contentType: type } })
    saved = true
    await db.transaction(async tx => {
      const [current] = await tx.select().from(sqlAccounts).where(eq(sqlAccounts.id, actor.id)).for('update').limit(1)
      ensure(current, 'Akun tidak ditemukan.', 404)
      ensure(!actor.admin && current.role !== 'assistant', 'Akun ini tidak dapat mengajukan verifikasi.', 403)
      ensure(current.kyc === 'unverified' || current.kyc === 'rejected', 'Dokumen tidak dapat dikirim pada status ini.', 409)
      const existingFullName = current.kycFullName?.trim() || ''
      const updateRequested = current.kyc === 'unverified' && !!current.kycDocument && !!current.kycReviewerId
      ensure(!existingFullName || existingFullName === fullName || updateRequested, 'Nama sesuai identitas tidak dapat diubah setelah pengajuan pertama.', 409)
      const [nikOwner] = await tx.select({ id: sqlAccounts.id }).from(sqlAccounts).where(eq(sqlAccounts.kycNik, nik)).limit(1)
      ensure(!nikOwner || nikOwner.id === current.id, 'NIK sudah terdaftar pada akun lain.', 409)
      previousDocument = current.kycDocument
      await tx.update(sqlAccounts).set({
        kyc: 'pending',
        kycFullName: updateRequested ? fullName : existingFullName || fullName,
        kycAddress: address,
        kycPostalCode: postalCode,
        kycNik: nik,
        kycDocument: document,
        kycDocumentType: type,
        kycRejection: null,
        kycReviewerId: null,
        kycUpdated: new Date(),
      }).where(eq(sqlAccounts.id, current.id))
      await tx.insert(sqlActivity).values({
        id: String(Date.now() * 1000 + randomInt(0, 1000)),
        accountId: current.id,
        transactionId: null,
        kind: 'verification',
        label: 'Dokumen identitas Anda sudah dikirim dan menunggu verifikasi admin.',
        createdAt: new Date(),
      })
    })
  } catch (error) {
    if (saved) await file.delete().catch(() => {})
    if ((error as { code?: string })?.code === '23505') throw new Problem('NIK sudah terdaftar pada akun lain.', 409)
    throw error
  }
  if (isSqlConfigured()) {
    const [updatedAccount] = await db.select().from(sqlAccounts).where(eq(sqlAccounts.id, actor.id)).limit(1)
    if (updatedAccount) {
      const accountRef = firestore.collection('accounts').doc(actor.id)
      const accountSnapshot = await accountRef.get()
      const accountData = {
        ...updatedAccount,
        kycUpdated: updatedAccount.kycUpdated?.toISOString() || null,
        lastSeenAt: updatedAccount.lastSeenAt?.toISOString() || null,
        lastActiveAt: updatedAccount.lastActiveAt?.toISOString() || null,
        roleUpdatedAt: updatedAccount.roleUpdatedAt?.toISOString() || null,
        signupBonusPaidAt: updatedAccount.signupBonusPaidAt?.toISOString() || null,
        boosterSignupBonusPaidAt: updatedAccount.boosterSignupBonusPaidAt?.toISOString() || null,
        createdAt: updatedAccount.createdAt.toISOString(),
      }
      if (accountSnapshot.exists) await accountRef.update(accountData)
      else await accountRef.set(accountData)
    }
  }
  if (previousDocument) await bucket().file(documentPath(production, previousDocument)).delete().catch(() => {})
}

export async function uploadIdentity(actor: Actor, request: Request, production: boolean) {
  ensure(!staff(actor), 'Akun ini tidak dapat mengajukan verifikasi.', 403)
  ensure(actor.kyc === 'unverified' || actor.kyc === 'rejected', 'Dokumen tidak dapat dikirim pada status ini.', 409)
  const contentType = request.headers.get('content-type')
  ensure(contentType && contentType.startsWith('multipart/form-data;') && request.body, 'Format unggahan tidak valid.', 415)
  const envelopeLimit = documentLimit + 65536
  ensure(Number(request.headers.get('content-length') || '0') <= envelopeLimit, 'Ukuran foto maksimal 3 MB.', 413)
  let received = 0
  const bounded = request.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      received += chunk.byteLength
      ensure(received <= envelopeLimit, 'Ukuran foto maksimal 3 MB.', 413)
      controller.enqueue(chunk)
    },
  }))
  const form = await new Response(bounded, { headers: { 'Content-Type': contentType } }).formData().catch(() => null)
  ensure(received <= envelopeLimit, 'Ukuran foto maksimal 3 MB.', 413)
  const fullName = text(form?.get('fullName'), 100, 2)
  const address = text(form?.get('address'), 300, 8)
  const postalCode = text(form?.get('postalCode'), 5, 5)
  const nik = text(form?.get('nik'), 16, 16)
  ensure(/^\d{5}$/.test(postalCode), 'Kode pos harus terdiri dari 5 angka.')
  ensure(/^\d{16}$/.test(nik), 'NIK harus terdiri dari 16 angka.')
  const file = form?.get('document')
  ensure(file instanceof File && file.size > 8, 'Pilih foto KTP atau identitas resmi.')
  ensure(file.size <= documentLimit, 'Ukuran foto maksimal 3 MB.', 413)
  const buffer = Buffer.from(await file.arrayBuffer())
  const header = new Uint8Array(buffer.subarray(0, 8))
  const type = pngSignature.every((byte, index) => header[index] === byte) ? 'image/png' : header[0] === 255 && header[1] === 216 && header[2] === 255 ? 'image/jpeg' : null
  ensure(type, 'Gunakan foto JPEG atau PNG.', 415)
  if (isSqlConfigured()) {
    await uploadIdentityRelational(actor, fullName, address, postalCode, nik, buffer, type, production)
    return
  }

  const document = randomUUID()
  const storageFile = bucket().file(documentPath(production, document))
  const previous = await locked(async tx => {
    const current = await fresh(tx, actor)
    ensure(!staff(current), 'Akun ini tidak dapat mengajukan verifikasi.', 403)
    ensure(current.kyc === 'unverified' || current.kyc === 'rejected', 'Dokumen tidak dapat dikirim pada status ini.', 409)
    const existingFullName = current.kycFullName?.trim() || ''
    const updateRequested = current.kyc === 'unverified' && !!current.kycDocument && !!current.kycReviewerId
    ensure(!existingFullName || existingFullName === fullName || updateRequested, 'Nama sesuai identitas tidak dapat diubah setelah pengajuan pertama.', 409)
    const nikRef = firestore.collection('kycNiks').doc(nik)
    const nikSnap = await tx.get(nikRef)
    ensure(!nikSnap.exists || nikSnap.data()?.accountId === current.id, 'NIK sudah terdaftar pada akun lain.', 409)

    const previousDocument = current.kycDocument
    await storageFile.save(buffer, { resumable: false, metadata: { contentType: type } })

    tx.set(nikRef, { accountId: current.id })
    tx.update(firestore.collection('accounts').doc(current.id), {
      kyc: 'pending', kycFullName: updateRequested ? fullName : existingFullName || fullName, kycAddress: address, kycPostalCode: postalCode,
      kycNik: nik, kycDocument: document, kycDocumentType: type, kycRejection: null,
      kycReviewerId: null, kycUpdated: new Date().toISOString(),
    })
    announce(tx, [current.id], 'admin_queue', 'Dokumen identitas baru menunggu verifikasi admin.')
    return previousDocument
  })
  if (previous) await bucket().file(documentPath(production, previous)).delete().catch(() => {})
}

async function accessDocument(actor: Actor, accountId: string) {
  const owner = id(accountId)
  ensure(actor.admin || actor.id === owner, 'Dokumen tidak ditemukan.', 404)
  if (isSqlConfigured()) {
    const [account] = await db.select().from(sqlAccounts).where(eq(sqlAccounts.id, owner)).limit(1)
    ensure(account?.kycDocument && account.kycDocumentType, 'Dokumen tidak ditemukan.', 404)
    return { owner, document: account.kycDocument, type: account.kycDocumentType, status: account.kyc }
  }
  const snap = await firestore.collection('accounts').doc(owner).get()
  const account = snap.data() as Account | undefined
  ensure(account?.kycDocument && account.kycDocumentType, 'Dokumen tidak ditemukan.', 404)
  return { owner, document: account.kycDocument, type: account.kycDocumentType, status: account.kyc }
}

export async function identityPreview(actor: Actor, accountId: string, production: boolean) {
  const { owner, document, status } = await accessDocument(actor, accountId)
  const [exists] = await bucket().file(documentPath(production, document)).exists()
  ensure(exists, 'Dokumen tidak tersedia pada lingkungan ini.', 404)
  const expires = Math.floor(Date.now() / 1000) + previewLifetime
  const proof = signature(document, actor.id, owner, expires, production).toString('hex')
  return { url: `/api/verification/${owner}/document?expires=${expires}&proof=${proof}`, version: version(document), status }
}

export async function viewIdentity(actor: Actor, accountId: string, query: URLSearchParams, production: boolean) {
  const { owner, document, type } = await accessDocument(actor, accountId)
  const expires = Number(query.get('expires'))
  const proof = query.get('proof') || ''
  ensure(Number.isSafeInteger(expires) && expires > Math.floor(Date.now() / 1000) && /^[a-f0-9]{64}$/.test(proof) && timingSafeEqual(new Uint8Array(signature(document, actor.id, owner, expires, production)), new Uint8Array(Buffer.from(proof, 'hex'))), 'Tautan dokumen tidak valid atau sudah kedaluwarsa.', 403)
  const file = bucket().file(documentPath(production, document))
  const [exists] = await file.exists()
  ensure(exists, 'Dokumen tidak tersedia pada lingkungan ini.', 404)
  const stream = Readable.toWeb(file.createReadStream()) as ReadableStream
  return new Response(stream, {
    headers: {
      'Content-Type': type,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Referrer-Policy': 'no-referrer',
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
  })
}

async function reviewIdentityRelational(actor: Actor, owner: string, decision: 'approve' | 'reject', reason: string | null, expectedVersion: unknown, production: boolean) {
  const config = await configuration()
  await db.transaction(async tx => {
    const [admin] = await tx.select().from(sqlAccounts).where(eq(sqlAccounts.id, actor.id)).for('update').limit(1)
    ensure(admin && actor.admin, 'Akses khusus admin.', 403)
    const [account] = await tx.select().from(sqlAccounts).where(eq(sqlAccounts.id, owner)).for('update').limit(1)
    ensure(account?.kycDocument && account.kyc === 'pending' && account.role !== 'assistant' && version(account.kycDocument) === expectedVersion, 'Pengajuan telah berubah atau tidak lagi menunggu pemeriksaan.', 409)
    const [exists] = await bucket().file(documentPath(production, account.kycDocument)).exists()
    ensure(exists, 'Dokumen tidak tersedia pada lingkungan ini.', 404)

    const isBooster = account.role === 'booster'
    const bonusState = isBooster
      ? getSignupBonusState({
          signupBonusEnabled: config.boosterSignupBonusEnabled,
          signupBonusAmount: config.boosterSignupBonusAmount,
          signupBonusStartDate: config.boosterSignupBonusStartDate,
          signupBonusEndDate: config.boosterSignupBonusEndDate,
        })
      : getSignupBonusState(config)
    const alreadyPaid = isBooster ? account.boosterSignupBonusPaid : account.signupBonusPaid
    const createdMs = account.createdAt ? new Date(account.createdAt).getTime() : 0
    const isNewMemberInPromo = Number.isFinite(createdMs) && createdMs >= bonusState.startMs && createdMs <= bonusState.endMs
    const limit = config.boosterSignupBonusRecipientLimit ?? 0
    const [bonusCount] = isBooster && limit > 0
      ? await tx.select({ value: count() }).from(sqlLedger).where(eq(sqlLedger.event, 'booster_signup_bonus'))
      : [{ value: 0 }]
    const grantBonus = decision === 'approve' && bonusState.active && bonusState.amount > 0 && isNewMemberInPromo
      && !alreadyPaid && (!isBooster || limit <= 0 || bonusCount.value < limit)
    const now = new Date()
    const patch: Record<string, unknown> = {
      kyc: decision === 'approve' ? 'approved' : 'rejected',
      kycUpdated: now,
      kycReviewerId: admin.id,
      kycRejection: reason,
    }
    if (grantBonus) {
      const nextAvailable = account.available + bonusState.amount
      ensure(Number.isSafeInteger(nextAvailable) && nextAvailable >= 0, 'Saldo melebihi batas.', 409)
      Object.assign(patch, isBooster
        ? { available: nextAvailable, boosterSignupBonusPaid: true, boosterSignupBonusAmount: bonusState.amount, boosterSignupBonusPaidAt: now }
        : { available: nextAvailable, signupBonusPaid: true, signupBonusAmount: bonusState.amount, signupBonusPaidAt: now })
      const bonusEvent = isBooster ? 'booster_signup_bonus' : 'signup_bonus'
      await tx.insert(sqlLedger).values([
        { id: randomUUID(), transactionId: null, accountId: owner, event: bonusEvent, available: bonusState.amount, held: 0, createdAt: now, metadata: {} },
        { id: randomUUID(), transactionId: null, accountId: null, event: `${bonusEvent}_promo`, available: -bonusState.amount, held: 0, createdAt: now, metadata: {} },
      ])
    }
    await tx.update(sqlAccounts).set(patch).where(eq(sqlAccounts.id, owner))
    const label = decision === 'approve'
      ? grantBonus ? `Verifikasi identitas disetujui. Bonus pendaftaran sebesar Rp${new Intl.NumberFormat('id-ID').format(bonusState.amount)} masuk ke saldo Anda.` : 'Verifikasi identitas disetujui.'
      : 'Verifikasi identitas ditolak. Lihat alasan di dashboard verifikasi.'
    await tx.insert(sqlActivity).values({
      id: String(Date.now() * 1000 + randomInt(0, 1000)),
      accountId: owner,
      transactionId: null,
      kind: 'verification',
      label,
      createdAt: now,
    })
  })
  const [updatedAccount] = await db.select().from(sqlAccounts).where(eq(sqlAccounts.id, owner)).limit(1)
  return updatedAccount
}

export async function reviewIdentity(actor: Actor, accountId: string, data: Record<string, unknown>, production: boolean) {
  ensure(actor.admin, 'Akses khusus admin.', 403)
  const owner = id(accountId)
  ensure(owner !== actor.id, 'Anda tidak dapat memeriksa dokumen sendiri.', 403)
  const decision = data.decision
  ensure(decision === 'approve' || decision === 'reject', 'Keputusan verifikasi tidak valid.')
  const reason = decision === 'reject' ? text(data.reason, 500, 1) : null
  if (isSqlConfigured()) {
    const reviewedAccount = await reviewIdentityRelational(actor, owner, decision, reason, data.version, production)
    if (reviewedAccount) {
      const accountRef = firestore.collection('accounts').doc(owner)
      const accountSnapshot = await accountRef.get()
      const accountData = {
        ...reviewedAccount,
        kycUpdated: reviewedAccount.kycUpdated?.toISOString() || null,
        lastSeenAt: reviewedAccount.lastSeenAt?.toISOString() || null,
        lastActiveAt: reviewedAccount.lastActiveAt?.toISOString() || null,
        roleUpdatedAt: reviewedAccount.roleUpdatedAt?.toISOString() || null,
        signupBonusPaidAt: reviewedAccount.signupBonusPaidAt?.toISOString() || null,
        boosterSignupBonusPaidAt: reviewedAccount.boosterSignupBonusPaidAt?.toISOString() || null,
        createdAt: reviewedAccount.createdAt.toISOString(),
      }
      if (accountSnapshot.exists) await accountRef.update(accountData)
      else await accountRef.set(accountData)
    }
    return
  }
  await locked(async tx => {
    const admin = await fresh(tx, actor)
    const accRef = firestore.collection('accounts').doc(owner)
    const [snap, config] = await Promise.all([tx.get(accRef), configuration(tx)])
    const account = snap.data() as Account | undefined
    ensure(account?.kycDocument && account.kyc === 'pending' && account.role !== 'assistant' && version(account.kycDocument) === data.version, 'Pengajuan telah berubah atau tidak lagi menunggu pemeriksaan.', 409)
    const isBooster = account.role === 'booster'
    const bonusState = isBooster
      ? getSignupBonusState({
          signupBonusEnabled: config.boosterSignupBonusEnabled,
          signupBonusAmount: config.boosterSignupBonusAmount,
          signupBonusStartDate: config.boosterSignupBonusStartDate,
          signupBonusEndDate: config.boosterSignupBonusEndDate,
        })
      : getSignupBonusState(config)
    const bonusNiksCollection = isBooster ? 'boosterSignupBonusNiks' : 'signupBonusNiks'
    const nikId = account.kycNik && isBooster ? createHash('sha256').update(account.kycNik).digest('hex') : account.kycNik
    const nikBonusRef = account.kycNik ? firestore.collection(bonusNiksCollection).doc(nikId!) : null
    const nikBonusSnap = decision === 'approve' && nikBonusRef ? await tx.get(nikBonusRef) : null
    const [exists] = await bucket().file(documentPath(production, account.kycDocument)).exists()
    ensure(exists, 'Dokumen tidak tersedia pada lingkungan ini.', 404)

    const nowMs = Date.now()
    const nowIso = new Date(nowMs).toISOString()
    const createdMs = account.createdAt ? new Date(account.createdAt).getTime() : 0
    const isNewMemberInPromo = Number.isFinite(createdMs) && createdMs >= bonusState.startMs && createdMs <= bonusState.endMs
    const alreadyPaid = isBooster ? account.boosterSignupBonusPaid : account.signupBonusPaid
    const hasCapacity = decision === 'approve'
      ? await hasSignupBonusCapacity(tx, isBooster ? 'booster' : 'member', config.boosterSignupBonusRecipientLimit ?? 0)
      : false
    const grantBonus = decision === 'approve'
      && hasCapacity
      && bonusState.active
      && bonusState.amount > 0
      && isNewMemberInPromo
      && !alreadyPaid
      && (!nikBonusSnap || !nikBonusSnap.exists)

    const patch: Record<string, unknown> = {
      kyc: decision === 'approve' ? 'approved' : 'rejected',
      kycUpdated: nowIso,
      kycReviewerId: admin.id,
      kycRejection: reason,
    }
    if (grantBonus) Object.assign(patch, recordSignupBonus(tx, account, bonusState.amount, nowIso, isBooster ? 'booster' : 'member'))
    tx.update(accRef, patch)
    const approveMsg = grantBonus
      ? `Verifikasi identitas disetujui. Selamat! Bonus pendaftaran ${isBooster ? 'penjoki' : 'member baru'} sebesar Rp${new Intl.NumberFormat('id-ID').format(bonusState.amount)} masuk ke saldo Anda.`
      : 'Verifikasi identitas disetujui.'
    announce(tx, [owner], 'verification', decision === 'approve' ? approveMsg : 'Verifikasi identitas ditolak. Lihat alasan di dashboard verifikasi.')
  })
}
