// T-034: getting back in, with the human check switched ON, as a person sees it.
// Starts its own copy of the built site on :3301 with Cloudflare's published
// test keys for Turnstile (they accept any visitor), so qa/db.sh and a build
// (qa/serve.sh builds one) must exist. Needs internet for the check's script.
// Written before the fix; made-up people only.
//
// The bug: the sign-in and "forgot password" screens let a person press the
// button before the human check had finished (or when it never loaded), then
// blamed the password ("Email or password is incorrect") or said "Something
// went wrong". A staff member locked out this way could not tell what was
// wrong, and could not get back in.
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

const stamp = Date.now(), email = `lockout${stamp}@test.local`, oldPw = 'correct-horse-battery-9', newPw = 'brand-new-pass-7788'
const TOKEN = { 'x-captcha-response': 'XXXX.DUMMY.TOKEN.XXXX' }
const post = async (path, body, headers = {}) => {
  const r = await fetch(BASE + path, { method: 'POST', headers: { origin: BASE, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
  const t = await r.text(); let json = null; try { json = JSON.parse(t) } catch {}
  return { status: r.status, json, text: t }
}
await q('delete from "RateLimit"')

console.log('1. The check is really on, and what the server does without it')
const cfg = await (await fetch(BASE + '/api/turnstile-config')).json()
check('the site offers the human check', cfg.siteKey === '1x00000000000000000000AA', cfg)
const bare = await post('/api/auth/request-password-reset', { email, redirectTo: '/reset-password' })
check('a reset request with no check token is refused (400, MISSING_RESPONSE)', bare.status === 400 && bare.json?.code === 'MISSING_RESPONSE', `${bare.status} ${bare.text.slice(0, 120)}`)
const su = await post('/api/auth/sign-up/email', { name: 'Locked Out', email, password: oldPw }, TOKEN)
check('an account can be made with a check token', su.status === 200, `${su.status} ${su.text.slice(0, 120)}`)

// --- the browser --------------------------------------------------------------------
const chrome = spawn(process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--remote-debugging-port=9385', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'ac-'))}`, '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' })
let t; for (let i = 0; i < 60; i++) { try { t = await (await fetch('http://127.0.0.1:9385/json')).json(); break } catch { await sleep(500) } }
const ws = new WebSocket(t.find((x) => x.type === 'page').webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r))
let id = 0; const pend = new Map(); let onPaused = null
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id) } else if (m.method === 'Fetch.requestPaused' && onPaused) onPaused(m.params) }
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })) })
const ev = async (x) => (await send('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true })).result?.result?.value
const shot = async (n) => writeFileSync(join(OUT, n), Buffer.from((await send('Page.captureScreenshot', { format: 'jpeg', quality: 60 })).result.data, 'base64'))
await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable')
const size = (width, height = 900) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 })
async function load(path) { await send('Page.navigate', { url: 'about:blank' }); await sleep(100); await send('Page.navigate', { url: BASE + path }); for (let i = 0; i < 200; i++) { await sleep(250); if ((await ev('document.readyState')) === 'complete') break } await sleep(500) }
const waitFor = async (expr, ms = 20000) => { for (let i = 0; i < ms / 250; i++) { if (await ev(expr)) return true; await sleep(250) } return false }
const type = (sel, value) => ev(`(() => { const i = document.querySelector(${JSON.stringify(sel)}); if (!i) return false; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(value)}); i.dispatchEvent(new Event('input', { bubbles: true })); return true })()`)
const submitBtn = `document.querySelector('form button[type=submit]')`
const text = () => ev('document.body.innerText')
const fits = () => ev(`document.documentElement.scrollWidth <= window.innerWidth + 1`)
const NOTICE = `/security check/i.test(document.body.innerText)`

for (const [label, w] of [['phone', 390], ['desktop', 1280]]) {
  await size(w)
  console.log(`${label} (${w}px)`)

  console.log(' When the human check cannot load')
  await send('Network.setBlockedURLs', { urls: ['*challenges.cloudflare.com*'] })
  for (const [page, who] of [['/forgot-password', 'forgot password'], ['/sign-in', 'sign in']]) {
    await load(page)
    await type('input[type=email]', email)
    if (page === '/sign-in') await type('input[type=password]', oldPw)
    check(`${label}, ${who}: the button waits while the check runs and says so`, await waitFor(`(() => { const b = ${submitBtn}; return !!b && b.disabled && /checking|security check/i.test(b.textContent) })()`, 6000), await ev(`${submitBtn}?.outerHTML.slice(0, 200)`))
    check(`${label}, ${who}: when it cannot load, a notice explains what to do`, await waitFor(NOTICE, 25000), (await text()).slice(0, 300))
    check(`${label}, ${who}: the notice offers another go`, await ev(`[...document.querySelectorAll('button')].some((b) => /try again/i.test(b.textContent))`))
    check(`${label}, ${who}: it does not blame the password or say "went wrong"`, await ev(`!/incorrect|went wrong/i.test(document.body.innerText)`), (await text()).slice(0, 300))
    check(`${label}, ${who}: what they typed is kept`, await ev(`document.querySelector('input[type=email]').value === ${JSON.stringify(email)}`))
    check(`${label}, ${who}: the button stays off, so nothing is sent without a check`, await ev(`${submitBtn}.disabled`))
    check(`${label}, ${who}: nothing runs off the side of the screen`, await fits())
    if (page === '/forgot-password') await shot(`auth-captcha-blocked-${label}.jpg`)
  }
  await send('Network.setBlockedURLs', { urls: [] })

  console.log(' When the check works: forgot password, all the way back in')
  await q('delete from "RateLimit"')
  await load('/forgot-password')
  await type('input[type=email]', email)
  check(`${label}: the button is ready once the check finishes`, await waitFor(`(() => { const b = ${submitBtn}; return !!b && !b.disabled })()`, 25000), await ev(`${submitBtn}?.outerHTML.slice(0, 200)`))
  const before = serverLog.length
  await ev(`${submitBtn}.click()`)
  check(`${label}: it says a reset link is on its way`, await waitFor(`/reset link is on its way/i.test(document.body.innerText)`, 20000), (await text()).slice(0, 300))
  await sleep(1500)
  const link = serverLog.slice(before).match(/(http\S+\/api\/auth\/reset-password\/\S+)/)?.[1]
  check(`${label}: the email carries a link`, !!link, serverLog.slice(before).slice(0, 300))
  if (link) {
    await load(link.replace(/^http:\/\/localhost:\d+/, ''))
    check(`${label}: the link opens the new-password screen`, await waitFor(`location.pathname === '/reset-password' && !!document.querySelector('input[autocomplete=new-password]')`, 15000), await ev('location.href'))
    const pwFields = await ev(`document.querySelectorAll('input[autocomplete=new-password]').length`)
    await ev(`(() => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; for (const i of document.querySelectorAll('input[autocomplete=new-password]')) { set.call(i, ${JSON.stringify(newPw)}); i.dispatchEvent(new Event('input', { bubbles: true })) } })()`)
    await ev(`${submitBtn}.click()`)
    check(`${label}: the password is updated (${pwFields} fields)`, await waitFor(`/password has been updated/i.test(document.body.innerText)`, 15000), (await text()).slice(0, 300))
    await q('delete from "RateLimit"')
    await load('/sign-in')
    await type('input[type=email]', email); await type('input[type=password]', newPw)
    await waitFor(`(() => { const b = ${submitBtn}; return !!b && !b.disabled })()`, 25000)
    await ev(`${submitBtn}.click()`)
    check(`${label}: signing in with the new password works`, await waitFor(`location.pathname !== '/sign-in'`, 20000), (await text()).slice(0, 300))
    const sess = await ev(`fetch('/api/auth/get-session').then((r) => r.json()).then((j) => j?.user?.email ?? null)`)
    check(`${label}: and they are signed in as themselves`, sess === email, sess)
    await ev(`fetch('/api/auth/sign-out', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })`)
  }

  console.log(' When we are the ones failing, and when the password is truly wrong')
  await q('delete from "RateLimit"')
  await send('Fetch.enable', { patterns: [{ urlPattern: '*request-password-reset*' }, { urlPattern: '*sign-in/email*' }] })
  let fault = true
  onPaused = (p) => {
    if (fault) send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 500, responseHeaders: [{ name: 'content-type', value: 'application/json' }], body: Buffer.from('{"message":"Internal Server Error"}').toString('base64') })
    else send('Fetch.continueRequest', { requestId: p.requestId })
  }
  await load('/forgot-password')
  await type('input[type=email]', email)
  await waitFor(`(() => { const b = ${submitBtn}; return !!b && !b.disabled })()`, 25000)
  await ev(`${submitBtn}.click()`)
  check(`${label}: a fault while sending the reset says the email could not be sent`, await waitFor(`/could not send/i.test(document.body.innerText) && /try again/i.test(document.body.innerText)`, 8000), (await text()).slice(0, 300))
  check(`${label}: and does not say "went wrong"`, await ev(`!/went wrong/i.test(document.body.innerText)`))
  await load('/sign-in')
  await type('input[type=email]', email); await type('input[type=password]', newPw)
  await waitFor(`(() => { const b = ${submitBtn}; return !!b && !b.disabled })()`, 25000)
  await ev(`${submitBtn}.click()`)
  check(`${label}: a fault at sign-in is not called a wrong password`, await waitFor(`/try again/i.test(document.body.innerText)`, 8000) && (await ev(`!/incorrect/i.test(document.body.innerText)`)), (await text()).slice(0, 300))
  fault = false
  await q('delete from "RateLimit"')
  await load('/sign-in')
  await type('input[type=email]', email); await type('input[type=password]', 'not-the-password-123')
  await waitFor(`(() => { const b = ${submitBtn}; return !!b && !b.disabled })()`, 25000)
  await ev(`${submitBtn}.click()`)
  check(`${label}: a truly wrong password still says so`, await waitFor(`/email or password is incorrect/i.test(document.body.innerText)`, 10000), (await text()).slice(0, 300))
  await send('Fetch.disable'); onPaused = null
  await shot(`auth-captcha-wrong-${label}.jpg`)
}

ws.close(); chrome.kill(); stop(); await db.end()
console.log(`${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
