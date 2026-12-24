// Trust phase 1 (T-032), pure: no server, no database.
// Written before the build, so these fail until it is done.
// Run: npx tsx qa/suites/professionals-unit.ts
//
// The rules for a named professional: who may move them between statuses,
// what must be on file before ALLIO verifies them, when a badge may show,
// and exactly what the badge may say. Made-up people only.
import { existsSync } from 'node:fs'

let pass = 0, fail = 0
const check = (n: string, ok: boolean, x: unknown = '') => (ok ? (pass++, console.log(`  PASS ${n}`)) : (fail++, console.log(`  FAIL ${n} ${typeof x === 'string' ? x : JSON.stringify(x)}`)))
const load = async <T>(p: string): Promise<T | null> => { try { return (await import(p)) as T } catch (e) { console.log(`  (could not load ${p}: ${(e as Error).message.split('\n')[0]})`); return null } }

type Status = 'invited' | 'pending' | 'needs_review' | 'verified' | 'expired' | 'suspended' | 'rejected'
type Actor = 'partner' | 'reviewer' | 'system'
type Doc = { kind: string; status?: string; issuedAt?: Date | string | null; expiresAt?: Date | string | null }
type Pro = { status: Status; services: string[]; documents: Doc[] }
type Lib = {
  PROFESSIONAL_STATUSES: readonly string[]
  canTransition: (from: Status, to: Status, actor: Actor) => boolean
  reasonRequired: (to: Status) => boolean
  credentialExpiry: (d: Doc) => Date | null
  requiredDocumentKinds: (services: string[], stage?: 'launch' | 'verified') => string[]
  missingForVerification: (p: { services: string[]; documents: Doc[] }, now?: Date, stage?: 'launch' | 'verified') => string[]
  effectiveStatus: (p: Pro, now?: Date, stage?: 'launch' | 'verified') => Status
  isAssignable: (p: Pro, now?: Date, stage?: 'launch' | 'verified') => boolean
  badgeChecks: (p: Pro, o: { businessRegistrationChecked: boolean }, now?: Date) => string[] | null
  expiringSoon: (docs: Doc[], now?: Date, days?: number) => Doc[]
  graceEndsAt: (from: Date, days?: number) => Date
}

const day = 86_400_000
const NOW = new Date('2026-12-21T10:00:00Z')
const ago = (d: number) => new Date(NOW.getTime() - d * day)
const ahead = (d: number) => new Date(NOW.getTime() + d * day)
const approved = (kind: string, extra: Partial<Doc> = {}): Doc => ({ kind, status: 'approved', ...extra })

async function main() {
  console.log('0. Where it lives')
  check('src/lib/professionals.ts exists', existsSync('src/lib/professionals.ts'))
  const L = await load<Lib>('../../src/lib/professionals')
  if (!L) { console.log(`${pass} passed, ${fail} failed`); process.exit(1) }

  console.log('1. Statuses')
  check('the seven statuses', JSON.stringify([...L.PROFESSIONAL_STATUSES].sort()) === JSON.stringify(['expired', 'invited', 'needs_review', 'pending', 'rejected', 'suspended', 'verified']), L.PROFESSIONAL_STATUSES)

  console.log('2. Who may change a status')
  const t = L.canTransition
  check('a partner can submit an invited professional', t('invited', 'pending', 'partner'))
  check('a partner can resubmit after being asked for more', t('needs_review', 'pending', 'partner'))
  check('a partner can resubmit after a certificate lapsed', t('expired', 'pending', 'partner'))
  for (const from of ['invited', 'pending', 'needs_review', 'expired', 'suspended', 'rejected'] as Status[]) check(`a partner can never make someone verified (from ${from})`, !t(from, 'verified', 'partner'))
  check('a partner cannot reinstate or suspend', !t('suspended', 'verified', 'partner') && !t('verified', 'suspended', 'partner'))
  check('a reviewer can verify a pending professional', t('pending', 'verified', 'reviewer'))
  check('a reviewer can ask for more or reject', t('pending', 'needs_review', 'reviewer') && t('pending', 'rejected', 'reviewer') && t('needs_review', 'rejected', 'reviewer'))
  check('a reviewer can suspend and reinstate', t('verified', 'suspended', 'reviewer') && t('suspended', 'verified', 'reviewer'))
  check('nobody is verified straight from invited', !t('invited', 'verified', 'reviewer') && !t('invited', 'verified', 'system'))
  check('a lapsed certificate means resubmitting, not a quiet re-verify', !t('expired', 'verified', 'reviewer'))
  check('a rejected professional stays rejected', !t('rejected', 'verified', 'reviewer') && !t('rejected', 'pending', 'partner'))
  check('only the system moves verified to expired', t('verified', 'expired', 'system') && !t('verified', 'expired', 'partner') && !t('verified', 'expired', 'reviewer'))
  check('the system can never verify', !t('pending', 'verified', 'system') && !t('suspended', 'verified', 'system'))
  check('asking for more, rejecting and suspending need a reason', ['needs_review', 'rejected', 'suspended'].every((s) => L.reasonRequired(s as Status)))
  check('verifying and submitting do not', !L.reasonRequired('verified') && !L.reasonRequired('pending'))

  console.log('3. What is on file, and when it lapses')
  check('a police certificate lapses 12 months after it was issued', L.credentialExpiry({ kind: 'police_clearance', issuedAt: new Date('2026-03-10T00:00:00Z') })?.toISOString().slice(0, 10) === '2027-03-10')
  check('an expiry date on the document wins', L.credentialExpiry({ kind: 'police_clearance', issuedAt: new Date('2026-03-10T00:00:00Z'), expiresAt: new Date('2026-09-01T00:00:00Z') })?.toISOString().slice(0, 10) === '2026-09-01')
  check('a government ID with no date never lapses on its own', L.credentialExpiry({ kind: 'government_id' }) === null)
  check('government ID and a photo are always required', ['government_id', 'photo'].every((k) => L.requiredDocumentKinds(['barber']).includes(k)))
  check('at launch a police certificate is not required', !L.requiredDocumentKinds(['barber']).includes('police_clearance'))
  check('at the verified stage it is', L.requiredDocumentKinds(['barber'], 'verified').includes('police_clearance'))
  check('chefs, massage therapists and trainers need their training certificate', ['private_chef', 'massage_spa', 'personal_training'].every((s) => L.requiredDocumentKinds([s]).includes('trade_certificate')))
  check('a barber does not', !L.requiredDocumentKinds(['barber']).includes('trade_certificate'))
  const full = { services: ['barber'], documents: [approved('government_id'), approved('photo')] }
  check('complete: nothing missing', L.missingForVerification(full, NOW).length === 0, L.missingForVerification(full, NOW))
  check('no photo: asked for the photo', L.missingForVerification({ ...full, documents: [approved('government_id')] }, NOW).some((m) => /photo/i.test(m)))
  check('no ID: asked for the ID', L.missingForVerification({ ...full, documents: [approved('photo')] }, NOW).some((m) => /government id/i.test(m)))
  const lapsed = { ...full, documents: [approved('government_id', { expiresAt: ago(2) }), approved('photo')] }
  check('an expired document is reported as expired', L.missingForVerification(lapsed, NOW).some((m) => /expired/i.test(m)), L.missingForVerification(lapsed, NOW))
  check('a police certificate over 12 months old counts as expired', L.missingForVerification({ ...full, documents: [...full.documents, approved('police_clearance', { issuedAt: ago(400) })] }, NOW, 'verified').some((m) => /expired/i.test(m)))
  check('a recent police certificate is accepted at the verified stage', L.missingForVerification({ ...full, documents: [...full.documents, approved('police_clearance', { issuedAt: ago(30) })] }, NOW, 'verified').length === 0)

  console.log('4. A lapse is noticed straight away')
  const ok: Pro = { status: 'verified', services: ['barber'], documents: [approved('government_id'), approved('photo')] }
  check('a verified professional with valid documents is verified', L.effectiveStatus(ok, NOW) === 'verified')
  const gone: Pro = { ...ok, documents: [approved('government_id', { expiresAt: ago(1) }), approved('photo')] }
  check('the same person is expired the moment a document lapses', L.effectiveStatus(gone, NOW) === 'expired')
  check('and cannot be assigned', !L.isAssignable(gone, NOW) && L.isAssignable(ok, NOW))
  check('a suspended professional keeps that status and cannot be assigned', L.effectiveStatus({ ...ok, status: 'suspended' }, NOW) === 'suspended' && !L.isAssignable({ ...ok, status: 'suspended' }, NOW))
  check('only verified can be assigned', (['invited', 'pending', 'needs_review', 'expired', 'suspended', 'rejected'] as Status[]).every((s) => !L.isAssignable({ ...ok, status: s }, NOW)))
  check('expiry reminders cover the next 30 days', L.expiringSoon([approved('police_clearance', { issuedAt: ago(350) }), approved('government_id', { expiresAt: ahead(10) }), approved('photo')], NOW).length === 2)
  check('and not a document with a year to run', L.expiringSoon([approved('government_id', { expiresAt: ahead(300) })], NOW).length === 0)
  check('a document that has already lapsed is not "expiring soon"', L.expiringSoon([approved('government_id', { expiresAt: ago(3) })], NOW).length === 0)

  console.log('5. The badge says only what was recorded')
  check('no badge for anyone who is not verified', (['invited', 'pending', 'needs_review', 'expired', 'suspended', 'rejected'] as Status[]).every((s) => L.badgeChecks({ ...ok, status: s }, { businessRegistrationChecked: false }, NOW) === null))
  check('no badge once a document has lapsed', L.badgeChecks(gone, { businessRegistrationChecked: true }, NOW) === null)
  const plain = L.badgeChecks(ok, { businessRegistrationChecked: false }, NOW) ?? []
  check('ID reviewed is listed', plain.includes('Identity document reviewed'), plain)
  check('nothing about police or a business when none was recorded', !plain.some((c) => /police|business/i.test(c)), plain)
  const withPolice: Pro = { ...ok, documents: [...ok.documents, approved('police_clearance', { issuedAt: new Date('2026-10-03T00:00:00Z') })] }
  const full2 = L.badgeChecks(withPolice, { businessRegistrationChecked: true }, NOW) ?? []
  check('police certificate on file, with month and year', full2.includes('Police certificate on file (October 2026)'), full2)
  check('business registration checked, only when it was', full2.includes('Business registration checked') && !plain.includes('Business registration checked'))
  const unreviewed: Pro = { ...ok, documents: [{ kind: 'government_id', status: 'pending' }, approved('photo')] }
  check('a document nobody has reviewed is not claimed', !(L.badgeChecks(unreviewed, { businessRegistrationChecked: false }, NOW) ?? []).includes('Identity document reviewed'))
  const certs: Pro = { ...ok, services: ['private_chef'], documents: [...ok.documents, approved('trade_certificate')] }
  check('a training certificate is listed when on file', (L.badgeChecks(certs, { businessRegistrationChecked: false }, NOW) ?? []).includes('Training certificate on file'))
  check('no wording ever says safe, vetted, verified or background', ![plain, full2].flat().some((c) => /\b(safe|safety|vetted|verified|background)\b/i.test(c)))

  console.log('6. Moving current partners over')
  check('current partners get 30 days to add their people', L.graceEndsAt(new Date('2026-12-21T00:00:00Z')).toISOString().slice(0, 10) === '2027-01-20')
  check('the period can be set', L.graceEndsAt(new Date('2026-12-21T00:00:00Z'), 14).toISOString().slice(0, 10) === '2027-01-04')

  console.log(`${pass} passed, ${fail} failed`)
  process.exit(fail ? 1 : 0)
}
main()
