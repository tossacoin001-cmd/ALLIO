// Trust phase 2 (T-033), pure: no server, no database.
// Written before the build, so these fail until it is done.
// Run: npx tsx qa/suites/assignments-unit.ts
//
// The rules for naming who is coming to a booking: who can be named, when a
// customer must approve, what the customer is shown, and how the booker, the
// person receiving the service and the on-site contact are kept apart.
// Made-up people only.
import { existsSync } from 'node:fs'

let pass = 0, fail = 0
const check = (n: string, ok: boolean, x: unknown = '') => (ok ? (pass++, console.log(`  PASS ${n}`)) : (fail++, console.log(`  FAIL ${n} ${typeof x === 'string' ? x : JSON.stringify(x)}`)))
const load = async <T>(p: string): Promise<T | null> => { try { return (await import(p)) as T } catch (e) { console.log(`  (could not load ${p}: ${(e as Error).message.split('\n')[0]})`); return null } }

type Doc = { kind: string; status?: string; issuedAt?: Date | string | null; expiresAt?: Date | string | null }
type Pro = { id: string; name: string; status: string; services: string[]; documents: Doc[] }
type Slot = { start: Date; end: Date }
type Check = { ok: true } | { ok: false; code: string; message: string }
type Lib = {
  ASSIGNMENT_STATUSES: readonly string[]
  ACTIVE_ASSIGNMENT_STATUSES: readonly string[]
  canTransitionAssignment: (from: string, to: string, actor: 'partner' | 'customer' | 'reviewer' | 'system') => boolean
  checkAssignable: (
    pro: Pro,
    booking: { subcategory: string | null; start: Date; end: Date; status: string },
    otherSlots: Slot[],
    now?: Date,
  ) => Check
  needsCustomerApproval: (hasCurrent: boolean) => boolean
  replacementNeeded: (current: { professional: Pro } | null, now?: Date) => boolean
  assignmentRequired: (stage?: 'launch' | 'verified') => boolean
  customerView: (pro: Pro, checks: string[], o?: { hasPhoto?: boolean }) => Record<string, unknown>
  cleanPeople: (raw: Record<string, unknown>) => { ok: true; value: Record<string, string | null> } | { ok: false; error: string }
}

const day = 86_400_000
const NOW = new Date('2026-12-21T10:00:00Z')
const ahead = (d: number, h = 0) => new Date(NOW.getTime() + d * day + h * 3_600_000)
const approved = (kind: string, extra: Partial<Doc> = {}): Doc => ({ kind, status: 'approved', ...extra })
const goodDocs = [approved('government_id'), approved('photo')]
const pro = (over: Partial<Pro> = {}): Pro => ({ id: 'pro-1', name: 'Amaka Obi', status: 'verified', services: ['barber'], documents: goodDocs, ...over })
const booking = (over: Partial<{ subcategory: string | null; start: Date; end: Date; status: string }> = {}) => ({ subcategory: 'barber', start: ahead(3), end: ahead(3, 2), status: 'confirmed', ...over })

async function main() {
  console.log('0. Where it lives')
  check('src/lib/assignments.ts exists', existsSync('src/lib/assignments.ts'))
  const lib = await load<Lib>('../../src/lib/assignments.ts')
  if (!lib) { console.log(`${pass} passed, ${fail + 1} failed`); process.exit(1) }

  console.log('1. Statuses, as the plan names them')
  check('the eight statuses', ['proposed', 'confirmed', 'en_route', 'arrived', 'started', 'completed', 'replaced', 'cancelled'].every((s) => lib.ASSIGNMENT_STATUSES.includes(s)) && lib.ASSIGNMENT_STATUSES.length === 8)
  check('active means still in play: not completed, replaced or cancelled', ['proposed', 'confirmed', 'en_route', 'arrived', 'started'].every((s) => lib.ACTIVE_ASSIGNMENT_STATUSES.includes(s)) && !['completed', 'replaced', 'cancelled'].some((s) => lib.ACTIVE_ASSIGNMENT_STATUSES.includes(s)))

  console.log('2. Who may move an assignment')
  const T = lib.canTransitionAssignment
  check('the system confirms a first naming', T('proposed', 'confirmed', 'system'))
  check('the customer can approve a replacement', T('proposed', 'confirmed', 'customer'))
  check('the customer can decline a replacement', T('proposed', 'cancelled', 'customer'))
  check('the partner can withdraw their own proposal', T('proposed', 'cancelled', 'partner'))
  check('the partner can NOT confirm their own proposal', !T('proposed', 'confirmed', 'partner'))
  check('a reviewer can cancel a confirmed assignment', T('confirmed', 'cancelled', 'reviewer'))
  check('the system replaces a confirmed one once the customer approves', T('confirmed', 'replaced', 'system'))
  check('the partner cannot mark one replaced', !T('confirmed', 'replaced', 'partner'))
  check('the customer cannot mark one replaced', !T('confirmed', 'replaced', 'customer'))
  for (const end of ['replaced', 'cancelled', 'completed']) check(`${end} goes nowhere`, ['proposed', 'confirmed', 'cancelled', 'replaced'].every((to) => !T(end, to, 'system')))
  check('an unknown status is refused', !T('proposed', 'banana', 'system') && !T('banana', 'confirmed', 'system'))

  console.log('3. Only an eligible person can be named')
  check('a verified person with the right service is fine', lib.checkAssignable(pro(), booking(), [], NOW).ok)
  for (const status of ['invited', 'pending', 'needs_review', 'suspended', 'rejected', 'expired']) {
    const r = lib.checkAssignable(pro({ status }), booking(), [], NOW)
    check(`${status} is refused`, !r.ok && r.code === 'not_verified', JSON.stringify(r))
  }
  const lapsed = lib.checkAssignable(pro({ documents: [approved('government_id', { expiresAt: ahead(-2) }), approved('photo')] }), booking(), [], NOW)
  check('verified on paper but a required paper has lapsed is refused', !lapsed.ok && lapsed.code === 'not_verified', JSON.stringify(lapsed))
  const wrong = lib.checkAssignable(pro({ services: ['private_chef'], documents: [...goodDocs, approved('trade_certificate')] }), booking(), [], NOW)
  check('a person not cleared for this service is refused', !wrong.ok && wrong.code === 'wrong_service', JSON.stringify(wrong))
  check('a listing with no subcategory cannot be matched', (() => { const r = lib.checkAssignable(pro(), booking({ subcategory: null }), [], NOW); return !r.ok && r.code === 'wrong_service' })())
  const busy = lib.checkAssignable(pro(), booking(), [{ start: ahead(3, 1), end: ahead(3, 3) }], NOW)
  check('someone already on another booking at that time is refused', !busy.ok && busy.code === 'busy', JSON.stringify(busy))
  check('back to back is allowed', lib.checkAssignable(pro(), booking(), [{ start: ahead(3, 2), end: ahead(3, 4) }], NOW).ok)
  check('another day is allowed', lib.checkAssignable(pro(), booking(), [{ start: ahead(5), end: ahead(5, 2) }], NOW).ok)
  for (const status of ['declined', 'cancelled', 'expired', 'completed']) {
    const r = lib.checkAssignable(pro(), booking({ status }), [], NOW)
    check(`a ${status} booking cannot be staffed`, !r.ok && r.code === 'booking_closed', JSON.stringify(r))
  }
  for (const status of ['requested', 'pending_payment', 'confirmed']) check(`a ${status} booking can be staffed`, lib.checkAssignable(pro(), booking({ status }), [], NOW).ok)
  const over = lib.checkAssignable(pro(), booking({ start: ahead(-1), end: ahead(-1, 2) }), [], NOW)
  check('a booking already over cannot be staffed', !over.ok && over.code === 'booking_closed', JSON.stringify(over))
  const refused = lib.checkAssignable(pro({ status: 'suspended' }), booking(), [], NOW)
  check('a refusal carries a plain sentence', !refused.ok && refused.message.length > 10 && !/undefined|null|\[object/i.test(refused.message))

  console.log('4. When the customer must approve')
  check('a first naming needs no approval', lib.needsCustomerApproval(false) === false)
  check('a replacement always needs approval', lib.needsCustomerApproval(true) === true)

  console.log('5. A named person who stops being eligible')
  check('nobody named means nothing to replace', lib.replacementNeeded(null, NOW) === false)
  check('a verified person is fine', lib.replacementNeeded({ professional: pro() }, NOW) === false)
  check('a suspended person needs replacing', lib.replacementNeeded({ professional: pro({ status: 'suspended' }) }, NOW) === true)
  check('a person whose paper lapsed needs replacing', lib.replacementNeeded({ professional: pro({ documents: [approved('government_id', { expiresAt: ahead(-1) }), approved('photo')] }) }, NOW) === true)

  console.log('6. The switch')
  check('at launch a booking can go ahead with no one named yet', lib.assignmentRequired('launch') === false)
  check('once checks are required, someone must be named', lib.assignmentRequired('verified') === true)

  console.log('7. What the customer is shown')
  const v = lib.customerView(pro({ name: 'Amaka Obi' }), ['Identity document reviewed'], { hasPhoto: true })
  check('name, role, checks and photo flag', v.name === 'Amaka Obi' && Array.isArray(v.checks) && (v.checks as string[]).length === 1 && v.hasPhoto === true && typeof v.role === 'string' && (v.role as string).length > 0, v)
  const dump = JSON.stringify(v)
  check('no phone, documents, status reason or id numbers leak', !/phone|documents|statusReason|reviewedBy|partnerUserId|government_id/i.test(dump), dump)
  check('only whitelisted keys', Object.keys(v).every((k) => ['id', 'name', 'role', 'checks', 'hasPhoto'].includes(k)), Object.keys(v))
  check('an unchecked person has an empty list, not a made-up one', (lib.customerView(pro(), [], {}).checks as string[]).length === 0)
  check('the role reads like a role', /barber/i.test(String(lib.customerView(pro(), []).role)))

  console.log('8. Booker, recipient and on-site contact are kept apart')
  const ok = lib.cleanPeople({ recipientName: '  Mrs Ada Obi ', recipientPhone: '0803 123 4567', onsiteName: 'Tayo (security desk)', onsitePhone: '+234 803 765 4321' })
  check('they are tidied and phones normalised', ok.ok && ok.value.recipientName === 'Mrs Ada Obi' && ok.value.recipientPhone === '+2348031234567' && ok.value.onsitePhone === '+2348037654321', JSON.stringify(ok))
  const none = lib.cleanPeople({})
  check('all optional: the booker is the recipient by default', none.ok && Object.values(none.value).every((x) => x === null), JSON.stringify(none))
  check('empty strings become nothing', (() => { const r = lib.cleanPeople({ recipientName: '   ', onsiteName: '' }); return r.ok && r.value.recipientName === null && r.value.onsiteName === null })())
  const noPhone = lib.cleanPeople({ onsiteName: 'Tayo' })
  check('an on-site contact needs a phone number', !noPhone.ok && /phone/i.test(noPhone.error), JSON.stringify(noPhone))
  check('a phone that is not a phone number is refused', (() => { const r = lib.cleanPeople({ onsiteName: 'Tayo', onsitePhone: 'call me' }); return !r.ok })())
  check('a very long name is refused', (() => { const r = lib.cleanPeople({ recipientName: 'x'.repeat(200) }); return !r.ok })())
  check('markup is not kept', (() => { const r = lib.cleanPeople({ recipientName: '<b>Ada</b>' }); return r.ok && !/[<>]/.test(String(r.value.recipientName)) })())

  console.log(`${pass} passed, ${fail} failed`)
  process.exit(fail ? 1 : 0)
}
main()
