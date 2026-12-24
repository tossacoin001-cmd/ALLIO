// The rules for a named professional: who may change their status, what must
// be on file before ALLIO verifies them, when they lapse, and exactly what the
// public badge may say. Pure: no database, no server. The same rules run in
// the routes, the daily job and the listing page.
import { requiresPoliceCertificate, type TrustStage } from '@/lib/trust'
import { partnerTypeSpec } from '@/lib/partner-requirements'

export const PROFESSIONAL_STATUSES = ['invited', 'pending', 'needs_review', 'verified', 'expired', 'suspended', 'rejected'] as const
export type ProfessionalStatus = (typeof PROFESSIONAL_STATUSES)[number]
export type Actor = 'partner' | 'reviewer' | 'system'

export type ProfessionalDoc = {
  kind: string
  status?: string | null
  issuedAt?: Date | string | null
  expiresAt?: Date | string | null
  createdAt?: Date | string | null
}
export type ProfessionalFacts = { status: ProfessionalStatus | string; services: string[]; documents: ProfessionalDoc[] }

export const DOCUMENT_KINDS = ['government_id', 'photo', 'police_clearance', 'trade_certificate'] as const

const LABEL: Record<string, string> = {
  government_id: 'Government ID',
  photo: 'Photo of the professional',
  police_clearance: 'Police character certificate',
  trade_certificate: 'Training or certification',
}
export const documentLabel = (kind: string) => LABEL[kind] ?? kind

// Current partners get this long to add their people before listings without
// a verified professional simply show no badge.
export const GRACE_DAYS = 30
export const GRACE_STARTS = new Date('2026-12-28T00:00:00Z')
export const graceEndsAt = (from: Date, days = GRACE_DAYS) => new Date(from.getTime() + days * 86_400_000)

// ---------------------------------------------------------------------------
// Status changes
// ---------------------------------------------------------------------------

const ALLOWED: Record<Actor, [ProfessionalStatus, ProfessionalStatus][]> = {
  partner: [['invited', 'pending'], ['needs_review', 'pending'], ['expired', 'pending']],
  reviewer: [
    ['pending', 'verified'],
    ['pending', 'needs_review'],
    ['pending', 'rejected'],
    ['needs_review', 'rejected'],
    ['verified', 'suspended'],
    ['suspended', 'verified'],
  ],
  system: [['verified', 'expired']],
}

export function canTransition(from: ProfessionalStatus | string, to: ProfessionalStatus | string, actor: Actor): boolean {
  return ALLOWED[actor].some(([f, t]) => f === from && t === to)
}

export const reasonRequired = (to: ProfessionalStatus | string) => to === 'needs_review' || to === 'rejected' || to === 'suspended'

// ---------------------------------------------------------------------------
// What is on file
// ---------------------------------------------------------------------------

const time = (d: Date | string | null | undefined) => (d ? new Date(d).getTime() : null)

// The newest upload of each kind is the one that counts.
export function latestPerKind<T extends ProfessionalDoc>(docs: T[]): T[] {
  const latest = new Map<string, { doc: T; at: number; i: number }>()
  docs.forEach((doc, i) => {
    const at = time(doc.createdAt) ?? 0
    const cur = latest.get(doc.kind)
    if (!cur || at > cur.at || (at === cur.at && i > cur.i)) latest.set(doc.kind, { doc, at, i })
  })
  return [...latest.values()].map((v) => v.doc)
}

// When a document stops counting: its own expiry, or for a police certificate
// 12 months after it was issued. A document with neither never lapses by itself.
export function credentialExpiry(d: ProfessionalDoc): Date | null {
  if (d.expiresAt) return new Date(d.expiresAt)
  if (d.kind === 'police_clearance' && d.issuedAt) {
    const x = new Date(d.issuedAt)
    x.setUTCFullYear(x.getUTCFullYear() + 1)
    return x
  }
  return null
}

const lapsed = (d: ProfessionalDoc, now: Date) => {
  const e = credentialExpiry(d)
  return !!e && e.getTime() <= now.getTime()
}

const TRAINING_FOR = new Set(partnerTypeSpec('service_professional')?.docs.find((d) => d.kind === 'trade_certificate')?.requiredFor ?? [])

export function requiredDocumentKinds(services: string[], stage?: TrustStage): string[] {
  return [
    'government_id',
    'photo',
    ...(requiresPoliceCertificate(stage) ? ['police_clearance'] : []),
    ...(services.some((s) => TRAINING_FOR.has(s)) ? ['trade_certificate'] : []),
  ]
}

// Plain sentences for the partner and the reviewer: what is still needed.
export function missingForVerification(p: { services: string[]; documents: ProfessionalDoc[] }, now = new Date(), stage?: TrustStage): string[] {
  const latest = new Map(latestPerKind(p.documents).map((d) => [d.kind, d]))
  const out: string[] = []
  for (const kind of requiredDocumentKinds(p.services, stage)) {
    const doc = latest.get(kind)
    if (!doc) out.push(`Upload: ${documentLabel(kind)}`)
    else if (lapsed(doc, now)) out.push(`${documentLabel(kind)} has expired, upload the current one`)
  }
  return out
}

// A verified professional whose required papers are missing or have lapsed is
// shown as expired straight away; the daily job then records it.
export function effectiveStatus(p: ProfessionalFacts, now = new Date(), stage?: TrustStage): ProfessionalStatus {
  if (p.status === 'verified' && missingForVerification(p, now, stage).length) return 'expired'
  return p.status as ProfessionalStatus
}

export const isAssignable = (p: ProfessionalFacts, now = new Date(), stage?: TrustStage) => effectiveStatus(p, now, stage) === 'verified'

// Documents that run out within the next `days` (not ones already lapsed).
export function expiringSoon(docs: ProfessionalDoc[], now = new Date(), days = 30): ProfessionalDoc[] {
  const limit = now.getTime() + days * 86_400_000
  return latestPerKind(docs).filter((d) => {
    const e = credentialExpiry(d)
    return !!e && e.getTime() > now.getTime() && e.getTime() <= limit
  })
}

// ---------------------------------------------------------------------------
// The badge
// ---------------------------------------------------------------------------

const monthYear = (d: Date | string) => new Date(d).toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })

// What a customer may be told about a professional: only checks that were
// recorded and are still current. Null means no badge at all. Never "safe".
export function badgeChecks(p: ProfessionalFacts, o: { businessRegistrationChecked: boolean }, now = new Date(), stage?: TrustStage): string[] | null {
  if (effectiveStatus(p, now, stage) !== 'verified') return null
  const latest = new Map(latestPerKind(p.documents).map((d) => [d.kind, d]))
  const current = (kind: string) => {
    const d = latest.get(kind)
    return d && d.status === 'approved' && !lapsed(d, now) ? d : null
  }
  const checks: string[] = []
  if (o.businessRegistrationChecked) checks.push('Business registration checked')
  if (current('government_id')) checks.push('Identity document reviewed')
  const police = current('police_clearance')
  if (police?.issuedAt) checks.push(`Police certificate on file (${monthYear(police.issuedAt)})`)
  if (current('trade_certificate')) checks.push('Training certificate on file')
  return checks
}
