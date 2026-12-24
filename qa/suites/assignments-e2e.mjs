// Trust phase 2 (T-033): named assignment, end to end.
// Needs qa/db.sh + qa/serve.sh. Written before the build, so it fails until
// the build is done. Made-up people and made-up documents only.
//
// The contract this fixes (so the build has something to meet):
//   partner   POST   /api/partner/bookings/:id/assignment   {professionalId}
//                    first naming   -> 201 {assignment:{status:'confirmed'}}
//                    replacement    -> 201 {assignment:{status:'proposed'}}  (waits for the customer)
//                    refused        -> 422 {code, error}  code: not_verified | wrong_service | busy | booking_closed
//             GET    /api/partner/bookings/:id/assignment   -> {current, pending, replacementNeeded, people}
//             DELETE /api/partner/bookings/:id/assignment   withdraws a waiting replacement
//   customer  GET    /api/bookings/:reference/assignment    -> {current, pending, replacementNeeded}
//             POST   /api/bookings/:reference/assignment    {decision:'approve'|'decline', reason?}
//             PATCH  /api/bookings/:reference/people        {recipientName?, recipientPhone?, onsiteName?, onsitePhone?}
//   staff     /admin/bookings shows who is coming
// The table is "BookingAssignment" (bookingId, professionalId, status, proposedById, decidedAt, reason, ...).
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
  const r = await q(`insert into "Booking" (id,reference,"listingId","userId","guestName","guestEmail","startDate","endDate",unit,units,rate,base,"cleaningFee",total,"cautionDeposit","amountDue","cancellationPolicy",status,"paidAt","packageName",address,"updatedAt") values (gen_random_uuid(),$1,$2,$3,$4,$5,$6,$7,'session',1,45000,45000,0,45000,0,45000,'flexible',$8,$9,'Classic cut','12 Made-up Close, Ikoyi',now()) returning id`,
    [ref, listingId, who.id, 'Made Up Guest', who.email, start, end, status, paid ? new Date() : null])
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
const PENDING = await makePro(p1, 'Pending Person', ['barber'], { verify: false })
const CHEF = await makePro(p1, 'Chef Only', ['private_chef'])
const TUNDE = await makePro(p2, 'Tunde Bello')
check('three verified, one still pending', (await status(AMAKA)) === 'verified' && (await status(BOLA)) === 'verified' && (await status(PENDING)) === 'pending' && (await status(TUNDE)) === 'verified')

console.log('2. The first person named is confirmed straight away')
const b1 = await booking(L1, cust)
const first = await asg(p1, b1.id, AMAKA)
check('the partner can name a verified person', first.status === 201 && first.json?.assignment?.status === 'confirmed', `${first.status} ${first.text.slice(0, 160)}`)
check('one row, confirmed, with who proposed it', (await rows(b1.id)).length === 1 && (await rows(b1.id))[0].status === 'confirmed' && (await rows(b1.id))[0].proposedById === p1.id)
const pv = await view(p1, b1.id)
check('the partner sees who is named', pv.status === 200 && /Amaka Obi/.test(JSON.stringify(pv.json?.current)), `${pv.status} ${pv.text.slice(0, 160)}`)
check('naming is written to the audit log', (await q(`select count(*)::int n from "AuditLog" where action like 'booking.assignment.%' and "actorId"=$1`, [p1.id]))[0].n >= 1)

console.log('3. An ineligible person cannot be named')
const b2 = await booking(L1, cust)
const tryName = async (booking, pid) => asg(p1, booking.id, pid)
const r1 = await tryName(b2, PENDING)
check('a person still in review is refused (422, not_verified)', r1.status === 422 && r1.json?.code === 'not_verified', `${r1.status} ${r1.text.slice(0, 160)}`)
const r2 = await tryName(b2, CHEF)
check('a person not cleared for this service is refused (wrong_service)', r2.status === 422 && r2.json?.code === 'wrong_service', `${r2.status} ${r2.text.slice(0, 160)}`)
check('a made-up id is refused', [404, 422].includes((await tryName(b2, '00000000-0000-0000-0000-000000000000')).status))
check('another partner’s person is refused (404)', (await tryName(b2, TUNDE)).status === 404)
check('a refusal gives a plain sentence', typeof r1.json?.error === 'string' && r1.json.error.length > 10)
check('nothing was saved by any refusal', (await rows(b2.id)).length === 0)
const bClosed = await booking(L1, cust, { status: 'cancelled' })
check('a cancelled booking cannot be staffed (booking_closed)', (await tryName(bClosed, AMAKA)).json?.code === 'booking_closed')
const bPast = await booking(L1, cust, { startH: -30 })
check('a booking already over cannot be staffed', (await tryName(bPast, AMAKA)).status === 422)
const bNoPay = await booking(L1, cust, { status: 'requested', paid: false })
check('a request still waiting for the partner can be staffed', (await tryName(bNoPay, BOLA)).status === 201)

console.log('4. Nobody is in two places at once')
const t0 = 200
const bx = await booking(L1, cust, { startH: t0 })
const by = await booking(L1, cust, { startH: t0 + 1 })
check('Amaka is named on the first', (await asg(p1, bx.id, AMAKA)).status === 201)
const clash = await asg(p1, by.id, AMAKA)
check('the same hour for the same person is refused (busy)', clash.status === 422 && clash.json?.code === 'busy', `${clash.status} ${clash.text.slice(0, 120)}`)
const bz = await booking(L1, cust, { startH: t0 + 2 })
check('back to back is fine', (await asg(p1, bz.id, AMAKA)).status === 201)
const r1x = await booking(L1, cust, { startH: 400 }), r2x = await booking(L1, cust, { startH: 400 })
const race = await Promise.all([asg(p1, r1x.id, BOLA), asg(p1, r2x.id, BOLA)])
check('two at once: exactly one wins', race.filter((r) => r.status === 201).length === 1 && race.filter((r) => r.status === 422).length === 1, race.map((r) => r.status).join())

console.log('5. Access')
const b3 = await booking(L1, cust)
check('another partner cannot name anyone on it (404)', (await asg(p2, b3.id, TUNDE)).status === 404)
check('a customer cannot name anyone (401/403/404)', [401, 403, 404].includes((await asg(cust, b3.id, AMAKA)).status))
check('a signed-out visitor cannot', [401, 403].includes((await asg(anon, b3.id, AMAKA)).status))
check('a team member cannot name a person for the partner', [401, 403, 404].includes((await asg(desk, b3.id, AMAKA)).status))
check('another partner cannot read it (404)', (await view(p2, b1.id)).status === 404)
check('the owning customer can read it', (await cview(cust, b1.ref)).status === 200)
check('another customer cannot (404)', (await cview(cust2, b1.ref)).status === 404)
check('a signed-out visitor cannot', [401, 403].includes((await cview(anon, b1.ref)).status))
check('a partner cannot answer for the customer', [401, 403, 404].includes((await decide(p1, b1.ref, 'approve')).status))

console.log('6. What the customer sees')
const cv = (await cview(cust, b1.ref)).json
const cur = cv?.current
check('name, role and checks', cur?.name === 'Amaka Obi' && /barber/i.test(cur?.role ?? '') && Array.isArray(cur?.checks) && cur.checks.some((c) => /identity document reviewed/i.test(c)), JSON.stringify(cv).slice(0, 200))
check('a photo flag, because a photo is on file', cur?.hasPhoto === true)
const dump = JSON.stringify(cv)
check('no phone, document, status reason or partner ids', !/phone|statusReason|reviewedBy|partnerUserId|blobPathname|fileName|government_id/i.test(dump), dump.slice(0, 200))
check('wording stays honest: never safe, vetted or background-checked', !/safe\b|vetted|background[- ]check/i.test(dump))

console.log('7. A replacement needs the customer')
const rep = await asg(p1, b1.id, BOLA)
check('naming someone else is a proposal, not a swap', rep.status === 201 && rep.json?.assignment?.status === 'proposed', `${rep.status} ${rep.text.slice(0, 160)}`)
check('Amaka is still the confirmed person meanwhile', (await view(p1, b1.id)).json?.current?.name === 'Amaka Obi' && (await cview(cust, b1.ref)).json?.current?.name === 'Amaka Obi')
const pend = (await cview(cust, b1.ref)).json?.pending
check('the customer sees who is proposed, with checks', pend?.name === 'Bola Ade' && Array.isArray(pend?.checks))
check('only one proposal may wait at a time', (await asg(p1, b1.id, TUNDE)).status >= 400 && (await q(`select count(*)::int n from "BookingAssignment" where "bookingId"=$1 and status='proposed'`, [b1.id]))[0].n === 1)
check('the partner can withdraw it', (await p1.req(`/api/partner/bookings/${b1.id}/assignment`, { method: 'DELETE' })).status === 200 && (await cview(cust, b1.ref)).json?.pending == null)
await asg(p1, b1.id, BOLA)
check('a bad decision is refused', (await decide(cust, b1.ref, 'maybe')).status === 400)
const dec = await decide(cust, b1.ref, 'decline', 'I would rather keep Amaka')
check('the customer can decline', dec.status === 200, `${dec.status} ${dec.text.slice(0, 120)}`)
check('declined: Amaka stays, the proposal is cancelled with the reason', (await cview(cust, b1.ref)).json?.current?.name === 'Amaka Obi' && (await rows(b1.id)).some((r) => r.status === 'cancelled' && /rather keep/i.test(r.reason ?? '')))
check('declining a replacement is visible to ALLIO staff in the audit log', (await q(`select count(*)::int n from "AuditLog" where action='booking.assignment.declined' and target=$1`, [b1.id]))[0].n >= 1)
await asg(p1, b1.id, BOLA)
const okd = await decide(cust, b1.ref, 'approve')
check('the customer can approve', okd.status === 200, `${okd.status} ${okd.text.slice(0, 120)}`)
const after = await rows(b1.id)
check('Bola is now confirmed and Amaka is marked replaced', after.some((r) => r.professionalId === BOLA && r.status === 'confirmed') && after.some((r) => r.professionalId === AMAKA && r.status === 'replaced'))
check('the history is kept, nothing deleted', after.length >= 3)
check('the customer now sees Bola', (await cview(cust, b1.ref)).json?.current?.name === 'Bola Ade')
check('approving twice does nothing harmful', [200, 404, 409].includes((await decide(cust, b1.ref, 'approve')).status) && (await rows(b1.id)).filter((r) => r.status === 'confirmed').length === 1)
check('Amaka is free again for that hour', (await asg(p1, (await booking(L1, cust, { startH: b1.startH })).id, AMAKA)).status === 201)
const bad = await booking(L1, cust)
await asg(p1, bad.id, AMAKA)
check('a replacement must also be eligible', (await asg(p1, bad.id, PENDING)).status === 422)
const approvedLate = await booking(L1, cust)
await asg(p1, approvedLate.id, AMAKA)
await asg(p1, approvedLate.id, BOLA)
await review(reviewer, BOLA, 'suspend', 'Test suspension')
const lateTry = await decide(cust, approvedLate.ref, 'approve')
check('a customer cannot approve someone suspended in the meantime', lateTry.status === 422 && (await cview(cust, approvedLate.ref)).json?.current?.name === 'Amaka Obi', `${lateTry.status} ${lateTry.text.slice(0, 120)}`)
await review(reviewer, BOLA, 'reinstate', 'Test reinstated')

console.log('8. Suspension or a lapse during a booking')
const bs = await booking(L2, cust2)
await asg(p2, bs.id, TUNDE)
check('named and fine to start with', (await cview(cust2, bs.ref)).json?.replacementNeeded === false)
await review(reviewer, TUNDE, 'suspend', 'Made-up reason for the test')
const sv = await view(p2, bs.id)
check('the partner is told a replacement is needed', sv.json?.replacementNeeded === true, JSON.stringify(sv.json).slice(0, 200))
const scv = (await cview(cust2, bs.ref)).json
check('the customer is told, and no checks are shown for someone suspended', scv?.replacementNeeded === true && !(scv?.current?.checks ?? []).length, JSON.stringify(scv).slice(0, 200))
check('the suspended person cannot be named again', (await asg(p2, (await booking(L2, cust2, { startH: 90 })).id, TUNDE)).status === 422)

console.log('9. Booker, recipient and on-site contact')
const bp = await booking(L1, cust)
const people = await cust.req(`/api/bookings/${bp.ref}/people`, { method: 'PATCH', body: { recipientName: 'Mrs Ada Obi', recipientPhone: '0803 123 4567', onsiteName: 'Tayo (security desk)', onsitePhone: '+234 803 765 4321' } })
check('the booker can add them', people.status === 200, `${people.status} ${people.text.slice(0, 120)}`)
const prow = (await q(`select * from "Booking" where id=$1`, [bp.id]))[0]
check('they are stored apart from the booker', prow.recipientName === 'Mrs Ada Obi' && prow.recipientPhone === '+2348031234567' && prow.onsiteName === 'Tayo (security desk)' && prow.onsitePhone === '+2348037654321' && prow.guestName === 'Made Up Guest')
check('another customer cannot change them (404)', (await cust2.req(`/api/bookings/${bp.ref}/people`, { method: 'PATCH', body: { recipientName: 'X' } })).status === 404)
check('a partner cannot change them', [401, 403, 404].includes((await p1.req(`/api/bookings/${bp.ref}/people`, { method: 'PATCH', body: { recipientName: 'X' } })).status))
check('an on-site name without a phone is refused', (await cust.req(`/api/bookings/${bp.ref}/people`, { method: 'PATCH', body: { onsiteName: 'Tayo', onsitePhone: '' } })).status === 400)
await asg(p1, bp.id, AMAKA)
const paidView = await view(p1, bp.id)
check('the partner sees the on-site contact once the booking is paid', /Tayo/.test(JSON.stringify(paidView.json?.people)) && /Ada Obi/.test(JSON.stringify(paidView.json?.people)), JSON.stringify(paidView.json).slice(0, 200))
const bu = await booking(L1, cust, { status: 'requested', paid: false })
await cust.req(`/api/bookings/${bu.ref}/people`, { method: 'PATCH', body: { onsiteName: 'Tayo', onsitePhone: '+2348037654321' } })
await asg(p1, bu.id, BOLA)
check('but not before it is paid', (await view(p1, bu.id)).json?.people == null)
check('the customer’s own view never lists anyone else’s phone', !/Pat One|pat\.one/i.test(JSON.stringify((await cview(cust, bp.ref)).json)))

console.log('10. Staff and existing bookings')
const adminBookings = (await desk.req('/admin/bookings')).text
check('the bookings team sees who is coming', desk && /Bola Ade|Amaka Obi/.test(adminBookings), adminBookings.slice(0, 80))
const old = await booking(L1, cust)
check('a booking with no one named still works and says so', (await cview(cust, old.ref)).status === 200 && (await cview(cust, old.ref)).json?.current == null)
check('the customer’s bookings page still opens', (await cust.req('/dashboard')).status === 200)
check('the partner’s bookings page still opens', (await p1.req('/admin/bookings')).status === 200)
check('a stay booking has nobody to name (422)', await (async () => {
  const stay = await q(`insert into "Booking" (id,reference,"listingId","userId","guestName","guestEmail","startDate","endDate",unit,units,rate,base,"cleaningFee",total,"cautionDeposit","amountDue","cancellationPolicy",status,"updatedAt") values (gen_random_uuid(),$1,$2,$3,'G','g@test.local',now() + interval '10 days',now() + interval '12 days','night',2,1,1,0,1,0,1,'flexible','confirmed',now()) returning id`, [`STAY-${stamp}`.slice(0, 20), L1, cust.id])
  return (await asg(p1, stay[0].id, AMAKA)).status === 422
})())

console.log(`${pass} passed, ${fail} failed`)
await db.end()
process.exit(fail ? 1 : 0)
