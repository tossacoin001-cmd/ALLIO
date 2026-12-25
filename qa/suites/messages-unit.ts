// Trust phase 4 (T-038), pure: no server, no database.
// Written before the build, so these fail until it is done.
// Run: npx tsx qa/suites/messages-unit.ts
//
// Booking messages: one thread per paid service booking, open until 48 hours
// after the end, then read only, kept 12 months. System lines say what
// happened, never why someone raised an alarm. Made-up values only.
let pass = 0, fail = 0
const check = (n: string, ok: boolean, x: unknown = '') => (ok ? (pass++, console.log(`  PASS ${n}`)) : (fail++, console.log(`  FAIL ${n} ${typeof x === 'string' ? x : JSON.stringify(x)}`)))
const load = async <T>(p: string): Promise<T | null> => { try { return (await import(p)) as T } catch (e) { console.log(`  (could not load ${p}: ${(e as Error).message.split('\n')[0]})`); return null } }

type Lib = {
  MAX_MESSAGE: number; CLOSE_AFTER_HOURS: number; KEEP_DAYS: number
  threadState: (b: { status: string; paidAt: Date | null; endDate: Date }, now: Date) => string
  cleanMessage: (v: unknown) => { ok: true; body: string } | { ok: false; error: string }
  cleanPin: (lat: unknown, lng: unknown) => { ok: true; lat: number; lng: number } | { ok: false; error: string }
  mapLink: (lat: number, lng: number) => string
  systemLine: (event: string, name?: string) => string | null
  shouldEmail: (r: { lastReadAt: Date | null; notifiedAt: Date | null; sentAt: Date }) => boolean
  messageEmail: (a: { reference: string; from: string; to: string }) => { subject: string; preheader: string; intro: string }
  keepUntil: (endDate: Date) => Date
}
const END = new Date('2026-12-24T12:00:00Z')
const h = (n: number) => new Date(END.getTime() + n * 3_600_000)

async function main() {
  const L = await load<Lib>('../../src/lib/messages')
  if (!L) { check('src/lib/messages.ts loads', false); return }

  console.log('1. When a thread is open')
  const paid = { paidAt: h(-72), endDate: END }
  check('paid and coming up: open', L.threadState({ status: 'confirmed', ...paid }, h(-24)) === 'open')
  check('48 hours after the end: still open', L.CLOSE_AFTER_HOURS === 48 && L.threadState({ status: 'completed', ...paid }, h(47)) === 'open')
  check('after that: read only', L.threadState({ status: 'completed', ...paid }, h(49)) === 'read_only')
  check('cancelled after payment: read only', L.threadState({ status: 'cancelled', ...paid }, h(-24)) === 'read_only')
  for (const s of ['requested', 'pending_payment', 'declined', 'expired']) check(`${s}: no thread yet`, L.threadState({ status: s, paidAt: null, endDate: END }, h(-24)) === 'not_yet')
  check('cancelled before payment: no thread', L.threadState({ status: 'cancelled', paidAt: null, endDate: END }, h(-24)) === 'not_yet')
  check('kept 12 months after the end', L.KEEP_DAYS === 365 && L.keepUntil(END).getTime() === END.getTime() + 365 * 86_400_000)

  console.log('2. What can be written')
  const ok = L.cleanMessage('  Gate code is by the bell.\r\nSee you < 5 mins  ')
  check('trimmed, line breaks and signs kept', ok.ok && ok.body === 'Gate code is by the bell.\nSee you < 5 mins', ok)
  check('hidden control characters removed', (() => { const r = L.cleanMessage('a\u0000b\u202Ec'); return r.ok && r.body === 'abc' })())
  for (const v of ['', '   \n ', null, 42, {}, '\u200B']) check(`refused: ${JSON.stringify(v)}`, !L.cleanMessage(v).ok)
  check('the longest allowed is allowed, one more is not', L.MAX_MESSAGE === 2000 && L.cleanMessage('x'.repeat(2000)).ok && !L.cleanMessage('x'.repeat(2001)).ok)

  console.log('3. The location pin')
  const pin = L.cleanPin(6.4478123456, 3.4723456789)
  check('kept to about a metre', pin.ok && pin.lat === 6.44781 && pin.lng === 3.47235, pin)
  for (const [a, b] of [[91, 0], [0, 181], ['6.4', 3.4], [NaN, 1], [null, null], [Infinity, 0]]) check(`refused: ${String(a)}, ${String(b)}`, !L.cleanPin(a, b).ok)
  check('the map link holds only the two numbers', L.mapLink(6.44781, 3.47235) === 'https://www.google.com/maps/search/?api=1&query=6.44781%2C3.47235', L.mapLink(6.44781, 3.47235))

  console.log('4. System lines')
  for (const e of ['paid', 'named', 'change_proposed', 'change_approved', 'change_declined', 'change_withdrawn', 'en_route', 'arrived', 'started', 'completed', 'cancelled']) check(`${e} has a line`, (L.systemLine(e, 'Amaka Obi') ?? '').length > 5)
  check('the name is in it', !!L.systemLine('named', 'Amaka Obi')?.includes('Amaka Obi'))
  check('alarms never appear in the thread', ['mismatch', 'locked', 'reissue', 'concern', 'nonsense'].every((e) => L.systemLine(e, 'Amaka Obi') === null))

  console.log('5. Emails')
  check('first unread message: email', L.shouldEmail({ lastReadAt: null, notifiedAt: null, sentAt: h(0) }))
  check('already told, not read since: no second email', !L.shouldEmail({ lastReadAt: null, notifiedAt: h(0), sentAt: h(1) }) && !L.shouldEmail({ lastReadAt: h(-1), notifiedAt: h(0), sentAt: h(1) }))
  check('read since the last email: tell them again', L.shouldEmail({ lastReadAt: h(1), notifiedAt: h(0), sentAt: h(2) }))
  check('they are reading along: no email', !L.shouldEmail({ lastReadAt: h(3), notifiedAt: null, sentAt: h(2) }))
  const m = L.messageEmail({ reference: 'ALO-ABC123', from: 'Amaka Kitchen', to: 'Cora' })
  check('the email names the booking and the sender', m.subject.includes('ALO-ABC123') && m.intro.includes('Amaka Kitchen'))
  check('and says the message itself is on ALLIO', /sign in/i.test(m.intro))
}
main().then(() => { console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0) })
