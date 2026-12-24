import type { Metadata } from 'next'
import AdminNavbar from '@/components/AdminNavbar'
import ArrivalStaffActions from '@/components/booking/ArrivalStaffActions'
import { requireArea } from '@/lib/admin-auth'
import { arrivalWatch } from '@/lib/arrival-server'

export const metadata: Metadata = { title: 'Arrivals | Admin' }
export const dynamic = 'force-dynamic'

const KIND = {
  locked: { label: 'Locked', note: 'Five wrong codes, or the guest said this is not the assigned person. Call the guest first.', tone: '#8a3b2e' },
  overdue_checkout: { label: 'Overdue check-out', note: 'Started, and still not checked out well after the end time.', tone: '#7a5c24' },
  late: { label: 'Late', note: 'Nobody has arrived 30 minutes after the start.', tone: '#7a5c24' },
} as const
const muted = { color: '#5e584c', fontFamily: 'var(--font-inter)' }
const when = (d: Date) => d.toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Lagos' })

// What ALLIO watches during a session booking: locked passes first, then
// sessions that never started or never ended. Codes are never shown here.
export default async function Arrivals() {
  await requireArea('bookings')
  const rows = await arrivalWatch()
  return (
    <div style={{ background: '#f4f0e8', minHeight: '100vh' }}>
      <AdminNavbar role="admin" />
      <div className="pt-28 md:pt-32 pb-8 px-5 md:px-12" style={{ borderBottom: '1px solid rgba(20,19,15,0.14)' }}>
        <div className="max-w-5xl mx-auto">
          <p className="text-xs tracking-[0.3em] uppercase mb-3" style={{ color: '#7a5c24', fontFamily: 'var(--font-inter)' }}>Trust and arrival</p>
          <h1 className="text-3xl md:text-4xl" style={{ fontFamily: 'var(--font-playfair)', color: '#14130f' }}>Arrivals</h1>
          <p className="mt-2 text-sm max-w-2xl" style={muted}>Locked arrival passes, late arrivals and overdue check-outs. Call the guest, then issue a new code or confirm the start by phone. Both need a reason and are logged.</p>
        </div>
      </div>
      <div className="max-w-5xl mx-auto px-5 md:px-12 py-8 space-y-4">
        {rows.length === 0 && <p className="text-sm p-5" style={{ ...muted, background: '#fbf9f4', border: '1px solid #d6cfbf' }}>Nothing needs attention right now.</p>}
        {rows.map((r) => {
          const k = KIND[r.kind]
          return (
            <article key={`${r.kind}-${r.bookingId}`} data-arrival-row={r.reference} className="p-5" style={{ background: '#fbf9f4', border: `1px solid ${k.tone}` }}>
              <p className="text-xs tracking-[0.14em] uppercase" style={{ color: k.tone, fontFamily: 'var(--font-inter)' }}>{k.label}</p>
              <p className="mt-1 text-lg" style={{ fontFamily: 'var(--font-playfair)', color: '#14130f' }}>{r.reference} · {r.title}</p>
              <p className="text-sm mt-1" style={{ color: '#14130f', fontFamily: 'var(--font-inter)' }}>
                {r.person} ({r.progress.replace('_', ' ')}) · guest {r.guestName}{r.guestPhone ? `, ${r.guestPhone}` : ''}
              </p>
              <p className="text-xs mt-1" style={muted}>{when(r.start)} → {when(r.end)} (Lagos time). {k.note}</p>
              <ArrivalStaffActions bookingId={r.bookingId} canConfirm={r.kind !== 'overdue_checkout'} />
            </article>
          )
        })}
      </div>
    </div>
  )
}
