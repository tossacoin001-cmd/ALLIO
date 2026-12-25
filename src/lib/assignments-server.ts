// Named assignment: loading, the partner's actions, the customer's answer, and
// who is on site. The rules live in lib/assignments.ts.
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { postSystem } from '@/lib/messages-post'
import { audit } from '@/lib/admin-auth'
import { badgeChecks, type ProfessionalFacts } from '@/lib/professionals'
import { businessRegistrationChecked, ProfessionalError } from '@/lib/professionals-server'
import {
  ACTIVE_ASSIGNMENT_STATUSES,
  canTransitionAssignment,
  checkAssignable,
  cleanPeople,
  customerView,
  needsCustomerApproval,
  replacementNeeded,
  type People,
} from '@/lib/assignments'
import { loadForEmail, send, summary } from '@/lib/bookings-server'
import { getAppUrl } from '@/lib/utils'

export class AssignmentError extends ProfessionalError {}

export const proFields = {
  id: true,
  name: true,
  services: true,
  status: true,
  partnerUserId: true,
  documents: { select: { kind: true, status: true, issuedAt: true, expiresAt: true, createdAt: true } },
} as const

type Tx = Prisma.TransactionClient | typeof prisma

// A session booking on one of the partner's own listings, or 404.
export async function loadPartnerBooking(partnerId: string, bookingId: string, db: Tx = prisma) {
  const b = await db.booking.findUnique({
    where: { id: bookingId },
    select: { id: true, reference: true, userId: true, status: true, unit: true, startDate: true, endDate: true, paidAt: true, listing: { select: { ownerId: true, subcategory: true } } },
  })
  if (!b || b.listing.ownerId !== partnerId) throw new AssignmentError('Booking not found', 404)
  if (b.unit !== 'session') throw new AssignmentError('Only Private Services bookings have a named professional', 422, { code: 'not_a_service_booking' })
  return b
}

async function otherSlots(db: Tx, professionalId: string, exceptBookingId: string) {
  const rows = await db.bookingAssignment.findMany({
    where: {
      professionalId,
      bookingId: { not: exceptBookingId },
      status: { in: [...ACTIVE_ASSIGNMENT_STATUSES] },
      booking: { status: { in: ['requested', 'pending_payment', 'confirmed'] } },
    },
    select: { booking: { select: { startDate: true, endDate: true } } },
  })
  return rows.map((r) => ({ start: r.booking.startDate, end: r.booking.endDate }))
}

const lockProfessional = (tx: Prisma.TransactionClient, id: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${id}))`

function refuse(check: ReturnType<typeof checkAssignable>): never {
  if (check.ok) throw new Error('not a refusal')
  throw new AssignmentError(check.message, 422, { code: check.code })
}

// The partner names one of their own people. The first naming is confirmed at
// once; a change waits for the customer.
export async function proposeAssignment(partnerId: string, bookingId: string, professionalId: string) {
  const result = await prisma.$transaction(async (tx) => {
    const booking = await loadPartnerBooking(partnerId, bookingId, tx)
    const pro = await tx.professional.findUnique({ where: { id: professionalId }, select: proFields })
    if (!pro || pro.partnerUserId !== partnerId) throw new AssignmentError('Professional not found', 404)
    await lockProfessional(tx, pro.id)

    const active = await tx.bookingAssignment.findMany({ where: { bookingId, status: { in: ['proposed', 'confirmed', 'en_route', 'arrived', 'started'] } } })
    const current = active.find((a) => a.status !== 'proposed') ?? null
    // Once the person is on the way, ALLIO has to step in (the pass is theirs).
    if (current && current.status !== 'confirmed') throw new AssignmentError('The professional is already on the way, so the booking can no longer be changed here. Please contact ALLIO.', 409, { code: 'already_under_way' })
    if (active.some((a) => a.status === 'proposed')) throw new AssignmentError('A change is already waiting for the customer. Withdraw it first.', 409)
    if (current?.professionalId === pro.id) throw new AssignmentError('This person is already named on the booking.', 409)

    const check = checkAssignable(pro as ProfessionalFacts & { id: string }, { subcategory: booking.listing.subcategory, start: booking.startDate, end: booking.endDate, status: booking.status }, await otherSlots(tx, pro.id, bookingId))
    if (!check.ok) refuse(check)

    const approval = needsCustomerApproval(!!current)
    const row = await tx.bookingAssignment.create({
      data: { bookingId, professionalId: pro.id, proposedById: partnerId, status: approval ? 'proposed' : 'confirmed', decidedAt: approval ? null : new Date() },
    })
    return { row, approval, professionalName: pro.name }
  })
  await audit(partnerId, result.approval ? 'booking.assignment.propose' : 'booking.assignment.confirm', bookingId, { professionalId, assignmentId: result.row.id })
  await postSystem(bookingId, result.approval ? 'change_proposed' : 'named', result.professionalName)
  return result
}

export async function withdrawProposal(partnerId: string, bookingId: string) {
  await loadPartnerBooking(partnerId, bookingId)
  const pending = await prisma.bookingAssignment.findFirst({ where: { bookingId, status: 'proposed' } })
  if (!pending) throw new AssignmentError('There is no waiting change to withdraw', 404)
  if (!canTransitionAssignment('proposed', 'cancelled', 'partner')) throw new AssignmentError('Not allowed', 403)
  await prisma.bookingAssignment.update({ where: { id: pending.id }, data: { status: 'cancelled', decidedById: partnerId, decidedAt: new Date(), reason: 'Withdrawn by the partner' } })
  await audit(partnerId, 'booking.assignment.withdraw', bookingId, { assignmentId: pending.id })
  await postSystem(bookingId, 'change_withdrawn')
}

async function loadCustomerBooking(customerId: string, reference: string, db: Tx = prisma) {
  const b = await db.booking.findUnique({
    where: { reference },
    select: { id: true, reference: true, userId: true, status: true, unit: true, startDate: true, endDate: true, listing: { select: { ownerId: true, subcategory: true, title: true } } },
  })
  if (!b || b.userId !== customerId) throw new AssignmentError('Booking not found', 404)
  return b
}

// The customer approves or declines the waiting change.
export async function decideAssignment(customerId: string, reference: string, decision: string, reasonRaw: unknown) {
  if (decision !== 'approve' && decision !== 'decline') throw new AssignmentError('Choose approve or decline', 400)
  const reason = String(reasonRaw ?? '').replace(/[<>]/g, '').trim().slice(0, 300)
  const outcome = await prisma.$transaction(async (tx) => {
    const booking = await loadCustomerBooking(customerId, reference, tx)
    const pending = await tx.bookingAssignment.findFirst({ where: { bookingId: booking.id, status: 'proposed' }, include: { professional: { select: proFields } } })
    if (!pending) throw new AssignmentError('There is no change waiting for you', 409)
    await lockProfessional(tx, pending.professionalId)
    if (decision === 'decline') {
      if (!canTransitionAssignment('proposed', 'cancelled', 'customer')) throw new AssignmentError('Not allowed', 403)
      await tx.bookingAssignment.update({ where: { id: pending.id }, data: { status: 'cancelled', decidedById: customerId, decidedAt: new Date(), reason: reason || 'Declined by the customer' } })
      return { booking, pending, decision }
    }
    // Approve: the person must still be eligible today.
    const check = checkAssignable(pending.professional as unknown as ProfessionalFacts, { subcategory: booking.listing.subcategory, start: booking.startDate, end: booking.endDate, status: booking.status }, await otherSlots(tx, pending.professionalId, booking.id))
    if (!check.ok) refuse(check)
    if (!canTransitionAssignment('proposed', 'confirmed', 'customer')) throw new AssignmentError('Not allowed', 403)
    const now = new Date()
    await tx.bookingAssignment.updateMany({ where: { bookingId: booking.id, status: 'confirmed' }, data: { status: 'replaced', decidedAt: now } })
    // The old person's arrival code stops working; the new person gets their own.
    await tx.arrivalPass.updateMany({ where: { bookingId: booking.id, status: { in: ['waiting', 'locked'] } }, data: { status: 'void' } })
    await tx.bookingAssignment.update({ where: { id: pending.id }, data: { status: 'confirmed', decidedById: customerId, decidedAt: now, reason: reason || null } })
    return { booking, pending, decision }
  })
  await audit(customerId, outcome.decision === 'approve' ? 'booking.assignment.approved' : 'booking.assignment.declined', outcome.booking.id, { assignmentId: outcome.pending.id, reason: reason || undefined })
  await postSystem(outcome.booking.id, outcome.decision === 'approve' ? 'change_approved' : 'change_declined', outcome.pending.professional.name)
  return outcome
}

// ---------------------------------------------------------------------------
// What each side is shown
// ---------------------------------------------------------------------------

export type ProRow = { id: string; name: string; services: string[]; status: string; documents: { kind: string; status: string; issuedAt: Date | null; expiresAt: Date | null; createdAt: Date }[] }

export async function present(pro: ProRow, ownerId: string | null, service: string | null, now: Date) {
  const registered = ownerId ? await businessRegistrationChecked(ownerId) : false
  const checks = badgeChecks(pro as ProfessionalFacts, { businessRegistrationChecked: registered }, now) ?? []
  return customerView(pro, checks, { hasPhoto: pro.documents.some((d) => d.kind === 'photo'), service })
}

// The booking's current person, a waiting change, and whether someone else is
// needed. The same for the partner and the customer (plus `people` for the
// partner once paid, added by the route).
export async function assignmentState(bookingId: string, now = new Date()) {
  const booking = await prisma.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { listing: { select: { ownerId: true, subcategory: true } } } })
  const rows = await prisma.bookingAssignment.findMany({
    where: { bookingId, status: { in: ['proposed', 'confirmed', 'en_route', 'arrived', 'started'] } },
    include: { professional: { select: proFields } },
    orderBy: { createdAt: 'desc' },
  })
  const cur = rows.find((r) => r.status !== 'proposed') ?? null
  const pend = rows.find((r) => r.status === 'proposed') ?? null
  const ownerId = booking.listing.ownerId, service = booking.listing.subcategory
  return {
    current: cur ? { ...(await present(cur.professional as ProRow, ownerId, service, now)), assignmentId: cur.id, status: cur.status } : null,
    pending: pend ? { ...(await present(pend.professional as ProRow, ownerId, service, now)), assignmentId: pend.id } : null,
    replacementNeeded: replacementNeeded(cur ? { professional: cur.professional as unknown as ProfessionalFacts } : null, now),
  }
}

export async function partnerView(partnerId: string, bookingId: string) {
  const b = await loadPartnerBooking(partnerId, bookingId)
  const state = await assignmentState(b.id)
  // Who is on site is shared only once the booking is paid, like the address.
  const full = b.paidAt ? await prisma.booking.findUnique({ where: { id: b.id }, select: { recipientName: true, recipientPhone: true, onsiteName: true, onsitePhone: true } }) : null
  return { ...state, people: full as People | null }
}

export async function customerState(customerId: string, reference: string) {
  const b = await loadCustomerBooking(customerId, reference)
  return assignmentState(b.id)
}

export async function setPeople(customerId: string, reference: string, raw: Record<string, unknown>) {
  const b = await loadCustomerBooking(customerId, reference)
  const existing = await prisma.booking.findUniqueOrThrow({ where: { id: b.id }, select: { recipientName: true, recipientPhone: true, onsiteName: true, onsitePhone: true } })
  const merged: Record<string, unknown> = { ...existing }
  for (const k of ['recipientName', 'recipientPhone', 'onsiteName', 'onsitePhone']) if (k in raw) merged[k] = raw[k]
  const cleaned = cleanPeople(merged)
  if (!cleaned.ok) throw new AssignmentError(cleaned.error, 400)
  await prisma.booking.update({ where: { id: b.id }, data: cleaned.value })
  return cleaned.value
}

// ---------------------------------------------------------------------------
// Email, best effort
// ---------------------------------------------------------------------------

export async function notifyProposal(bookingId: string, professionalName: string, approval: boolean) {
  const b = await loadForEmail(bookingId)
  const link = `${getAppUrl()}/dashboard`
  await send(
    b.guestEmail,
    b.userId,
    approval ? 'assignment_proposed' : 'assignment_named',
    approval ? 'Please approve a change of professional' : `${professionalName} is coming to your booking`,
    {
      preheader: approval ? `${professionalName} has been proposed instead.` : `${professionalName} will be coming.`,
      eyebrow: 'Your booking',
      greeting: `Hello ${b.guestName.split(' ')[0]},`,
      intro: approval
        ? `The partner has proposed ${professionalName} for your booking. Nothing changes until you approve it. You can see the checks ALLIO recorded for them and approve or decline in your bookings: ${link}`
        : `${professionalName} will be coming to your booking. You can see the checks ALLIO recorded for them in your bookings: ${link}`,
      blocks: summary(b),
      reason: 'You are receiving this because of your ALLIO booking.',
    },
  )
}
