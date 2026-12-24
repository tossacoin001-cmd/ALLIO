// Trust phase 3 (T-035) as a person sees it, in headless Chrome at phone and
// desktop widths: the customer's Arrival Pass, the partner's arrival buttons
// and code entry, and ALLIO's arrivals page. Needs qa/db.sh + qa/serve.sh.
// Written before the screens; made-up people and documents only.
//
// Contract for the screens:
//   customer /bookings/:ref   [data-arrival] with, in this order: [data-arrival-person] (name, role, checks),
//                             a "Show my code" button [data-show-code] that reveals [data-arrival-code],
//                             and a "This is not my assigned person" button [data-not-my-person]
//   partner  /admin/bookings  [data-arrival-controls="<bookingId>"]: "I’m on my way", "I’ve arrived",
//                             input [name=arrivalCode] + "Start session", "Check out"; [data-arrival-status]; [data-arrival-error]
//   staff    /admin/arrivals  rows [data-arrival-row="<reference>"], each with a state label and, for a locked pass,
//                             a reason box [name=reason] with "Issue a new code" and "Confirm start by phone"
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
const AMAKA = await makePro('Amaka Okoro'), BOLA = await makePro('Bola Adeyemi'), TUNDE = await makePro('Tunde Fashola'), ERIN = await makePro('Erin Eze'), FOLA = await makePro('Fola Bankole'), WAITING = await makePro('Wale Waiting', false)
const booking = async () => {
  const start = new Date(Date.now() + (72 + 6 * seq) * HOUR), end = new Date(start.getTime() + 2 * HOUR), ref = `UI${stamp}${seq++}`.slice(0, 20)
  const r = await q(`insert into "Booking" (id,reference,"listingId","userId","guestName","guestEmail","startDate","endDate",unit,units,rate,base,"cleaningFee",total,"cautionDeposit","amountDue","cancellationPolicy",status,"paidAt","packageName",address,"updatedAt") values (gen_random_uuid(),$1,$2,$3,'Cora Asg',$4,$5::timestamptz,$6::timestamptz,'session',1,45000,45000,0,45000,0,45000,'flexible','confirmed',now(),'Classic cut','12 Made-up Close, Ikoyi',now()) returning id`, [ref, listingId, customer.id, `cora.asg${stamp}@test.local`, start.toISOString(), end.toISOString()])
  return { id: r[0].id, ref }
}
const rows = (bid) => q(`select a.status, p.name from "BookingAssignment" a join "Professional" p on p.id=a."professionalId" where a."bookingId"=$1 order by a."createdAt"`, [bid])
// --- the browser ----------------------------------------------------------------
const chrome = spawn(process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--remote-debugging-port=9386', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'ar-'))}`, '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' })
let t; for (let i = 0; i < 60; i++) { try { t = await (await fetch('http://127.0.0.1:9386/json')).json(); break } catch { await sleep(500) } }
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
  const r = await q(`insert into "Booking" (id,reference,"listingId","userId","guestName","guestEmail","startDate","endDate",unit,units,rate,base,"cleaningFee",total,"cautionDeposit","amountDue","cancellationPolicy",status,"paidAt","packageName",address,"updatedAt") values (gen_random_uuid(),$1,$2,$3,'Cora Asg',$4,$5::timestamptz,$6::timestamptz,'session',1,45000,45000,0,45000,0,45000,'flexible','confirmed',now(),'Classic cut','12 Made-up Close, Ikoyi',now()) returning id`, [ref, listingId, customer.id, `cora.asg${stamp}@test.local`, start.toISOString(), end.toISOString()])
  return { id: r[0].id, ref }
}
const codeVia = async (ref) => (await customer.req(`/api/bookings/${ref}/arrival`)).json?.code
const passRow = async (bid) => (await q(`select status, attempts from "ArrivalPass" where "bookingId"=$1 order by "createdAt" desc limit 1`, [bid]))[0]
const small = (scope) => ev(`[...document.querySelectorAll(${JSON.stringify(scope)} + ' button, ' + ${JSON.stringify(scope)} + ' input')].filter((b) => b.getBoundingClientRect().height > 0 && b.getBoundingClientRect().height < 44).length`)
const inOrder = (a, b) => ev(`(() => { const x = document.querySelector(${JSON.stringify(a)}), y = document.querySelector(${JSON.stringify(b)}); return !!x && !!y && !!(x.compareDocumentPosition(y) & Node.DOCUMENT_POSITION_FOLLOWING) })()`)

for (const [label, w] of [['phone', 390], ['desktop', 1280]]) {
  await size(w)
  console.log(`${label} (${w}px)`)
  // Different people for the two sizes, so the two passes never clash.
  const pro1 = label === 'phone' ? AMAKA : BOLA
  const proName = label === 'phone' ? 'Amaka Okoro' : 'Bola Adeyemi'
  const bk = await soonBooking(30)
  await partner.req(`/api/partner/bookings/${bk.id}/assignment`, { method: 'POST', body: { professionalId: pro1 } })

  console.log(' The customer’s pass')
  await signInAs(customer)
  await load(`/bookings/${bk.ref}`)
  check(`${label}: the arrival pass section is there`, await waitFor(`!!document.querySelector('[data-arrival]')`), await ev(`document.body.innerText.slice(0, 300)`))
  check(`${label}: it shows who is coming first, with their checks`, await ev(`document.querySelector('[data-arrival-person]')?.innerText.includes(${JSON.stringify(proName)}) && /Identity document reviewed/.test(document.querySelector('[data-arrival-person]').innerText)`))
  check(`${label}: the person comes before the code`, await inOrder('[data-arrival-person]', '[data-show-code]'))
  check(`${label}: the code is hidden until asked for`, await ev(`!document.querySelector('[data-arrival-code]') && !/\\b\\d{6}\\b/.test(document.querySelector('[data-arrival]').innerText)`))
  check(`${label}: it tells them to check the person first`, await ev(`/only when you have checked/i.test(document.querySelector('[data-arrival]').innerText)`))
  check(`${label}: "This is not my assigned person" is offered`, await ev(`!!document.querySelector('[data-not-my-person]') && /This is not my assigned person/i.test(document.querySelector('[data-not-my-person]').innerText)`))
  check(`${label}: controls are at least 44px tall`, (await small('[data-arrival]')) === 0, await small('[data-arrival]'))
  check(`${label}: nothing runs off the side of the screen`, await fits())
  await clickIn('[data-arrival]', 'Show my code')
  const code = await codeVia(bk.ref)
  check(`${label}: showing the code reveals six digits`, await waitFor(`/^\\d{6}$/.test((document.querySelector('[data-arrival-code]')?.innerText ?? '').replace(/\\s/g, ''))`) && (await ev(`document.querySelector('[data-arrival-code]').innerText.replace(/\\s/g, '')`)) === code, code)
  await shot(`arrival-customer-${label}.jpg`)
  await clickIn('[data-arrival]', 'Hide')
  check(`${label}: it can be hidden again`, await waitFor(`!document.querySelector('[data-arrival-code]')`))
  const far = await soonBooking(60 * 30)
  await partner.req(`/api/partner/bookings/${far.id}/assignment`, { method: 'POST', body: { professionalId: label === 'phone' ? TUNDE : FOLA } })
  await load(`/bookings/${far.ref}`)
  check(`${label}: before the window it says when the code appears, with no digits`, await waitFor(`!!document.querySelector('[data-arrival]') && /1 hour before/i.test(document.querySelector('[data-arrival]').innerText) && !/\\b\\d{6}\\b/.test(document.querySelector('[data-arrival]').innerText)`), await ev(`document.querySelector('[data-arrival]')?.innerText`))

  console.log(' The partner’s buttons')
  await signInAs(partner)
  await load('/admin/bookings')
  const scope = `[data-arrival-controls="${bk.id}"]`
  check(`${label}: the booking has arrival controls`, await waitFor(`!!document.querySelector('${scope}')`), await ev(`document.body.innerText.slice(0, 200)`))
  check(`${label}: the page never shows the code`, await ev(`!document.body.innerText.includes(${JSON.stringify(code)})`))
  check(`${label}: controls are at least 44px tall`, (await small(scope)) === 0, await small(scope))
  check(`${label}: nothing runs off the side of the screen`, await fits())
  await clickIn(scope, 'I’m on my way')
  check(`${label}: on my way shows`, await waitFor(`/on the way/i.test(document.querySelector('${scope} [data-arrival-status]')?.innerText ?? '')`))
  await clickIn(scope, 'I’ve arrived')
  check(`${label}: arrived shows`, await waitFor(`/arrived/i.test(document.querySelector('${scope} [data-arrival-status]')?.innerText ?? '') && !!document.querySelector('${scope} [name=arrivalCode]')`))
  await setVal(`${scope} [name=arrivalCode]`, code === '000000' ? '111111' : '000000')
  await clickIn(scope, 'Start session')
  check(`${label}: a wrong code says so and how many tries are left`, await waitFor(`/not right/i.test(document.querySelector('${scope} [data-arrival-error]')?.innerText ?? '') && /4 tries left/i.test(document.querySelector('${scope} [data-arrival-error]').innerText)`), await ev(`document.querySelector('${scope}')?.innerText`))
  await shot(`arrival-partner-${label}.jpg`)
  await setVal(`${scope} [name=arrivalCode]`, code)
  await clickIn(scope, 'Start session')
  check(`${label}: the right code starts the session`, await waitFor(`/started/i.test(document.querySelector('${scope} [data-arrival-status]')?.innerText ?? '')`))
  check(`${label}: records agree`, (await rows(bk.id)).some((r) => r.status === 'started') && (await passRow(bk.id)).status === 'used')
  await clickIn(scope, 'Check out')
  check(`${label}: check-out completes it`, await waitFor(`/completed/i.test(document.querySelector('${scope} [data-arrival-status]')?.innerText ?? '')`))

  console.log(' A locked pass, and ALLIO steps in')
  const lk = await soonBooking(35)
  await partner.req(`/api/partner/bookings/${lk.id}/assignment`, { method: 'POST', body: { professionalId: label === 'phone' ? ERIN : AMAKA } })
  const lcode = await codeVia(lk.ref)
  await partner.req(`/api/partner/bookings/${lk.id}/arrival`, { method: 'POST', body: { action: 'arrived' } })
  await load('/admin/bookings')
  const lscope = `[data-arrival-controls="${lk.id}"]`
  await waitFor(`!!document.querySelector('${lscope} [name=arrivalCode]')`)
  const bad = lcode === '999999' ? '888888' : '999999'
  // Keep trying until the server has counted five (a try that never reached the server is not counted).
  for (let i = 0; i < 12; i++) { const pr = await passRow(lk.id); if (pr.status === 'locked' || pr.attempts >= 5) break; await setVal(`${lscope} [name=arrivalCode]`, bad); await sleep(200); for (let k = 0; k < 20 && !(await clickIn(lscope, 'Start session')); k++) await sleep(300); await sleep(1200) }
  check(`${label}: five wrong tries lock it and the screen says ALLIO has been alerted`, await waitFor(`/locked/i.test(document.querySelector('${lscope}')?.innerText ?? '') && /allio/i.test(document.querySelector('${lscope}').innerText)`), await ev(`document.querySelector('${lscope}')?.innerText`))
  check(`${label}: code entry is switched off`, await ev(`!document.querySelector('${lscope} [name=arrivalCode]') || document.querySelector('${lscope} [name=arrivalCode]').disabled`))
  await signInAs(desk)
  await load('/admin/arrivals')
  const row = `[data-arrival-row="${lk.ref}"]`
  check(`${label}: ALLIO's arrivals page lists it as locked`, await waitFor(`/locked/i.test(document.querySelector('${row}')?.innerText ?? '')`), await ev(`document.body.innerText.slice(0, 300)`))
  check(`${label}: nothing runs off the side of the screen`, await fits())
  check(`${label}: controls are at least 44px tall`, (await small(row)) === 0, await small(row))
  await clickIn(row, 'Issue a new code')
  check(`${label}: a new code needs a reason`, await waitFor(`/reason/i.test(document.querySelector('${row} [data-arrival-error]')?.innerText ?? '')`))
  await setVal(`${row} [name=reason]`, 'Called the customer, confirmed it is her, locked by mistake')
  await clickIn(row, 'Issue a new code')
  check(`${label}: with a reason it is issued`, (await (async () => { for (let i = 0; i < 20; i++) { const p = await passRow(lk.id); if (p?.status === 'waiting' && p.attempts === 0) return true; await sleep(300) } return false })()))
  const fresh = await codeVia(lk.ref)
  check(`${label}: the customer's code has changed`, /^\d{6}$/.test(fresh ?? '') && fresh !== lcode)
  await shot(`arrival-staff-${label}.jpg`)

  console.log(' Not my assigned person')
  const mm = await soonBooking(40)
  await partner.req(`/api/partner/bookings/${mm.id}/assignment`, { method: 'POST', body: { professionalId: label === 'phone' ? TUNDE : FOLA } })
  await signInAs(customer)
  await load(`/bookings/${mm.ref}`)
  await waitFor(`!!document.querySelector('[data-not-my-person]')`)
  await clickIn('[data-arrival]', 'This is not my assigned person')
  check(`${label}: it asks to confirm first, and nothing has happened yet`, await waitFor(`/are you sure|confirm/i.test(document.querySelector('[data-arrival]').innerText)`) && ((await passRow(mm.id))?.status ?? 'waiting') === 'waiting')
  await clickIn('[data-arrival]', 'Yes, report it')
  check(`${label}: after confirming, it says ALLIO has been alerted and the code is gone`, await waitFor(`/allio has been alerted/i.test(document.querySelector('[data-arrival]').innerText) && !document.querySelector('[data-arrival-code]')`), await ev(`document.querySelector('[data-arrival]')?.innerText`))
  check(`${label}: the pass is locked and an urgent concern is open`, (await passRow(mm.id)).status === 'locked' && (await q(`select count(*)::int n from "BookingConcern" where "bookingId"=$1 and kind='wrong_person' and status='open'`, [mm.id]))[0].n === 1)
  await shot(`arrival-mismatch-${label}.jpg`)
}

ws.close(); chrome.kill(); await db.end()
console.log(`${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
