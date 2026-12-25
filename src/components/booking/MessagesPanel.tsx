'use client'

import { useState } from 'react'
import { MessageSquare } from 'lucide-react'
import BookingMessages, { MessageItem, type Message, type Names } from '@/components/booking/BookingMessages'

const font = { fontFamily: 'var(--font-inter)' }
const btn = 'inline-flex items-center justify-center gap-2 min-h-11 px-5 text-xs tracking-[0.14em] uppercase disabled:opacity-50'
const line = { border: '1px solid #14130f', color: '#14130f', ...font }

// The partner's thread on a booking card, closed until asked for: opening it
// is what marks the messages read.
export function PartnerMessages({ bookingId, unread }: { bookingId: string; unread: number }) {
  const [open, setOpen] = useState(false)
  const [seen, setSeen] = useState(false)
  return (
    <div className="mt-3 space-y-3">
      <button type="button" data-open-messages={bookingId} aria-expanded={open} onClick={() => { setOpen(!open); setSeen(true) }} className={btn} style={line}>
        <MessageSquare size={14} /> Messages{unread > 0 && !seen ? ` (${unread} new)` : ''}
      </button>
      {open && <BookingMessages id={bookingId} api={`/api/partner/bookings/${bookingId}/messages`} />}
    </div>
  )
}

// ALLIO staff: nothing is loaded until a reason is given, and it is logged.
export function StaffMessages({ bookingId }: { bookingId: string }) {
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [thread, setThread] = useState<{ names: Names; messages: Message[] } | null>(null)

  async function load() {
    setBusy(true)
    setError('')
    try {
      const res = await fetch(`/api/admin/bookings/${bookingId}/messages`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reason }) })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d.error || 'Could not open the messages')
      setThread(d)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-3 space-y-3" data-staff-messages={bookingId}>
      <button type="button" aria-expanded={open} onClick={() => { setOpen(!open); setThread(null); setReason('') }} className={btn} style={line}>
        <MessageSquare size={14} />Messages
      </button>
      {open && !thread && (
        <div className="space-y-2">
          <label className="block text-xs" style={{ color: '#5e584c', ...font }}>
            These are private. Why do you need to read them? Your name and reason go on the record.
            <input name="reason" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} className="mt-1 w-full h-11 px-3 text-base md:text-sm" style={{ background: '#f4f0e8', border: '1px solid #d6cfbf', color: '#14130f', ...font }} />
          </label>
          <button type="button" onClick={load} disabled={busy || reason.trim().length < 10} className={btn} style={{ background: '#14130f', color: '#f4f0e8', ...font }}>Open messages</button>
        </div>
      )}
      {open && thread && (
        <ul className="space-y-3 max-h-96 overflow-y-auto p-4" tabIndex={0} aria-label="Messages" style={{ border: '1px solid #d6cfbf' }}>
          {thread.messages.length === 0 && <li className="text-sm" style={{ color: '#5e584c', ...font }}>No messages on this booking.</li>}
          {thread.messages.map((m) => (
            <MessageItem key={m.id} m={m} names={thread.names}>
              {m.reported && <p className="text-xs mt-1" style={{ color: '#8a3b2e', ...font }}>Reported</p>}
            </MessageItem>
          ))}
        </ul>
      )}
      {error && <p role="alert" className="text-sm" style={{ color: '#8a3b2e', ...font }}>{error}</p>}
    </div>
  )
}
