// T-037: a slow or dropping connection, as a person sees it. Starts its own copy of
// the built site on :3301 with Cloudflare's published test keys, so qa/db.sh and a
// build must exist. Needs internet. Written before the fix; made-up people only.
//
// 1. The human check is slow: no error is shown while it is still running.
// 2. Its script drops once: it is fetched again, and "Try again" really tries again.
// 3. The free-days request drops: asked again; if it keeps failing we say so,
//    instead of showing the month as fully booked.
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import pg from 'pg'

const PORT = 3301
const BASE = `http://localhost:${PORT}`
const OUT = process.env.OUT ?? 'qa/out'
mkdirSync(OUT, { recursive: true })
const DBURL = process.env.TEST_DB_URL ?? 'postgres://postgres:postgres@localhost:55432/template1?sslmode=disable'
const db = new pg.Client({ connectionString: DBURL })
await db.connect()
const q = (s, p) => db.query(s, p).then((r) => r.rows)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let pass = 0, fail = 0
const check = (n, ok, x = '') => (ok ? (pass++, console.log(`  PASS ${n}`)) : (fail++, console.log(`  FAIL ${n} ${typeof x === 'string' ? x : JSON.stringify(x).slice(0, 300)}`)))

// --- the site, with the human check on ---------------------------------------------
if (await fetch(BASE + '/api/health').then(() => true, () => false)) { console.log(`Port ${PORT} is already in use: stop the old server first.`); process.exit(1) }
let serverLog = ''
const server = spawn('npx', ['next', 'start', '-p', String(PORT)], {
  shell: true,
  env: {
    ...process.env,
    DATABASE_URL: DBURL, DIRECT_URL: DBURL, DATABASE_POOL_MAX: '1',
    BETTER_AUTH_SECRET: 'local-test-secret-0123456789abcdef0123', BETTER_AUTH_URL: BASE, NEXT_PUBLIC_APP_URL: BASE,
    CRON_SECRET: 'local-cron-secret-0123456789',
    TURNSTILE_SITE_KEY: '1x00000000000000000000AA', TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
  },
})
server.stdout.on('data', (d) => (serverLog += d))
server.stderr.on('data', (d) => (serverLog += d))
for (let i = 0; i < 120; i++) { try { if ((await fetch(BASE + '/api/turnstile-config')).ok) break } catch {} await sleep(1000) }
const stop = () => { try { spawnSync('powershell', ['-NoProfile', '-Command', `Get-NetTCPConnection -LocalPort ${PORT} -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }`], { stdio: 'ignore' }) } catch {} }
process.on('exit', stop)

const type = (sel, value) => ev(`(() => { const i = document.querySelector(${JSON.stringify(sel)}); if (!i) return false; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(value)}); i.dispatchEvent(new Event('input', { bubbles: true })); return true })()`)
// --- the browser --------------------------------------------------------------------
const chrome = spawn(process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--remote-debugging-port=9387', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'sn-'))}`, '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' })
let t; for (let i = 0; i < 60; i++) { try { t = await (await fetch('http://127.0.0.1:9387/json')).json(); break } catch { await sleep(500) } }
const ws = new WebSocket(t.find((x) => x.type === 'page').webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r))
let id = 0; const pend = new Map(); let onPaused = null
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id) } else if (m.method === 'Fetch.requestPaused' && onPaused) onPaused(m.params) }
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })) })
const ev = async (x) => (await send('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true })).result?.result?.value
const shot = async (n) => writeFileSync(join(OUT, n), Buffer.from((await send('Page.captureScreenshot', { format: 'jpeg', quality: 60 })).result.data, 'base64'))
await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable')
// A cached copy of Cloudflare's script would slip past the blocking below.
await send('Network.setCacheDisabled', { cacheDisabled: true })
const size = (width, height = 900) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 })
async function load(path) { await send('Page.navigate', { url: 'about:blank' }); await sleep(100); await send('Page.navigate', { url: BASE + path }); for (let i = 0; i < 200; i++) { await sleep(250); if ((await ev('document.readyState')) === 'complete') break } await sleep(500) }
const waitFor = async (expr, ms = 20000) => { for (let i = 0; i < ms / 250; i++) { if (await ev(expr)) return true; await sleep(250) } return false }
const btn = `document.querySelector('form button[type=submit]')`
const ready = `(() => { const b = ${btn}; return !!b && !b.disabled })()`
const text = () => ev('document.body.innerText')
const fits = () => ev(`document.documentElement.scrollWidth <= window.innerWidth + 1`)
const ALARM = `/could not|turn off content|another browser|security check needed/i.test(document.body.innerText)`
const click = (re) => ev(`(() => { const b = [...document.querySelectorAll('button')].find((e) => ${re}.test(e.textContent) && !e.disabled); b?.click(); return !!b })()`)

// --- a made-up barber with free days ------------------------------------------------
const stamp = Date.now(), slug = `slow-barber-${stamp}`
const ownerId = `slow${stamp}`
await q(`insert into "User" (id,name,email,role,"emailVerified","updatedAt") values ($1,'Slow Owner',$2,'partner',true,now())`, [ownerId, `slow${stamp}@test.local`])
const listingId = (await q(`insert into "Listing" (id,title,slug,category,description,price,"priceDisplay",location,country,images,specs,features,mode,subcategory,"ownerId",published,"updatedAt") values (gen_random_uuid(),'Slow Barber Visits',$1,'private_services','Made-up service.',45000,'₦45,000','Ikoyi, Lagos','Nigeria',ARRAY['https://example.com/a.jpg'],'{}',ARRAY[]::text[],'booking','barber',$2,true,now()) returning id`, [slug, ownerId]))[0].id
const hours = Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((d) => [d, { from: '10:00', to: '22:00' }]))
await q(`insert into "BookingSettings" ("listingId",enabled,unit,rate,"workingHours",areas,"updatedAt") values ($1,true,'session',45000,$2,$3,now())`, [listingId, JSON.stringify(hours), JSON.stringify([{ area: 'Ikoyi', fee: 0 }])])
await q(`insert into "ServicePackage" (id,"listingId",name,"durationMinutes",pricing,price,"updatedAt") values (gen_random_uuid(),$1,'Classic cut',60,'fixed',45000,now())`, [listingId])

const CF = '*challenges.cloudflare.com/turnstile*', DAYS = '*/sessions?package=*'
const [ly, lm] = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' }).split('-').map(Number)
const NEXT = lm === 12 ? `${ly + 1}-01` : `${ly}-${String(lm + 1).padStart(2, '0')}`
const freeDay = `[...document.querySelectorAll('[data-day]')].some((b) => !b.disabled)`

for (const [label, w] of [['phone', 390], ['desktop', 1280]]) {
  await size(w)
  console.log(`${label} (${w}px)`)

  if (label === 'phone') {
    console.log(' The check is slow (its script takes about 40 seconds)')
    const held = []; let hold = true
    onPaused = (p) => { if (hold) held.push(p.requestId); else send('Fetch.continueRequest', { requestId: p.requestId }) }
    await send('Fetch.enable', { patterns: [{ urlPattern: CF }] })
    await load('/sign-in')
    await type('input[type=email]', 'slow@test.local'); await type('input[type=password]', 'typed-while-waiting-1')
    check('slow: at first the button just says it is checking', await waitFor(`/checking/i.test(${btn}?.textContent ?? '')`, 6000))
    check('slow: then a calm line says it is still going', await waitFor(`!!document.querySelector('[data-captcha-notice]') && /still/i.test(document.querySelector('[data-captcha-notice]').innerText)`, 24000), (await text()).slice(0, 400))
    let alarmed = false
    for (let i = 0; i < 14; i++) { if (await ev(ALARM)) { alarmed = true; break } await sleep(1000) }
    check('slow: past the old 30 second mark, still no error', !alarmed, (await text()).slice(0, 500))
    check('slow: the calm line fits the phone', await fits())
    await shot('slow-check-phone.jpg')
    hold = false; for (const r of held.splice(0)) send('Fetch.continueRequest', { requestId: r })
    check('slow: when it arrives the button turns on by itself', await waitFor(ready, 25000), await ev(`${btn}?.outerHTML.slice(0, 200)`))
    check('slow: the line goes away', await ev(`!document.querySelector('[data-captcha-notice]')`))
    check('slow: what they typed is still there', await ev(`document.querySelector('input[type=password]').value === 'typed-while-waiting-1'`))
    await send('Fetch.disable'); onPaused = null
  }

  console.log(' The script drops once')
  let drops = 1
  onPaused = (p) => { if (drops > 0) { drops--; send('Fetch.failRequest', { requestId: p.requestId, errorReason: 'ConnectionReset' }) } else send('Fetch.continueRequest', { requestId: p.requestId }) }
  await send('Fetch.enable', { patterns: [{ urlPattern: '*turnstile/v0/api.js*' }] })
  await load('/sign-in')
  check(`${label}, dropped once: it recovers with no help`, await waitFor(ready, 20000), await ev(`${btn}?.outerHTML.slice(0, 200)`))
  check(`${label}, dropped once: no error was left on screen`, !(await ev(ALARM)))

  console.log(' The script cannot load, then it can')
  drops = 1000
  await load('/sign-in')
  check(`${label}, blocked: in the end it says so and offers another go`, await waitFor(`!!document.querySelector('[data-captcha-notice] button')`, 30000), (await text()).slice(0, 400))
  drops = 0
  const pressed = await click('/try again/i')
  check(`${label}, blocked then fine: "Try again" gets them in`, pressed && await waitFor(ready, 20000), await ev(`${btn}?.outerHTML.slice(0, 200)`))
  await send('Fetch.disable'); onPaused = null

  console.log(' The free-days request')
  let bad = 1
  // Only next month's request is dropped: that is the month on screen.
  onPaused = (p) => { if (bad > 0 && p.request.url.includes(`from=${NEXT}`)) { bad--; send('Fetch.failRequest', { requestId: p.requestId, errorReason: 'ConnectionReset' }) } else send('Fetch.continueRequest', { requestId: p.requestId }) }
  await send('Fetch.enable', { patterns: [{ urlPattern: DAYS }] })
  // Next month, so there are always free days whatever today is.
  const open = async () => { await load(`/catalog/private-services/${slug}`); await waitFor(`!!document.querySelector('[data-session-panel] button[aria-label="Next month"]')`, 15000); await ev(`document.querySelector('[data-session-panel] button[aria-label="Next month"]').click()`) }
  await open()
  check(`${label}, days dropped once: free days still appear`, await waitFor(freeDay, 15000), (await ev(`document.querySelector('[data-session-panel]')?.innerText.slice(0, 300)`)))
  bad = 1000
  await open()
  check(`${label}, days keep failing: it says they could not load`, await waitFor(`!!document.querySelector('[data-days-error]')`, 25000), (await ev(`document.querySelector('[data-session-panel]')?.innerText.slice(0, 400)`)))
  check(`${label}, days keep failing: it never claims the month is full`, await ev(`!/no free days/i.test(document.body.innerText)`))
  check(`${label}, days keep failing: days are not crossed out or called unavailable`, await ev(`[...document.querySelectorAll('[data-day]')].every((b) => !/line-through/.test(b.getAttribute('style') ?? '') && !/, unavailable/.test(b.getAttribute('aria-label') ?? ''))`))
  check(`${label}, days keep failing: the retry button is at least 44px tall`, await ev(`(document.querySelector('[data-days-error] button')?.getBoundingClientRect().height ?? 0) >= 44`))
  check(`${label}, days keep failing: nothing runs off the side`, await fits())
  await ev(`document.querySelector('[data-days-error]')?.scrollIntoView({ block: 'center' })`); await shot(`slow-days-${label}.jpg`)
  bad = 0
  await ev(`document.querySelector('[data-days-error] button')?.click()`)
  check(`${label}, days: "Try again" brings them back`, await waitFor(freeDay, 15000))
  await send('Fetch.disable'); onPaused = null
}

ws.close(); chrome.kill(); stop(); await db.end()
console.log(`${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
