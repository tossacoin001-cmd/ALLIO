// Trust phase 0 (T-031): who can see a guest's ID. Needs qa/db.sh + qa/serve.sh.
// The guest and ALLIO's bookings team can open it. The host is told it arrived
// and can never open it.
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
  async req(path, { method = 'GET', body } = {}) {
    const headers = { origin: BASE, cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ') }
    if (body) headers['content-type'] = 'application/json'
    const res = await fetch(BASE + path, { method, redirect: 'manual', headers, body: body ? JSON.stringify(body) : undefined })
    for (const c of res.headers.getSetCookie()) { const [p] = c.split(';'); const i = p.indexOf('='); this.jar.set(p.slice(0, i), p.slice(i + 1)) }
    const text = (await res.text()).replaceAll('<!-- -->', '')
    let json = null; try { json = JSON.parse(text) } catch {}
    return { status: res.status, json, text, location: res.headers.get('location') }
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
async function staff(name, email, role, perms = []) {
  await q('delete from "RateLimit"')
  const b = new Browser()
  await b.req('/api/auth/sign-up/email', { method: 'POST', body: { name, email, password: pw } })
  await q(`update "User" set role=$2, permissions=$3 where email=$1`, [email, role, perms])
  const en = await b.req('/api/auth/two-factor/enable', { method: 'POST', body: { password: pw } })
  await b.req('/api/auth/two-factor/verify-totp', { method: 'POST', body: { code: totp(new URL(en.json.totpURI).searchParams.get('secret')) } })
  b.id = (await q(`select id from "User" where email=$1`, [email]))[0].id
  return b
}
const anon = new Browser()

console.log('1. Setup')
const host = await staff('Hana Host', `hana.host${stamp}@test.local`, 'partner')
const admin = await staff('Ada Admin', `ada.trust${stamp}@test.local`, 'admin')
const desk = await staff('Bola Desk', `bola.desk${stamp}@test.local`, 'team', ['bookings'])
const other = await staff('Kola Team', `kola.team${stamp}@test.local`, 'team', ['enquiries'])
const guest = await staff('Gina Guest', `gina.guest${stamp}@test.local`, 'customer')
const stranger = await staff('Sola Stranger', `sola.s${stamp}@test.local`, 'customer')
await q(`insert into "PartnerApplication" (id,"userId","partnerType",status,"businessName","updatedAt") values (gen_random_uuid(),$1,'property_host','approved','Test Host',now())`, [host.id])
await q('delete from "RateLimit"')
const page0 = (await host.req('/partners/agreement')).text
const hashes = [...page0.matchAll(/hash\\?":\\?"([0-9a-f]{64})/g)].map((m) => m[1])
for (const [i, key] of ['master', 'schedule_property'].entries()) await host.req('/api/partner-agreements', { method: 'POST', body: { key, hash: hashes[i], signedName: 'Hana Host', agree: true } })
const slug = `trust-flat-${stamp}`
await q(`insert into "Listing" (id,title,slug,category,description,price,"priceDisplay",location,country,images,specs,features,mode,subcategory,"ownerId",published,"updatedAt") values (gen_random_uuid(),'Trust Test Flat',$1,'real_estate','A flat for the trust test.',450000,'₦450,000 / night','Ikoyi, Lagos','Nigeria','{}','{}','{}','booking','luxury_shortlets',$2,true,now())`, [slug, host.id])
const listingId = (await q(`select id from "Listing" where slug=$1`, [slug]))[0].id
await q(`insert into "BookingSettings" ("listingId",enabled,unit,rate,"requireGuestId","updatedAt") values ($1,true,'night',450000,true,now())`, [listingId])
const ref = `ALO-T${String(stamp).slice(-5)}`
const from = new Date(Date.now() + 20 * 86400_000).toISOString().slice(0, 10), to = new Date(Date.now() + 22 * 86400_000).toISOString().slice(0, 10)
await q(`insert into "Booking" (id,reference,"listingId","userId","guestName","guestEmail","startDate","endDate",unit,units,rate,base,"cleaningFee",total,"cautionDeposit","amountDue","cancellationPolicy",status,"paidAt","updatedAt") values (gen_random_uuid(),$1,$2,$3,'Gina Guest',$4,$5,$6,'night',2,450000,900000,0,900000,0,900000,'flexible','confirmed',now(),now())`, [ref, listingId, guest.id, `gina.guest${stamp}@test.local`, from, to])

console.log('2. The guest adds their ID')
const form = new FormData()
form.set('file', new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 0])], 'made-up-id.png', { type: 'image/png' }))
const up = await fetch(`${BASE}/api/bookings/${ref}/guest-id`, { method: 'POST', body: form, headers: { origin: BASE, cookie: [...guest.jar].map(([k, v]) => `${k}=${v}`).join('; ') } })
check('upload accepted', up.status === 200, String(up.status))

console.log('3. Who can open it')
const open = async (b) => (await b.req(`/api/bookings/${ref}/guest-id`)).status
check('the guest can', (await open(guest)) === 200)
check('an admin can', (await open(admin)) === 200)
check('a team member with the bookings area can', (await open(desk)) === 200)
check('the host cannot', (await open(host)) === 404, String(await open(host)))
check('a team member without the bookings area cannot', (await open(other)) === 404)
check('another customer cannot', (await open(stranger)) === 404)
check('a signed-out visitor cannot', [401, 404].includes(await open(anon)))
const views = await q(`select "actorId" from "AuditLog" where action='booking.guest_id.view' and "actorId" = any($1)`, [[admin.id, desk.id, host.id]])
check('staff views are logged', views.some((v) => v.actorId === admin.id) && views.some((v) => v.actorId === desk.id), JSON.stringify(views))

console.log('4. What each side is told')
const hostPage = (await host.req('/admin/bookings')).text
check('the host sees that the ID arrived', hostPage.includes(ref) && /Guest ID received/.test(hostPage))
check('the host is given no link to it', !hostPage.includes(`/api/bookings/${ref}/guest-id`))
check('staff still get the link', (await admin.req('/admin/bookings')).text.includes(`/api/bookings/${ref}/guest-id`))
const guestPage = (await guest.req(`/bookings/${ref}`)).text
check('the guest is told only they and ALLIO can see it', /only you and our bookings team/i.test(guestPage) && !/your host and our bookings team/i.test(guestPage))

console.log(`${pass} passed, ${fail} failed`)
await db.end()
process.exit(fail ? 1 : 0)
