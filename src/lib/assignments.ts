// Who is coming to a booking. Pure rules: no database, no server. The routes,
// the pages and the tests all use these.
//
// A partner names one of their own verified professionals. The first naming
// is confirmed at once; any later change is a proposal the customer must
// approve. A person who is not verified (or whose required paper has lapsed),
// is not cleared for the service, or is already on another booking at that
// time cannot be named.
import { isAssignable, type ProfessionalFacts } from '@/lib/professionals'
import { TRUST_STAGE, type TrustStage } from '@/lib/trust'
import { SUBCATEGORIES, plainService } from '@/lib/taxonomy'

export const ASSIGNMENT_STATUSES = ['proposed', 'confirmed', 'en_route', 'arrived', 'started', 'completed', 'replaced', 'cancelled'] as const
export type AssignmentStatus = (typeof ASSIGNMENT_STATUSES)[number]
export type AssignmentActor = 'partner' | 'customer' | 'reviewer' | 'system'

// Still in play: not finished, swapped out or called off.
export const ACTIVE_ASSIGNMENT_STATUSES = ['proposed', 'confirmed', 'en_route', 'arrived', 'started'] as const

const MOVES: Record<string, Partial<Record<string, AssignmentActor[]>>> = {
  proposed: { confirmed: ['customer', 'system'], cancelled: ['customer', 'partner', 'reviewer', 'system'] },
  confirmed: { en_route: ['partner'], arrived: ['partner', 'reviewer'], replaced: ['system'], cancelled: ['reviewer', 'system'] },
  en_route: { arrived: ['partner', 'reviewer'], cancelled: ['reviewer', 'system'] },
  arrived: { started: ['system', 'reviewer'], cancelled: ['reviewer', 'system'] },
  started: { completed: ['partner', 'system', 'reviewer'] },
}

export function canTransitionAssignment(from: string, to: string, actor: AssignmentActor): boolean {
  return !!MOVES[from]?.[to]?.includes(actor)
}

export type Slot = { start: Date; end: Date }
export type Check = { ok: true } | { ok: false; code: 'not_verified' | 'wrong_service' | 'busy' | 'booking_closed'; message: string }

const CLOSED = new Set(['declined', 'cancelled', 'expired', 'completed'])

export function checkAssignable(
  pro: ProfessionalFacts & { id?: string; name?: string },
  booking: { subcategory: string | null; start: Date; end: Date; status: string },
  otherSlots: Slot[],
  now = new Date(),
  stage: TrustStage = TRUST_STAGE,
): Check {
  if (CLOSED.has(booking.status) || booking.end.getTime() <= now.getTime()) {
    return { ok: false, code: 'booking_closed', message: 'This booking is closed, so nobody can be named on it.' }
  }
  if (!isAssignable(pro, now, stage)) {
    return { ok: false, code: 'not_verified', message: 'ALLIO has not verified this person, or one of their papers has expired. Only verified people can be named.' }
  }
  if (!booking.subcategory || !pro.services.includes(booking.subcategory)) {
    return { ok: false, code: 'wrong_service', message: 'This person is not cleared for this kind of service. Choose someone who is, or add the service to their record.' }
  }
  const clash = otherSlots.some((s) => s.start.getTime() < booking.end.getTime() && booking.start.getTime() < s.end.getTime())
  if (clash) return { ok: false, code: 'busy', message: 'This person is already on another booking at that time.' }
  return { ok: true }
}

// The first naming needs no approval; every change after it does.
export const needsCustomerApproval = (hasCurrent: boolean) => hasCurrent

// The named person is no longer eligible: the booking needs someone else.
export function replacementNeeded(current: { professional: ProfessionalFacts } | null, now = new Date(), stage: TrustStage = TRUST_STAGE): boolean {
  return !!current && !isAssignable(current.professional, now, stage)
}

// Once checks are required, a booking cannot go ahead with nobody named.
export const assignmentRequired = (stage: TrustStage = TRUST_STAGE) => stage === 'verified'

const label = (key: string | undefined) => {
  const found = key ? SUBCATEGORIES.private_services?.find((s) => s.key === key) : undefined
  return found ? plainService(found.label) : 'Professional'
}

// What the customer is shown, and nothing else.
export function customerView(pro: { id: string; name: string; services: string[] }, checks: string[], o: { hasPhoto?: boolean; service?: string | null } = {}) {
  return {
    id: pro.id,
    name: pro.name,
    role: label(o.service && pro.services.includes(o.service) ? o.service : pro.services[0]),
    checks,
    hasPhoto: !!o.hasPhoto,
  }
}

// ---------------------------------------------------------------------------
// Booker, recipient and on-site contact
// ---------------------------------------------------------------------------

export type People = { recipientName: string | null; recipientPhone: string | null; onsiteName: string | null; onsitePhone: string | null }

const text = (v: unknown) => String(v ?? '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim()

function phoneOf(raw: string): string | null {
  const s = raw.replace(/[\s()-]/g, '')
  if (!s) return null
  let out = s
  if (/^0\d{10}$/.test(s)) out = `+234${s.slice(1)}`
  else if (/^234\d{10}$/.test(s)) out = `+${s}`
  return /^\+\d{8,15}$/.test(out) ? out : 'bad'
}

export function cleanPeople(raw: Record<string, unknown>): { ok: true; value: People } | { ok: false; error: string } {
  const value: People = { recipientName: null, recipientPhone: null, onsiteName: null, onsitePhone: null }
  for (const k of ['recipientName', 'onsiteName'] as const) {
    const t = text(raw[k])
    if (t.length > 80) return { ok: false, error: 'Names can be at most 80 characters' }
    value[k] = t || null
  }
  for (const k of ['recipientPhone', 'onsitePhone'] as const) {
    const p = phoneOf(String(raw[k] ?? ''))
    if (p === 'bad') return { ok: false, error: 'Enter a phone number we can call, for example 0803 123 4567' }
    value[k] = p
  }
  if (value.onsiteName && !value.onsitePhone) return { ok: false, error: 'Add a phone number for the on-site contact' }
  return { ok: true, value }
}
