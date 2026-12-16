// The brand in one place: name, tagline, booking references and the old
// address. Pure (no Next.js, no database), so it can be tested alone
// (qa/suites/brand-unit.ts). Runs in the browser too (agreements use it). The site was called Lux Catalog until December
// 2026; that name is kept here only so search engines and partners can join
// the two (structured data and agreements say "formerly Lux Catalog").

// The drawn logo, for places that need it as an image (link previews).
export { tileSvg } from '@/lib/brand-art'

export const BRAND = {
  name: 'ALLIO',
  tagline: 'All in one. Privately yours.',
  descriptor: 'Private concierge for homes, stays, cars, yachts and security',
  formerly: 'Lux Catalog',
  // Used only when NEXT_PUBLIC_APP_URL is not set.
  url: 'https://allioprivate.com',
  // The inbox partners and clients write to. Set NEXT_PUBLIC_CONTACT_EMAIL once
  // the ALLIO mailbox exists; until then the existing inbox keeps working.
  email: process.env.NEXT_PUBLIC_CONTACT_EMAIL || 'luxurycatalog01@gmail.com',
}

// ---- Booking references ------------------------------------------------------
// ALO- plus 6 characters without look-alikes (no 0/O, 1/I/L). Bookings made
// before the rename start LUX- and must still be confirmed when paid.
export const BOOKING_PREFIX = 'ALO-'
export const LEGACY_BOOKING_PREFIXES = ['LUX-'] as const
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
const REFERENCE = new RegExp(`^(?:${[BOOKING_PREFIX, ...LEGACY_BOOKING_PREFIXES].map((p) => p.replace('-', '\\-')).join('|')})[${ALPHABET}]{6}$`)

export function newBookingReference(): string {
  return `${BOOKING_PREFIX}${[...globalThis.crypto.getRandomValues(new Uint8Array(6))].map((b) => ALPHABET[b % ALPHABET.length]).join('')}`
}

export function isBookingReference(ref: unknown): boolean {
  return typeof ref === 'string' && REFERENCE.test(ref)
}

// ---- The old address ---------------------------------------------------------
// Visitors on the old address are sent, permanently, to the same page on the
// site address, but only once the site address is a different domain (until
// the new domain is connected nothing moves). The payment webhook is never
// sent on: Paystack may not follow a redirect.
export const OLD_HOSTS = ['luxcatalog.vercel.app'] as const
const NEVER_FORWARD = ['/api/paystack/webhook']

const bareHost = (h: string) => h.trim().toLowerCase().replace(/:\d+$/, '')

export function oldHostRedirect(host: string | null, appUrl: string, pathAndQuery: string): string | null {
  if (!host) return null
  const from = bareHost(host)
  if (!(OLD_HOSTS as readonly string[]).includes(from)) return null
  let target: URL
  try {
    target = new URL(appUrl)
  } catch {
    return null
  }
  if (bareHost(target.host) === from) return null
  const path = pathAndQuery.startsWith('/') ? pathAndQuery : `/${pathAndQuery}`
  if (NEVER_FORWARD.some((p) => path === p || path.startsWith(`${p}?`) || path.startsWith(`${p}/`))) return null
  return `${target.origin}${path}`
}

// ---- Who emails come from ----------------------------------------------------
// The name is always the brand's. EMAIL_FROM only chooses the address, so an
// old name left in a host's settings can't reach anyone's inbox.
export function mailFrom(envFrom: string | undefined, smtpUser: string | undefined): string {
  const address = /[^<>"'\s]+@[^<>"'\s]+/.exec(envFrom ?? '')?.[0] ?? smtpUser ?? 'no-reply@localhost'
  return `${BRAND.name} <${address}>`
}
