// Trust phase 3 (T-035): the Arrival Pass, end to end.
// Needs qa/db.sh + qa/serve.sh. Written before the build, so it fails until
// the build is done. Made-up people and made-up documents only.
//
// The contract this fixes:
//   customer GET  /api/bookings/:ref/arrival         -> {state, progress, professional, window, code?}
//            state: not_yet | open | closed | locked | used | void | no_professional
//            the code is present ONLY to the booker, only while state is open
//            POST /api/bookings/:ref/arrival/mismatch {note?}   "This is not my assigned person"
//   partner  GET  /api/partner/bookings/:id/arrival  -> {state, progress, attemptsLeft, window}   never a code
//            POST /api/partner/bookings/:id/arrival  {action: en_route | arrived | verify | check_out, code?}
//            errors carry {code}: wrong_code (422, attemptsLeft) | locked (423) | closed | not_yet | used | void | bad_format | not_arrived | wrong_state
//   staff    POST /api/admin/bookings/:id/arrival    {action: confirm | reissue, reason}   (admin or team with bookings)
//            page /admin/arrivals                    late, locked and overdue check-outs
// Table "ArrivalPass" (bookingId, assignmentId, status waiting|locked|used|void, attempts, ...). No column holds the code.
import { createHmac } from 'node:crypto'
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
const p1 = await person('Pat One', `pat.one.a${stamp}@test.local`, 'partner')
const p2 = await person('Pia Two', `pia.two.a${stamp}@test.local`, 'partner')
const reviewer = await person('Rita Reviewer', `rita.a${stamp}@test.local`, 'team', ['applications'])
const desk = await person('Bola Desk', `bola.a${stamp}@test.local`, 'team', ['bookings'])
const admin = await person('Ada Admin', `ada.arr${stamp}@test.local`, 'admin')
const cust = await person('Cora Customer', `cora.a${stamp}@test.local`, 'customer')
const cust2 = await person('Cyd Customer', `cyd.a${stamp}@test.local`, 'customer')
for (const [p, name] of [[p1, 'Amaka Kitchen'], [p2, 'Tunde Grooming']]) {
  await q(`insert into "PartnerApplication" (id,"userId","partnerType",status,"businessName","legalForm","updatedAt") values (gen_random_uuid(),$1,'service_professional','approved',$2,'individual',now())`, [p.id, name])
  await q(`insert into "PartnerProfile" (id,"userId","brandName","updatedAt") values (gen_random_uuid(),$1,$2,now())`, [p.id, name])
}
const listing = async (owner, title, sub) => {
  const slug = `asg-${sub}-${stamp}-${Math.floor(Math.random() * 1e5)}`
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
  const ref = `ASG-${stamp}${seq++}`.slice(0, 20)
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
const view = (b, id) => b.req(`/api/partner/bookings/${id}/assignment`)
const cview = (b, ref) => b.req(`/api/bookings/${ref}/assignment`)
const decide = (b, ref, decision, reason) => b.req(`/api/bookings/${ref}/assignment`, { method: 'POST', body: { decision, reason } })
const rows = (bookingId) => q(`select * from "BookingAssignment" where "bookingId"=$1 order by "createdAt"`, [bookingId])

const AMAKA = await makePro(p1, 'Amaka Obi')
const BOLA = await makePro(p1, 'Bola Ade')
const CARA = await makePro(p1, 'Cara Eze') // free at every hour: used as the replacement
const aid = (b) => b.id
const arrive = (b, id, action, code) => b.req(`/api/partner/bookings/${id}/arrival`, { method: 'POST', body: { action, code } })
const pview = (b, id) => b.req(`/api/partner/bookings/${id}/arrival`)
const cArr = (b, ref) => b.req(`/api/bookings/${ref}/arrival`)
const staffArr = (b, id, action, reason) => b.req(`/api/admin/bookings/${id}/arrival`, { method: 'POST', body: { action, reason } })
const passes = (bid) => q(`select * from "ArrivalPass" where "bookingId"=$1 order by "createdAt"`, [bid])
const named = async (listingId, pid, opts = {}) => { const bk = await booking(listingId, cust, { startH: 0.5, ...opts }); const r = await asg(p1, bk.id, pid); if (r.status !== 201) console.log('  (setup: could not name', r.status, r.text.slice(0, 100), ')'); return bk }
const codeOf = async (bk) => (await cArr(cust, bk.ref)).json?.code
let slot = 0
const soon = () => ({ startH: 0.4 + slot++ * 0.05 }) // different people on different bookings, all inside the window

console.log('2. Who sees the code, and when')
const b1 = await named(L1, AMAKA, { startH: 0.5 })
const v1 = await cArr(cust, b1.ref)
const C1 = v1.json?.code
check('the booker gets state open and a six digit code', v1.status === 200 && v1.json?.state === 'open' && /^\d{6}$/.test(C1 ?? ''), `${v1.status} ${v1.text.slice(0, 200)}`)
check('the professional’s name and checks come with it', v1.json?.professional?.name === 'Amaka Obi' && Array.isArray(v1.json?.professional?.checks), JSON.stringify(v1.json?.professional))
check('the same code every time they look', (await cArr(cust, b1.ref)).json?.code === C1)
check('it says when the window opens and closes', !!v1.json?.window?.opens && !!v1.json?.window?.closes)
const far = await named(L1, AMAKA, { startH: 72 })
const vf = await cArr(cust, far.ref)
check('three days ahead: not yet, and no code at all', vf.json?.state === 'not_yet' && !('code' in vf.json), JSON.stringify(vf.json).slice(0, 200))
const none = await booking(L1, cust, { startH: 0.6 })
const vn = await cArr(cust, none.ref)
check('nobody named: no_professional, no code', vn.json?.state === 'no_professional' && !('code' in vn.json))
check('another customer cannot see it (404)', (await cArr(cust2, b1.ref)).status === 404)
check('a signed-out visitor cannot', [401, 403].includes((await cArr(anon, b1.ref)).status))
check('the booking’s partner cannot read the customer’s pass (403/404)', [403, 404].includes((await cArr(p1, b1.ref)).status))
check('ALLIO staff cannot read the code either (403/404)', [403, 404].includes((await cArr(desk, b1.ref)).status) && [403, 404].includes((await cArr(admin, b1.ref)).status))
const pv = await pview(p1, b1.id)
check('the partner’s view has the state and tries left, never the code', pv.status === 200 && pv.json?.state === 'open' && pv.json?.attemptsLeft === 5 && !JSON.stringify(pv.json).includes(C1), pv.text.slice(0, 200))
check('another partner cannot read it (404)', (await pview(p2, b1.id)).status === 404)
const row = (await passes(b1.id))[0]
check('a pass record exists, waiting, with no tries used', row?.status === 'waiting' && row?.attempts === 0, JSON.stringify(row))
check('the code is not stored anywhere on it', !JSON.stringify(row).includes(C1))
const stay = (await q(`insert into "Booking" (id,reference,"listingId","userId","guestName","guestEmail","startDate","endDate",unit,units,rate,base,"cleaningFee",total,"cautionDeposit","amountDue","cancellationPolicy",status,"updatedAt") values (gen_random_uuid(),$1,$2,$3,'G','g@test.local',now() + interval '1 hour',now() + interval '3 days','night',2,1,1,0,1,0,1,'flexible','confirmed',now()) returning reference`, [`STAY-${stamp}`.slice(0, 20), L1, cust.id]))[0].reference
check('a stay has no arrival pass (404/422)', [404, 422].includes((await cArr(cust, stay)).status))

console.log('3. The journey: on my way, arrived, code, started, checked out')
check('the code is refused before the partner says they have arrived (not_arrived)', (await arrive(p1, b1.id, 'verify', C1)).json?.code === 'not_arrived')
const en = await arrive(p1, b1.id, 'en_route')
check('on my way', en.status === 200 && en.json?.progress === 'en_route', `${en.status} ${en.text.slice(0, 120)}`)
check('the customer sees it', (await cArr(cust, b1.ref)).json?.progress === 'en_route')
check('and still gets the same code', (await codeOf(b1)) === C1)
check('arrived', (await arrive(p1, b1.id, 'arrived')).json?.progress === 'arrived')
const wrong1 = await arrive(p1, b1.id, 'verify', C1 === '000000' ? '111111' : '000000')
check('a wrong code is refused (422, wrong_code) with 4 tries left', wrong1.status === 422 && wrong1.json?.code === 'wrong_code' && wrong1.json?.attemptsLeft === 4, `${wrong1.status} ${wrong1.text.slice(0, 160)}`)
check('the try is counted', (await passes(b1.id))[0].attempts === 1)
check('a malformed code is refused and not counted', (await arrive(p1, b1.id, 'verify', '12')).json?.code === 'bad_format' && (await passes(b1.id))[0].attempts === 1)
const good = await arrive(p1, b1.id, 'verify', C1)
check('the right code starts the session', good.status === 200 && good.json?.progress === 'started', `${good.status} ${good.text.slice(0, 160)}`)
check('the records agree: assignment started, pass used', (await rows(b1.id)).some((r) => r.status === 'started') && (await passes(b1.id))[0].status === 'used')
const again = await arrive(p1, b1.id, 'verify', C1)
check('the code cannot be used twice', again.status >= 400 && ['used', 'wrong_state'].includes(again.json?.code), `${again.status} ${again.text.slice(0, 120)}`)
const vu = (await cArr(cust, b1.ref)).json
check('the booker no longer sees a code once used', vu.state === 'used' && !('code' in vu) && vu.progress === 'started')
check('a customer cannot check the professional out', [401, 403, 404].includes((await cust.req(`/api/partner/bookings/${b1.id}/arrival`, { method: 'POST', body: { action: 'check_out' } })).status))
const out = await arrive(p1, b1.id, 'check_out')
check('check-out completes it', out.status === 200 && out.json?.progress === 'completed' && (await rows(b1.id)).some((r) => r.status === 'completed'))
check('every step is in the audit log', (await q(`select count(*)::int n from "AuditLog" where action like 'booking.arrival.%' and target=$1`, [b1.id]))[0].n >= 4)
const b0 = await named(L1, BOLA, soon())
check('check-out before the session started is refused', (await arrive(p1, b0.id, 'check_out')).status >= 400)
check('arrived before on my way is fine', (await arrive(p1, b0.id, 'arrived')).status === 200)
check('but going back to on my way is not', (await arrive(p1, b0.id, 'en_route')).status >= 400)

console.log('4. Five wrong tries lock it, and ALLIO is told')
const b2 = await named(L1, AMAKA, { startH: 3.2 }) // different hour from b1 (which Amaka finished) and inside its own window
await q(`update "Booking" set "startDate"=now() + interval '25 minutes', "endDate"=now() + interval '145 minutes' where id=$1`, [b2.id])
const C2 = await codeOf(b2)
check('the second booking has its own code', /^\d{6}$/.test(C2 ?? '') && C2 !== C1)
await arrive(p1, b2.id, 'arrived')
const wrongCode = C2 === '999999' ? '888888' : '999999'
let last
for (let i = 1; i <= 5; i++) last = await arrive(p1, b2.id, 'verify', wrongCode)
check('the fifth wrong try locks it (423)', last.status === 423 && last.json?.code === 'locked', `${last.status} ${last.text.slice(0, 160)}`)
const sixth = await arrive(p1, b2.id, 'verify', C2)
check('then even the right code is refused', sixth.status === 423 && sixth.json?.code === 'locked')
check('the pass is locked in the records', (await passes(b2.id))[0].status === 'locked')
const vl = (await cArr(cust, b2.ref)).json
check('the booker is told it is locked and ALLIO has been alerted, with no code', vl.state === 'locked' && !('code' in vl) && /allio/i.test(JSON.stringify(vl)), JSON.stringify(vl).slice(0, 220))
check('an urgent concern was opened for ALLIO', (await q(`select count(*)::int n from "BookingConcern" where "bookingId"=$1 and kind='code_lockout' and status='open'`, [b2.id]))[0].n === 1)
check('and it was audited', (await q(`select count(*)::int n from "AuditLog" where action='booking.arrival.locked' and target=$1`, [b2.id]))[0].n === 1)
check('it shows on the bookings needing attention', (await desk.req('/admin/bookings?view=attention')).text.includes(b2.ref))
check('ALLIO staff see it on the arrivals page', /locked/i.test((await desk.req('/admin/arrivals')).text) && (await desk.req('/admin/arrivals')).text.includes(b2.ref))

console.log('5. Support steps in: reissue, with a reason')
check('a short reason is refused', (await staffArr(desk, b2.id, 'reissue', 'ok')).status === 400)
check('the partner cannot', [401, 403].includes((await staffArr(p1, b2.id, 'reissue', 'I am the partner and want a new code')).status))
check('the customer cannot', [401, 403].includes((await staffArr(cust, b2.id, 'reissue', 'I want a new code please now')).status))
check('a team member without the bookings area cannot', (await staffArr(reviewer, b2.id, 'reissue', 'Reviewer has no bookings access here')).status === 403)
const re = await staffArr(desk, b2.id, 'reissue', 'Called the customer, confirmed it is her, locked by mistake')
check('the bookings team can reissue', re.status === 200, `${re.status} ${re.text.slice(0, 120)}`)
const ps = await passes(b2.id)
check('the old pass is void and a fresh one waits with no tries used', ps.length === 2 && ps[0].status === 'void' && ps[1].status === 'waiting' && ps[1].attempts === 0, JSON.stringify(ps.map((p) => [p.status, p.attempts])))
const C2b = await codeOf(b2)
check('the booker has a new code', /^\d{6}$/.test(C2b ?? '') && C2b !== C2)
check('the old code no longer works', (await arrive(p1, b2.id, 'verify', C2)).json?.code === 'wrong_code')
check('the new code does', (await arrive(p1, b2.id, 'verify', C2b)).status === 200)
check('the reason is on the record', (await q(`select count(*)::int n from "AuditLog" where action='booking.arrival.reissue' and target=$1 and detail::text like '%locked by mistake%'`, [b2.id]))[0].n === 1)

console.log('6. A code only works on its own booking and its own person')
const b3 = await named(L1, BOLA, { startH: 5 })
await q(`update "Booking" set "startDate"=now() + interval '20 minutes', "endDate"=now() + interval '140 minutes' where id=$1`, [b3.id])
const b4 = await named(L1, AMAKA, { startH: 8 })
await q(`update "Booking" set "startDate"=now() + interval '40 minutes', "endDate"=now() + interval '160 minutes' where id=$1`, [b4.id])
const C3 = await codeOf(b3), C4 = await codeOf(b4)
await arrive(p1, b4.id, 'arrived')
const cross = await arrive(p1, b4.id, 'verify', C3)
check('the code of one booking is wrong on another', cross.status === 422 && cross.json?.code === 'wrong_code', `${cross.status} ${cross.text.slice(0, 100)}`)
check('another partner cannot act on the booking (404)', (await arrive(p2, b4.id, 'arrived')).status === 404 && (await arrive(p2, b4.id, 'verify', C4)).status === 404)
check('a customer cannot act as the partner', [401, 403, 404].includes((await arrive(cust, b4.id, 'arrived')).status))
check('a signed-out visitor cannot', [401, 403].includes((await arrive(anon, b4.id, 'arrived')).status))

console.log('7. Replacement, cancellation and time out')
const b5 = await named(L1, AMAKA, { startH: 11 })
await q(`update "Booking" set "startDate"=now() + interval '30 minutes', "endDate"=now() + interval '150 minutes' where id=$1`, [b5.id])
const C5 = await codeOf(b5)
await asg(p1, b5.id, CARA)
check('a replacement waits and the old code still belongs to the old person', (await codeOf(b5)) === C5)
await decide(cust, b5.ref, 'approve')
const C5b = await codeOf(b5)
check('once approved the booker has a new code', /^\d{6}$/.test(C5b ?? '') && C5b !== C5, `${C5} ${C5b}`)
check('the old pass is void', (await passes(b5.id)).some((p) => p.status === 'void'))
await arrive(p1, b5.id, 'arrived')
check('the old code does not work for the new person', (await arrive(p1, b5.id, 'verify', C5)).json?.code === 'wrong_code')
const b6 = await named(L1, AMAKA, { startH: 14 })
await q(`update "Booking" set "startDate"=now() + interval '30 minutes', "endDate"=now() + interval '150 minutes' where id=$1`, [b6.id])
await arrive(p1, b6.id, 'en_route')
check('once on the way, a replacement cannot be proposed (409) — ALLIO has to step in', (await asg(p1, b6.id, BOLA)).status === 409)
const b7 = await named(L1, BOLA, { startH: 20 })
await q(`update "Booking" set "startDate"=now() + interval '35 minutes', "endDate"=now() + interval '155 minutes' where id=$1`, [b7.id])
const C7 = await codeOf(b7)
await q(`update "Booking" set status='cancelled', "cancelledAt"=now() where id=$1`, [b7.id])
const v7 = (await cArr(cust, b7.ref)).json
check('a cancelled booking: the pass is void and the code gone', v7?.state === 'void' && !('code' in v7), JSON.stringify(v7).slice(0, 160))
check('and the partner cannot use it', (await arrive(p1, b7.id, 'arrived')).status >= 400)
const old = (await q(`insert into "Booking" (id,reference,"listingId","userId","guestName","guestEmail","startDate","endDate",unit,units,rate,base,"cleaningFee",total,"cautionDeposit","amountDue","cancellationPolicy",status,"paidAt","packageName","updatedAt") values (gen_random_uuid(),$1,$2,$3,'Old','o@test.local',now() - interval '5 hours',now() - interval '3 hours','session',1,1,1,0,1,0,1,'flexible','confirmed',now(),'Old cut',now()) returning id, reference`, [`OLD-${stamp}`.slice(0, 20), L1, cust.id]))[0]
await q(`insert into "BookingAssignment" (id,"bookingId","professionalId",status,"proposedById","updatedAt") values (gen_random_uuid(),$1,$2,'confirmed',$3,now())`, [old.id, AMAKA, p1.id])
const vo = (await cArr(cust, old.reference)).json
check('after the window: closed, no code', vo?.state === 'closed' && !('code' in vo), JSON.stringify(vo).slice(0, 160))
check('the partner cannot start it late (closed)', (await arrive(p1, old.id, 'verify', '123456')).json?.code === 'closed' || (await arrive(p1, old.id, 'arrived')).status >= 400)

console.log('8. This is not my assigned person')
const b8 = await named(L1, BOLA, { startH: 26 })
await q(`update "Booking" set "startDate"=now() + interval '30 minutes', "endDate"=now() + interval '150 minutes' where id=$1`, [b8.id])
const C8 = await codeOf(b8)
await arrive(p1, b8.id, 'arrived')
check('another customer cannot press it (404)', (await cust2.req(`/api/bookings/${b8.ref}/arrival/mismatch`, { method: 'POST', body: {} })).status === 404)
check('a partner cannot press it', [401, 403, 404].includes((await p1.req(`/api/bookings/${b8.ref}/arrival/mismatch`, { method: 'POST', body: {} })).status))
const mm = await cust.req(`/api/bookings/${b8.ref}/arrival/mismatch`, { method: 'POST', body: { note: 'A different man is at my door' } })
check('the booker can say the person is not who was named', mm.status === 200, `${mm.status} ${mm.text.slice(0, 120)}`)
check('the pass is locked and the code withdrawn', (await passes(b8.id))[0].status === 'locked' && !('code' in ((await cArr(cust, b8.ref)).json ?? {})))
check('the right code no longer starts it', (await arrive(p1, b8.id, 'verify', C8)).status === 423)
check('an urgent wrong-person concern is open for ALLIO, with their note', (await q(`select message from "BookingConcern" where "bookingId"=$1 and kind='wrong_person' and status='open'`, [b8.id])).some((r) => /different man/i.test(r.message)))
check('it is audited', (await q(`select count(*)::int n from "AuditLog" where action='booking.arrival.mismatch' and target=$1`, [b8.id]))[0].n === 1)
check('the customer sees the "this is not my assigned person" button on their booking page', /This is not my assigned person/i.test((await cust.req(`/bookings/${b1.ref}`)).text) || /This is not my assigned person/i.test((await cust.req(`/bookings/${b4.ref}`)).text))

console.log('9. No signal: ALLIO confirms by phone, on the record')
const b9 = await named(L1, AMAKA, { startH: 30 })
await q(`update "Booking" set "startDate"=now() + interval '30 minutes', "endDate"=now() + interval '150 minutes' where id=$1`, [b9.id])
await arrive(p1, b9.id, 'arrived')
check('support confirm needs a reason', (await staffArr(desk, b9.id, 'confirm', '')).status === 400)
check('the partner cannot confirm for themselves', [401, 403].includes((await staffArr(p1, b9.id, 'confirm', 'No signal at the door, please start it')).status))
const sc = await staffArr(desk, b9.id, 'confirm', 'Customer rang the desk, no data, confirmed name and photo by phone')
check('the bookings team can confirm the start', sc.status === 200, `${sc.status} ${sc.text.slice(0, 120)}`)
check('it is started, the pass is used, and the reason is on the record', (await rows(b9.id)).some((r) => r.status === 'started') && (await passes(b9.id))[0].status === 'used' && (await q(`select count(*)::int n from "AuditLog" where action='booking.arrival.support_confirm' and target=$1 and detail::text like '%no data%'`, [b9.id]))[0].n === 1)
check('confirming twice does nothing harmful', (await staffArr(desk, b9.id, 'confirm', 'Second press by mistake, nothing to do')).status >= 400)

console.log('10. What ALLIO watches')
const late = await named(L1, BOLA, { startH: 33 })
await q(`update "Booking" set "startDate"=now() - interval '45 minutes', "endDate"=now() + interval '75 minutes' where id=$1`, [late.id])
const overdue = await named(L1, AMAKA, { startH: 36 })
await q(`update "Booking" set "startDate"=now() - interval '3 hours', "endDate"=now() - interval '45 minutes' where id=$1`, [overdue.id])
await q(`update "BookingAssignment" set status='started' where "bookingId"=$1 and status='confirmed'`, [overdue.id])
const arrivals = await desk.req('/admin/arrivals')
check('the arrivals page opens for the bookings team', arrivals.status === 200)
check('it lists a booking where nobody has arrived 45 minutes after the start, as late', arrivals.text.includes(late.ref) && /late/i.test(arrivals.text))
check('it lists a session still open 45 minutes after it should have ended, as overdue check-out', arrivals.text.includes(overdue.ref) && /overdue/i.test(arrivals.text))
check('it lists a locked pass', arrivals.text.includes(b8.ref))
check('an admin can open it', (await admin.req('/admin/arrivals')).status === 200)
check('a partner cannot', (await p1.req('/admin/arrivals')).status !== 200)
check('a customer cannot', (await cust.req('/admin/arrivals')).status !== 200)
check('the page never shows a code', ![C1, C2b, C3, C4, C5b, C8].some((c) => c && arrivals.text.includes(c)))

console.log('11. Everything else still works')
check('the customer’s booking page opens', (await cust.req(`/bookings/${b3.ref}`)).status === 200)
check('the partner’s bookings page opens', (await p1.req('/admin/bookings')).status === 200)
check('phase 2 naming still works for a booking with no pass yet', (await asg(p1, (await booking(L1, cust, { startH: 400 })).id, BOLA)).status === 201)

console.log(`${pass} passed, ${fail} failed`)
await db.end()
process.exit(fail ? 1 : 0)
