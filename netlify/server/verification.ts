import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { Readable } from 'node:stream'
import { bucket, firestore } from '../../db/index'
import { type Account, type Actor, announce, configuration, ensure, fresh, getSignupBonusState, id, isMissingIndexError, locked, staff, text } from './market'

const documentLimit = 3 * 1024 * 1024
const previewLifetime = 120
const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10]
const documentPath = (production: boolean, docId: string) => `${production ? 'identity-documents' : 'identity-documents-preview'}/${docId}`
const version = (document: string) => createHash('sha256').update(document).digest('hex')
const signature = (document: string, viewer: string, owner: string, expires: number, production: boolean) =>
  createHmac('sha256', document).update(`${viewer}:${owner}:${expires}:${production}`).digest()

export async function verificationQueue(actor: Actor) {
  if (!actor.admin) return []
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

  const document = randomUUID()
  const storageFile = bucket().file(documentPath(production, document))
  const previous = await locked(async tx => {
    const current = await fresh(tx, actor)
    ensure(!staff(current), 'Akun ini tidak dapat mengajukan verifikasi.', 403)
    ensure(current.kyc === 'unverified' || current.kyc === 'rejected', 'Dokumen tidak dapat dikirim pada status ini.', 409)
    const nikRef = firestore.collection('kycNiks').doc(nik)
    const nikSnap = await tx.get(nikRef)
    ensure(!nikSnap.exists || nikSnap.data()?.accountId === current.id, 'NIK sudah terdaftar pada akun lain.', 409)

    const previousDocument = current.kycDocument
    await storageFile.save(buffer, { resumable: false, metadata: { contentType: type } })

    tx.set(nikRef, { accountId: current.id })
    tx.update(firestore.collection('accounts').doc(current.id), {
      kyc: 'pending', kycFullName: fullName, kycAddress: address, kycPostalCode: postalCode,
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

export async function reviewIdentity(actor: Actor, accountId: string, data: Record<string, unknown>, production: boolean) {
  ensure(actor.admin, 'Akses khusus admin.', 403)
  const owner = id(accountId)
  ensure(owner !== actor.id, 'Anda tidak dapat memeriksa dokumen sendiri.', 403)
  const decision = data.decision
  ensure(decision === 'approve' || decision === 'reject', 'Keputusan verifikasi tidak valid.')
  const reason = decision === 'reject' ? text(data.reason, 500, 1) : null
  await locked(async tx => {
    const admin = await fresh(tx, actor)
    const accRef = firestore.collection('accounts').doc(owner)
    const [snap, config] = await Promise.all([tx.get(accRef), configuration(tx)])
    const account = snap.data() as Account | undefined
    ensure(account?.kycDocument && account.kyc === 'pending' && account.role !== 'assistant' && version(account.kycDocument) === data.version, 'Pengajuan telah berubah atau tidak lagi menunggu pemeriksaan.', 409)
    const nikBonusRef = account.kycNik ? firestore.collection('signupBonusNiks').doc(account.kycNik) : null
    const nikBonusSnap = decision === 'approve' && nikBonusRef ? await tx.get(nikBonusRef) : null
    const [exists] = await bucket().file(documentPath(production, account.kycDocument)).exists()
    ensure(exists, 'Dokumen tidak tersedia pada lingkungan ini.', 404)

    const nowMs = Date.now()
    const nowIso = new Date(nowMs).toISOString()
    const bonusState = getSignupBonusState(config, nowMs)
    const createdMs = account.createdAt ? new Date(account.createdAt).getTime() : 0
    const isNewMemberInPromo = Number.isFinite(createdMs) && createdMs >= bonusState.startMs && createdMs <= bonusState.endMs
    const grantBonus = decision === 'approve'
      && bonusState.active
      && bonusState.amount > 0
      && isNewMemberInPromo
      && !account.signupBonusPaid
      && (!nikBonusSnap || !nikBonusSnap.exists)

    const patch: Record<string, unknown> = {
      kyc: decision === 'approve' ? 'approved' : 'rejected',
      kycUpdated: nowIso,
      kycReviewerId: admin.id,
      kycRejection: reason,
    }
    if (grantBonus) {
      const nextAvail = (account.available || 0) + bonusState.amount
      ensure(nextAvail <= 9007199254740991, 'Saldo melebihi batas.', 409)
      patch.available = nextAvail
      patch.signupBonusPaid = true
      patch.signupBonusAmount = bonusState.amount
      patch.signupBonusPaidAt = nowIso
      if (nikBonusRef) tx.set(nikBonusRef, { accountId: owner, amount: bonusState.amount, createdAt: nowIso })
      const bonusLedgerRef = firestore.collection('ledger').doc(randomUUID())
      tx.set(bonusLedgerRef, { id: bonusLedgerRef.id, transactionId: null, accountId: owner, event: 'signup_bonus', available: bonusState.amount, held: 0, created: nowIso })
      const promoExpenseRef = firestore.collection('ledger').doc(randomUUID())
      tx.set(promoExpenseRef, { id: promoExpenseRef.id, transactionId: null, accountId: null, event: 'signup_bonus_promo', available: -bonusState.amount, held: 0, created: nowIso })
    }
    tx.update(accRef, patch)
    const approveMsg = grantBonus
      ? `Verifikasi identitas disetujui. Selamat! Bonus pendaftaran member baru sebesar Rp${new Intl.NumberFormat('id-ID').format(bonusState.amount)} masuk ke saldo Anda.`
      : 'Verifikasi identitas disetujui.'
    announce(tx, [owner], 'verification', decision === 'approve' ? approveMsg : 'Verifikasi identitas ditolak. Lihat alasan di dashboard verifikasi.')
  })
}
