// Booking messages: who may read and write a thread, emails,
// reports, staff access and clean-up. The rules live in lib/messages.ts, the
// system lines in lib/messages-post.ts.
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { audit } from '@/lib/admin-auth'
import { send } from '@/lib/bookings-server'
import { rateLimit } from '@/lib/protect'
import { ProfessionalError } from '@/lib/professionals-server'
import { messagesOn } from '@/lib/messages-post'
import { getAppUrl } from '@/lib/utils'
import { EMAIL_AFTER_MS, KEEP_DAYS, MIN_REASON, cleanMessage, cleanPin, messageEmail, shouldEmail, threadState, type Side } from '@/lib/messages'

export class MessageError extends ProfessionalError {}

const SHOWN = 300 // the most recent messages sent to a screen
const PER_WINDOW = 20
const WINDOW_MS = 5 * 60_000

const bookingFields = {
  id: true, reference: true, userId: true, guestName: true, status: true, unit: true, paidAt: true, endDate: true,
  listing: { select: { ownerId: true } },
} as const
type Row = Prisma.BookingGetPayload<{ select: typeof bookingFields }>
export type Viewer = { side: Side; userId: string; booking: Row }

function checkPilot(b: Row) {
  if (!messagesOn()) throw new MessageError('Messages are switched off', 404, { code: 'off' })
  if (b.unit !== 'session') throw new MessageError('Only Private Services bookings have messages', 422, { code: 'not_a_service_booking' })
}

// The only two ways into a thread. Anyone else is told the booking is not there.
export async function asCustomer(userId: string, reference: string): Promise<Viewer> {
  const booking = await prisma.booking.findUnique({ where: { reference }, select: bookingFields })
  if (!booking || booking.userId !== userId) throw new MessageError('Booking not found', 404)
  checkPilot(booking)
  return { side: 'customer', userId, booking }
}
export async function asPartner(userId: string, bookingId: string): Promise<Viewer> {
  const booking = await prisma.booking.findUnique({ where: { id: bookingId }, select: bookingFields })
  if (!booking || booking.listing.ownerId !== userId) throw new MessageError('Booking not found', 404)
  checkPilot(booking)
  return { side: 'partner', userId, booking }
}

const first = (n: string) => n.trim().split(' ')[0] || 'Your guest'
async function names(b: Row) {
  const profile = b.listing.ownerId ? await prisma.partnerProfile.findUnique({ where: { userId: b.listing.ownerId }, select: { brandName: true } }) : null
  return { customer: first(b.guestName), partner: profile?.brandName || 'Your professional' }
}

const latest = async (bookingId: string) => (await prisma.bookingMessage.findMany({ where: { bookingId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: SHOWN })).reverse()

export async function readThread(v: Viewer, now = new Date()) {
  const state = threadState(v.booking, now)
  if (state === 'not_yet') return { state, names: await names(v.booking), messages: [] }
  const [rows, who] = await Promise.all([latest(v.booking.id), names(v.booking)])
  await prisma.bookingThreadRead.upsert({
    where: { bookingId_userId: { bookingId: v.booking.id, userId: v.userId } },
    create: { bookingId: v.booking.id, userId: v.userId, lastReadAt: now },
    update: { lastReadAt: now },
  })
  return {
    state,
    names: who,
    messages: rows.map((m) => ({
      id: m.id, kind: m.kind, side: m.side, mine: m.side === v.side, body: m.body, lat: m.lat, lng: m.lng, at: m.createdAt.toISOString(),
      // Only the person who reported it is shown that it was reported.
      ...(m.reportedAt && m.side !== v.side ? { reported: true } : {}),
    })),
  }
}

export async function writeMessage(v: Viewer, input: Record<string, unknown>, now = new Date()) {
  const state = threadState(v.booking, now)
  if (state !== 'open') throw new MessageError(state === 'not_yet' ? 'Messages open once the booking is paid.' : 'This conversation is closed. Contact ALLIO if you need help.', 409, { code: state })
  const isPin = 'lat' in input || 'lng' in input
  const text = isPin ? null : cleanMessage(input.body)
  const pin = isPin ? cleanPin(input.lat, input.lng) : null
  if (text && !text.ok) throw new MessageError(text.error, 400)
  if (pin && !pin.ok) throw new MessageError(pin.error, 400)
  const clientKey = typeof input.key === 'string' && input.key ? input.key.slice(0, 80) : null
  const { id: bookingId } = v.booking

  // A repeat of a send that did arrive: say yes again, save nothing.
  const repeat = async () => (clientKey ? prisma.bookingMessage.findFirst({ where: { bookingId, authorId: v.userId, clientKey }, select: { id: true } }) : null)
  const before = await repeat()
  if (before) return { id: before.id, sentAt: null }
  if (!(await rateLimit(`msg:${bookingId}:${v.userId}`, PER_WINDOW, WINDOW_MS))) throw new MessageError('That is a lot of messages at once. Please wait a few minutes.', 429)
  try {
    const row = await prisma.bookingMessage.create({
      data: {
        bookingId, side: v.side, authorId: v.userId, clientKey, createdAt: now,
        ...(pin?.ok ? { kind: 'location', lat: pin.lat, lng: pin.lng } : { kind: 'text', body: text?.ok ? text.body : '' }),
      },
    })
    return { id: row.id, sentAt: now }
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      const same = await repeat()
      if (same) return { id: same.id, sentAt: null }
    }
    throw e
  }
}

// Tells the other person, unless they read it first. Run after the reply.
export async function notifyMessage(v: Viewer, sentAt: Date, waitMs = EMAIL_AFTER_MS) {
  const { booking: b } = v
  const toId = v.side === 'customer' ? b.listing.ownerId : b.userId
  if (!toId || toId === v.userId) return
  await new Promise((r) => setTimeout(r, waitMs))
  const key = { bookingId_userId: { bookingId: b.id, userId: toId } }
  const due = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`msg:${b.id}:${toId}`}))`
    const r = await tx.bookingThreadRead.findUnique({ where: key })
    if (!shouldEmail({ lastReadAt: r?.lastReadAt ?? null, notifiedAt: r?.notifiedAt ?? null, sentAt })) return false
    await tx.bookingThreadRead.upsert({ where: key, create: { bookingId: b.id, userId: toId, notifiedAt: new Date() }, update: { notifiedAt: new Date() } })
    return true
  })
  if (!due) return
  const [to, who] = await Promise.all([prisma.user.findUnique({ where: { id: toId }, select: { email: true, name: true } }), names(b)])
  if (!to) return
  const { subject, ...mail } = messageEmail({ reference: b.reference, from: who[v.side], to: first(to.name) })
  await send(to.email, toId, 'booking_message', subject, {
    ...mail,
    eyebrow: 'Booking message',
    blocks: [{ type: 'cta', label: 'Read and reply', url: v.side === 'customer' ? `${getAppUrl()}/admin/bookings` : `${getAppUrl()}/bookings/${b.reference}` }],
    reason: 'You receive this because you have a booking on ALLIO.',
  })
}

// "Report" on the other side's message: opens a concern for ALLIO. The writer
// is not told. Returns the new concern, or null if it was already reported.
export async function reportMessage(v: Viewer, messageId: string, reasonRaw: unknown) {
  const reason = cleanMessage(reasonRaw)
  if (!reason.ok || reason.body.length < MIN_REASON) throw new MessageError('Tell us what is wrong (a sentence)', 400)
  const m = await prisma.bookingMessage.findUnique({ where: { id: messageId } })
  if (!m || m.bookingId !== v.booking.id || m.kind === 'system') throw new MessageError('Message not found', 404)
  if (m.side === v.side) throw new MessageError('This is your own message', 400)
  const concernId = await prisma.$transaction(async (tx) => {
    const claimed = await tx.bookingMessage.updateMany({ where: { id: m.id, reportedAt: null }, data: { reportedAt: new Date() } })
    if (!claimed.count) return null
    const c = await tx.bookingConcern.create({
      data: { bookingId: m.bookingId, userId: v.userId, kind: 'message_report', message: `The ${v.side} reported a message from the ${m.side}: “${reason.body.slice(0, 500)}”` },
    })
    return c.id
  })
  if (concernId) await audit(v.userId, 'booking.messages.report', m.bookingId, { messageId: m.id, concernId })
  return concernId
}

// ALLIO staff: only with a reason, which is logged before anything is shown.
export async function staffThread(staffId: string, bookingId: string, reasonRaw: unknown) {
  const reason = cleanMessage(reasonRaw)
  if (!reason.ok || reason.body.length < MIN_REASON) throw new MessageError('Say why you need to read this (a sentence), so it is on the record', 400, { code: 'reason_required' })
  const booking = await prisma.booking.findUnique({ where: { id: bookingId }, select: bookingFields })
  if (!booking) throw new MessageError('Booking not found', 404)
  checkPilot(booking)
  await prisma.auditLog.create({ data: { actorId: staffId, action: 'booking.messages.view', target: bookingId, detail: { reason: reason.body.slice(0, 500) } } })
  const [rows, who] = await Promise.all([latest(bookingId), names(booking)])
  return { names: who, messages: rows.map((m) => ({ id: m.id, kind: m.kind, side: m.side, mine: false, body: m.body, lat: m.lat, lng: m.lng, at: m.createdAt.toISOString(), ...(m.reportedAt ? { reported: true } : {}) })) }
}

// How many messages from the other side each booking has waiting.
export async function unreadFor(userId: string, side: Side, bookingIds: string[]): Promise<Record<string, number>> {
  if (!messagesOn() || !bookingIds.length) return {}
  const rows = await prisma.$queryRaw<{ bookingId: string; n: number }[]>`
    SELECT m."bookingId", count(*)::int AS n FROM "BookingMessage" m
    LEFT JOIN "BookingThreadRead" r ON r."bookingId" = m."bookingId" AND r."userId" = ${userId}
    WHERE m."bookingId" IN (${Prisma.join(bookingIds)}) AND m."side" NOT IN (${side}, 'system')
      AND (r."lastReadAt" IS NULL OR m."createdAt" > r."lastReadAt")
    GROUP BY m."bookingId"`
  return Object.fromEntries(rows.map((r) => [r.bookingId, r.n]))
}

// Daily: messages and locations go 12 months after the booking ended, unless
// a concern on that booking is still open.
export async function deleteOldMessages(now = new Date()) {
  const old = { endDate: { lt: new Date(now.getTime() - KEEP_DAYS * 86_400_000) }, concerns: { none: { status: 'open' } } }
  const { count } = await prisma.bookingMessage.deleteMany({ where: { booking: old } })
  await prisma.bookingThreadRead.deleteMany({ where: { booking: old } })
  return count
}
