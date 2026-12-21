// The ALLIO rebrand (T-029), pure: no server, no database.
// Written before the rebrand, so every check here fails until it is built.
// Run: npx tsx qa/suites/brand-unit.ts
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join } from 'node:path'

let pass = 0, fail = 0
const check = (n: string, ok: boolean, x: unknown = '') => (ok ? (pass++, console.log(`  PASS ${n}`)) : (fail++, console.log(`  FAIL ${n} ${typeof x === 'string' ? x : JSON.stringify(x)}`)))
const read = (p: string) => (existsSync(p) ? readFileSync(p, 'utf8') : '')
const same = (a: string, b: string) => existsSync(a) && existsSync(b) && readFileSync(a).equals(readFileSync(b))
const load = async <T>(p: string): Promise<T | null> => { try { return (await import(p)) as T } catch (e) { console.log(`  (could not load ${p}: ${(e as Error).message.split('\n')[0]})`); return null } }

type Brand = {
  BRAND: { name: string; tagline: string; descriptor: string; formerly: string; url: string }
  newBookingReference: () => string
  isBookingReference: (ref: unknown) => boolean
  BOOKING_PREFIX: string
  LEGACY_BOOKING_PREFIXES: readonly string[]
  oldHostRedirect: (host: string | null, appUrl: string, pathAndQuery: string) => string | null
}
async function main() {
const brand = await load<Brand>('../../src/lib/brand')

console.log('1. One place for the brand')
check('src/lib/brand.ts exists and loads', !!brand)
check('the name is ALLIO', brand?.BRAND.name === 'ALLIO', brand?.BRAND.name)
check('the tagline is "All in one. Privately yours."', brand?.BRAND.tagline === 'All in one. Privately yours.', brand?.BRAND.tagline)
check('the descriptor says what we do, with no city in the name', !!brand && /concierge/i.test(brand.BRAND.descriptor) && !/lagos/i.test(brand.BRAND.name))
check('the old name is kept once, as "formerly", for search engines and partners', brand?.BRAND.formerly === 'Lux Catalog')
check('the default address is the new domain', brand?.BRAND.url === 'https://allioprivate.com', brand?.BRAND.url)

console.log('2. Booking references')
const ALPHA = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/
if (brand) {
  const refs = Array.from({ length: 2000 }, () => brand.newBookingReference())
  check('new bookings start with ALO-', brand.BOOKING_PREFIX === 'ALO-' && refs.every((r) => r.startsWith('ALO-')), refs[0])
  check('six characters after the prefix, without look-alikes (0, O, 1, I, L)', refs.every((r) => ALPHA.test(r.slice(4))), refs.find((r) => !ALPHA.test(r.slice(4))))
  check('2,000 references are all different', new Set(refs).size === refs.length)
  check('LUX- stays a legacy prefix', brand.LEGACY_BOOKING_PREFIXES.includes('LUX-'))
  check('a new ALO- reference is a booking', brand.isBookingReference('ALO-ABC234'))
  check('an old LUX- reference is still a booking (bookings made before the switch get paid)', brand.isBookingReference('LUX-ABC234'))
  check('an order (ORD-) is not a booking', !brand.isBookingReference('ORD-ABC234'))
  check('lower case, spaces, empty, null and other types are not bookings', ['alo-abc234', ' ALO-ABC234', '', 'ALO-', null, undefined, 42, {}].every((v) => !brand.isBookingReference(v)))
  check('a prefix alone inside a longer string is not enough', !brand.isBookingReference('XALO-ABC234') && !brand.isBookingReference('ALOX-ABC234'))
}
const bookingsSrc = read('src/lib/bookings-server.ts')
check('bookings-server makes references with the brand rule, not its own LUX- string', /newBookingReference/.test(bookingsSrc) && !/`LUX-/.test(bookingsSrc))
const hook = read('src/app/api/paystack/webhook/route.ts')
check('the payment webhook asks isBookingReference, so LUX- and ALO- are both confirmed', /isBookingReference\(/.test(hook) && !/startsWith\('LUX-'\)/.test(hook))
check('orders keep their own ORD- branch in the webhook', /startsWith\('ORD-'\)/.test(hook))
const otherRefs = readdirSync('src', { recursive: true }).map(String).filter((f) => /\.(ts|tsx)$/.test(f)).filter((f) => !f.endsWith('brand.ts')).filter((f) => /['"`]LUX-/.test(read(join('src', f))))
check('no other file tests for the LUX- prefix by hand', otherRefs.length === 0, otherRefs)

console.log('3. Search titles and structured data')
type Seo = { SITE: { name: string }; homeTitle: () => string; homeDescription: () => string; organizationLd: (b: string) => Record<string, unknown>; websiteLd?: (b: string) => Record<string, unknown> }
const seo = await load<Seo>('../../src/lib/seo')
if (seo) {
  check('SITE.name is ALLIO', seo.SITE.name === 'ALLIO', seo.SITE.name)
  check('the home title starts "ALLIO |"', seo.homeTitle().startsWith('ALLIO |'), seo.homeTitle())
  check('the home title still says Lagos (people search by city)', /Lagos/.test(seo.homeTitle()))
  check('the home title is at most 65 characters', seo.homeTitle().length <= 65, seo.homeTitle().length)
  const org = seo.organizationLd('https://allioprivate.com')
  check('Organization name is ALLIO', org.name === 'ALLIO')
  check('Organization lists Lux Catalog as an alternate name, so search engines join the two', Array.isArray(org.alternateName) && (org.alternateName as string[]).includes('Lux Catalog'), org.alternateName)
  check('Organization carries the tagline as its slogan', org.slogan === 'All in one. Privately yours.', org.slogan)
  check('no title or description says Lux Catalog', !/Lux Catalog/.test(seo.homeTitle() + seo.homeDescription()))
}

console.log('4. Site address')
type Utils = { getAppUrl: (f?: string) => string }
const utils = await load<Utils>('../../src/lib/utils')
if (utils) {
  const keep = process.env.NEXT_PUBLIC_APP_URL
  delete process.env.NEXT_PUBLIC_APP_URL
  check('with no address set, the app falls back to allioprivate.com', utils.getAppUrl() === 'https://allioprivate.com', utils.getAppUrl())
  process.env.NEXT_PUBLIC_APP_URL = 'https://staging.example'
  check('the address setting still wins', utils.getAppUrl() === 'https://staging.example')
  if (keep === undefined) delete process.env.NEXT_PUBLIC_APP_URL; else process.env.NEXT_PUBLIC_APP_URL = keep
}

console.log('5. Installed app (manifest)')
type Man = { default: () => { name: string; short_name: string; description: string; background_color: string; theme_color: string; icons: { src: string; purpose?: string }[] } }
const man = await load<Man>('../../src/app/manifest')
if (man) {
  const m = man.default()
  check('app name is ALLIO', m.name === 'ALLIO' && m.short_name === 'ALLIO', [m.name, m.short_name])
  check('the description has no old name', !/Lux/.test(m.description))
  check('a maskable icon is listed', m.icons.some((i) => i.purpose === 'maskable'))
}

console.log('6. Sign-in, two-step codes and emails')
const auth = read('src/lib/auth.ts')
check("Better Auth appName is 'ALLIO'", /appName:\s*'ALLIO'/.test(auth))
check("two-step codes show 'ALLIO' in the authenticator app", /issuer:\s*'ALLIO'/.test(auth))
check('password reset and email confirmation subjects say ALLIO', /Reset your ALLIO password/.test(auth) && /Confirm your ALLIO email/.test(auth))
check('email layout shows the ALLIO name', /ALLIO/.test(read('src/lib/notify/layout.ts')))

console.log('7. Partner agreements')
type Agr = { COMPANY: { name: string; descriptor: string; email: string }; [k: string]: unknown }
const agr = await load<Agr>('../../src/lib/agreements')
const agrSrc = read('src/lib/agreements.ts')
if (agr) {
  check('the company is named ALLIO', agr.COMPANY.name.startsWith('ALLIO'), agr.COMPANY.name)
  check('the descriptor names the new domain', /allioprivate\.com/.test(agr.COMPANY.descriptor), agr.COMPANY.descriptor)
  check('the opening clause says "formerly Lux Catalog", so partners who signed before know it is us', /formerly Lux Catalog/.test(agrSrc))
  const versions = [...agrSrc.matchAll(/version:\s*'([\d.]+)'/g)].map((m) => m[1])
  check('every agreement moved to version 2.0, so partners are asked to sign again', versions.length >= 9 && versions.every((v) => Number(v) >= 2), versions)
}

console.log('8. The old name is nowhere a person can see')
// Words a visitor, partner or email reader could meet. Code names (LuxChat,
// lux-cart, the /api/lux route, lux: limits) do not match: they stay.
const allowed = (file: string, line: string) => file.endsWith(join('lib', 'brand.ts')) || /formerly Lux Catalog|alternateName/.test(line)
const hits: string[] = []
for (const f of readdirSync('src', { recursive: true }).map(String).filter((x) => /\.(ts|tsx|css|md|json)$/.test(x))) {
  read(join('src', f)).split('\n').forEach((line, i) => { if (/\bLux\b|\bLUX\b(?!-)|LuxCatalog|luxcatalog\.vercel\.app|luxurycatalog01/.test(line) && !allowed(f, line)) hits.push(`${f}:${i + 1}`) })
}
check('no "Lux", "Lux Catalog" or old address left in pages, emails, PDFs or terms', hits.length === 0, hits.slice(0, 25))
const chat = read('src/components/lux/LuxChat.tsx') + read('src/components/ConciergeButton.tsx')
check('the concierge is "Chat with ALLIO"', /Chat with ALLIO/.test(chat))
const subs = read('src/lib/notify/unsubscribe.ts') + read('src/app/account/notifications/NotificationsClient.tsx')
check('the newsletters are The ALLIO Edit and The ALLIO Briefing', /The ALLIO Edit/.test(subs) && /ALLIO Briefing/.test(subs))
check('the terms name the services ALLIO Drive, Shield, Escort and Arrival', ['Drive', 'Shield', 'Escort', 'Arrival'].every((s) => read('src/app/terms/page.tsx').includes(`ALLIO ${s}`)))

console.log('9. Things that must NOT be renamed')
const all = readdirSync('src', { recursive: true }).map(String).filter((x) => /\.(ts|tsx)$/.test(x)).map((f) => read(join('src', f))).join('\n')
check("saved carts keep their key 'lux-cart' (renaming would empty every cart)", all.includes("'lux-cart'"))
check("chosen currency keeps 'lux-currency'", all.includes("'lux-currency'"))
check("chat history keeps 'lux-chat-v1'", all.includes("'lux-chat-v1'"))
check("rate limits keep the 'lux:' key prefix", /['`]lux:/.test(all))

console.log('10. Icons, logos and link preview are the approved ALLIO files')
const F = 'qa/fixtures/allio'
for (const [app, fx] of [['src/app/favicon.ico', 'favicon.ico'], ['src/app/icon.svg', 'icon.svg'], ['src/app/apple-icon.png', 'apple-icon.png'], ['public/icons/icon-192.png', 'icon-192.png'], ['public/icons/icon-512.png', 'icon-512.png'], ['public/icons/icon-maskable-512.png', 'icon-maskable-512.png'], ['public/logo.svg', 'mark-ink.svg'], ['public/logo-horizontal.svg', 'wordmark-ink.svg']])
  check(`${app} is the approved ${fx}`, same(app, join(F, fx)))
const ogImg = read('src/lib/og-image.ts')
check('listing previews draw the ALLIO mark in the corner, taken from brand.ts', /from '@\/lib\/brand'/.test(ogImg) && !/Lux/.test(ogImg))
check('fixtures are in place (16, 32, 48 favicon; og under 300 KB)', existsSync(join(F, 'favicon.ico')) && readFileSync(join(F, 'favicon.ico')).readUInt16LE(4) === 3 && statSync(join(F, 'og.png')).size < 300_000)

console.log('11. The old address forwards only once the new domain is live')
if (brand) {
  const r = brand.oldHostRedirect
  check('old address, site set to the new domain: forwards to the same path and query', r('luxcatalog.vercel.app', 'https://allioprivate.com', '/catalog/yacht?budget=5') === 'https://allioprivate.com/catalog/yacht?budget=5', r('luxcatalog.vercel.app', 'https://allioprivate.com', '/catalog/yacht?budget=5'))
  check('old address, site still set to the old address (domain not bought yet): no forwarding', r('luxcatalog.vercel.app', 'https://luxcatalog.vercel.app', '/') === null)
  check('the payment webhook is never forwarded', r('luxcatalog.vercel.app', 'https://allioprivate.com', '/api/paystack/webhook') === null)
  check('the new address and preview addresses are never forwarded', r('allioprivate.com', 'https://allioprivate.com', '/') === null && r('luxcatalog-git-x.vercel.app', 'https://allioprivate.com', '/') === null)
  check('the host is matched without its port and case', r('LuxCatalog.Vercel.App:443', 'https://allioprivate.com', '/') === 'https://allioprivate.com/')
  check('no host header: no forwarding', r(null, 'https://allioprivate.com', '/') === null)
  check('a trailing slash on the site address does not double up', r('luxcatalog.vercel.app', 'https://allioprivate.com/', '/terms') === 'https://allioprivate.com/terms')
}

console.log('The sender name on every email (T-030)')
type Mail = { mailFrom: (envFrom: string | undefined, smtpUser: string | undefined) => string }
const mail = (await load<Mail>('../../src/lib/brand'))?.mailFrom
check('mailFrom exists', typeof mail === 'function')
if (mail) {
  const want = 'ALLIO <hello@example.com>'
  check('a setting still saying Lux Catalog sends as ALLIO, same address', mail('Lux Catalog <hello@example.com>', 'u@x.com') === want, mail('Lux Catalog <hello@example.com>', 'u@x.com'))
  check('a quoted old name is replaced too', mail('"Lux Catalog" <hello@example.com>', 'u@x.com') === want)
  check('a bare address gets the name', mail('hello@example.com', 'u@x.com') === want)
  check('surrounding quotes and spaces from a dashboard paste are dropped', mail(' "Lux Catalog <hello@example.com>" ', 'u@x.com') === want, mail(' "Lux Catalog <hello@example.com>" ', 'u@x.com'))
  check('no setting: the SMTP user is the address', mail(undefined, 'u@x.com') === 'ALLIO <u@x.com>')
  check('an empty or unusable setting falls back the same way', mail('', 'u@x.com') === 'ALLIO <u@x.com>' && mail('Lux Catalog', 'u@x.com') === 'ALLIO <u@x.com>')
  check('nothing set at all', mail(undefined, undefined) === 'ALLIO <no-reply@localhost>')
}
const mailer = read('src/lib/email.ts')
check('the mailer builds its sender with mailFrom, never from the setting as written', /const FROM = mailFrom\(process\.env\.EMAIL_FROM, process\.env\.SMTP_USER\)/.test(mailer))
check('the example settings carry the new name', !/Lux Catalog/.test(read('.env.example')))

console.log(`${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
}
main()
