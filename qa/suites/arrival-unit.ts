// Trust phase 3 (T-035), pure: no server, no database.
// Written before the build, so these fail until it is done.
// Run: npx tsx qa/suites/arrival-unit.ts
//
// The Arrival Pass rules: a six digit code worked out from a server secret
// (never stored), shown only to the booker inside the booking window, five
// wrong tries lock it, and it stops working once used, replaced, cancelled or
// out of time. Plus the extra assignment moves (on my way, arrived, started,
// checked out) and what counts as late. Made-up values only.
import { existsSync } from 'node:fs'

let pass = 0, fail = 0
const check = (n: string, ok: boolean, x: unknown = '') => (ok ? (pass++, console.log(`  PASS ${n}`)) : (fail++, console.log(`  FAIL ${n} ${typeof x === 'string' ? x : JSON.stringify(x)}`)))
const load = async <T>(p: string): Promise<T | null> => { try { return (await import(p)) as T } catch (e) { console.log(`  (could not load ${p}: ${(e as Error).message.split('\n')[0]})`); return null } }

type PassRow = { status: 'waiting' | 'locked' | 'used' | 'void'; attempts: number }
type Win = { opens: Date; closes: Date }
type Check = { ok: true } | { ok: false; reason: string; attemptsLeft: number; nowLocked?: boolean }
type Lib = {
  MAX_CODE_ATTEMPTS: number
  WINDOW_BEFORE_MIN: number
  WINDOW_AFTER_MIN: number
  LATE_AFTER_MIN: number
  arrivalCode: (secret: string, passId: string) => string
  arrivalWindow: (start: Date, end: Date) => Win
  passState: (p: { status: PassRow['status'] }, w: Win, now: Date) => string
  checkCode: (a: { pass: PassRow; submitted: string; expected: string; window: Win; now: Date }) => Check
  codeVisibleTo: (viewer: string, state: string, assignmentStatus: string) => boolean
  arrivalStatus: (a: { status: string }, start: Date, end: Date, now: Date) => string
  supportReasonOk: (reason: unknown) => boolean
}
type Moves = { canTransitionAssignment: (from: string, to: string, actor: 'partner' | 'customer' | 'reviewer' | 'system') => boolean }

const min = 60_000
const START = new Date('2026-12-24T10:00:00Z'), END = new Date('2026-12-24T12:00:00Z')
const at = (m: number) => new Date(START.getTime() + m * min)

async function main() {
  console.log('0. Where it lives')
  check('src/lib/arrival.ts exists', existsSync('src/lib/arrival.ts'))
  const lib = await load<Lib>('../../src/lib/arrival.ts')
  const moves = await load<Moves>('../../src/lib/assignments.ts')
  if (!lib || !moves) { console.log(`${pass} passed, ${fail + 1} failed`); process.exit(1) }

  console.log('1. The code')
  const c1 = lib.arrivalCode('secret-one', 'pass-a')
  check('six digits, zeros kept', /^\d{6}$/.test(c1), c1)
  check('the same pass and secret always give the same code', lib.arrivalCode('secret-one', 'pass-a') === c1)
  check('another pass gives another code', lib.arrivalCode('secret-one', 'pass-b') !== c1)
  check('another secret gives another code', lib.arrivalCode('secret-two', 'pass-a') !== c1)
  const sample = new Set(Array.from({ length: 400 }, (_, i) => lib.arrivalCode('secret-one', `pass-${i}`)))
  check('codes are spread out, not clustered', sample.size > 360, sample.size)
  check('it is not just the pass id in disguise', !lib.arrivalCode('secret-one', '123456').includes('123456') || lib.arrivalCode('secret-one', '123456') !== '123456')
  check('an empty secret is refused', (() => { try { lib.arrivalCode('', 'pass-a'); return false } catch { return true } })())
  check('a short secret is refused', (() => { try { lib.arrivalCode('abc', 'pass-a'); return false } catch { return true } })())

  console.log('2. The window')
  const w = lib.arrivalWindow(START, END)
  check('it opens an hour before the start', w.opens.getTime() === START.getTime() - 60 * min && lib.WINDOW_BEFORE_MIN === 60)
  check('it closes an hour after the end', w.closes.getTime() === END.getTime() + 60 * min && lib.WINDOW_AFTER_MIN === 60)

  console.log('3. The state of a pass')
  const S = lib.passState
  check('before the window: not yet', S({ status: 'waiting' }, w, at(-61)) === 'not_yet')
  check('at the opening minute: open', S({ status: 'waiting' }, w, at(-60)) === 'open')
  check('during the session: open', S({ status: 'waiting' }, w, at(30)) === 'open')
  check('after the window: closed', S({ status: 'waiting' }, w, new Date(END.getTime() + 61 * min)) === 'closed')
  check('used stays used, in or out of the window', S({ status: 'used' }, w, at(30)) === 'used' && S({ status: 'used' }, w, at(600)) === 'used')
  check('locked stays locked', S({ status: 'locked' }, w, at(30)) === 'locked')
  check('void beats everything', S({ status: 'void' }, w, at(30)) === 'void' && S({ status: 'void' }, w, at(-600)) === 'void')

  console.log('4. Trying a code')
  const CODE = '493021'
  const tryIt = (over: Partial<{ pass: PassRow; submitted: string; now: Date }> = {}) => lib.checkCode({ pass: { status: 'waiting', attempts: 0 }, submitted: CODE, expected: CODE, window: w, now: at(5), ...over })
  check('the right code in the window works', tryIt().ok === true)
  const bad = tryIt({ submitted: '000000' })
  check('a wrong code is refused and counted', !bad.ok && bad.reason === 'wrong_code' && bad.attemptsLeft === 4, bad)
  const fourth = tryIt({ submitted: '000000', pass: { status: 'waiting', attempts: 3 } })
  check('the fourth wrong try leaves one', !fourth.ok && fourth.attemptsLeft === 1 && !fourth.nowLocked, fourth)
  const fifth = tryIt({ submitted: '000000', pass: { status: 'waiting', attempts: 4 } })
  check('the fifth wrong try locks it', !fifth.ok && fifth.reason === 'wrong_code' && fifth.nowLocked === true && fifth.attemptsLeft === 0 && lib.MAX_CODE_ATTEMPTS === 5, fifth)
  const afterLock = tryIt({ pass: { status: 'locked', attempts: 5 } })
  check('once locked even the right code is refused', !afterLock.ok && afterLock.reason === 'locked', afterLock)
  const used = tryIt({ pass: { status: 'used', attempts: 1 } })
  check('a used pass cannot be used again', !used.ok && used.reason === 'used', used)
  const voided = tryIt({ pass: { status: 'void', attempts: 0 } })
  check('a void pass is refused', !voided.ok && voided.reason === 'void', voided)
  const late = tryIt({ now: new Date(END.getTime() + 90 * min) })
  check('after the window the right code is refused', !late.ok && late.reason === 'closed', late)
  const early = tryIt({ now: at(-90) })
  check('before the window the right code is refused', !early.ok && early.reason === 'not_yet', early)
  const typo = tryIt({ submitted: '12345' })
  check('a malformed code is refused without using a try', !typo.ok && typo.reason === 'bad_format' && typo.attemptsLeft === 5, typo)
  check('letters are refused the same way', (() => { const r = tryIt({ submitted: 'abcdef' }); return !r.ok && r.reason === 'bad_format' })())
  check('spaces around a right code are forgiven', tryIt({ submitted: ` ${CODE} ` }).ok === true)
  check('a code with a space in the middle is forgiven (493 021)', tryIt({ submitted: '493 021' }).ok === true)
  check('a refusal never contains the code', ![bad, fifth, afterLock, used, voided, late, early, typo].some((r) => JSON.stringify(r).includes(CODE)))

  console.log('5. Who may see the code')
  const V = lib.codeVisibleTo
  check('the booker sees it while the pass is open and someone is named', V('booker', 'open', 'confirmed') && V('booker', 'open', 'en_route') && V('booker', 'open', 'arrived'))
  check('the booker does not see it before the window', !V('booker', 'not_yet', 'confirmed'))
  check('nor after it', !V('booker', 'closed', 'confirmed'))
  check('nor once it is used, locked or void', !V('booker', 'used', 'started') && !V('booker', 'locked', 'arrived') && !V('booker', 'void', 'confirmed'))
  check('nor when nobody is named', !V('booker', 'open', 'none'))
  for (const who of ['partner', 'professional', 'staff', 'onsite', 'other']) check(`${who} never sees it`, !V(who, 'open', 'arrived'))

  console.log('6. The assignment moves (on top of phase 2)')
  const T = moves.canTransitionAssignment
  check('the partner sets on my way', T('confirmed', 'en_route', 'partner'))
  check('the partner sets arrived, with or without on my way', T('en_route', 'arrived', 'partner') && T('confirmed', 'arrived', 'partner'))
  check('only a right code (the system) or support starts the session', T('arrived', 'started', 'system') && T('arrived', 'started', 'reviewer'))
  check('the partner cannot start it by themselves', !T('arrived', 'started', 'partner') && !T('confirmed', 'started', 'partner') && !T('en_route', 'started', 'partner'))
  check('the customer cannot move it forward', !T('confirmed', 'en_route', 'customer') && !T('arrived', 'started', 'customer'))
  check('check-out is by the partner, the system or support', T('started', 'completed', 'partner') && T('started', 'completed', 'system') && T('started', 'completed', 'reviewer'))
  check('you cannot check out before starting', !T('arrived', 'completed', 'partner') && !T('confirmed', 'completed', 'partner'))
  check('no going backwards', !T('arrived', 'en_route', 'partner') && !T('started', 'arrived', 'partner') && !T('completed', 'started', 'system'))
  check('support or the system can call off one that has not started', T('en_route', 'cancelled', 'reviewer') && T('arrived', 'cancelled', 'system'))
  check('nobody can call off one that has started or finished', !T('started', 'cancelled', 'reviewer') && !T('completed', 'cancelled', 'system'))
  check('a customer-approved replacement can still replace a confirmed one, not a started one', T('confirmed', 'replaced', 'system') && !T('started', 'replaced', 'system') && !T('arrived', 'replaced', 'system'))

  console.log('7. Late and overdue')
  const A = lib.arrivalStatus
  check('confirmed before the start: upcoming', A({ status: 'confirmed' }, START, END, at(-30)) === 'upcoming')
  check('confirmed, 20 minutes after the start: still upcoming', A({ status: 'confirmed' }, START, END, at(20)) === 'upcoming' && lib.LATE_AFTER_MIN === 30)
  check('confirmed, 31 minutes after the start: late', A({ status: 'confirmed' }, START, END, at(31)) === 'late')
  check('on my way, 31 minutes after the start: late', A({ status: 'en_route' }, START, END, at(31)) === 'late')
  check('arrived is arrived', A({ status: 'arrived' }, START, END, at(31)) === 'arrived')
  check('started is in progress', A({ status: 'started' }, START, END, at(60)) === 'in_progress')
  check('started and 31 minutes past the end: overdue check-out', A({ status: 'started' }, START, END, new Date(END.getTime() + 31 * min)) === 'overdue_checkout')
  check('completed is done', A({ status: 'completed' }, START, END, at(300)) === 'done')
  check('replaced or cancelled is nothing to watch', A({ status: 'replaced' }, START, END, at(60)) === 'none' && A({ status: 'cancelled' }, START, END, at(60)) === 'none')

  console.log('8. Support steps in, on the record')
  check('a reason of a sentence is enough', lib.supportReasonOk('Customer called, no signal, confirmed identity by phone'))
  check('nothing, or a word, is not', !lib.supportReasonOk('') && !lib.supportReasonOk('   ') && !lib.supportReasonOk('ok') && !lib.supportReasonOk(undefined) && !lib.supportReasonOk(42))

  console.log(`${pass} passed, ${fail} failed`)
  process.exit(fail ? 1 : 0)
}
main()
