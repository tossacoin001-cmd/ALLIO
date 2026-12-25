// Trust phase 4 (T-038): booking messages, end to end.
// Needs qa/db.sh + qa/serve.sh. Written before the build, so it fails until
// the build is done. Made-up people only.
//
// The contract this fixes:
//   customer GET/POST /api/bookings/:ref/messages            POST {body, key} or {lat, lng, key}
//            POST     /api/bookings/:ref/messages/:id/report {reason}
//   partner  GET/POST /api/partner/bookings/:id/messages     and .../:id/report, the same
//   GET -> {state: open | read_only | not_yet, messages: [{id, kind: text|location|system, side: customer|partner|system, mine, body, lat, lng, at, reported}]}
//   staff    POST /api/admin/bookings/:id/messages {reason}  the only way staff can read a thread; logged with the reason
// Tables "BookingMessage" and "BookingThreadRead". Emails never carry the message or an address.
import { createHmac } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import pg from 'pg'

const BASE = 'http://localhost:3300'
const db = new pg.Client({ connectionString: (process.env.TEST_DB_URL ?? 'postgres://postgres:postgres@localhost:55432/template1?sslmode=disable') })
await db.connect()
const q = (s, p) => db.query(s, p).then((r) => r.rows)
let pass = 0, fail = 0
const check = (n, ok, x = '') => (ok ? (pass++, console.log(`  PASS ${n}`)) : (fail++, console.log(`  FAIL ${n} ${x}`)))

class Browser {
  constructor() { this.jar = new Map() }
  cookie() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ') }
  async req(path, { method = 'GET', body, form, headers: extra } = {}) {
    const headers = { origin: BASE, cookie: this.cookie(), ...extra }
    if (body) headers['content-type'] = 'application/json'
    const res = await fetch(BASE + path, { method, redirect: 'manual', headers, body: form ?? (body ? JSON.stringify(body) : undefined) })
    for (const c of res.headers.getSetCookie()) { const [p] = c.split(';'); const i = p.indexOf('='); this.jar.set(p.slice(0, i), p.slice(i + 1)) }
    const buf = Buffer.from(await res.arrayBuffer())
    const text = buf.toString('utf8').replaceAll('<!-- -->', '')
    let json = null; try { json = JSON.parse(text) } catch {}
    return { status: res.status, json, text, buf }
  }
}
function totp(secret) {
  const alpha = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = ''
  for (const ch of secret.replace(/=+$/, '').toUpperCase()) bits += alpha.indexOf(ch).toString(2).padStart(5, '0')
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)))
  const buf = Buffer.alloc(8); buf.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)))
  const h = createHmac('sha1', key).update(buf).digest(); const o = h[h.length - 1] & 0xf
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1e6)).padStart(6, '0')
}
const stamp = Date.now(), pw = 'correct-horse-battery-9'
async function person(name, email, role, perms = []) {
  await q('delete from "RateLimit"')
  const b = new Browser()
  await b.req('/api/auth/sign-up/email', { method: 'POST', body: { name, email, password: pw } })
  await q(`update "User" set role=$2, permissions=$3 where email=$1`, [email, role, perms])
  if (role !== 'customer') {
    const en = await b.req('/api/auth/two-factor/enable', { method: 'POST', body: { password: pw } })
    await b.req('/api/auth/two-factor/verify-totp', { method: 'POST', body: { code: totp(new URL(en.json.totpURI).searchParams.get('secret')) } })
  }
  b.id = (await q(`select id from "User" where email=$1`, [email]))[0].id
  b.email = email
  return b
}
const anon = new Browser()
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 0])
const upload = (b, id, kind) => {
  const f = new FormData(); f.set('kind', kind)
  f.set('file', new File([PNG], `made-up-${kind}.png`, { type: 'image/png' }))
  return b.req(`/api/partner/professionals/${id}/documents`, { method: 'POST', form: f })
}
const review = (b, id, action, reason) => b.req(`/api/admin/professionals/${id}/review`, { method: 'POST', body: { action, reason } })

console.log('1. Setup')
const p1 = await person('Pat One', `pat.one.m${stamp}@test.local`, 'partner')
const p2 = await person('Pia Two', `pia.two.m${stamp}@test.local`, 'partner')
const reviewer = await person('Rita Reviewer', `rita.m${stamp}@test.local`, 'team', ['applications'])
const desk = await person('Bola Desk', `bola.m${stamp}@test.local`, 'team', ['bookings'])
const admin = await person('Ada Admin', `ada.m${stamp}@test.local`, 'admin')
const cust = await person('Cora Customer', `cora.m${stamp}@test.local`, 'customer')
const cust2 = await person('Cyd Customer', `cyd.m${stamp}@test.local`, 'customer')
for (const [p, name] of [[p1, 'Amaka Kitchen'], [p2, 'Tunde Grooming']]) {
  await q(`insert into "PartnerApplication" (id,"userId","partnerType",status,"businessName","legalForm","updatedAt") values (gen_random_uuid(),$1,'service_professional','approved',$2,'individual',now())`, [p.id, name])
  await q(`insert into "PartnerProfile" (id,"userId","brandName","updatedAt") values (gen_random_uuid(),$1,$2,now())`, [p.id, name])
}
const listing = async (owner, title, sub) => {
  const slug = `msg-${sub}-${stamp}-${Math.floor(Math.random() * 1e5)}`
  const r = await q(`insert into "Listing" (id,title,slug,category,description,price,"priceDisplay",location,country,images,specs,features,mode,subcategory,"ownerId",published,"updatedAt") values (gen_random_uuid(),$1,$2,'private_services','Made-up service.',45000,'₦45,000','Ikoyi, Lagos','Nigeria',ARRAY['https://example.com/a.jpg'],'{}',ARRAY[]::text[],'booking',$3,$4,true,now()) returning id`, [title, slug, sub, owner.id])
  return r[0].id
}
const L1 = await listing(p1, 'Amaka Barber Visits', 'barber')
const L2 = await listing(p2, 'Tunde Barber Visits', 'barber')
const HOUR = 3_600_000
let seq = 0
// A paid session booking for `who`, starting `startH` hours from now (default in 3 days).
const booking = async (listingId, who, { startH = 72 + 5 * seq, hours = 2, status = 'confirmed', paid = true } = {}) => {
  const start = new Date(Date.now() + startH * HOUR), end = new Date(start.getTime() + hours * HOUR)
  const ref = `MSG-${stamp}${seq++}`.slice(0, 20)
  const r = await q(`insert into "Booking" (id,reference,"listingId","userId","guestName","guestEmail","startDate","endDate",unit,units,rate,base,"cleaningFee",total,"cautionDeposit","amountDue","cancellationPolicy",status,"paidAt","packageName",address,"updatedAt") values (gen_random_uuid(),$1,$2,$3,$4,$5,$6::timestamptz,$7::timestamptz,'session',1,45000,45000,0,45000,0,45000,'flexible',$8,$9,'Classic cut','12 Made-up Close, Ikoyi',now()) returning id`,
    [ref, listingId, who.id, 'Made Up Guest', who.email, start.toISOString(), end.toISOString(), status, paid ? new Date() : null])
  return { id: r[0].id, ref, startH }
}
const makePro = async (owner, name, services = ['barber'], { verify = true } = {}) => {
  const c = await owner.req('/api/partner/professionals', { method: 'POST', body: { name, services } })
  const id = c.json?.id
  await upload(owner, id, 'government_id'); await upload(owner, id, 'photo')
  if (services.includes('private_chef')) await upload(owner, id, 'trade_certificate')
  await owner.req(`/api/partner/professionals/${id}/submit`, { method: 'POST' })
  if (verify) await review(reviewer, id, 'verify')
  return id
}
const status = async (id) => (await q(`select status from "Professional" where id=$1`, [id]))[0]?.status
const asg = (b, id, professionalId) => b.req(`/api/partner/bookings/${id}/assignment`, { method: 'POST', body: { professionalId } })
const thread = (b, ref) => b.req(`/api/bookings/${ref}/messages`)
const say = (b, ref, body, key) => b.req(`/api/bookings/${ref}/messages`, { method: 'POST', body: { body, key } })
const pthread = (b, id) => b.req(`/api/partner/bookings/${id}/messages`)
const psay = (b, id, body, key) => b.req(`/api/partner/bookings/${id}/messages`, { method: 'POST', body: { body, key } })
const staffRead = (b, id, reason) => b.req(`/api/admin/bookings/${id}/messages`, { method: 'POST', body: { reason } })
const arrive = (b, id, action, code) => b.req(`/api/partner/bookings/${id}/arrival`, { method: 'POST', body: { action, code } })
const mails = (to) => q(`select * from "EmailLog" where "to"=$1 and kind='booking_message' order by "createdAt"`, [to])
const until = async (fn, ms = 6000) => { for (let i = 0; i < ms / 200; i++) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 200)) } return false }
const texts = (r) => (r.json?.messages ?? []).filter((m) => m.kind === 'text').map((m) => m.body)
const system = (r) => (r.json?.messages ?? []).filter((m) => m.kind === 'system').map((m) => m.body).join(' | ')

console.log('2. Writing to each other')
const b1 = await booking(L1, cust, { startH: 0.5 })
const s1 = await say(cust, b1.ref, 'Hello, the bell is broken so please call.')
check('the customer can write', s1.status === 201 && !!s1.json?.id, `${s1.status} ${s1.text.slice(0, 200)}`)
const pt = await pthread(p1, b1.id)
check('the partner reads it, marked as not theirs', pt.status === 200 && pt.json?.messages?.some((m) => /bell is broken/.test(m.body) && m.side === 'customer' && m.mine === false), pt.text.slice(0, 200))
check('the partner can answer', (await psay(p1, b1.id, 'Thank you, will do.')).status === 201)
const ct = await thread(cust, b1.ref)
check('the customer sees both, in order, own one marked', JSON.stringify(texts(ct)) === JSON.stringify(['Hello, the bell is broken so please call.', 'Thank you, will do.']) && ct.json.messages.find((m) => /bell/.test(m.body)).mine === true, ct.text.slice(0, 300))
check('nobody’s account id or email is in the reply', !ct.text.includes(p1.id) && !ct.text.includes(p1.email) && !pt.text.includes(cust.id) && !pt.text.includes(cust.email))
check('it is never cached', /no-store/.test((await fetch(BASE + `/api/bookings/${b1.ref}/messages`, { headers: { cookie: cust.cookie() } })).headers.get('cache-control') ?? ''))
check('an empty message is refused', (await say(cust, b1.ref, '   ')).status === 400)
check('one that is too long is refused', (await say(cust, b1.ref, 'x'.repeat(2001))).status === 400)
await say(cust, b1.ref, '<script>alert(1)</script>', `k1-${stamp}`)
const twice = await say(cust, b1.ref, '<script>alert(1)</script>', `k1-${stamp}`)
check('the same send repeated on a bad connection is saved once', twice.status < 300 && texts(await thread(cust, b1.ref)).filter((x) => /alert/.test(x)).length === 1)

console.log('3. One booking’s people cannot read another’s messages')
const b2 = await booking(L2, cust2, { startH: 0.6 })
await say(cust2, b2.ref, 'Private to booking two')
const b3 = await booking(L1, cust2, { startH: 30 })
check('another customer cannot read (404)', (await thread(cust2, b1.ref)).status === 404)
check('or write (404)', (await say(cust2, b1.ref, 'hi')).status === 404)
check('another partner cannot read (404)', (await pthread(p2, b1.id)).status === 404)
check('or write (404)', (await psay(p2, b1.id, 'hi')).status === 404)
check('a signed-out visitor cannot', (await thread(anon, b1.ref)).status === 401 && (await pthread(anon, b1.id)).status === 401 && (await say(anon, b1.ref, 'x')).status === 401)
check('a customer cannot use the partner’s door', [403, 404].includes((await pthread(cust, b1.id)).status))
check('a partner cannot use the customer’s door', (await thread(p1, b1.ref)).status === 404)
check('staff cannot use the customer’s door', (await thread(admin, b1.ref)).status === 404 && (await thread(desk, b1.ref)).status === 404)
check('the same partner’s other booking does not show it', !(await pthread(p1, b3.id)).text.includes('bell'))
const foreign = (await q(`select id from "BookingMessage" where "bookingId"=$1 and kind='text' limit 1`, [b2.id]))[0]?.id
check('a message from another booking cannot be reported through this one (404)', (await cust.req(`/api/bookings/${b1.ref}/messages/${foreign}/report`, { method: 'POST', body: { reason: 'testing the wrong booking' } })).status === 404)
check('nothing was written by those tries', (await q(`select count(*)::int n from "BookingMessage" where "bookingId"=$1 and body='hi'`, [b1.id]))[0].n === 0)

console.log('4. When it is open')
const unpaid = await booking(L1, cust, { startH: 60, status: 'pending_payment', paid: false })
check('before payment: not yet, and no writing (409)', (await thread(cust, unpaid.ref)).json?.state === 'not_yet' && (await say(cust, unpaid.ref, 'hello')).status === 409)
const old = await booking(L1, cust, { startH: -60, status: 'completed' })
check('long after the end: read only (409)', (await thread(cust, old.ref)).json?.state === 'read_only' && (await say(cust, old.ref, 'hello')).status === 409)
const stay = (await q(`insert into "Booking" (id,reference,"listingId","userId","guestName","guestEmail","startDate","endDate",unit,units,rate,base,"cleaningFee",total,"cautionDeposit","amountDue","cancellationPolicy",status,"paidAt","updatedAt") values (gen_random_uuid(),$1,$2,$3,'G','g@test.local',now() + interval '1 hour',now() + interval '3 days','night',2,1,1,0,1,0,1,'flexible','confirmed',now(),now()) returning reference`, [`MSTAY-${stamp}`.slice(0, 20), L1, cust.id]))[0].reference
check('stays are not in the pilot (422)', (await thread(cust, stay)).status === 422)

console.log('5. The location pin')
const pinSend = (body) => cust.req(`/api/bookings/${b1.ref}/messages`, { method: 'POST', body })
check('a pin can be sent', (await pinSend({ lat: 6.44781234, lng: 3.47234567 })).status === 201)
const pin = (await pthread(p1, b1.id)).json.messages.find((m) => m.kind === 'location')
check('the partner gets it, rounded', pin?.lat === 6.44781 && pin?.lng === 3.47235, JSON.stringify(pin))
check('a made-up place is refused', (await pinSend({ lat: 200, lng: 3 })).status === 400)
const hdr = (await fetch(BASE + '/')).headers.get('permissions-policy') ?? ''
check('our own pages may ask for the location, nobody else’s', /geolocation=\(self\)/.test(hdr) && /camera=\(\)/.test(hdr) && /microphone=\(\)/.test(hdr), hdr)

console.log('6. System lines')
const AMAKA = await makePro(p1, 'Amaka Obi')
const BOLA = await makePro(p1, 'Bola Ade')
await asg(p1, b1.id, AMAKA)
await arrive(p1, b1.id, 'en_route')
await arrive(p1, b1.id, 'arrived')
check('naming, on the way and arrived are in the thread', await until(async () => { const s = system(await thread(cust, b1.ref)); return /Amaka Obi/.test(s) && /on (the|their) way/i.test(s) && /arrived/i.test(s) }), system(await thread(cust, b1.ref)))
await cust.req(`/api/bookings/${b1.ref}/arrival/mismatch`, { method: 'POST', body: { note: 'not the same person' } })
check('the partner is not tipped off when the customer raises the alarm', !/not (the|my|their)|alarm|locked|mismatch|wrong person/i.test(system(await pthread(p1, b1.id))), system(await pthread(p1, b1.id)))
const b4 = await booking(L1, cust, { startH: 90 })
await asg(p1, b4.id, AMAKA); await asg(p1, b4.id, BOLA)
await cust.req(`/api/bookings/${b4.ref}/assignment`, { method: 'POST', body: { decision: 'approve' } })
check('a proposed and approved change is in the thread', await until(async () => { const s = system(await thread(cust, b4.ref)); return /Bola Ade/.test(s) && /approved/i.test(s) }), system(await thread(cust, b4.ref)))
await cust.req(`/api/bookings/${b4.ref}/cancel`, { method: 'POST', body: {} })
check('a cancellation is in the thread, which closes', await until(async () => { const r = await thread(cust, b4.ref); return /cancelled/i.test(system(r)) && r.json.state === 'read_only' }), (await thread(cust, b4.ref)).text.slice(0, 300))
check('a person cannot write a system line', (await cust.req(`/api/bookings/${b1.ref}/messages`, { method: 'POST', body: { body: 'Arrived', kind: 'system', side: 'system' } })).status === 201 && (await thread(cust, b1.ref)).json.messages.at(-1).kind === 'text')

console.log('7. Emails say there is a message, never what it says')
const b5 = await booking(L1, cust, { startH: 40 })
const SECRET = `Flat 9, 12 Made-up Close ${stamp}`
// The email waits about 20 seconds, in case they are reading along.
const about = async (ref) => (await mails(p1.email)).filter((m) => m.subject.includes(ref)).length
const b7 = await booking(L1, cust, { startH: 44 })
await say(cust, b7.ref, 'Read straight away'); await pthread(p1, b7.id)
await say(cust, b5.ref, SECRET)
check('the partner is emailed', await until(async () => (await about(b5.ref)) === 1, 32000), String(await about(b5.ref)))
check('someone reading along is not emailed', (await about(b7.ref)) === 0)
await say(cust, b5.ref, 'And one more thing'); await new Promise((r) => setTimeout(r, 24000))
check('a second unread message sends no second email', (await about(b5.ref)) === 1)
check('the writer is not emailed about their own message', !(await mails(cust.email)).some((m) => m.subject.includes(b5.ref)))
await pthread(p1, b5.id)
await say(cust, b5.ref, 'Are you there?')
check('once they have read it, a new message emails again', await until(async () => (await about(b5.ref)) === 2, 32000))
const dir = 'qa/mail', who = p1.email.replace(/[^a-z0-9]/gi, '_')
const bodies = existsSync(dir) ? readdirSync(dir).filter((f) => f.includes(who)).map((f) => readFileSync(`${dir}/${f}`, 'utf8')).filter((x) => x.includes(b5.ref) && /new message/i.test(x)) : []
check('the email has no message text and no address', bodies.length >= 1 && bodies.every((x) => !x.includes(SECRET) && !x.includes('Made-up Close') && !x.includes('one more thing')), String(bodies.length))
check('neither does its subject', (await mails(p1.email)).every((m) => !m.subject.includes('Made-up Close')))

console.log('8. Reporting a message')
const pmsg = (await psay(p1, b5.id, 'Please pay me in cash instead')) .json?.id
const rep = (who, path, id, reason) => who.req(`${path}/messages/${id}/report`, { method: 'POST', body: { reason } })
const r1 = await rep(cust, `/api/bookings/${b5.ref}`, pmsg, 'They asked for cash outside ALLIO')
check('the customer can report the partner’s message', r1.status === 200, `${r1.status} ${r1.text.slice(0, 150)}`)
const con = await q(`select * from "BookingConcern" where "bookingId"=$1`, [b5.id])
check('it reaches ALLIO as an open concern', con.length === 1 && con[0].status === 'open' && con[0].kind === 'message_report')
check('reporting it again does not pile up', (await rep(cust, `/api/bookings/${b5.ref}`, pmsg, 'They asked for cash outside ALLIO')).status === 200 && (await q(`select count(*)::int n from "BookingConcern" where "bookingId"=$1`, [b5.id]))[0].n === 1)
check('the reporter sees it is reported; the writer does not', (await thread(cust, b5.ref)).json.messages.find((m) => m.id === pmsg).reported === true && !(await pthread(p1, b5.id)).json.messages.find((m) => m.id === pmsg).reported)
check('you cannot report your own message', (await rep(p1, `/api/partner/bookings/${b5.id}`, pmsg, 'testing my own')).status === 400)
check('a reason is needed', (await rep(cust, `/api/bookings/${b5.ref}`, pmsg, ' ')).status === 400)
const cmsg = (await thread(cust, b5.ref)).json.messages.find((m) => m.mine).id
check('the partner can report the customer’s', (await rep(p1, `/api/partner/bookings/${b5.id}`, cmsg, 'This was rude to my colleague')).status === 200)
await new Promise((r) => setTimeout(r, 1500))
const receipts = await q(`select subject from "EmailLog" where "to"=$1 and kind='booking_concern_received' and subject like $2`, [cust.email, `%${b5.ref}%`])
check('the customer is not told the partner reported them', receipts.length <= 1, JSON.stringify(receipts))
const five = await q(`select count(*)::int n from "BookingConcern" where "bookingId"=$1`, [b5.id])
check('reports never use up the customer’s safety reports', five[0].n === 2 && (await cust.req(`/api/bookings/${b5.ref}/concern`, { method: 'POST', body: { kind: 'safety', message: 'A real safety report, made up' } })).status === 200)

console.log('9. ALLIO staff')
check('no reason, no reading (400)', (await staffRead(desk, b5.id, '')).status === 400 && (await staffRead(admin, b5.id, 'ok')).status === 400)
check('refused tries show nothing', !(await staffRead(desk, b5.id, '')).text.includes('cash'))
const sr = await staffRead(desk, b5.id, 'Customer reported a request for cash')
check('the bookings team can read with a reason', sr.status === 200 && sr.text.includes('Please pay me in cash'), `${sr.status} ${sr.text.slice(0, 150)}`)
const log = await q(`select * from "AuditLog" where target=$1 and action='booking.messages.view'`, [b5.id])
check('who, and why, is on the audit log', log.length === 1 && log[0].actorId === desk.id && log[0].detail?.reason === 'Customer reported a request for cash', JSON.stringify(log))
check('the audit log holds no message text', !JSON.stringify(await q(`select * from "AuditLog" where target=$1`, [b5.id])).includes('in cash instead'))
check('other teams, partners and customers cannot', [401, 403].includes((await staffRead(reviewer, b5.id, 'just looking around')).status) && [401, 403].includes((await staffRead(p1, b5.id, 'just looking around')).status) && [401, 403].includes((await staffRead(cust, b5.id, 'just looking around')).status) && (await staffRead(anon, b5.id, 'just looking around')).status === 401)
check('staff reading does not mark it read for the partner', (await q(`select count(*)::int n from "BookingThreadRead" where "bookingId"=$1 and "userId"=$2`, [b5.id, desk.id]))[0].n === 0)
check('it cannot simply be opened in a browser (GET)', [404, 405].includes((await desk.req(`/api/admin/bookings/${b5.id}/messages`)).status))

console.log('10. Limits and clean-up')
await q('delete from "RateLimit"')
const b6 = await booking(L1, cust, { startH: 50 })
const codes = []; for (let i = 0; i < 24; i++) codes.push((await say(cust, b6.ref, `n${i}`)).status)
check('a flood is stopped (429), normal use is not', codes.slice(0, 15).every((c) => c === 201) && codes.includes(429), codes.join(','))
await q('delete from "RateLimit"')
const ancient = await booking(L1, cust, { startH: -24 * 370, status: 'completed' })
const held = await booking(L1, cust, { startH: -24 * 371, status: 'completed' })
for (const b of [ancient, held]) await q(`insert into "BookingMessage" (id,"bookingId",kind,side,"authorId",body) values (gen_random_uuid(),$1,'text','customer',$2,'old words')`, [b.id, cust.id])
await q(`insert into "BookingConcern" (id,"bookingId","userId",kind,message) values (gen_random_uuid(),$1,$2,'safety','still being looked into')`, [held.id, cust.id])
const cron = await anon.req('/api/cron/daily', { headers: { authorization: 'Bearer local-cron-secret-0123456789' } })
const left = async (id) => (await q(`select count(*)::int n from "BookingMessage" where "bookingId"=$1`, [id]))[0].n
check('the daily job runs', cron.status === 200, `${cron.status} ${cron.text.slice(0, 200)}`)
check('messages over 12 months after the booking are deleted', (await left(ancient.id)) === 0)
check('unless a concern is still open', (await left(held.id)) === 1)
check('recent ones stay', (await left(b1.id)) > 3)

await db.end()
console.log(`${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
