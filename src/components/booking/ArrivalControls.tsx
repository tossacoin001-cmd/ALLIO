'use client'

import { useCallback, useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'

const text = { color: '#5e584c', fontFamily: 'var(--font-inter)' }
const field = { background: '#f4f0e8', border: '1px solid #d6cfbf', color: '#14130f', fontFamily: 'var(--font-inter)' }
const STATUS: Record<string, string> = { confirmed: 'Confirmed', en_route: 'On the way', arrived: 'Arrived', started: 'Session started', completed: 'Session completed' }

type View = { state: string; progress: string; attemptsLeft: number; window: { opens: string; closes: string }; professional: { name: string } | null }

// The partner's journey for one session: on my way, arrived, the customer's
// code, check-out. The code is the customer's to give; it is never shown here.
export default function ArrivalControls({ bookingId }: { bookingId: string }) {
  const [view, setView] = useState<View | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [tick, setTick] = useState(0)

  const refresh = useCallback(() => setTick((t) => t + 1), [])
  useEffect(() => {
    let live = true
    fetch(`/api/partner/bookings/${bookingId}/arrival`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((d) => { if (live && d) setView(d) }).catch(() => {})
    return () => { live = false }
  }, [bookingId, tick])

  async function act(action: string) {
    setBusy(true); setError('')
    try {
      const res = await fetch(`/api/partner/bookings/${bookingId}/arrival`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, code }) })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) { setError(d.error || 'That did not work'); setCode(''); return }
      setCode('')
    } finally {
      setBusy(false)
      refresh()
    }
  }

  if (!view || view.state === 'no_professional') return null
  const { state, progress } = view
  const btn = 'inline-flex items-center justify-center gap-2 min-h-11 px-5 text-xs tracking-[0.14em] uppercase'
  const solid = { background: '#14130f', color: '#f4f0e8', fontFamily: 'var(--font-inter)' }
  const line = { border: '1px solid #14130f', color: '#14130f', fontFamily: 'var(--font-inter)' }
  const spin = busy ? <Loader2 size={14} className="animate-spin" /> : null
  const moving = state === 'open' && (progress === 'confirmed' || progress === 'en_route')

  return (
    <div className="mt-3 p-4 space-y-3" style={{ background: '#fbf9f4', border: '1px solid #d6cfbf' }} data-arrival-controls={bookingId}>
      <p className="text-xs tracking-[0.14em] uppercase" style={{ color: '#7a5c24', fontFamily: 'var(--font-inter)' }}>Arrival · {view.professional?.name}</p>
      <p className="text-sm" style={{ color: '#14130f', fontFamily: 'var(--font-inter)' }} data-arrival-status>{STATUS[progress] ?? progress}</p>

      {state === 'not_yet' && <p className="text-sm" style={text}>Arrival opens 1 hour before the start.</p>}
      {state === 'closed' && progress !== 'started' && progress !== 'completed' && <p className="text-sm" style={text}>The time for this booking has passed. Contact ALLIO.</p>}
      {state === 'void' && <p className="text-sm" style={text}>This booking is cancelled.</p>}
      {state === 'locked' && (
        <p className="text-sm" role="alert" style={{ color: '#8a3b2e', fontFamily: 'var(--font-inter)' }}>
          The arrival pass is locked and ALLIO has been alerted. Do not start the session. ALLIO will call the customer and you.
        </p>
      )}

      {moving && (
        <div className="flex flex-wrap gap-2">
          {progress === 'confirmed' && <button type="button" disabled={busy} onClick={() => act('en_route')} className={btn} style={line}>{spin} I’m on my way</button>}
          <button type="button" disabled={busy} onClick={() => act('arrived')} className={btn} style={solid}>{spin} I’ve arrived</button>
        </div>
      )}

      {progress === 'arrived' && state === 'open' && (
        <div className="space-y-2">
          <label className="block text-xs" style={text}>
            The customer’s 6 digit code. Ask for it only when you are with them.
            <input name="arrivalCode" value={code} onChange={(e) => setCode(e.target.value.replace(/[^\d ]/g, '').slice(0, 7))} inputMode="numeric" autoComplete="off" className="mt-1 w-full h-11 px-3 text-lg tracking-[0.3em]" style={field} />
          </label>
          <button type="button" disabled={busy} onClick={() => act('verify')} className={btn} style={solid}>{spin} Start session</button>
        </div>
      )}

      {progress === 'started' && (
        <button type="button" disabled={busy} onClick={() => act('check_out')} className={btn} style={solid}>{spin} Check out</button>
      )}

      {error && <p className="text-sm" role="alert" style={{ color: '#8a3b2e', fontFamily: 'var(--font-inter)' }} data-arrival-error>{error}</p>}
      <p className="text-xs" style={text}>No signal or phone? Call ALLIO. We confirm by phone and record why.</p>
    </div>
  )
}
