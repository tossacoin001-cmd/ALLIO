'use client'

import { useCallback, useEffect, useState } from 'react'
import { CheckCircle2, Loader2, ShieldAlert, UserRound } from 'lucide-react'

const text = { color: '#5e584c', fontFamily: 'var(--font-inter)' }
const ink = { color: '#14130f', fontFamily: 'var(--font-inter)' }
const field = { background: '#f4f0e8', border: '1px solid #d6cfbf', color: '#14130f', fontFamily: 'var(--font-inter)' }

type Pro = { name: string; role: string; checks: string[]; hasPhoto: boolean }
export type ArrivalInfo = { state: string; progress: string; professional: Pro | null; window?: { opens: string; closes: string }; message?: string; code?: string }

const PROGRESS: Record<string, string> = {
  confirmed: 'Confirmed for your booking',
  en_route: 'On the way to you',
  arrived: 'Says they have arrived',
  started: 'Session started',
  completed: 'Session completed',
}
const noCode = (d: ArrivalInfo): ArrivalInfo => ({ ...d, code: undefined })
const when = (iso?: string) => (iso ? new Date(iso).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Lagos' }) : '')

// The booker's Arrival Pass. It shows who is coming first. The six digit code
// is fetched only when they ask for it, never put in the page, and is shown only
// to them, only inside the booking window.
export default function ArrivalPass({ reference, initial }: { reference: string; initial: ArrivalInfo }) {
  const [info, setInfo] = useState<ArrivalInfo>(initial)
  const [code, setCode] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState(false)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let live = true
    fetch(`/api/bookings/${reference}/arrival`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((d: ArrivalInfo | null) => { if (live && d) setInfo(noCode(d)) }).catch(() => {})
    return () => { live = false }
  }, [reference, tick])
  const refresh = useCallback(() => setTick((t) => t + 1), [])

  async function show() {
    setBusy(true); setError('')
    try {
      const res = await fetch(`/api/bookings/${reference}/arrival`, { cache: 'no-store' })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d.error || 'Could not get your code')
      if (d.code) setCode(String(d.code))
      else { setCode(null); setInfo(noCode(d)); setError('Your code is not available right now.') }
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function report() {
    setBusy(true); setError('')
    try {
      const res = await fetch(`/api/bookings/${reference}/arrival/mismatch`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ note }) })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d.error || 'Could not send your report')
      setCode(null); setAsking(false); setNote('')
      refresh()
      setInfo((i) => ({ ...i, state: 'locked', message: 'This arrival code is locked and ALLIO has been alerted. Please do not let anyone start; our team will call you.' }))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  if (info.state === 'no_professional' || !info.professional) return null
  const p = info.professional
  const underWay = ['confirmed', 'en_route', 'arrived'].includes(info.progress)
  const canReport = underWay && (info.state === 'open' || info.state === 'not_yet')
  const btn = { fontFamily: 'var(--font-inter)' }

  return (
    <section className="self-stretch space-y-4" aria-labelledby="arrival-heading" data-arrival>
      <h2 id="arrival-heading" className="text-xl" style={{ fontFamily: 'var(--font-playfair)', color: '#14130f' }}>Your arrival pass</h2>

      <div className="p-4 flex gap-3" style={{ background: '#fbf9f4', border: '1px solid rgba(20,19,15,0.2)' }} data-arrival-person>
        <span className="shrink-0 grid place-items-center size-12" style={{ background: '#ebe5d6', color: '#7a5c24' }} aria-hidden><UserRound size={22} /></span>
        <div className="min-w-0">
          <p className="text-lg" style={{ fontFamily: 'var(--font-playfair)', color: '#14130f' }}>{p.name}</p>
          <p className="text-sm" style={text}>{p.role}{p.hasPhoto ? ' · photo on file' : ''}</p>
          <p className="text-sm mt-1" style={ink} data-arrival-progress>{PROGRESS[info.progress] ?? ''}</p>
          {p.checks.length > 0 && (
            <ul className="mt-2 space-y-1">
              {p.checks.map((c) => (
                <li key={c} className="text-xs flex items-start gap-1.5" style={ink}><CheckCircle2 size={13} className="mt-0.5 shrink-0" style={{ color: '#2f6b45' }} /> {c}</li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {info.state === 'not_yet' && (
        <p className="text-sm p-4" style={{ ...text, background: '#fbf9f4', border: '1px solid #d6cfbf' }}>
          Your arrival code appears here 1 hour before your booking starts{info.window ? ` (from ${when(info.window.opens)})` : ''}.
        </p>
      )}

      {info.state === 'open' && underWay && (
        <div className="p-4 space-y-3" style={{ background: '#fbf9f4', border: '1px solid #d6cfbf' }}>
          <p className="text-sm leading-relaxed" style={ink}>
            When they arrive, check that the person at your door is the person shown above. Share your code only when you have checked. The professional cannot see it; they ask you for it to start.
          </p>
          {code ? (
            <>
              <p className="text-4xl tracking-[0.3em] tabular-nums" style={{ fontFamily: 'var(--font-playfair)', color: '#14130f' }} data-arrival-code aria-label="Your arrival code">{code.slice(0, 3)} {code.slice(3)}</p>
              <button type="button" onClick={() => setCode(null)} className="inline-flex items-center min-h-11 px-5 text-xs tracking-[0.14em] uppercase" style={{ border: '1px solid #14130f', color: '#14130f', ...btn }}>Hide</button>
            </>
          ) : (
            <button type="button" disabled={busy} onClick={show} data-show-code className="inline-flex items-center gap-2 min-h-11 px-5 text-xs tracking-[0.14em] uppercase" style={{ background: '#14130f', color: '#f4f0e8', ...btn }}>
              {busy && <Loader2 size={14} className="animate-spin" />} Show my code
            </button>
          )}
        </div>
      )}

      {info.state === 'locked' && (
        <p className="text-sm p-4 flex gap-2" role="alert" style={{ background: 'rgba(138,59,46,0.08)', border: '1px solid rgba(138,59,46,0.4)', color: '#8a3b2e', fontFamily: 'var(--font-inter)' }}>
          <ShieldAlert size={18} className="shrink-0 mt-0.5" /> {info.message ?? 'This arrival code is locked and ALLIO has been alerted. Please do not let anyone start; our team will call you.'}
        </p>
      )}
      {info.state === 'used' && <p className="text-sm" style={text}>Your code was used to start the session. It no longer works.</p>}
      {info.state === 'closed' && <p className="text-sm" style={text}>The time for this arrival pass has passed.</p>}
      {info.state === 'void' && <p className="text-sm" style={text}>This arrival pass is no longer valid.</p>}

      {canReport && (
        asking ? (
          <div className="p-4 space-y-3" style={{ background: 'rgba(138,59,46,0.06)', border: '1px solid rgba(138,59,46,0.35)' }} data-not-my-person-confirm>
            <p className="text-sm" style={ink}>Are you sure? ALLIO will be alerted straight away and your code will stop working. Only do this if the person at your door is not the person shown above.</p>
            <label className="block text-xs" style={text}>
              What is happening? (optional)
              <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} className="mt-1 w-full h-11 px-3 text-sm" style={field} />
            </label>
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={busy} onClick={report} className="inline-flex items-center gap-2 min-h-11 px-5 text-xs tracking-[0.14em] uppercase" style={{ background: '#8a3b2e', color: '#f4f0e8', ...btn }}>
                {busy && <Loader2 size={14} className="animate-spin" />} Yes, report it
              </button>
              <button type="button" disabled={busy} onClick={() => setAsking(false)} className="inline-flex items-center min-h-11 px-5 text-xs tracking-[0.14em] uppercase" style={{ border: '1px solid #14130f', color: '#14130f', ...btn }}>Cancel</button>
            </div>
          </div>
        ) : (
          <button type="button" onClick={() => { setAsking(true); setCode(null) }} data-not-my-person className="inline-flex items-center min-h-11 px-5 text-xs tracking-[0.14em] uppercase" style={{ border: '1px solid #8a3b2e', color: '#8a3b2e', ...btn }}>
            This is not my assigned person
          </button>
        )
      )}

      {error && <p className="text-sm" role="alert" style={{ color: '#8a3b2e', fontFamily: 'var(--font-inter)' }}>{error}</p>}
      <p className="text-xs" style={text}>These are the checks ALLIO has recorded. They are not a guarantee. No phone signal? Call ALLIO and we will confirm for you.</p>
    </section>
  )
}
