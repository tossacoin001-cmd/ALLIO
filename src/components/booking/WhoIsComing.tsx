'use client'

import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { CheckCircle2, Loader2, UserRound } from 'lucide-react'

const text = { color: '#5e584c', fontFamily: 'var(--font-inter)' }
const ink = { color: '#14130f', fontFamily: 'var(--font-inter)' }
const field = { background: '#f4f0e8', border: '1px solid #d6cfbf', color: '#14130f', fontFamily: 'var(--font-inter)' }

type Person = { id: string; name: string; role: string; checks: string[]; hasPhoto: boolean }
type State = { current: Person | null; pending: Person | null; replacementNeeded: boolean }
type People = { recipientName: string; recipientPhone: string; onsiteName: string; onsitePhone: string }

function PersonCard({ p, label, tone }: { p: Person; label: string; tone: string }) {
  return (
    <div className="p-4 flex gap-3" style={{ background: '#fbf9f4', border: `1px solid ${tone}` }} data-person={p.name}>
      <span className="shrink-0 grid place-items-center size-12" style={{ background: '#ebe5d6', color: '#7a5c24' }} aria-hidden>
        <UserRound size={22} />
      </span>
      <div className="min-w-0">
        <p className="text-xs tracking-[0.14em] uppercase" style={{ color: tone, fontFamily: 'var(--font-inter)' }}>{label}</p>
        <p className="text-lg" style={{ fontFamily: 'var(--font-playfair)', color: '#14130f' }}>{p.name}</p>
        <p className="text-sm" style={text}>{p.role}{p.hasPhoto ? ' · photo on file' : ''}</p>
        {p.checks.length > 0 ? (
          <ul className="mt-2 space-y-1">
            {p.checks.map((c) => (
              <li key={c} className="text-xs flex items-start gap-1.5" style={ink}>
                <CheckCircle2 size={13} className="mt-0.5 shrink-0" style={{ color: '#2f6b45' }} /> {c}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-xs" style={text}>No checks are currently on record for this person.</p>
        )}
        <p className="mt-2 text-xs" style={text}>These are the checks ALLIO has recorded. They are not a guarantee.</p>
      </div>
    </div>
  )
}

// The booker: who is coming, answering a proposed change, and who receives the
// service and meets the professional on site.
export default function WhoIsComing({ reference, initialPeople }: { reference: string; initialPeople: People }) {
  const [state, setState] = useState<State | null>(null)
  const [busy, setBusy] = useState(false)
  const [reason, setReason] = useState('')
  const [people, setPeople] = useState<People>(initialPeople)
  const [saved, setSaved] = useState(false)

  const [tick, setTick] = useState(0)
  const load = useCallback(async () => setTick((t) => t + 1), [])
  useEffect(() => {
    let live = true
    fetch(`/api/bookings/${reference}/assignment`).then((r) => (r.ok ? r.json() : null)).then((d) => { if (live && d) setState(d) }).catch(() => {})
    return () => { live = false }
  }, [reference, tick])

  async function answer(decision: 'approve' | 'decline') {
    setBusy(true)
    try {
      const res = await fetch(`/api/bookings/${reference}/assignment`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ decision, reason }) })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d.error || 'Could not save your answer')
      toast.success(decision === 'approve' ? 'Change approved' : 'You kept your current professional')
      setReason('')
      await load()
    } catch (e) {
      toast.error((e as Error).message)
      await load()
    } finally {
      setBusy(false)
    }
  }

  async function savePeople(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true); setSaved(false)
    try {
      const res = await fetch(`/api/bookings/${reference}/people`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(people) })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d.error || 'Could not save')
      setSaved(true)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const set = (k: keyof People) => (e: React.ChangeEvent<HTMLInputElement>) => { setSaved(false); setPeople({ ...people, [k]: e.target.value }) }

  return (
    <section className="self-stretch space-y-4" aria-labelledby="who-heading" data-who-is-coming>
      <h2 id="who-heading" className="text-xl" style={{ fontFamily: 'var(--font-playfair)', color: '#14130f' }}>Your professional</h2>
      {!state ? (
        <p className="text-sm" style={text}>Loading…</p>
      ) : (
        <>
          {state.current ? (
            <PersonCard p={state.current} label="Named for your booking" tone="rgba(20,19,15,0.2)" />
          ) : (
            <p className="text-sm p-4" style={{ ...text, background: '#fbf9f4', border: '1px solid #d6cfbf' }} data-nobody>
              No professional has been named yet. The partner will name who is coming, and you will see their checks here.
            </p>
          )}
          {state.replacementNeeded && (
            <p className="p-4 text-sm" role="alert" style={{ background: 'rgba(122,92,36,0.08)', border: '1px solid rgba(122,92,36,0.35)', color: '#7a5c24', fontFamily: 'var(--font-inter)' }} data-replacement-needed>
              The professional named for your booking can no longer be assigned. Your partner will propose someone else, and nothing changes until you approve. Need help? Message ALLIO.
            </p>
          )}
          {state.pending && (
            <div className="space-y-3" data-pending>
              <PersonCard p={state.pending} label="Proposed instead" tone="#7a5c24" />
              <label className="block text-xs" style={text}>
                Reason (optional, if you decline)
                <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} className="mt-1 w-full h-11 px-3 text-sm" style={field} />
              </label>
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={busy} onClick={() => answer('approve')} className="inline-flex items-center gap-2 min-h-11 px-5 text-xs tracking-[0.14em] uppercase" style={{ background: '#14130f', color: '#f4f0e8', fontFamily: 'var(--font-inter)' }} data-approve>
                  {busy && <Loader2 size={14} className="animate-spin" />} Approve {state.pending.name.split(' ')[0]}
                </button>
                <button type="button" disabled={busy} onClick={() => answer('decline')} className="inline-flex items-center min-h-11 px-5 text-xs tracking-[0.14em] uppercase" style={{ border: '1px solid #14130f', color: '#14130f', fontFamily: 'var(--font-inter)' }} data-decline>
                  Keep {state.current ? state.current.name.split(' ')[0] : 'the current plan'}
                </button>
              </div>
            </div>
          )}
        </>
      )}

      <form onSubmit={savePeople} className="p-5 space-y-3" style={{ background: '#fbf9f4', border: '1px solid #d6cfbf' }} data-people-form>
        <p className="text-base" style={{ fontFamily: 'var(--font-playfair)', color: '#14130f' }}>Who receives the service, and who meets the professional?</p>
        <p className="text-xs leading-relaxed" style={text}>Optional. If the service is for someone else, or a doorman or family member will let the professional in, add them here. Your partner sees these details only once the booking is paid.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-xs" style={text}>Receiving the service<input name="recipientName" value={people.recipientName} onChange={set('recipientName')} maxLength={80} className="mt-1 w-full h-11 px-3 text-sm" style={field} /></label>
          <label className="text-xs" style={text}>Their phone<input name="recipientPhone" value={people.recipientPhone} onChange={set('recipientPhone')} inputMode="tel" className="mt-1 w-full h-11 px-3 text-sm" style={field} /></label>
          <label className="text-xs" style={text}>On-site contact<input name="onsiteName" value={people.onsiteName} onChange={set('onsiteName')} maxLength={80} className="mt-1 w-full h-11 px-3 text-sm" style={field} /></label>
          <label className="text-xs" style={text}>On-site phone<input name="onsitePhone" value={people.onsitePhone} onChange={set('onsitePhone')} inputMode="tel" className="mt-1 w-full h-11 px-3 text-sm" style={field} /></label>
        </div>
        <div className="flex items-center gap-3">
          <button type="submit" disabled={busy} className="inline-flex items-center min-h-11 px-5 text-xs tracking-[0.14em] uppercase" style={{ border: '1px solid #14130f', color: '#14130f', fontFamily: 'var(--font-inter)' }}>Save</button>
          {saved && <span className="text-xs" role="status" style={{ color: '#2f6b45', fontFamily: 'var(--font-inter)' }} data-people-saved>Saved</span>}
        </div>
      </form>
    </section>
  )
}
