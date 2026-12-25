// The Arrival Pass: loading, the partner's journey, the customer's mismatch
// button, and support stepping in. The rules live in lib/arrival.ts.
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { postSystem } from '@/lib/messages-post'
import { audit } from '@/lib/admin-auth'
import { AssignmentError, loadPartnerBooking, present, proFields, type ProRow } from '@/lib/assignments-server'
import { canTransitionAssignment } from '@/lib/assignments'
import {
  MAX_CODE_ATTEMPTS,
  arrivalCode,
  arrivalStatus,
  arrivalWindow,
  checkCode,
  codeVisibleTo,
  passState,
  supportReasonOk,
  type ArrivalWindow,
  type PassStatus,
} from '@/lib/arrival'

// The current person on a booking: named, and not replaced or called off.
const CURRENT = ['confirmed', 'en_route', 'arrived', 'started', 'completed'] as const
const VOID_BOOKING = new Set(['cancelled', 'declined', 'expired'])

type Tx = Prisma.TransactionClient | typeof prisma

function secret() {
  const s = process.env.ARRIVAL_CODE_SECRET || process.env.BETTER_AUTH_SECRET
  if (!s) throw new AssignmentError('The arrival code service is not set up', 503)
  return s
}

const lockBooking = (tx: Prisma.TransactionClient, bookingId: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'arrival:' + bookingId}))`

type BookingFacts = { id: string; reference: string; userId: string; status: string; unit: string; startDate: Date; endDate: Date }
type Pass = { id: string; status: string; attempts: number }

async function currentAssignment(db: Tx, bookingId: string) {
  return db.bookingAssignment.findFirst({ where: { bookingId, status: { in: [...CURRENT] } }, orderBy: { createdAt: 'desc' }, include: { professional: { select: proFields } } })
}

// The live pass for this person on this booking, made the first time it is needed.
async function ensurePass(tx: Prisma.TransactionClient, bookingId: string, assignmentId: string): Promise<Pass> {
  const found = await tx.arrivalPass.findFirst({ where: { assignmentId, status: { not: 'void' } }, orderBy: { createdAt: 'desc' } })
  if (found) return found
  return tx.arrivalPass.create({ data: { bookingId, assignmentId } })
}

function stateOf(booking: BookingFacts, assignment: { status: string } | null, pass: Pass | null, window: ArrivalWindow, now: Date) {
  if (!assignment || !pass) return 'no_professional'
  if (VOID_BOOKING.has(booking.status)) return 'void'
  if ((assignment.status === 'started' || assignment.status === 'completed') && pass.status === 'waiting') return 'used'
  return passState({ status: pass.status as PassStatus }, window, now)
}

async function loadBooker(userId: string, reference: string, db: Tx = prisma) {
  const b = await db.booking.findUnique({ where: { reference }, select: { id: true, reference: true, userId: true, status: true, unit: true, startDate: true, endDate: true, listing: { select: { ownerId: true, subcategory: true } } } })
  if (!b || b.userId !== userId) throw new AssignmentError('Booking not found', 404)
  if (b.unit !== 'session') throw new AssignmentError('Only Private Services bookings have an arrival pass', 422, { code: 'not_a_service_booking' })
  return b
}

const LOCKED_MESSAGE = 'This arrival code is locked and ALLIO has been alerted. Please do not let anyone start; our team will call you.'

// ---------------------------------------------------------------------------
// The customer
// ---------------------------------------------------------------------------

export async function customerArrival(userId: string, reference: string, now = new Date(), withCode = true) {
  const b = await loadBooker(userId, reference)
  const window = arrivalWindow(b.startDate, b.endDate)
  const { assignment, pass } = await prisma.$transaction(async (tx) => {
    await lockBooking(tx, b.id)
    const a = await currentAssignment(tx, b.id)
    return { assignment: a, pass: a ? await ensurePass(tx, b.id, a.id) : null }
  })
  const state = stateOf(b, assignment, pass, window, now)
  const out: Record<string, unknown> = { state, progress: assignment?.status ?? 'none', window: { opens: window.opens.toISOString(), closes: window.closes.toISOString() }, professional: null }
  if (assignment) out.professional = await present(assignment.professional as unknown as ProRow, b.listing.ownerId, b.listing.subcategory, now)
  if (state === 'locked') out.message = LOCKED_MESSAGE
  if (withCode && assignment && pass && codeVisibleTo('booker', state, assignment.status)) out.code = arrivalCode(secret(), pass.id)
  return out
}

// "This is not my assigned person": the code is withdrawn and ALLIO is alerted.
export async function reportMismatch(userId: string, reference: string, noteRaw: unknown) {
  const b = await loadBooker(userId, reference)
  const note = String(noteRaw ?? '').replace(/[<>]/g, '').trim().slice(0, 500)
  const concernId = await prisma.$transaction(async (tx) => {
    await lockBooking(tx, b.id)
    const a = await currentAssignment(tx, b.id)
    if (!a || !['confirmed', 'en_route', 'arrived'].includes(a.status)) throw new AssignmentError('There is no professional on the way to report', 409, { code: 'wrong_state' })
    const pass = await ensurePass(tx, b.id, a.id)
    if (pass.status === 'waiting') await tx.arrivalPass.update({ where: { id: pass.id }, data: { status: 'locked' } })
    const c = await tx.bookingConcern.create({
      data: { bookingId: b.id, userId, kind: 'wrong_person', message: `The guest says this is not their assigned person.${note ? ` They wrote: “${note}”` : ''}` },
    })
    return c.id
  })
  await audit(userId, 'booking.arrival.mismatch', b.id, { concernId })
  return { concernId }
}

// ---------------------------------------------------------------------------
// The partner
// ---------------------------------------------------------------------------

export async function partnerArrivalView(partnerId: string, bookingId: string, now = new Date()) {
  const b = await loadPartnerBooking(partnerId, bookingId)
  const window = arrivalWindow(b.startDate, b.endDate)
  const { assignment, pass } = await prisma.$transaction(async (tx) => {
    await lockBooking(tx, b.id)
    const a = await currentAssignment(tx, b.id)
    return { assignment: a, pass: a ? await ensurePass(tx, b.id, a.id) : null }
  })
  const state = stateOf(b, assignment, pass, window, now)
  return {
    state,
    progress: assignment?.status ?? 'none',
    attemptsLeft: pass ? Math.max(0, MAX_CODE_ATTEMPTS - pass.attempts) : MAX_CODE_ATTEMPTS,
    window: { opens: window.opens.toISOString(), closes: window.closes.toISOString() },
    professional: assignment ? { id: assignment.professionalId, name: assignment.professional.name } : null,
  }
}

type Act = { error: AssignmentError; audits?: [string, Record<string, unknown>][]; concernId?: string } | { ok: { progress: string }; person: string; audits: [string, Record<string, unknown>][]; concernId?: string }

export const ARRIVAL_ACTIONS = ['en_route', 'arrived', 'verify', 'check_out'] as const

export async function partnerArrive(partnerId: string, bookingId: string, action: string, codeRaw: unknown, now = new Date()) {
  if (!(ARRIVAL_ACTIONS as readonly string[]).includes(action)) throw new AssignmentError('Choose what to do', 400, { code: 'bad_action' })
  const b = await loadPartnerBooking(partnerId, bookingId)
  const window = arrivalWindow(b.startDate, b.endDate)
  const err = (message: string, status: number, code: string, extra: Record<string, unknown> = {}) => ({ error: new AssignmentError(message, status, { code, ...extra }) })

  const result: Act = await prisma.$transaction(async (tx): Promise<Act> => {
    await lockBooking(tx, b.id)
    const a = await currentAssignment(tx, b.id)
    if (!a) return err('Name a verified professional on this booking first', 409, 'no_professional')
    const live = await tx.booking.findUniqueOrThrow({ where: { id: b.id }, select: { status: true } })
    const fresh = { ...b, status: live.status }
    const pass = await ensurePass(tx, b.id, a.id)
    const state = stateOf(fresh, a, pass, window, now)
    if (state === 'void') return err('This booking is cancelled, so the arrival pass no longer works.', 409, 'void')

    if (action === 'check_out') {
      if (a.status !== 'started' || !canTransitionAssignment('started', 'completed', 'partner')) return err('The session has not started yet, so there is nothing to check out of.', 409, 'wrong_state')
      await tx.bookingAssignment.update({ where: { id: a.id }, data: { status: 'completed' } })
      return { ok: { progress: 'completed' }, person: a.professional.name, audits: [['booking.arrival.completed', { assignmentId: a.id }]] }
    }

    if (action === 'en_route' || action === 'arrived') {
      if (state === 'closed') return err('The time for this booking has passed.', 409, 'closed')
      if (state === 'not_yet') return err('Too early: arrival opens one hour before the start.', 409, 'not_yet', { opens: window.opens.toISOString() })
      if (state === 'used') return err('The session has already started.', 409, 'used')
      if (!canTransitionAssignment(a.status, action, 'partner')) return err(action === 'en_route' ? 'You can only say you are on your way before you have arrived.' : 'Already arrived or started.', 409, 'wrong_state')
      await tx.bookingAssignment.update({ where: { id: a.id }, data: { status: action } })
      return { ok: { progress: action }, person: a.professional.name, audits: [[`booking.arrival.${action}`, { assignmentId: a.id }]] }
    }

    // verify: the customer's code
    if (a.status === 'started' || a.status === 'completed') return err('This code has already been used.', 409, 'used')
    if (a.status !== 'arrived') return err('Say you have arrived first, then enter the customer’s code.', 409, 'not_arrived')
    const verdict = checkCode({ pass: { status: pass.status as PassStatus, attempts: pass.attempts }, submitted: String(codeRaw ?? ''), expected: arrivalCode(secret(), pass.id), window, now })
    if (verdict.ok) {
      if (!canTransitionAssignment('arrived', 'started', 'system')) return err('Not allowed', 403, 'wrong_state')
      await tx.arrivalPass.update({ where: { id: pass.id }, data: { status: 'used', usedAt: now, usedBy: 'code' } })
      await tx.bookingAssignment.update({ where: { id: a.id }, data: { status: 'started' } })
      return { ok: { progress: 'started' }, person: a.professional.name, audits: [['booking.arrival.started', { assignmentId: a.id, passId: pass.id, by: 'code' }]] }
    }
    switch (verdict.reason) {
      case 'locked': return err('This arrival code is locked. ALLIO has been alerted and will call the customer.', 423, 'locked', { attemptsLeft: 0 })
      case 'used': return err('This code has already been used.', 409, 'used')
      case 'void': return err('This arrival code is no longer valid.', 409, 'void')
      case 'closed': return err('The time for this booking has passed.', 409, 'closed')
      case 'not_yet': return err('Too early: the code works from one hour before the start.', 409, 'not_yet')
      case 'bad_format': return err('The code is six digits.', 422, 'bad_format', { attemptsLeft: verdict.attemptsLeft })
    }
    // A wrong code: counted, and the fifth locks the pass.
    const attempts = pass.attempts + 1
    if (verdict.nowLocked) {
      await tx.arrivalPass.update({ where: { id: pass.id }, data: { attempts, status: 'locked' } })
      const c = await tx.bookingConcern.create({
        data: { bookingId: b.id, userId: b.userId, kind: 'code_lockout', message: `${a.professional.name} entered a wrong arrival code ${MAX_CODE_ATTEMPTS} times, so the pass is locked. Call the customer to confirm who is at the door.` },
      })
      return { error: new AssignmentError('Too many wrong codes. The pass is locked and ALLIO has been alerted.', 423, { code: 'locked', attemptsLeft: 0 }), audits: [['booking.arrival.locked', { assignmentId: a.id, passId: pass.id, concernId: c.id }]], concernId: c.id }
    }
    await tx.arrivalPass.update({ where: { id: pass.id }, data: { attempts } })
    return err(`That code is not right. ${verdict.attemptsLeft} ${verdict.attemptsLeft === 1 ? 'try' : 'tries'} left.`, 422, 'wrong_code', { attemptsLeft: verdict.attemptsLeft })
  })

  for (const [what, detail] of result.audits ?? []) await audit(partnerId, what, b.id, detail)
  if ('error' in result) {
    const e = result.error as AssignmentError & { concernId?: string }
    e.concernId = result.concernId
    throw e
  }
  await postSystem(b.id, result.ok.progress, result.person)
  return { progress: result.ok.progress }
}

// ---------------------------------------------------------------------------
// Staff
// ---------------------------------------------------------------------------

export async function staffArrival(staffId: string, bookingId: string, action: string, reasonRaw: unknown) {
  if (action !== 'confirm' && action !== 'reissue') throw new AssignmentError('Choose confirm or reissue', 400)
  if (!supportReasonOk(reasonRaw)) throw new AssignmentError('Say why (a sentence), so it is on the record', 400, { code: 'reason_required' })
  const reason = String(reasonRaw).replace(/[<>]/g, '').trim().slice(0, 500)
  const b = await prisma.booking.findUnique({ where: { id: bookingId }, select: { id: true, unit: true, status: true } })
  if (!b) throw new AssignmentError('Booking not found', 404)
  if (b.unit !== 'session') throw new AssignmentError('Only Private Services bookings have an arrival pass', 422)
  if (VOID_BOOKING.has(b.status)) throw new AssignmentError('This booking is cancelled', 409, { code: 'void' })

  await prisma.$transaction(async (tx) => {
    await lockBooking(tx, b.id)
    const a = await currentAssignment(tx, b.id)
    if (!a || !['confirmed', 'en_route', 'arrived'].includes(a.status)) throw new AssignmentError('There is nobody waiting to start on this booking', 409, { code: 'wrong_state' })
    if (action === 'reissue') {
      await tx.arrivalPass.updateMany({ where: { assignmentId: a.id, status: { not: 'void' } }, data: { status: 'void', reason } })
      await tx.arrivalPass.create({ data: { bookingId: b.id, assignmentId: a.id } })
      return
    }
    const pass = await ensurePass(tx, b.id, a.id)
    let from = a.status
    if (from !== 'arrived') {
      if (!canTransitionAssignment(from, 'arrived', 'reviewer')) throw new AssignmentError('Not allowed', 403)
      from = 'arrived'
    }
    if (!canTransitionAssignment('arrived', 'started', 'reviewer')) throw new AssignmentError('Not allowed', 403)
    await tx.arrivalPass.update({ where: { id: pass.id }, data: { status: 'used', usedAt: new Date(), usedBy: 'support', reason } })
    await tx.bookingAssignment.update({ where: { id: a.id }, data: { status: 'started' } })
  })
  await audit(staffId, action === 'reissue' ? 'booking.arrival.reissue' : 'booking.arrival.support_confirm', b.id, { reason })
  if (action === 'confirm') await postSystem(b.id, 'started')
}

// ---------------------------------------------------------------------------
// What ALLIO watches
// ---------------------------------------------------------------------------

export type WatchRow = { reference: string; bookingId: string; kind: 'late' | 'locked' | 'overdue_checkout'; title: string; person: string; guestName: string; guestPhone: string | null; start: Date; end: Date; progress: string }

export async function arrivalWatch(now = new Date()): Promise<WatchRow[]> {
  const rows: WatchRow[] = []
  const sel = { booking: { select: { id: true, reference: true, guestName: true, guestPhone: true, startDate: true, endDate: true, status: true, listing: { select: { title: true } } } }, professional: { select: { name: true } } } as const
  const live = await prisma.bookingAssignment.findMany({
    where: {
      status: { in: ['confirmed', 'en_route', 'arrived', 'started'] },
      booking: { unit: 'session', status: 'confirmed', endDate: { gt: new Date(now.getTime() - 7 * 86_400_000) }, startDate: { lt: now } },
    },
    include: sel,
  })
  for (const a of live) {
    const st = arrivalStatus(a, a.booking.startDate, a.booking.endDate, now)
    const window = arrivalWindow(a.booking.startDate, a.booking.endDate)
    const kind = st === 'late' && now <= window.closes ? 'late' : st === 'overdue_checkout' ? 'overdue_checkout' : null
    if (kind) rows.push({ reference: a.booking.reference, bookingId: a.booking.id, kind, title: a.booking.listing.title, person: a.professional.name, guestName: a.booking.guestName, guestPhone: a.booking.guestPhone, start: a.booking.startDate, end: a.booking.endDate, progress: a.status })
  }
  const locked = await prisma.arrivalPass.findMany({
    where: { status: 'locked', assignment: { status: { in: ['confirmed', 'en_route', 'arrived'] } }, booking: { status: 'confirmed' } },
    include: { assignment: { include: { professional: { select: { name: true } } } }, booking: { select: { id: true, reference: true, guestName: true, guestPhone: true, startDate: true, endDate: true, listing: { select: { title: true } } } } },
  })
  for (const p of locked) {
    rows.push({ reference: p.booking.reference, bookingId: p.booking.id, kind: 'locked', title: p.booking.listing.title, person: p.assignment.professional.name, guestName: p.booking.guestName, guestPhone: p.booking.guestPhone, start: p.booking.startDate, end: p.booking.endDate, progress: p.assignment.status })
  }
  const order = { locked: 0, overdue_checkout: 1, late: 2 }
  return rows.sort((x, y) => order[x.kind] - order[y.kind] || x.start.getTime() - y.start.getTime())
}
