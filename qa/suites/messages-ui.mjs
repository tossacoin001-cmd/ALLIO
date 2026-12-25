// Trust phase 4 (T-038) as a person sees it, in headless Chrome at phone and
// desktop widths: the booking thread for the customer and the partner, the
// location pin, reporting, and staff opening a thread with a reason.
// Needs qa/db.sh + qa/serve.sh. Written before the screens; made-up people only.
//
// Contract: [data-messages="<reference or booking id>"] holds the thread. The partner and staff open theirs with
//   [data-open-messages]. Inside: [data-message="<id>"], [data-system-message], textarea [name=message] + "Send",
//   "Share my location", and per received message "Report" -> [name=reportReason] + "Send report".
//   Staff: [data-staff-messages="<booking id>"] with [name=reason] + "Open messages".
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
const partner = await person('Pat Msg', `pat.msg${stamp}@test.local`, 'partner')
const reviewer = await person('Rita Msg', `rita.msg${stamp}@test.local`, 'team', ['applications'])
const desk = await person('Bola Desk', `bola.msgui${stamp}@test.local`, 'team', ['bookings'])
const customer = await person('Cora Msg', `cora.msg${stamp}@test.local`, 'customer')
await q(`insert into "PartnerApplication" (id,"userId","partnerType",status,"businessName","legalForm","updatedAt") values (gen_random_uuid(),$1,'service_professional','approved','Msg Barbers','individual',now())`, [partner.id])
await q(`insert into "PartnerProfile" (id,"userId","brandName","updatedAt") values (gen_random_uuid(),$1,'Msg Barbers',now())`, [partner.id])
const listingId = (await q(`insert into "Listing" (id,title,slug,category,description,price,"priceDisplay",location,country,images,specs,features,mode,subcategory,"ownerId",published,"updatedAt") values (gen_random_uuid(),'Msg Barber Visits',$1,'private_services','Made-up service.',45000,'₦45,000','Ikoyi, Lagos','Nigeria',ARRAY['https://example.com/a.jpg'],'{}',ARRAY[]::text[],'booking','barber',$2,true,now()) returning id`, [`msg-ui-${stamp}`, partner.id]))[0].id
const makePro = async (name, verify = true) => {
  const id = (await partner.req('/api/partner/professionals', { method: 'POST', body: { name, services: ['barber'] } })).json.id
  await upload(partner, id, 'government_id'); await upload(partner, id, 'photo')
  await partner.req(`/api/partner/professionals/${id}/submit`, { method: 'POST' })
  if (verify) await reviewer.req(`/api/admin/professionals/${id}/review`, { method: 'POST', body: { action: 'verify' } })
  return id
}
const AMAKA = await makePro('Amaka Okoro')
const booking = async () => {
  const start = new Date(Date.now() + (72 + 6 * seq) * HOUR), end = new Date(start.getTime() + 2 * HOUR), ref = `UI${stamp}${seq++}`.slice(0, 20)
  const r = await q(`insert into "Booking" (id,reference,"listingId","userId","guestName","guestEmail","startDate","endDate",unit,units,rate,base,"cleaningFee",total,"cautionDeposit","amountDue","cancellationPolicy",status,"paidAt","packageName",address,"updatedAt") values (gen_random_uuid(),$1,$2,$3,'Cora Msg',$4,$5::timestamptz,$6::timestamptz,'session',1,45000,45000,0,45000,0,45000,'flexible','confirmed',now(),'Classic cut','12 Made-up Close, Ikoyi',now()) returning id`, [ref, listingId, customer.id, `cora.msg${stamp}@test.local`, start.toISOString(), end.toISOString()])
  return { id: r[0].id, ref }
}
const rows = (bid) => q(`select a.status, p.name from "BookingAssignment" a join "Professional" p on p.id=a."professionalId" where a."bookingId"=$1 order by a."createdAt"`, [bid])
// --- the browser ----------------------------------------------------------------
const chrome = spawn(process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--remote-debugging-port=9388', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'ms-'))}`, '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' })
let t; for (let i = 0; i < 60; i++) { try { t = await (await fetch('http://127.0.0.1:9388/json')).json(); break } catch { await sleep(500) } }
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

const soonBooking = async (mins = 30) => {
  const start = new Date(Date.now() + mins * 60_000), end = new Date(start.getTime() + 2 * HOUR), ref = `AR${stamp}${seq++}`.slice(0, 20)
  const r = await q(`insert into "Booking" (id,reference,"listingId","userId","guestName","guestEmail","startDate","endDate",unit,units,rate,base,"cleaningFee",total,"cautionDeposit","amountDue","cancellationPolicy",status,"paidAt","packageName",address,"updatedAt") values (gen_random_uuid(),$1,$2,$3,'Cora Msg',$4,$5::timestamptz,$6::timestamptz,'session',1,45000,45000,0,45000,0,45000,'flexible','confirmed',now(),'Classic cut','12 Made-up Close, Ikoyi',now()) returning id`, [ref, listingId, customer.id, `cora.msg${stamp}@test.local`, start.toISOString(), end.toISOString()])
  return { id: r[0].id, ref }
}
const codeVia = async (ref) => (await customer.req(`/api/bookings/${ref}/arrival`)).json?.code
const passRow = async (bid) => (await q(`select status, attempts from "ArrivalPass" where "bookingId"=$1 order by "createdAt" desc limit 1`, [bid]))[0]
const small = (scope) => ev(`[...document.querySelectorAll(${JSON.stringify(scope)} + ' button, ' + ${JSON.stringify(scope)} + ' input')].filter((b) => b.getBoundingClientRect().height > 0 && b.getBoundingClientRect().height < 44).length`)
const inOrder = (a, b) => ev(`(() => { const x = document.querySelector(${JSON.stringify(a)}), y = document.querySelector(${JSON.stringify(b)}); return !!x && !!y && !!(x.compareDocumentPosition(y) & Node.DOCUMENT_POSITION_FOLLOWING) })()`)

const setArea = (sel, v) => ev(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input', { bubbles: true })); return true })()`)
const inText = (scope) => ev(`document.querySelector(${JSON.stringify(scope)})?.innerText ?? ''`)
const tooSmall = (scope) => ev(`[...document.querySelectorAll(${JSON.stringify(scope)} + ' button, ' + ${JSON.stringify(scope)} + ' textarea, ' + ${JSON.stringify(scope)} + ' a')].filter((b) => b.getBoundingClientRect().height > 0 && b.getBoundingClientRect().height < 44).map((b) => b.textContent).join('|')`)

for (const [label, w] of [['phone', 390], ['desktop', 1280]]) {
  await size(w)
  console.log(`${label} (${w}px)`)
  const bk = await soonBooking(label === 'phone' ? 30 : 200)
  await partner.req(`/api/partner/bookings/${bk.id}/assignment`, { method: 'POST', body: { professionalId: AMAKA } })

  console.log(' The customer')
  await signInAs(customer)
  await load(`/bookings/${bk.ref}`)
  const C = `[data-messages="${bk.ref}"]`
  check(`${label}: the thread is on the booking`, await waitFor(`!!document.querySelector('${C} [name=message]')`), await ev('document.body.innerText.slice(0, 300)'))
  check(`${label}: it says who is coming as a system line`, await waitFor(`/Amaka Okoro/.test(document.querySelector('${C} [data-system-message]')?.innerText ?? '')`))
  check(`${label}: it says to keep payments on ALLIO and what staff can see`, /payments? on ALLIO/i.test(await inText(C)) && /reason/i.test(await inText(C)))
  check(`${label}: Send is off until there is something to send`, await ev(`[...document.querySelectorAll('${C} button')].find((b) => b.textContent.trim() === 'Send')?.disabled === true`))
  await setArea(`${C} [name=message]`, 'Please use the side gate')
  await clickIn(C, 'Send')
  check(`${label}: the message appears and the box empties`, await waitFor(`/side gate/.test(document.querySelector('${C} [data-message]')?.innerText ?? '') && document.querySelector('${C} [name=message]').value === ''`), await inText(C))
  check(`${label}: controls are at least 44px tall`, (await tooSmall(C)) === '', await tooSmall(C))
  check(`${label}: nothing runs off the side`, await fits())

  // A dropped send must keep what was typed.
  await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 })
  await setArea(`${C} [name=message]`, 'Typed on a bad line')
  await clickIn(C, 'Send')
  check(`${label}: a dropped send says so and keeps the words`, await waitFor(`!!document.querySelector('${C} [data-send-error]') && document.querySelector('${C} [name=message]').value === 'Typed on a bad line'`, 20000), await inText(C))
  await send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })
  await clickIn(C, 'Send')
  check(`${label}: sending again works, once`, await waitFor(`[...document.querySelectorAll('${C} [data-message]')].filter((m) => /bad line/.test(m.innerText)).length === 1`))

  await send('Browser.grantPermissions', { permissions: ['geolocation'], origin: BASE })
  await send('Emulation.setGeolocationOverride', { latitude: 6.44781, longitude: 3.47235, accuracy: 10 })
  await clickIn(C, 'Share my location')
  check(`${label}: it asks before sharing where they are`, await waitFor(`[...document.querySelectorAll('${C} button')].some((b) => /^Share once/.test(b.textContent.trim()))`), await inText(C))
  check(`${label}: nothing is shared until they agree`, (await q(`select count(*)::int n from "BookingMessage" where "bookingId"=$1 and kind='location'`, [bk.id]))[0].n === 0)
  await clickIn(C, 'Share once')
  check(`${label}: the pin appears with a map link`, await waitFor(`[...document.querySelectorAll('${C} a')].some((a) => a.href.startsWith('https://www.google.com/maps/') && /noopener/.test(a.rel) && a.target === '_blank')`, 12000), await inText(C))
  await ev(`document.querySelector('${C}').scrollIntoView({ behavior: 'instant', block: 'center' })`); await sleep(400); await shot(`messages-customer-${label}.jpg`)

  console.log(' The partner')
  await signInAs(partner)
  await load('/admin/bookings')
  const P = `[data-messages="${bk.id}"]`
  check(`${label}: the booking shows unread messages`, await waitFor(`/messages/i.test(document.querySelector('[data-open-messages="${bk.id}"]')?.innerText ?? '') && /3 new/i.test(document.querySelector('[data-open-messages="${bk.id}"]').innerText)`), await ev(`document.querySelector('[data-open-messages="${bk.id}"]')?.innerText`))
  await ev(`document.querySelector('[data-open-messages="${bk.id}"]').click()`)
  check(`${label}: opening it shows the thread`, await waitFor(`/side gate/.test(document.querySelector('${P}')?.innerText ?? '')`), await inText(P))
  await setArea(`${P} [name=message]`, 'Thank you, two minutes away')
  await clickIn(P, 'Send')
  check(`${label}: the partner can answer`, await waitFor(`/two minutes/.test(document.querySelector('${P}').innerText) && document.querySelector('${P} [name=message]').value === ''`))
  check(`${label}: controls are at least 44px tall`, (await tooSmall(P)) === '', await tooSmall(P))
  check(`${label}: nothing runs off the side`, await fits())
  await ev(`document.querySelector('${P}').scrollIntoView({ behavior: 'instant', block: 'center' })`); await sleep(400); await shot(`messages-partner-${label}.jpg`)

  console.log(' Reporting')
  await signInAs(customer)
  await load(`/bookings/${bk.ref}`)
  await waitFor(`/two minutes/.test(document.querySelector('${C}')?.innerText ?? '')`)
  await clickIn(C, 'Report')
  check(`${label}: a received message can be reported, with a reason`, await waitFor(`!!document.querySelector('${C} [name=reportReason]')`), await inText(C))
  await setArea(`${C} [name=reportReason]`, 'Made-up reason for the test')
  await clickIn(C, 'Send report')
  check(`${label}: it says ALLIO has it`, await waitFor(`/Reported to ALLIO/i.test(document.querySelector('${C}').innerText)`), await inText(C))

  console.log(' ALLIO staff')
  await signInAs(desk)
  await load('/admin/bookings')
  const S = `[data-staff-messages="${bk.id}"]`
  check(`${label}: the page does not show the words`, await waitFor(`!!document.querySelector('${S}')`) && !(await ev(`/side gate|two minutes/.test(document.documentElement.outerHTML)`)))
  await clickIn(S, 'Messages')
  await waitFor(`!!document.querySelector('${S} [name=reason]')`)
  check(`${label}: it asks why first`, await ev(`[...document.querySelectorAll('${S} button')].find((b) => /Open messages/.test(b.textContent))?.disabled === true`), await inText(S))
  await setVal(`${S} [name=reason]`, 'Following up a reported message')
  await clickIn(S, 'Open messages')
  check(`${label}: with a reason the thread opens`, await waitFor(`/side gate/.test(document.querySelector('${S}').innerText)`), await inText(S))
  check(`${label}: staff cannot write in it`, await ev(`!document.querySelector('${S} [name=message]')`))
  check(`${label}: nothing runs off the side`, await fits())
  await ev(`document.querySelector('${S}').scrollIntoView({ behavior: 'instant', block: 'center' })`); await sleep(400); await shot(`messages-staff-${label}.jpg`)
}
ws.close(); chrome.kill(); await db.end()
console.log(`${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
