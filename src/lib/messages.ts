// Booking messages (T-038), the rules. Pure: no database.

export const MAX_MESSAGE = 2000
export const CLOSE_AFTER_HOURS = 48
export const KEEP_DAYS = 365
export const MIN_REASON = 10
// Wait this long before emailing, in case the other person is reading along.
export const EMAIL_AFTER_MS = 20_000

export type ThreadState = 'open' | 'read_only' | 'not_yet'
export type Side = 'customer' | 'partner'

// Open once paid, until 48 hours after the end; then it can only be read.
export function threadState(b: { status: string; paidAt: Date | null; endDate: Date }, now: Date): ThreadState {
  if (b.status === 'cancelled') return b.paidAt ? 'read_only' : 'not_yet'
  if (b.status !== 'confirmed' && b.status !== 'completed') return 'not_yet'
  return now.getTime() <= b.endDate.getTime() + CLOSE_AFTER_HOURS * 3_600_000 ? 'open' : 'read_only'
}

export const keepUntil = (endDate: Date) => new Date(endDate.getTime() + KEEP_DAYS * 86_400_000)

// Control characters and invisible direction marks can disguise a message.
const HIDDEN = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u200B\u200E\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/g

export function cleanMessage(v: unknown): { ok: true; body: string } | { ok: false; error: string } {
  if (typeof v !== 'string') return { ok: false, error: 'Write a message first' }
  const body = v.replace(/\r\n?/g, '\n').replace(HIDDEN, '').trim()
  if (!body) return { ok: false, error: 'Write a message first' }
  if (body.length > MAX_MESSAGE) return { ok: false, error: 'Please keep it under 2,000 characters' }
  return { ok: true, body }
}

const round = (n: number) => Math.round(n * 1e5) / 1e5 // about a metre

export function cleanPin(lat: unknown, lng: unknown): { ok: true; lat: number; lng: number } | { ok: false; error: string } {
  if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return { ok: false, error: 'We could not read that location' }
  }
  return { ok: true, lat: round(lat), lng: round(lng) }
}

export const mapLink = (lat: number, lng: number) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${lat},${lng}`)}`

// What the thread says by itself. Alarms (a wrong person, a locked code) are
// deliberately missing: both sides read this.
const LINES: Record<string, (name: string) => string> = {
  paid: () => 'Booking paid and confirmed.',
  named: (n) => `${n} is named for this booking.`,
  change_proposed: (n) => `A change was proposed: ${n} would come instead. The customer decides.`,
  change_approved: (n) => `The change was approved: ${n} is coming.`,
  change_declined: () => 'The proposed change was declined.',
  change_withdrawn: () => 'The proposed change was withdrawn.',
  en_route: (n) => `${n} is on the way.`,
  arrived: (n) => `${n} has arrived.`,
  started: () => 'The session has started.',
  completed: () => 'The session is complete.',
  cancelled: () => 'This booking was cancelled.',
}
export const systemLine = (event: string, name = 'The professional'): string | null => (Object.hasOwn(LINES, event) ? LINES[event](name) : null)

// One email per unread spell: not again until they have read the thread, and
// not at all if they read this message before the email was due.
export function shouldEmail(r: { lastReadAt: Date | null; notifiedAt: Date | null; sentAt: Date }) {
  if (r.lastReadAt && r.lastReadAt >= r.sentAt) return false
  return !r.notifiedAt || (!!r.lastReadAt && r.lastReadAt > r.notifiedAt)
}

// Never the message itself, and never an address.
export function messageEmail({ reference, from, to }: { reference: string; from: string; to: string }) {
  return {
    subject: `New message about your booking ${reference}`,
    preheader: `${from} sent you a message.`,
    greeting: `You have a new message, ${to}`,
    intro: `${from} sent you a message about booking ${reference}. To keep it private we don’t include it here: sign in to ALLIO to read it and reply.`,
  }
}
