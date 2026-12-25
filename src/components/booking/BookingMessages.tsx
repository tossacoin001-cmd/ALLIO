'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Loader2, MapPin } from 'lucide-react'
import { fetchRetry } from '@/lib/fetch-retry'
import { MAX_MESSAGE, mapLink } from '@/lib/messages'

const font = { fontFamily: 'var(--font-inter)' }
const muted = { color: '#5e584c', ...font }
const field = { background: '#f4f0e8', border: '1px solid #d6cfbf', color: '#14130f', ...font }
const btn = 'inline-flex items-center justify-center gap-2 min-h-11 px-5 text-xs tracking-[0.14em] uppercase disabled:opacity-50'
const solid = { background: '#14130f', color: '#f4f0e8', ...font }
const line = { border: '1px solid #d6cfbf', color: '#3a362d', ...font }
const POLL_MS = 15_000

export type Message = { id: string; kind: string; side: string; mine: boolean; body: string; lat: number | null; lng: number | null; at: string; reported?: boolean }
export type Names = { customer: string; partner: string }
type Thread = { state: 'open' | 'read_only' | 'not_yet'; names: Names; messages: Message[] }

const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Lagos' })
const newKey = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`

export function MessageItem({ m, names, children }: { m: Message; names: Names; children?: React.ReactNode }) {
  if (m.kind === 'system') {
    return (
      <li data-system-message className="text-center text-xs py-1" style={muted}>
        {m.body} <span className="whitespace-nowrap">· {when(m.at)}</span>
      </li>
    )
  }
  return (
    <li data-message={m.id} className={`max-w-[88%] ${m.mine ? 'ml-auto' : ''}`}>
      <div className="px-4 py-3" style={{ background: m.mine ? '#ece6d9' : '#f4f0e8', border: '1px solid #d6cfbf' }}>
        <p className="text-xs mb-1" style={muted}>
          {m.mine ? 'You' : names[m.side as keyof Names]} · {when(m.at)}
        </p>
        {m.kind === 'location' && m.lat !== null && m.lng !== null ? (
          <a href={mapLink(m.lat, m.lng)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 min-h-11 text-sm underline underline-offset-2" style={{ color: '#7a5c24', ...font }}>
            <MapPin size={16} /> Location shared: open in Maps
          </a>
        ) : (
          <p className="text-sm whitespace-pre-wrap [overflow-wrap:anywhere]" style={{ color: '#14130f', ...font }}>
            {m.body}
          </p>
        )}
      </div>
      {children}
    </li>
  )
}

// One booking's messages. `api` is the viewer's own route (customer or
// partner); the server decides who may use it.
export default function BookingMessages({ id, api }: { id: string; api: string }) {
  const [thread, setThread] = useState<Thread | null>(null)
  const [problem, setProblem] = useState<'' | 'failed' | 'hidden'>('')
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState<'' | 'text' | 'pin'>('')
  const [error, setError] = useState('')
  const [askPin, setAskPin] = useState(false)
  const [reporting, setReporting] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [tick, setTick] = useState(0)
  const list = useRef<HTMLUListElement>(null)
  // The same words keep the same key until they are saved, so a send that
  // arrived but whose reply was lost is not posted twice.
  const pending = useRef<{ content: string; key: string } | null>(null)

  const refresh = useCallback(() => setTick((t) => t + 1), [])
  useEffect(() => {
    const stop = new AbortController()
    fetchRetry(api, { cache: 'no-store', signal: stop.signal })
      .then(async (r) => {
        if (r.status === 404 || r.status === 422) return setProblem('hidden')
        if (!r.ok) throw new Error('load')
        setThread(await r.json())
        setProblem('')
      })
      .catch(() => {
        if (!stop.signal.aborted) setProblem('failed')
      })
    return () => stop.abort()
  }, [api, tick])

  // New messages arrive while the page is in view.
  const live = thread?.state === 'open'
  useEffect(() => {
    if (!live) return
    const t = window.setInterval(() => document.visibilityState === 'visible' && refresh(), POLL_MS)
    return () => window.clearInterval(t)
  }, [live, refresh])

  const count = thread?.messages.length ?? 0
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight
  }, [count])

  async function post(payload: Record<string, unknown>) {
    const content = JSON.stringify(payload)
    if (pending.current?.content !== content) pending.current = { content, key: newKey() }
    const res = await fetch(api, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...payload, key: pending.current.key }) }).catch(() => null)
    if (!res) throw new Error('Not sent: your connection dropped. Your message is still here, so just press Send again.')
    const d = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(d.error || 'Not sent. Please try again.')
    pending.current = null
  }

  async function sendText() {
    setBusy('text')
    setError('')
    try {
      await post({ body: draft })
      setDraft('')
      refresh()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy('')
    }
  }

  async function sendPin() {
    setBusy('pin')
    setError('')
    try {
      const at = await new Promise<GeolocationPosition>((ok, no) => navigator.geolocation.getCurrentPosition(ok, no, { enableHighAccuracy: true, timeout: 20_000, maximumAge: 60_000 })).catch(() => {
        throw new Error('We could not get your location. Allow it for this site in your browser, or describe the place in a message.')
      })
      await post({ lat: at.coords.latitude, lng: at.coords.longitude })
      setAskPin(false)
      refresh()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy('')
    }
  }

  async function sendReport(messageId: string) {
    setError('')
    const res = await fetch(`${api}/${messageId}/report`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reason }) }).catch(() => null)
    if (!res?.ok) {
      const d = await res?.json().catch(() => ({}))
      setError(d?.error || 'The report was not sent. Please try again.')
      return
    }
    setReporting(null)
    setReason('')
    refresh()
  }

  if (problem === 'hidden' || thread?.state === 'not_yet') return null
  return (
    <section data-messages={id} className="p-5 md:p-6 space-y-4 text-left" style={{ background: '#fbf9f4', border: '1px solid rgba(20,19,15,0.15)' }}>
      <div>
        <h2 className="text-xl" style={{ fontFamily: 'var(--font-playfair)', color: '#14130f' }}>
          Messages
        </h2>
        <p className="text-xs mt-1 leading-relaxed" style={muted}>
          Only the two of you can read this. ALLIO opens it only for a recorded reason, such as a report. Keep payments on ALLIO.
        </p>
      </div>

      {!thread && !problem && <p className="text-sm" style={muted}>Loading messages…</p>}
      {problem === 'failed' && (
        <div className="space-y-2" role="status">
          <p className="text-sm" style={muted}>We couldn’t load {thread ? 'new' : 'your'} messages just now. Your connection may be slow.</p>
          <button type="button" onClick={refresh} className={btn} style={line}>Try again</button>
        </div>
      )}

      {thread && (
        <ul ref={list} className="space-y-3 max-h-96 overflow-y-auto" aria-live="polite" tabIndex={0} aria-label="Messages">
          {count === 0 && <li className="text-sm" style={muted}>No messages yet.</li>}
          {thread.messages.map((m) => (
            <MessageItem key={m.id} m={m} names={thread.names}>
              {m.mine ? null : m.reported ? (
                <p className="text-xs mt-1" style={{ color: '#7a5c24', ...font }}>Reported to ALLIO. Our team will look into it.</p>
              ) : reporting === m.id ? (
                <div className="mt-2 space-y-2">
                  <label className="block text-xs" style={muted}>
                    What is wrong with this message? Only ALLIO sees your report.
                    <textarea name="reportReason" rows={2} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} className="mt-1 w-full min-h-11 px-3 py-2 text-base md:text-sm" style={field} />
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={() => sendReport(m.id)} disabled={reason.trim().length < 10} className={btn} style={solid}>Send report</button>
                    <button type="button" onClick={() => setReporting(null)} className={btn} style={line}>Cancel</button>
                  </div>
                </div>
              ) : (
                <button type="button" onClick={() => { setReporting(m.id); setReason('') }} className="min-h-11 text-xs underline underline-offset-2" style={muted}>
                  Report
                </button>
              )}
            </MessageItem>
          ))}
        </ul>
      )}

      {thread?.state === 'read_only' && <p className="text-sm" style={muted}>This conversation is closed. You can still read it. Contact ALLIO if you need help.</p>}
      {thread?.state === 'open' && (
        <div className="space-y-2">
          <label className="block text-xs" style={muted}>
            Your message
            <textarea name="message" rows={3} value={draft} maxLength={MAX_MESSAGE} onChange={(e) => setDraft(e.target.value)} className="mt-1 w-full min-h-11 px-3 py-2 text-base md:text-sm resize-y" style={field} />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={sendText} disabled={!!busy || !draft.trim()} className={btn} style={solid}>
              {busy === 'text' && <Loader2 size={14} className="animate-spin" />}Send
            </button>
            {!askPin && (
              <button type="button" onClick={() => setAskPin(true)} disabled={!!busy} className={btn} style={line}>
                <MapPin size={14} />Share my location
              </button>
            )}
          </div>
          {askPin && (
            <div className="p-4 space-y-2" style={{ border: '1px solid #d6cfbf' }}>
              <p className="text-sm" style={{ color: '#3a362d', ...font }}>
                This sends where you are right now, once. It does not follow you. The other person can open it in Maps, and it cannot be taken back.
              </p>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={sendPin} disabled={!!busy} className={btn} style={solid}>
                  {busy === 'pin' && <Loader2 size={14} className="animate-spin" />}Share once
                </button>
                <button type="button" onClick={() => setAskPin(false)} disabled={busy === 'pin'} className={btn} style={line}>Not now</button>
              </div>
            </div>
          )}
        </div>
      )}
      {error && <p role="alert" data-send-error className="text-sm" style={{ color: '#8a3b2e', ...font }}>{error}</p>}
    </section>
  )
}
