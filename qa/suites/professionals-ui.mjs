// Trust phase 1 (T-032) as a person sees it, in headless Chrome at phone and
// desktop widths: the partner's "My professionals" page, ALLIO's review queue,
// and the "What we checked" badge on a listing. Needs qa/db.sh + qa/serve.sh.
// Made-up people and documents only.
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

const partner = await person('Pat Ui', `pat.ui${stamp}@test.local`, 'partner')
const reviewer = await person('Rita Ui', `rita.ui${stamp}@test.local`, 'team', ['applications'])
await q(`insert into "PartnerApplication" (id,"userId","partnerType",status,"businessName","legalForm","updatedAt") values (gen_random_uuid(),$1,'service_professional','approved','Ui Kitchen','individual',now())`, [partner.id])
await q(`insert into "PartnerProfile" (id,"userId","brandName","updatedAt") values (gen_random_uuid(),$1,'Ui Kitchen',now())`, [partner.id])
const slug = `pro-ui-${stamp}`
await q(`insert into "Listing" (id,title,slug,category,description,price,"priceDisplay",location,country,images,specs,features,mode,subcategory,"ownerId",published,"updatedAt") values (gen_random_uuid(),'Ui Kitchen Dinners',$1,'private_services','Made-up service.',45000,'₦45,000','Ikoyi, Lagos','Nigeria',ARRAY['https://example.com/a.jpg'],'{}',ARRAY[]::text[],'booking','barber',$2,true,now())`, [slug, partner.id])
const WAITING = `Ngozi Waiting ${stamp}`
const sent = (await partner.req('/api/partner/professionals', { method: 'POST', body: { name: WAITING, services: ['barber'] } })).json.id
await upload(partner, sent, 'government_id'); await upload(partner, sent, 'photo')
await partner.req(`/api/partner/professionals/${sent}/submit`, { method: 'POST' })
const ready = (await partner.req('/api/partner/professionals', { method: 'POST', body: { name: 'Uche Ready', services: ['barber'] } })).json.id
await upload(partner, ready, 'government_id'); await upload(partner, ready, 'photo')

// --- the browser ----------------------------------------------------------------
const chrome = spawn(process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--remote-debugging-port=9383', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'pr-'))}`, '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' })
let t; for (let i = 0; i < 60; i++) { try { t = await (await fetch('http://127.0.0.1:9383/json')).json(); break } catch { await sleep(500) } }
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

for (const [label, w] of [['phone', 390], ['desktop', 1280]]) {
  await size(w)
  console.log(`${label} (${w}px)`)

  console.log(' The partner’s page')
  await signInAs(partner)
  await load('/admin/people')
  check(`${label}: My professionals opens`, await ev(`document.body.innerText.includes('My professionals')`), await ev('location.pathname'))
  check(`${label}: both people are listed`, await ev(`[${JSON.stringify(WAITING)},'Uche Ready'].every((n) => document.body.innerText.includes(n))`))
  check(`${label}: a person under review is marked as with our team`, await ev(`/with our team for review/i.test(document.body.innerText)`))
  check(`${label}: the 30-day period for current partners is stated`, await ev(`/30 days/.test(document.body.innerText)`))
  check(`${label}: nothing runs off the side of the screen`, await fits())
  check(`${label}: a person with all documents can be sent for review`, await ev(`[...document.querySelectorAll('button')].some((b) => b.textContent.includes('Send for review') && !b.disabled)`))
  const small = await ev(`[...document.querySelectorAll('main button, form button, li button')].filter((b) => b.getBoundingClientRect().height > 0 && b.getBoundingClientRect().height < 44).length`)
  check(`${label}: every button is at least 44px tall`, small === 0, small)
  await shot(`professionals-partner-${label}.jpg`)

  console.log(' ALLIO’s review queue')
  await signInAs(reviewer)
  await load('/admin/professionals')
  check(`${label}: the queue opens`, await ev(`document.body.innerText.includes('Professionals')`), await ev('location.pathname'))
  check(`${label}: the waiting person is there with their documents`, await ev(`document.body.innerText.includes(${JSON.stringify(WAITING)}) && document.body.innerText.includes('Government ID') && document.body.innerText.includes('Photo of the professional')`))
  check(`${label}: nothing runs off the side of the screen`, await fits())
  check(`${label}: Verify, Ask for more and Reject are offered`, await ev(`['Verify','Ask for more','Reject'].every((l) => [...document.querySelectorAll('button')].some((b) => b.textContent.trim() === l))`))
  await shot(`professionals-queue-${label}.jpg`)
}

console.log('A decision, through the screen (desktop)')
await size(1280)
await signInAs(reviewer)
await load('/admin/professionals')
check('asking for more without a reason is refused on screen', (await clickText('Ask for more')) && (await waitFor(`document.body.innerText.includes('Write the reason first')`)))
// Click Verify on this run's person, not whoever is first in a queue shared with earlier runs.
const clicked = await ev(`(() => { const li = [...document.querySelectorAll('li')].find((e) => e.innerText.includes(${JSON.stringify(WAITING)}) && e.querySelector('button')); const b = li && [...li.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Verify' && !x.disabled); b?.click(); return !!b })()`)
const gone = clicked && (await waitFor(`!document.body.innerText.includes(${JSON.stringify(WAITING)})`))
if (!gone) { console.log('  SCREEN', JSON.stringify((await ev('document.body.innerText')).replace(/\n+/g, ' | ').slice(0, 1500))); await shot('professionals-verify-debug.jpg') }
check('Verify works', gone, { clicked })
const verifiedId = sent
check('the person is now verified in the records', (await q(`select status from "Professional" where id=$1`, [verifiedId]))[0].status === 'verified')

console.log('What a customer sees on the listing')
await send('Network.clearBrowserCookies')
for (const [label, w] of [['phone', 390], ['desktop', 1280]]) {
  await size(w)
  await load(`/catalog/private-services/${slug}`)
  check(`${label}: "What we checked" appears with the identity check`, await ev(`document.body.innerText.includes('What we checked') && document.body.innerText.includes('Identity document reviewed')`))
  check(`${label}: only a first name is shown, never the full name`, await ev(`document.body.innerText.includes('Ngozi') && !document.body.innerText.includes(${JSON.stringify(WAITING)})`))
  check(`${label}: it says these are not a guarantee`, await ev(`/not a guarantee/i.test(document.body.innerText)`))
  check(`${label}: the unverified person is not mentioned`, await ev(`!document.body.innerText.includes('Uche')`))
  check(`${label}: nothing runs off the side of the screen`, await fits())
  await shot(`professionals-listing-${label}.jpg`)
}

ws.close(); chrome.kill(); await db.end()
console.log(`${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
