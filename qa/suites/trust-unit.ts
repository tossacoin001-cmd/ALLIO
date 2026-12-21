// Trust phase 0 (T-031), pure: no server, no database.
// Written before the build, so these fail until it is done.
// Run: npx tsx qa/suites/trust-unit.ts
//
// The rule: ALLIO only says it checked what it actually checked. What is asked
// of partners, and what the site may claim, both come from src/lib/trust.ts, so
// tightening later is one change there and not a hunt through the pages.
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'

let pass = 0, fail = 0
const check = (n: string, ok: boolean, x: unknown = '') => (ok ? (pass++, console.log(`  PASS ${n}`)) : (fail++, console.log(`  FAIL ${n} ${typeof x === 'string' ? x : JSON.stringify(x)}`)))
const read = (p: string) => (existsSync(p) ? readFileSync(p, 'utf8') : '')
const load = async <T>(p: string): Promise<T | null> => { try { return (await import(p)) as T } catch (e) { console.log(`  (could not load ${p}: ${(e as Error).message.split('\n')[0]})`); return null } }

type Stage = 'launch' | 'verified'
type Trust = {
  TRUST_STAGE: Stage
  requiresPoliceCertificate: (stage?: Stage) => boolean
  professionalClaim: (p: { applicationApproved: boolean; documentsOnFile: string[] }) => string | null
}
type Req = {
  missingForSubmit: (app: unknown, stage?: Stage) => string[]
  partnerTypeSpec: (key: string) => { docs: { kind: string; required: unknown }[]; declarations: { key: string; text: string }[] } | undefined
}

async function main() {
  const trust = await load<Trust>('../../src/lib/trust')
  const req = await load<Req>('../../src/lib/partner-requirements')

  console.log('1. One place for the trust rules')
  check('src/lib/trust.ts exists and loads', !!trust)
  check('we open at the "launch" stage', trust?.TRUST_STAGE === 'launch', trust?.TRUST_STAGE)
  check('at launch a police certificate is not required', trust?.requiresPoliceCertificate() === false)
  check('at the "verified" stage it is required', trust?.requiresPoliceCertificate('verified') === true)

  console.log('2. Joining is easy at launch, and can be tightened later')
  const spec = req?.partnerTypeSpec('service_professional')
  const app = {
    partnerType: 'service_professional', legalForm: 'individual', businessName: 'Chef Amaka Kitchen', contactName: 'Amaka Obi',
    phone: '+234 801 234 5678', city: 'Lagos', about: 'Private dinners and weekend meal preparation for homes and stays across Lagos.', cacNumber: null,
    collections: ['private_chef'], declarations: Object.fromEntries((spec?.declarations ?? []).map((d) => [d.key, 'yes'])),
    documents: ['government_id', 'proof_of_address', 'portfolio', 'references', 'trade_certificate'].map((kind) => ({ kind, expiresAt: null })),
  }
  const now = req?.missingForSubmit(app) ?? ['not loaded']
  check('a professional can apply without a police certificate', now.length === 0, now)
  const later = req?.missingForSubmit(app, 'verified') ?? []
  check('the same application is incomplete at the "verified" stage', later.some((m) => /Police/.test(m)), later)
  check('the police certificate can still be uploaded now', !!spec?.docs.some((d) => d.kind === 'police_clearance'))
  for (const kind of ['government_id', 'proof_of_address', 'references']) {
    const m = req?.missingForSubmit({ ...app, documents: app.documents.filter((d) => d.kind !== kind) }) ?? []
    check(`${kind.replace(/_/g, ' ')} is still required`, m.length === 1, m)
  }

  console.log('3. A claim is only as strong as what is on file')
  const claim = trust?.professionalClaim
  check('professionalClaim exists', typeof claim === 'function')
  if (claim) {
    check('no approved application: no claim at all', claim({ applicationApproved: false, documentsOnFile: ['police_clearance'] }) === null)
    const plain = claim({ applicationApproved: true, documentsOnFile: ['government_id'] }) ?? ''
    check('approved, no police certificate: says reviewed, says nothing about police', /reviewed by ALLIO/i.test(plain) && !/police/i.test(plain), plain)
    const withCert = claim({ applicationApproved: true, documentsOnFile: ['government_id', 'police_clearance'] }) ?? ''
    check('certificate on file: says it is on file', /police character certificate on file/i.test(withCert), withCert)
    check('neither wording says "checked", "vetted", "verified" or "safe"', ![plain, withCert].some((c) => /checked|vetted|verified|safe/i.test(c)))
  }

  console.log('4. No page, email or chat answer claims more')
  // Claims ALLIO makes to the public. Partners' own promises in their
  // agreements and declarations are theirs, not ours, and are not scanned.
  const CLAIMS: [string, RegExp][] = [
    ['police or identity checked', /police[- ]?(character )?checked|identity[- ]and[- ]police|identity- and police/i],
    ['"vetted"', /\bvetted (by (us|ALLIO)|partners?|professionals?|chefs|residences|services|drivers|apartment|luxury|transport|teams)|(asset|owner and operator)[^.'"`]{0,30}\bvetted|independently vetted/i],
    ['"verified partner"', /verified partners?|every partner (is )?verified|partner is verified|partners? (are|is) verified/i],
  ]
  const PARTNER_OWN = ['lib/agreements.ts', 'lib/partner-requirements.ts', 'lib/trust.ts']
  const files = readdirSync('src', { recursive: true }).map(String).map((f) => f.replace(/\\/g, '/')).filter((f) => /\.(ts|tsx)$/.test(f) && !PARTNER_OWN.includes(f))
  for (const [name, re] of CLAIMS) {
    const hits = files.flatMap((f) => read(join('src', f)).split('\n').map((line, i) => (re.test(line) && !/^\s*(\/\/|\*)/.test(line) ? `${f}:${i + 1}` : '')).filter(Boolean))
    check(`no ${name} claim`, hits.length === 0, hits)
  }

  console.log('5. Agreements say the same as the site')
  type Ag = { agreementByKey: (k: string) => { version: string; clauses: { paragraphs: string[] }[] } | undefined }
  const services = (await load<Ag>('../../src/lib/agreements'))?.agreementByKey('schedule_services')
  const text = services?.clauses.flatMap((c) => c.paragraphs).join(' ') ?? ''
  check('the services schedule no longer says every attendee has a police certificate', !!text && !/identity, police character certificate and/.test(text))
  check('it says ALLIO may ask for one', /police character certificate (when|if) (we|ALLIO) asks?/i.test(text))
  check('its version moved on, because the wording changed', !!services && services.version !== '2.0', services?.version)
  check('substitutes still need approval', /substitute/i.test(text))

  console.log(`${pass} passed, ${fail} failed`)
  process.exit(fail ? 1 : 0)
}
main()
