// Trust phase 1 (T-032): professionals and badges, end to end.
// Needs qa/db.sh + qa/serve.sh. Written before the build, so it fails until
// the build is done. Made-up people and made-up documents only.
//
// The contract this fixes (so the build has something to meet):
//   partner  POST   /api/partner/professionals            {name, services[], phone?}
//            GET    /api/partner/professionals
//            PATCH  /api/partner/professionals/:id        {name?, services?}  (never a status)
//            POST   /api/partner/professionals/:id/documents   multipart: kind, file, issuedAt?, expiresAt?
//            GET    /api/partner/professionals/:id/documents/:docId
//            POST   /api/partner/professionals/:id/submit
//   reviewer POST   /api/admin/professionals/:id/review  {action, reason?}
//                   action: verify | request_info | reject | suspend | reinstate
//            GET    /api/admin/professionals/:id/documents/:docId   (every view is logged)
//            page   /admin/professionals                  (the review queue)
//   public   /catalog/private-services/:slug             shows "What we checked"
//   cron     /api/cron/daily                             marks lapsed ones, reminds about the next 30 days
import { createHmac } from 'node:crypto'
import pg from 'pg'

const BASE = 'http://localhost:3300'
const CRON = 'local-cron-secret-0123456789'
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
    return { status: res.status, json, text, buf, location: res.headers.get('location') }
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
const upload = (b, id, kind, extra = {}) => {
  const f = new FormData()
  f.set('kind', kind)
  for (const [k, v] of Object.entries(extra)) f.set(k, v)
  f.set('file', new File([PNG], `made-up-${kind}.png`, { type: 'image/png' }))
  return b.req(`/api/partner/professionals/${id}/documents`, { method: 'POST', form: f })
}
const review = (b, id, action, reason) => b.req(`/api/admin/professionals/${id}/review`, { method: 'POST', body: { action, reason } })
const dbStatus = async (id) => (await q(`select status from "Professional" where id=$1`, [id]))[0]?.status
const iso = (d) => new Date(Date.now() + d * 86400_000).toISOString().slice(0, 10)

console.log('1. Setup')
const p1 = await person('Pat One', `pat.one${stamp}@test.local`, 'partner')
const p2 = await person('Pia Two', `pia.two${stamp}@test.local`, 'partner')
const p3 = await person('Pru Three', `pru.three${stamp}@test.local`, 'partner')
const admin = await person('Ada Admin', `ada.pro${stamp}@test.local`, 'admin')
const reviewer = await person('Rita Reviewer', `rita.rev${stamp}@test.local`, 'team', ['applications'])
const desk = await person('Bola Desk', `bola.desk2${stamp}@test.local`, 'team', ['bookings'])
const customer = await person('Cora Customer', `cora.c${stamp}@test.local`, 'customer')
for (const [p, name] of [[p1, 'Amaka Kitchen'], [p2, 'Tunde Grooming'], [p3, 'Old Partner Spa']]) {
  await q(`insert into "PartnerApplication" (id,"userId","partnerType",status,"businessName","legalForm","updatedAt") values (gen_random_uuid(),$1,'service_professional','approved',$2,'individual',now())`, [p.id, name])
  await q(`insert into "PartnerProfile" (id,"userId","brandName","updatedAt") values (gen_random_uuid(),$1,$2,now())`, [p.id, name])
}
const listing = async (owner, title, sub) => {
  const slug = `pro-${sub}-${stamp}-${Math.floor(Math.random() * 1e5)}`
  await q(`insert into "Listing" (id,title,slug,category,description,price,"priceDisplay",location,country,images,specs,features,mode,subcategory,"ownerId",published,"updatedAt") values (gen_random_uuid(),$1,$2,'private_services','Made-up service.',45000,'₦45,000','Ikoyi, Lagos','Nigeria',ARRAY['https://example.com/a.jpg'],'{}',ARRAY[]::text[],'booking',$3,$4,true,now())`, [title, slug, sub, owner.id])
  return slug
}
const L1 = await listing(p1, 'Chef Amaka Private Dining', 'barber')
const L2 = await listing(p2, 'Tunde Mobile Barber', 'barber')
const L3 = await listing(p3, 'Old Partner Spa Visits', 'barber')
const page = async (slug) => (await anon.req(`/catalog/private-services/${slug}`))

console.log('2. A partner sees and edits only their own professionals')
const a = await p1.req('/api/partner/professionals', { method: 'POST', body: { name: 'Amaka Obi', services: ['barber'] } })
check('a partner can add a professional', a.status === 201 && !!a.json?.id, `${a.status} ${a.text.slice(0, 120)}`)
const A = a.json?.id
const b = await p2.req('/api/partner/professionals', { method: 'POST', body: { name: 'Tunde Bello', services: ['barber'] } })
const B = b.json?.id
check('a second partner can add theirs', b.status === 201 && !!B)
const mine = (await p1.req('/api/partner/professionals')).json?.professionals ?? []
check('the list shows only their own', mine.length === 1 && mine[0].id === A, JSON.stringify(mine.map((m) => m.name)))
check('another partner cannot edit them (404)', (await p2.req(`/api/partner/professionals/${A}`, { method: 'PATCH', body: { name: 'Hijacked' } })).status === 404)
check('another partner cannot add documents to them (404)', (await upload(p2, A, 'government_id')).status === 404)
check('another partner cannot submit them (404)', (await p2.req(`/api/partner/professionals/${A}/submit`, { method: 'POST' })).status === 404)
check('their own edits work', (await p1.req(`/api/partner/professionals/${A}`, { method: 'PATCH', body: { name: 'Amaka Obi-Eze' } })).status === 200)
check('a customer cannot add a professional', [401, 403].includes((await customer.req('/api/partner/professionals', { method: 'POST', body: { name: 'X', services: ['barber'] } })).status))
check('a signed-out visitor cannot', (await anon.req('/api/partner/professionals')).status === 401)

console.log('3. Approving the business does not verify its people')
check('a new professional starts as invited', (await dbStatus(A)) === 'invited', await dbStatus(A))
check('the partner’s listing shows no badge', !/What we checked/i.test((await page(L1)).text))

console.log('4. Only ALLIO can set verified, and only with the documents')
const bad = await p1.req(`/api/partner/professionals/${A}`, { method: 'PATCH', body: { status: 'verified' } })
check('a partner cannot set a status', [400, 403].includes(bad.status) && (await dbStatus(A)) !== 'verified', `${bad.status}`)
check('a partner cannot call the review route', (await review(p1, A, 'verify')).status === 403)
check('a customer cannot', [401, 403].includes((await review(customer, A, 'verify')).status))
check('a team member without the applications area cannot', (await review(desk, A, 'verify')).status === 403)
const early = await p1.req(`/api/partner/professionals/${A}/submit`, { method: 'POST' })
check('submitting with nothing on file lists what is missing', early.status === 400 && /government id/i.test(JSON.stringify(early.json)) && /photo/i.test(JSON.stringify(early.json)), `${early.status} ${early.text.slice(0, 200)}`)
check('at launch the list does not ask for a police certificate', !/police/i.test(JSON.stringify(early.json)), JSON.stringify(early.json))
const d1 = await upload(p1, A, 'government_id')
check('a document can be uploaded', d1.status === 201 && !!d1.json?.id, `${d1.status} ${d1.text.slice(0, 120)}`)
const idDoc = d1.json?.id
await upload(p1, A, 'photo')
check('a text file is refused', (await (async () => { const f = new FormData(); f.set('kind', 'government_id'); f.set('file', new File(['hello'], 'x.txt', { type: 'text/plain' })); return p1.req(`/api/partner/professionals/${A}/documents`, { method: 'POST', form: f }) })()).status === 400)
const sub = await p1.req(`/api/partner/professionals/${A}/submit`, { method: 'POST' })
check('with the documents the partner can submit', sub.status === 200 && (await dbStatus(A)) === 'pending', `${sub.status} ${sub.text.slice(0, 120)}`)
check('the review queue lists them', (await reviewer.req('/admin/professionals')).text.includes('Amaka Obi-Eze'))
check('a partner cannot open the review queue', (await p1.req('/admin/professionals')).status !== 200)
check('asking for more needs a reason', (await review(reviewer, A, 'request_info')).status === 400)
check('rejecting needs a reason', (await review(reviewer, A, 'reject', '  ')).status === 400)
check('suspending needs a reason', (await review(reviewer, A, 'suspend')).status === 400)
const ask = await review(reviewer, A, 'request_info', 'Photo is too dark, please send another')
check('asking for more moves them to needs_review', ask.status === 200 && (await dbStatus(A)) === 'needs_review', `${ask.status} ${ask.text.slice(0, 120)}`)
check('the partner resubmits', (await p1.req(`/api/partner/professionals/${A}/submit`, { method: 'POST' })).status === 200 && (await dbStatus(A)) === 'pending')

// A professional put in "pending" by hand but with a missing or lapsed document is refused.
const c = (await p1.req('/api/partner/professionals', { method: 'POST', body: { name: 'Chidi Missing', services: ['barber'] } })).json?.id
await upload(p1, c, 'photo')
await q(`update "Professional" set status='pending' where id=$1`, [c])
const noId = await review(reviewer, c, 'verify')
check('no approval while a required document is missing', noId.status === 400 && /government id/i.test(JSON.stringify(noId.json)) && (await dbStatus(c)) === 'pending', `${noId.status} ${noId.text.slice(0, 160)}`)
const e = (await p1.req('/api/partner/professionals', { method: 'POST', body: { name: 'Efe Lapsed', services: ['barber'] } })).json?.id
await upload(p1, e, 'government_id', { expiresAt: iso(-3) })
await upload(p1, e, 'photo')
await q(`update "Professional" set status='pending' where id=$1`, [e])
const lapsedTry = await review(reviewer, e, 'verify')
check('no approval while a required document has expired', lapsedTry.status === 400 && /expired/i.test(JSON.stringify(lapsedTry.json)) && (await dbStatus(e)) === 'pending', `${lapsedTry.status} ${lapsedTry.text.slice(0, 160)}`)

console.log('5. Verified people, and what the badge says')
const ok = await review(reviewer, A, 'verify')
check('a reviewer can verify', ok.status === 200 && (await dbStatus(A)) === 'verified', `${ok.status} ${ok.text.slice(0, 120)}`)
const l1 = (await page(L1)).text
check('the listing now shows what we checked', /What we checked/i.test(l1))
check('it lists the identity document review', /Identity document reviewed/.test(l1))
check('it says nothing about police when none is on file', !/police/i.test(l1.slice(l1.search(/What we checked/i))))
check('no claim of safe, vetted, verified or background-checked', !/safe\b|vetted|background[- ]check|verified professional/i.test(l1.slice(l1.search(/What we checked/i))))
const t = (await p2.req('/api/partner/professionals', { method: 'POST', body: { name: 'Tunde Bello', services: ['barber'] } })).json?.id
await upload(p2, t, 'government_id'); await upload(p2, t, 'photo')
const police = await upload(p2, t, 'police_clearance', { issuedAt: '2026-10-03' })
check('a police certificate can be added with its issue date', police.status === 201, `${police.status} ${police.text.slice(0, 120)}`)
await p2.req(`/api/partner/professionals/${t}/submit`, { method: 'POST' })
await review(admin, t, 'verify')
const l2 = (await page(L2)).text
check('a recorded police certificate is shown with month and year', /Police certificate on file \(October 2026\)/.test(l2))
check('the same wording is not on the other partner’s page', !/October 2026/.test(l1))

console.log('6. Suspension and expiry take the badge away at once')
const susp = await review(reviewer, A, 'suspend', 'Complaint under review')
check('a reviewer can suspend with a reason', susp.status === 200 && (await dbStatus(A)) === 'suspended', `${susp.status}`)
check('the badge disappears at once', !/What we checked/i.test((await page(L1)).text))
check('the suspension is logged with who and why', (await q(`select count(*)::int n from "AuditLog" where action='professional.suspend' and "actorId"=$1 and detail::text ilike '%Complaint under review%'`, [reviewer.id]))[0].n === 1)
check('a partner cannot reinstate themselves', (await review(p1, A, 'reinstate')).status === 403)
check('a reviewer can reinstate', (await review(reviewer, A, 'reinstate')).status === 200 && /What we checked/i.test((await page(L1)).text))
await q(`update "ProfessionalDocument" set "expiresAt"=now() - interval '1 day' where id=$1`, [idDoc])
check('a lapsed document removes the badge the moment it lapses', !/What we checked/i.test((await page(L1)).text))
const now = (await p1.req('/api/partner/professionals')).json?.professionals?.find((x) => x.id === A)
check('the partner is told the status is expired', now?.status === 'expired', JSON.stringify(now))
await q(`update "ProfessionalDocument" set "expiresAt"=now() + interval '10 days' where "professionalId"=$1 and kind='police_clearance'`, [t])
const cron = await anon.req('/api/cron/daily', { headers: { authorization: `Bearer ${CRON}` } })
check('the daily job runs', cron.status === 200, `${cron.status} ${cron.text.slice(0, 120)}`)
check('it records the lapse', (await dbStatus(A)) === 'expired', await dbStatus(A))
check('it reminds a partner whose certificate runs out within 30 days', (await q(`select count(*)::int n from "EmailLog" where kind='professional_credential_expiring' and "to"=$1`, [p2.email]))[0].n >= 1)
check('resubmitting without renewing is refused', (await p1.req(`/api/partner/professionals/${A}/submit`, { method: 'POST' })).status === 400)
await upload(p1, A, 'government_id', { expiresAt: iso(400) })
check('a renewed document and a resubmission send them back to review', (await p1.req(`/api/partner/professionals/${A}/submit`, { method: 'POST' })).status === 200 && (await dbStatus(A)) === 'pending', await dbStatus(A))

console.log('7. Documents stay private')
const docUrl = (pid, did) => `/api/admin/professionals/${pid}/documents/${did}`
check('staff can open a document', (await admin.req(docUrl(A, idDoc))).status === 200)
check('a team member with the applications area can', (await reviewer.req(docUrl(A, idDoc))).status === 200)
check('a team member without it cannot', [403, 404].includes((await desk.req(docUrl(A, idDoc))).status))
check('another partner cannot (404)', [403, 404].includes((await p2.req(docUrl(A, idDoc))).status) && (await p2.req(`/api/partner/professionals/${A}/documents/${idDoc}`)).status === 404)
check('a customer cannot', [403, 404].includes((await customer.req(docUrl(A, idDoc))).status))
check('a signed-out visitor cannot', [401, 403, 404].includes((await anon.req(docUrl(A, idDoc))).status))
check('the owning partner can see their own file', (await p1.req(`/api/partner/professionals/${A}/documents/${idDoc}`)).status === 200)
check('every staff view is logged', (await q(`select count(*)::int n from "AuditLog" where action='professional.document.view' and "actorId" = any($1)`, [[admin.id, reviewer.id]]))[0].n >= 2)
check('a document is never linked from a public page', !/professionals\/[0-9a-f-]+\/documents|made-up-government_id/.test(l1 + l2))

console.log('8. Existing partners and bookings keep working')
const l3 = await page(L3)
check('a partner with no professional records still has a working listing', l3.status === 200 && /Old Partner Spa Visits/.test(l3.text))
check('and it shows no badge', !/What we checked/i.test(l3.text))
check('the admin applications list still opens', (await admin.req('/admin/applications')).status === 200)
check('the partner’s own bookings screen still opens', (await p3.req('/admin/bookings')).status === 200)

console.log(`${pass} passed, ${fail} failed`)
await db.end()
process.exit(fail ? 1 : 0)
