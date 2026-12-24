// The Arrival Pass: pure rules, no database. A six digit code worked out from a
// server secret and the pass id (never stored), shown only to the booker inside
// the booking window. Five wrong tries lock it. It stops working once used,
// replaced, cancelled or out of time.
import { createHmac } from 'node:crypto'

export const MAX_CODE_ATTEMPTS = 5
export const WINDOW_BEFORE_MIN = 60
export const WINDOW_AFTER_MIN = 60
export const LATE_AFTER_MIN = 30

const MIN = 60_000

export function arrivalCode(secret: string, passId: string): string {
  if (typeof secret !== 'string' || secret.length < 8) throw new Error('The arrival code secret is missing or too short')
  const h = createHmac('sha256', secret).update(`arrival-pass:${passId}`).digest()
  return String(h.readUInt32BE(0) % 1_000_000).padStart(6, '0')
}

export type ArrivalWindow = { opens: Date; closes: Date }
export function arrivalWindow(start: Date, end: Date): ArrivalWindow {
  return { opens: new Date(start.getTime() - WINDOW_BEFORE_MIN * MIN), closes: new Date(end.getTime() + WINDOW_AFTER_MIN * MIN) }
}

export type PassStatus = 'waiting' | 'locked' | 'used' | 'void'
export type PassView = 'void' | 'used' | 'locked' | 'not_yet' | 'open' | 'closed'

export function passState(pass: { status: PassStatus }, w: ArrivalWindow, now: Date): PassView {
  if (pass.status === 'void') return 'void'
  if (pass.status === 'used') return 'used'
  if (pass.status === 'locked') return 'locked'
  const t = now.getTime()
  if (t < w.opens.getTime()) return 'not_yet'
  if (t > w.closes.getTime()) return 'closed'
  return 'open'
}

export type CodeCheck = { ok: true } | { ok: false; reason: 'wrong_code' | 'locked' | 'closed' | 'not_yet' | 'used' | 'void' | 'bad_format'; attemptsLeft: number; nowLocked?: boolean }

export function checkCode(a: { pass: { status: PassStatus; attempts: number }; submitted: string; expected: string; window: ArrivalWindow; now: Date }): CodeCheck {
  const left = Math.max(0, MAX_CODE_ATTEMPTS - a.pass.attempts)
  const state = passState(a.pass, a.window, a.now)
  if (state === 'void' || state === 'used' || state === 'closed' || state === 'not_yet') return { ok: false, reason: state, attemptsLeft: left }
  if (state === 'locked') return { ok: false, reason: 'locked', attemptsLeft: 0 }
  const s = String(a.submitted ?? '').replace(/\s+/g, '')
  if (!/^\d{6}$/.test(s)) return { ok: false, reason: 'bad_format', attemptsLeft: left }
  if (s === a.expected) return { ok: true }
  const used = a.pass.attempts + 1
  return { ok: false, reason: 'wrong_code', attemptsLeft: Math.max(0, MAX_CODE_ATTEMPTS - used), ...(used >= MAX_CODE_ATTEMPTS ? { nowLocked: true } : {}) }
}

// Only the booker, only while the pass is open and someone is named and has
// not yet started. Never the professional, the partner, staff or on-site contact.
export function codeVisibleTo(viewer: string, state: string, assignmentStatus: string): boolean {
  return viewer === 'booker' && state === 'open' && ['confirmed', 'en_route', 'arrived'].includes(assignmentStatus)
}

export type ArrivalStatus = 'upcoming' | 'late' | 'arrived' | 'in_progress' | 'overdue_checkout' | 'done' | 'none'
export function arrivalStatus(a: { status: string }, start: Date, end: Date, now: Date): ArrivalStatus {
  const t = now.getTime()
  switch (a.status) {
    case 'confirmed':
    case 'en_route':
      return t > start.getTime() + LATE_AFTER_MIN * MIN ? 'late' : 'upcoming'
    case 'arrived': return 'arrived'
    case 'started': return t > end.getTime() + LATE_AFTER_MIN * MIN ? 'overdue_checkout' : 'in_progress'
    case 'completed': return 'done'
    default: return 'none'
  }
}

export const supportReasonOk = (reason: unknown): boolean => typeof reason === 'string' && reason.trim().length >= 10
