// Professionals: loading, the partner's and the reviewer's actions, the public
// badge, and the daily job. The rules themselves live in lib/professionals.ts.
import { prisma } from '@/lib/prisma'
import { NextResponse } from 'next/server'
import { audit, getRole, getSession } from '@/lib/admin-auth'
import { sendEmail } from '@/lib/email'
import { getAppUrl } from '@/lib/utils'
import { renderEmail } from '@/lib/notify/layout'
import { ALLOWED_DOC_TYPES } from '@/lib/partner-requirements'
import { SERVER_UPLOAD_MAX_BYTES, readDocument } from '@/lib/partners'
import { SERVICE_KEYS } from '@/lib/taxonomy'
import { revalidateCatalog } from '@/lib/revalidate'
import {
  DOCUMENT_KINDS,
  badgeChecks,
  canTransition,
  credentialExpiry,
  documentLabel,
  effectiveStatus,
  expiringSoon,
  latestPerKind,
  missingForVerification,
  reasonRequired,
  type ProfessionalFacts,
} from '@/lib/professionals'

export class ProfessionalError extends Error {
  constructor(message: string, public status = 400, public extra: Record<string, unknown> = {}) {
    super(message)
  }
}

const docFields = { id: true, kind: true, fileName: true, contentType: true, size: true, issuedAt: true, expiresAt: true, status: true, createdAt: true } as const

// What a partner sees about one of their own people. The status is the
// effective one: a lapsed document shows as expired before the daily job runs.
export function presentProfessional<T extends { id: string; name: string; phone: string | null; services: string[]; status: string; statusReason: string | null; submittedAt: Date | null; documents: { id: string; kind: string; createdAt: Date; expiresAt: Date | null; issuedAt: Date | null; status: string }[] }>(p: T, now = new Date()) {
  return {
    id: p.id,
    name: p.name,
    phone: p.phone,
    services: p.services,
    status: effectiveStatus(p, now),
    storedStatus: p.status,
    reason: p.statusReason,
    submittedAt: p.submittedAt,
    missing: missingForVerification(p, now),
    documents: p.documents,
  }
}

export const professionalSelect = {
  id: true,
  name: true,
  phone: true,
  services: true,
  status: true,
  statusReason: true,
  submittedAt: true,
  documents: { select: docFields, orderBy: { createdAt: 'desc' as const } },
}

export async function loadOwnedProfessional(userId: string, id: string) {
  const p = await prisma.professional.findUnique({ where: { id }, select: { ...professionalSelect, partnerUserId: true } })
  return p && p.partnerUserId === userId ? p : null
}

const parseDate = (raw: unknown, label: string): Date | null => {
  const s = String(raw ?? '').trim()
  if (!s) return null
  const d = new Date(s)
  if (Number.isNaN(d.getTime())) throw new ProfessionalError(`${label} is not a valid date`)
  return d
}

export function checkProfessionalUpload(kind: string, file: File, issuedRaw: unknown, expiresRaw: unknown) {
  if (!(DOCUMENT_KINDS as readonly string[]).includes(kind)) throw new ProfessionalError('Unknown document type')
  if (!ALLOWED_DOC_TYPES.includes(file.type)) throw new ProfessionalError('Upload a PDF or a photo (JPG, PNG, WEBP, HEIC)')
  if (!file.size || file.size > SERVER_UPLOAD_MAX_BYTES) throw new ProfessionalError('Files must be under 4MB. Try a smaller photo or a compressed PDF.')
  if (kind === 'photo' && !file.type.startsWith('image/')) throw new ProfessionalError('The photo must be an image')
  const issuedAt = parseDate(issuedRaw, 'Issue date')
  const expiresAt = parseDate(expiresRaw, 'Expiry date')
  if (issuedAt && issuedAt.getTime() > Date.now() + 86_400_000) throw new ProfessionalError('The issue date cannot be in the future')
  return { issuedAt, expiresAt }
}

// Partner: send a professional for review. Everything required must be on
// file and current first.
export async function submitProfessional(userId: string, id: string) {
  const p = await loadOwnedProfessional(userId, id)
  if (!p) throw new ProfessionalError('Not found', 404)
  if (!canTransition(p.status, 'pending', 'partner')) throw new ProfessionalError(p.status === 'pending' ? 'Already with our team for review' : `A professional who is ${p.status.replace('_', ' ')} cannot be submitted`, 409)
  const missing = missingForVerification(p)
  if (missing.length) throw new ProfessionalError('Add the missing documents first', 400, { missing })
  await prisma.professional.update({ where: { id }, data: { status: 'pending', statusReason: null, submittedAt: new Date() } })
  await audit(userId, 'professional.submit', id)
  return 'pending' as const
}

export const REVIEW_ACTIONS = ['verify', 'request_info', 'reject', 'suspend', 'reinstate'] as const
export type ReviewAction = (typeof REVIEW_ACTIONS)[number]
const TARGET = { verify: 'verified', request_info: 'needs_review', reject: 'rejected', suspend: 'suspended', reinstate: 'verified' } as const

// Reviewer: move a professional to a new status, with a reason where the
// rules ask for one. Verifying (or reinstating) needs every required document
// on file and current, and marks the current documents as reviewed.
export async function reviewProfessional(reviewerId: string, id: string, action: ReviewAction, reasonRaw: unknown) {
  const p = await prisma.professional.findUnique({ where: { id }, select: { ...professionalSelect } })
  if (!p) throw new ProfessionalError('Not found', 404)
  const to = TARGET[action]
  const reason = String(reasonRaw ?? '').trim()
  if (action === 'reinstate' && p.status !== 'suspended') throw new ProfessionalError('Only a suspended professional can be reinstated', 409)
  if (reasonRequired(to) && !reason) throw new ProfessionalError('Give a reason')
  if (!canTransition(p.status, to, 'reviewer')) throw new ProfessionalError(`A professional who is ${p.status.replace('_', ' ')} cannot be moved to ${to.replace('_', ' ')}`, 409)
  if (to === 'verified') {
    const missing = missingForVerification(p)
    if (missing.length) throw new ProfessionalError('Required documents are missing or expired', 400, { missing })
  }
  await prisma.$transaction(async (tx) => {
    await tx.professional.update({
      where: { id },
      data: { status: to, statusReason: reasonRequired(to) ? reason : null, reviewedById: reviewerId, reviewedAt: new Date() },
    })
    if (to === 'verified') {
      const ids = latestPerKind(p.documents).map((d) => d.id)
      await tx.professionalDocument.updateMany({ where: { id: { in: ids } }, data: { status: 'approved' } })
    }
  })
  await audit(reviewerId, `professional.${action}`, id, { from: p.status, to, reason: reason || null })
  // Listing pages are cached for a few minutes: refresh them now so a badge
  // appears or disappears straight away.
  revalidateCatalog()
  return to
}

// ---------------------------------------------------------------------------
// The public badge
// ---------------------------------------------------------------------------

export type ListingBadge = { firstName: string; checks: string[] }

// Verified professionals behind a partner's listing, with only the checks that
// were recorded. Empty means show no badge at all.
// True when the partner is a registered company whose CAC certificate ALLIO approved.
export async function businessRegistrationChecked(ownerId: string): Promise<boolean> {
  const application = await prisma.partnerApplication.findUnique({
    where: { userId: ownerId },
    select: { status: true, legalForm: true, documents: { where: { kind: 'cac_certificate' }, select: { status: true } } },
  })
  return application?.status === 'approved' && application.legalForm === 'company' && application.documents.some((d) => d.status === 'approved')
}

export async function listingBadgesFor(ownerId: string | null, now = new Date()): Promise<ListingBadge[]> {
  if (!ownerId) return []
  const [pros, registered] = await Promise.all([
    prisma.professional.findMany({
      where: { partnerUserId: ownerId, status: 'verified' },
      select: { name: true, status: true, services: true, documents: { select: { kind: true, status: true, issuedAt: true, expiresAt: true, createdAt: true } } },
      orderBy: { createdAt: 'asc' },
    }),
    businessRegistrationChecked(ownerId),
  ])
  return pros.flatMap((p) => {
    const checks = badgeChecks(p as ProfessionalFacts, { businessRegistrationChecked: registered }, now)
    return checks && checks.length ? [{ firstName: p.name.trim().split(/\s+/)[0] || 'Professional', checks }] : []
  })
}

// ---------------------------------------------------------------------------
// The daily job
// ---------------------------------------------------------------------------

// Records lapses (verified, but a required document is missing or expired)
// and reminds partners about documents that run out within 30 days. A given
// reminder goes out at most once every two weeks.
export async function runProfessionalJobs(now = new Date()) {
  const pros = await prisma.professional.findMany({
    where: { status: 'verified' },
    select: { ...professionalSelect, partnerUserId: true },
  })
  let expired = 0
  let reminded = 0
  for (const p of pros) {
    if (p.status === 'verified' && canTransition('verified', 'expired', 'system') && effectiveStatus(p, now) === 'expired') {
      const done = await prisma.professional.updateMany({ where: { id: p.id, status: 'verified' }, data: { status: 'expired', statusReason: 'A required document has expired' } })
      if (done.count) {
        expired++
        await audit(null, 'professional.expired', p.id, { missing: missingForVerification(p, now) })
      }
    }
    const soon = expiringSoon(p.documents, now)
    if (!soon.length) continue
    const owner = await prisma.user.findUnique({ where: { id: p.partnerUserId }, select: { id: true, email: true, name: true } })
    if (!owner) continue
    const subject = `${p.name}: a document runs out soon`
    const since = new Date(now.getTime() - 14 * 86_400_000)
    if (await prisma.emailLog.findFirst({ where: { userId: owner.id, kind: 'professional_credential_expiring', subject, createdAt: { gte: since } }, select: { id: true } })) continue
    const lines = soon.map((d) => `${documentLabel(d.kind)}: ${credentialExpiry(d)?.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}`)
    const { html, text } = renderEmail({
      preheader: 'Upload the new one before it lapses so the checks on your listing stay up.',
      eyebrow: 'Document reminder',
      greeting: `A reminder, ${owner.name.split(/\s+/)[0] || 'there'}`,
      intro: `Something on file for ${p.name} runs out within 30 days. Once it lapses, the checks stop showing on your listing and ${p.name} cannot be assigned to bookings until a current one is uploaded.`,
      blocks: [
        { type: 'bullets', items: lines.map((t) => ({ text: t, tone: 'warn' as const })) },
        { type: 'cta', label: 'Open your professionals', url: `${getAppUrl()}/admin/people` },
      ],
      reason: 'You receive this because you are an ALLIO partner.',
      manageUrl: `${getAppUrl()}/account/notifications`,
    })
    try {
      await sendEmail({ to: owner.email, subject, text, html })
      await prisma.emailLog.create({ data: { userId: owner.id, to: owner.email, kind: 'professional_credential_expiring', subject, status: 'sent' } })
      reminded++
    } catch (err) {
      console.error('professional reminder failed:', err)
      await prisma.emailLog.create({ data: { userId: owner.id, to: owner.email, kind: 'professional_credential_expiring', subject, status: 'failed', error: String(err).slice(0, 500) } })
    }
  }
  if (expired) revalidateCatalog()
  return { checked: pros.length, expired, reminded }
}


// ---------------------------------------------------------------------------
// Route helpers
// ---------------------------------------------------------------------------

export const fail = (error: string, status = 400, extra: Record<string, unknown> = {}) => NextResponse.json({ error, ...extra }, { status })

export function failFrom(e: unknown) {
  if (e instanceof ProfessionalError) return fail(e.message, e.status, e.extra)
  throw e
}

// A signed-in partner, or the response to send back.
export async function partnerSession(): Promise<{ userId: string } | NextResponse> {
  const session = await getSession()
  if (!session) return fail('Sign in first', 401)
  if ((await getRole(session.user.id)) !== 'partner') return fail('Only partners can manage professionals', 403)
  return { userId: session.user.id }
}

export function cleanPerson(body: Record<string, unknown>, partial = false) {
  const out: { name?: string; phone?: string | null; services?: string[] } = {}
  if (!partial || 'name' in body) {
    const name = String(body.name ?? '').trim().replace(/\s+/g, ' ')
    if (name.length < 2 || name.length > 80) throw new ProfessionalError('Enter the professional’s full name')
    out.name = name
  }
  if ('phone' in body) {
    const phone = String(body.phone ?? '').trim()
    if (phone && !/^\+?[0-9 ()-]{7,20}$/.test(phone)) throw new ProfessionalError('Enter a reachable phone number')
    out.phone = phone || null
  }
  if (!partial || 'services' in body) {
    const services = Array.isArray(body.services) ? [...new Set(body.services.map(String))] : []
    if (!services.length) throw new ProfessionalError('Choose at least one service')
    if (services.some((s) => !SERVICE_KEYS.includes(s))) throw new ProfessionalError('Unknown service')
    out.services = services
  }
  return out
}

// One document, opened by its owner or an ALLIO reviewer (who logs the view).
export async function documentResponse(doc: { fileName: string; contentType: string; storage: string; blobPathname: string | null; data: Uint8Array | null }) {
  const body = await readDocument(doc)
  if (!body) return new NextResponse('File unavailable', { status: 410 })
  return new NextResponse(body as BodyInit, {
    headers: {
      'Content-Type': doc.contentType,
      'Content-Disposition': `inline; filename="${doc.fileName.replace(/"/g, '')}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      ...(doc.contentType === 'application/pdf' ? {} : { 'Content-Security-Policy': "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox" }),
    },
  })
}
