'use client'

import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Loader2 } from 'lucide-react'

const text = { color: '#5e584c', fontFamily: 'var(--font-inter)' }
const field = { background: '#f4f0e8', border: '1px solid #d6cfbf', color: '#14130f', fontFamily: 'var(--font-inter)' }

type Person = { id: string; name: string; role: string; checks: string[] }
type People = { recipientName: string | null; recipientPhone: string | null; onsiteName: string | null; onsitePhone: string | null } | null
type State = { current: Person | null; pending: Person | null; replacementNeeded: boolean; people: People }

// The partner: name who is coming to a session. The first naming is confirmed
// at once; a change waits for the customer.
export default function NameProfessional({ bookingId, professionals }: { bookingId: string; professionals: { id: string; name: string }[] }) {
  const [state, setState] = useState<State | null>(null)
  const [choice, setChoice] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const [tick, setTick] = useState(0)
  const load = useCallback(async () => setTick((t) => t + 1), [])
  useEffect(() => {
    let live = true
    fetch(`/api/partner/bookings/${bookingId}/assignment`).then((r) => (r.ok ? r.json() : null)).then((d) => { if (live && d) setState(d) }).catch(() => {})
    return () => { live = false }
  }, [bookingId, tick])

  async function submit() {
    setBusy(true); setError('')
    try {
      const res = await fetch(`/api/partner/bookings/${bookingId}/assignment`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ professionalId: choice }) })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) { setError(d.error || 'Could not name this person'); return }
      toast.success(d.assignment?.status === 'proposed' ? 'Sent to the customer for approval' : 'Named on the booking')
      setChoice('')
      await load()
    } finally {
      setBusy(false)
    }
  }

  async function withdraw() {
    setBusy(true)
    try {
      await fetch(`/api/partner/bookings/${bookingId}/assignment`, { method: 'DELETE' })
      await load()
    } finally {
      setBusy(false)
    }
  }

  const c = state?.current, p = state?.pending
  const options = professionals.filter((x) => x.id !== c?.id)
  return (
    <div className="mt-3 p-3 space-y-2" style={{ background: 'rgba(20,19,15,0.03)', border: '1px solid #d6cfbf' }} data-name-professional={bookingId}>
      <p className="text-xs tracking-[0.12em] uppercase" style={{ color: '#7a5c24', fontFamily: 'var(--font-inter)' }}>Who is coming</p>
      {!state ? (
        <p className="text-xs" style={text}>Loading…</p>
      ) : (
        <>
          <p className="text-sm" style={{ color: '#14130f', fontFamily: 'var(--font-inter)' }} data-current>
            {c ? c.name : 'Nobody named yet'}
          </p>
          {state.replacementNeeded && <p className="text-xs" role="alert" style={{ color: '#8a3b2e', fontFamily: 'var(--font-inter)' }} data-replacement-needed>{c?.name} can no longer be assigned. Name someone else.</p>}
          {p && (
            <p className="text-xs" style={text} data-pending>
              Waiting for the customer to approve {p.name}.{' '}
              <button type="button" onClick={withdraw} disabled={busy} className="underline underline-offset-2" data-withdraw>Withdraw</button>
            </p>
          )}
          {state.people && (state.people.onsiteName || state.people.recipientName) && (
            <p className="text-xs" style={text} data-people>
              {state.people.recipientName ? `For: ${state.people.recipientName}${state.people.recipientPhone ? ` (${state.people.recipientPhone})` : ''}. ` : ''}
              {state.people.onsiteName ? `On site: ${state.people.onsiteName}${state.people.onsitePhone ? ` (${state.people.onsitePhone})` : ''}.` : ''}
            </p>
          )}
          {!p && (
            options.length ? (
              <div className="flex flex-wrap items-center gap-2">
                <label className="sr-only" htmlFor={`pick-${bookingId}`}>Choose a professional</label>
                <select id={`pick-${bookingId}`} value={choice} onChange={(e) => { setChoice(e.target.value); setError('') }} className="h-11 px-3 text-sm min-w-0" style={field} data-pick>
                  <option value="">{c ? 'Propose someone else…' : 'Choose who is coming…'}</option>
                  {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                </select>
                <button type="button" disabled={busy || !choice} onClick={submit} className="inline-flex items-center gap-2 min-h-11 px-4 text-xs tracking-[0.14em] uppercase" style={{ background: '#14130f', color: '#f4f0e8', fontFamily: 'var(--font-inter)', opacity: !choice ? 0.5 : 1 }} data-name-button>
                  {busy && <Loader2 size={14} className="animate-spin" />} {c ? 'Propose' : 'Name'}
                </button>
              </div>
            ) : (
              <p className="text-xs" style={text}>You have no verified professionals yet. Add and submit them under <a href="/admin/people" className="underline underline-offset-2">Your people</a>.</p>
            )
          )}
          {error && <p className="text-xs" role="alert" style={{ color: '#8a3b2e', fontFamily: 'var(--font-inter)' }} data-error>{error}</p>}
        </>
      )}
    </div>
  )
}
