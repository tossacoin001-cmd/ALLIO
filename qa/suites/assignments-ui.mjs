// Trust phase 2 (T-033) as a person sees it, in headless Chrome at phone and
// desktop widths: the partner names who is coming, the customer sees their
// checks and answers a change, and who receives the service. Needs qa/db.sh +
// qa/serve.sh. Written before the screens; made-up people and documents only.
import { spawn } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import pg from 'pg'

const BASE = 'http://localhost:3300'
const OUT = process.env.OUT ?? 'qa/out'
mkdirSync(OUT, { recursive: true })
const db = new pg.Client({ connectionString: process.env.TEST_DB_URL ?? 'postgres://postgres:postgres@localhost:55432/template1?sslmode=disable' })
await db.connect()
const q = (s, p) => db.query(s, p).then((r) => r.rows)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let pass = 0, fail = 0
const check = (n, ok, x = '') => (ok ? (pass++, console.log(`  PASS ${n}`)) : (fail++, console.log(`  FAIL ${n} ${typeof x === 'string' ? x : JSON.stringify(x).slice(0, 300)}`)))

// --- people and data, made through the real API --------------------------------
class Browser {
  constructor() { this.jar = new Map() }
  async req(path, { method = 'GET', body, form } = {}) {
    const headers = { origin: BASE, cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ') }
    if (body) headers['content-type'] = 'application/json'
    const res = await fetch(BASE + path, { method, redirect: 'manual', headers, body: form ?? (body ? JSON.stringify(body) : undefined) })
    for (const c of res.headers.getSetCookie()) { const [p] = c.split(';'); const i = p.indexOf('='); this.jar.set(p.slice(0, i), p.slice(i + 1)) }
    const text = await res.text(); let json = null; try { json = JSON.parse(text) } catch {}
    return { status: res.status, json, text }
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
  const en = await b.req('/api/auth/two-factor/enable', { method: 'POST', body: { password: pw } })
  await b.req('/api/auth/two-factor/verify-totp', { method: 'POST', body: { code: totp(new URL(en.json.totpURI).searchParams.get('secret')) } })
  b.id = (await q(`select id from "User" where email=$1`, [email]))[0].id
  return b
}
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 0])
const upload = (b, id, kind) => { const f = new FormData(); f.set('kind', kind); f.set('file', new File([PNG], `made-up-${kind}.png`, { type: 'image/png' })); return b.req(`/api/partner/professionals/${id}/documents`, { method: 'POST', form: f }) }


const HOUR = 3_600_000
let seq = 0
const partner = await person('Pat Asg', `pat.asg${stamp}@test.local`, 'partner')
const reviewer = await person('Rita Asg', `rita.asg${stamp}@test.local`, 'team', ['applications'])
const desk = await person('Bola Desk', `bola.asgui${stamp}@test.local`, 'team', ['bookings'])
const customer = await person('Cora Asg', `cora.asg${stamp}@test.local`, 'customer')
await q(`insert into "PartnerApplication" (id,"userId","partnerType",status,"businessName","legalForm","updatedAt") values (gen_random_uuid(),$1,'service_professional','approved','Asg Barbers','individual',now())`, [partner.id])
await q(`insert into "PartnerProfile" (id,"userId","brandName","updatedAt") values (gen_random_uuid(),$1,'Asg Barbers',now())`, [partner.id])
const listingId = (await q(`insert into "Listing" (id,title,slug,category,description,price,"priceDisplay",location,country,images,specs,features,mode,subcategory,"ownerId",published,"updatedAt") values (gen_random_uuid(),'Asg Barber Visits',$1,'private_services','Made-up service.',45000,'₦45,000','Ikoyi, Lagos','Nigeria',ARRAY['https://example.com/a.jpg'],'{}',ARRAY[]::text[],'booking','barber',$2,true,now()) returning id`, [`asg-ui-${stamp}`, partner.id]))[0].id
const makePro = async (name, verify = true) => {
  const id = (await partner.req('/api/partner/professionals', { method: 'POST', body: { name, services: ['barber'] } })).json.id
  await upload(partner, id, 'government_id'); await upload(partner, id, 'photo')
  await partner.req(`/api/partner/professionals/${id}/submit`, { method: 'POST' })
  if (verify) await reviewer.req(`/api/admin/professionals/${id}/review`, { method: 'POST', body: { action: 'verify' } })
  return id
}
const AMAKA = await makePro('Amaka Okoro'), BOLA = await makePro('Bola Adeyemi'), TUNDE = await makePro('Tunde Fashola'), WAITING = await makePro('Wale Waiting', false)
const booking = async () => {
  const start = new Date(Date.now() + (72 + 6 * seq) * HOUR), end = new Date(start.getTime() + 2 * HOUR), ref = `UI${stamp}${seq++}`.slice(0, 20)
  const r = await q(`insert into "Booking" (id,reference,"listingId","userId","guestName","guestEmail","startDate","endDate",unit,units,rate,base,"cleaningFee",total,"cautionDeposit","amountDue","cancellationPolicy",status,"paidAt","packageName",address,"updatedAt") values (gen_random_uuid(),$1,$2,$3,'Cora Asg',$4,$5,$6,'session',1,45000,45000,0,45000,0,45000,'flexible','confirmed',now(),'Classic cut','12 Made-up Close, Ikoyi',now()) returning id`, [ref, listingId, customer.id, `cora.asg${stamp}@test.local`, start, end])
  return { id: r[0].id, ref }
}
const rows = (bid) => q(`select a.status, p.name from "BookingAssignment" a join "Professional" p on p.id=a."professionalId" where a."bookingId"=$1 order by a."createdAt"`, [bid])
// --- the browser ----------------------------------------------------------------
const chrome = spawn(process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--remote-debugging-port=9384', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'as-'))}`, '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' })
let t; for (let i = 0; i < 60; i++) { try { t = await (await fetch('http://127.0.0.1:9384/json')).json(); break } catch { await sleep(500) } }
const ws = new WebSocket(t.find((x) => x.type === 'page').webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r))
let id = 0; const pend = new Map()
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id) } }
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })) })
const ev = async (x) => (await send('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true })).result?.result?.value
const shot = async (n) => writeFileSync(join(OUT, n), Buffer.from((await send('Page.captureScreenshot', { format: 'jpeg', quality: 60 })).result.data, 'base64'))
await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable')
const size = (width, height = 900) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 })
async function load(path) { await send('Page.navigate', { url: BASE + path }); for (let i = 0; i < 200; i++) { await sleep(250); if ((await ev('document.readyState')) === 'complete') break } await sleep(1800) }
async function signInAs(b) {
  await send('Network.clearBrowserCookies')
  for (const [name, value] of b.jar) await send('Network.setCookie', { name, value, url: BASE })
}
const fits = () => ev(`document.documentElement.scrollWidth <= window.innerWidth + 1`)
const waitFor = async (expr, ms = 8000) => { for (let i = 0; i < ms / 250; i++) { if (await ev(expr)) return true; await sleep(250) } return false }
const clickText = (text) => ev(`(() => { const b = [...document.querySelectorAll('button')].find((e) => e.textContent.trim().startsWith(${JSON.stringify(text)}) && !e.disabled); b?.click(); return !!b })()`)

const setVal = (sel, v) => ev(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); return true })()`)
const optionFor = (sel, name) => ev(`(() => { const o = [...document.querySelectorAll(${JSON.stringify(sel)} + ' option')].find((x) => x.textContent.trim() === ${JSON.stringify(name)}); return o ? o.value : null })()`)
const clickIn = (scope, text) => ev(`(() => { const root = document.querySelector(${JSON.stringify(scope)}); const b = root && [...root.querySelectorAll('button')].find((e) => e.textContent.trim().startsWith(${JSON.stringify(text)}) && !e.disabled); b?.click(); return !!b })()`)
const minHeightOk = (scope) => ev(`[...document.querySelectorAll(${JSON.stringify(scope)} + ' button, ' + ${JSON.stringify(scope)} + ' select, ' + ${JSON.stringify(scope)} + ' input')].filter((b) => b.getBoundingClientRect().height > 0 && b.getBoundingClientRect().height < 44).length`)
const noFear = `!/\\bsafe\\b|vetted|background[- ]check|guarantee(d)? safe/i.test(document.body.innerText.replace(/not a guarantee/gi, ''))`

for (const [label, w] of [['phone', 390], ['desktop', 1280]]) {
  await size(w)
  console.log(`${label} (${w}px)`)
  const bk = await booking()
  const scope = `[data-name-professional="${bk.id}"]`

  console.log(' The partner names who is coming')
  await signInAs(partner)
  await load('/admin/bookings')
  check(`${label}: the booking offers "Who is coming" with nobody named`, await waitFor(`!!document.querySelector('${scope}') && document.querySelector('${scope}').innerText.includes('Nobody named yet')`), await ev(`document.body.innerText.slice(0, 300)`))
  check(`${label}: only verified people can be picked`, (await optionFor(`${scope} select`, 'Amaka Okoro')) && (await optionFor(`${scope} select`, 'Bola Adeyemi')) && !(await optionFor(`${scope} select`, 'Wale Waiting')))
  check(`${label}: Name is off until someone is chosen`, await ev(`document.querySelector('${scope} [data-name-button]').disabled`))
  check(`${label}: controls are at least 44px tall`, (await minHeightOk(scope)) === 0, await minHeightOk(scope))
  check(`${label}: nothing runs off the side of the screen`, await fits())
  await setVal(`${scope} select`, await optionFor(`${scope} select`, 'Amaka Okoro'))
  check(`${label}: Name turns on once someone is chosen`, await waitFor(`!document.querySelector('${scope} [data-name-button]').disabled`))
  await clickIn(scope, 'Name')
  check(`${label}: the first naming shows straight away`, await waitFor(`document.querySelector('${scope} [data-current]')?.innerText.includes('Amaka Okoro')`))
  check(`${label}: it is saved as confirmed`, (await rows(bk.id)).some((r) => r.name === 'Amaka Okoro' && r.status === 'confirmed'))
  await shot(`assignments-partner-${label}.jpg`)
  await setVal(`${scope} select`, await optionFor(`${scope} select`, 'Bola Adeyemi'))
  await clickIn(scope, 'Propose')
  check(`${label}: a change says it is waiting for the customer`, await waitFor(`document.querySelector('${scope} [data-pending]')?.innerText.includes('Waiting for the customer to approve Bola Adeyemi')`))
  check(`${label}: the partner can still see Amaka as current`, await ev(`document.querySelector('${scope} [data-current]').innerText.includes('Amaka Okoro')`))

  console.log(' The customer sees and answers')
  await signInAs(customer)
  await load(`/bookings/${bk.ref}`)
  check(`${label}: "Who is coming" shows Amaka with the checks recorded`, await waitFor(`!!document.querySelector('[data-person="Amaka Okoro"]') && document.querySelector('[data-person="Amaka Okoro"]').innerText.includes('Identity document reviewed')`), await ev(`document.body.innerText.slice(0, 400)`))
  check(`${label}: it says the checks are not a guarantee`, await ev(`/not a guarantee/i.test(document.querySelector('[data-who-is-coming]').innerText)`))
  check(`${label}: it never says safe, vetted or background-checked`, await ev(noFear))
  check(`${label}: no phone number or document file name is shown`, await ev(`!/made-up-|\\+234|0803/.test(document.querySelector('[data-who-is-coming] [data-person]').innerText)`))
  check(`${label}: the proposed change is shown with Approve and Keep`, await ev(`!!document.querySelector('[data-pending] [data-person="Bola Adeyemi"]') && !!document.querySelector('[data-approve]') && !!document.querySelector('[data-decline]')`))
  check(`${label}: controls are at least 44px tall`, (await minHeightOk('[data-who-is-coming]')) === 0, await minHeightOk('[data-who-is-coming]'))
  check(`${label}: nothing runs off the side of the screen`, await fits())
  await shot(`assignments-customer-${label}.jpg`)
  await clickIn('[data-who-is-coming]', 'Keep')
  check(`${label}: keeping Amaka clears the proposal`, await waitFor(`!document.querySelector('[data-pending]')`))
  check(`${label}: the proposal is cancelled in the records`, (await rows(bk.id)).some((r) => r.name === 'Bola Adeyemi' && r.status === 'cancelled'))
  // The partner proposes again, the customer approves.
  await partner.req(`/api/partner/bookings/${bk.id}/assignment`, { method: 'POST', body: { professionalId: BOLA } })
  await load(`/bookings/${bk.ref}`)
  await waitFor(`!!document.querySelector('[data-approve]')`)
  await clickIn('[data-who-is-coming]', 'Approve')
  check(`${label}: approving makes Bola the named person`, await waitFor(`!document.querySelector('[data-pending]') && document.querySelector('[data-who-is-coming] > [data-person="Bola Adeyemi"]') !== null`), await ev(`document.querySelector('[data-who-is-coming]').innerText.slice(0, 300)`))
  check(`${label}: and Amaka is recorded as replaced`, (await rows(bk.id)).some((r) => r.name === 'Amaka Okoro' && r.status === 'replaced') && (await rows(bk.id)).some((r) => r.name === 'Bola Adeyemi' && r.status === 'confirmed'))

  console.log(' Who receives the service, and who meets the professional')
  check(`${label}: the form is there`, await ev(`!!document.querySelector('[data-people-form]')`))
  await setVal('[name=onsiteName]', 'Tayo (security desk)')
  await clickIn('[data-people-form]', 'Save')
  check(`${label}: an on-site name without a phone is refused on screen`, await waitFor(`/phone number/i.test(document.body.innerText)`))
  await setVal('[name=recipientName]', 'Mrs Ada Obi'); await setVal('[name=recipientPhone]', '0803 123 4567'); await setVal('[name=onsitePhone]', '+234 803 765 4321')
  await clickIn('[data-people-form]', 'Save')
  check(`${label}: it saves`, await waitFor(`!!document.querySelector('[data-people-saved]')`))
  const saved = (await q(`select "recipientName","recipientPhone","onsiteName","onsitePhone","guestName" from "Booking" where id=$1`, [bk.id]))[0]
  check(`${label}: stored apart from the booker`, saved.recipientName === 'Mrs Ada Obi' && saved.recipientPhone === '+2348031234567' && saved.onsiteName === 'Tayo (security desk)' && saved.guestName === 'Cora Asg', JSON.stringify(saved))
  await load(`/bookings/${bk.ref}`)
  check(`${label}: it is still there after a reload`, await waitFor(`document.querySelector('[name=onsiteName]')?.value === 'Tayo (security desk)'`))
  await shot(`assignments-people-${label}.jpg`)

  console.log(' The partner and ALLIO staff')
  await signInAs(partner)
  await load('/admin/bookings')
  check(`${label}: once paid, the partner sees the on-site contact`, await waitFor(`document.querySelector('${scope} [data-people]')?.innerText.includes('Tayo (security desk)')`))
  await signInAs(desk)
  await load('/admin/bookings')
  check(`${label}: the bookings team sees who is coming`, await waitFor(`document.body.innerText.includes('Who is coming: Bola Adeyemi')`))
  check(`${label}: and cannot name anyone for the partner`, await ev(`!document.querySelector('[data-name-button]')`))
}

console.log('When a named person is suspended (desktop)')
await size(1280)
const sb = await booking()
await partner.req(`/api/partner/bookings/${sb.id}/assignment`, { method: 'POST', body: { professionalId: TUNDE } })
await reviewer.req(`/api/admin/professionals/${TUNDE}/review`, { method: 'POST', body: { action: 'suspend', reason: 'Made-up reason for the test' } })
await signInAs(customer)
await load(`/bookings/${sb.ref}`)
check('the customer is told a replacement is needed', await waitFor(`!!document.querySelector('[data-replacement-needed]')`))
check('and no checks are shown for the suspended person', await ev(`!/Identity document reviewed/.test(document.querySelector('[data-who-is-coming]').innerText)`))
await shot('assignments-suspended-customer.jpg')
await signInAs(partner)
await load('/admin/bookings')
check('the partner is told too', await waitFor(`!!document.querySelector('[data-name-professional="${sb.id}"] [data-replacement-needed]')`))
check('the suspended person cannot be picked again', !(await optionFor(`[data-name-professional="${sb.id}"] select`, 'Tunde Fashola')))

ws.close(); chrome.kill(); await db.end()
console.log(`${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
