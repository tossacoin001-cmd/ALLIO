'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Loader2 } from 'lucide-react'

export type PersonView = {
  id: string
  name: string
  phone: string | null
  services: string[]
  status: string
  reason: string | null
  missing: string[]
  documents: { id: string; kind: string; status: string; issuedAt: string | null; expiresAt: string | null }[]
}

const KINDS: { kind: string; label: string }[] = [
  { kind: 'government_id', label: 'Government ID' },
  { kind: 'photo', label: 'Photo of the professional' },
  { kind: 'police_clearance', label: 'Police character certificate' },
  { kind: 'trade_certificate', label: 'Training or certification' },
]
const STATUS: Record<string, string> = {
  invited: 'Add documents, then send for review',
  pending: 'With our team for review',
  needs_review: 'We need something more',
  verified: 'Verified',
  expired: 'A document has expired: upload the current one',
  suspended: 'Suspended',
  rejected: 'Not approved',
}
const box = { background: '#fbf9f4', border: '1px solid #d6cfbf', color: '#14130f', fontFamily: 'var(--font-inter)' }
const muted = { color: '#5e584c', fontFamily: 'var(--font-inter)' }
const btn = 'inline-flex items-center justify-center gap-2 min-h-11 px-4 text-xs tracking-[0.14em] uppercase disabled:opacity-50'

async function call(url: string, init?: RequestInit) {
  const res = await fetch(url, init)
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.missing?.length ? `${data.error}: ${data.missing.join('; ')}` : data.error || 'Something went wrong')
  return data
}

export default function PartnerProfessionals({ people, services, graceNote }: { people: PersonView[]; services: { key: string; label: string }[]; graceNote: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [picked, setPicked] = useState<string[]>([])

  async function run(key: string, fn: () => Promise<unknown>, done: string) {
    setBusy(key)
    try {
      await fn()
      toast.success(done)
      router.refresh()
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setBusy(null)
    }
  }

  async function add(e: React.FormEvent) {
    e.preventDefault()
    await run('add', async () => {
      await call('/api/partner/professionals', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, phone, services: picked }) })
      setName(''); setPhone(''); setPicked([])
    }, 'Added. Now upload their documents.')
  }

  async function upload(id: string, e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const data = new FormData(form)
    if (!(data.get('file') as File)?.size) return toast.error('Choose a file first.')
    await run(`up-${id}`, async () => {
      await call(`/api/partner/professionals/${id}/documents`, { method: 'POST', body: data })
      form.reset()
    }, 'Uploaded.')
  }

  return (
    <div className="space-y-8">
      <p className="text-sm" style={muted}>{graceNote}</p>
      {people.length === 0 && <p className="text-sm" style={muted}>No professionals yet. Add yourself, and anyone else who will come to clients.</p>}
      <ul className="space-y-4">
        {people.map((p) => {
          const editable = ['invited', 'needs_review', 'expired', 'verified'].includes(p.status)
          const canSubmit = ['invited', 'needs_review', 'expired'].includes(p.status)
          return (
            <li key={p.id} className="p-5 space-y-3 lux-card">
              <div className="flex flex-col md:flex-row md:items-start justify-between gap-2">
                <div>
                  <p className="text-lg" style={{ fontFamily: 'var(--font-playfair)', color: '#14130f' }}>{p.name}</p>
                  <p className="text-sm" style={muted}>{p.services.map((s) => services.find((x) => x.key === s)?.label ?? s).join(', ')}</p>
                </div>
                <span className="text-xs tracking-[0.12em] uppercase" style={{ color: p.status === 'verified' ? '#2f6b45' : '#7a5c24', fontFamily: 'var(--font-inter)' }}>{STATUS[p.status] ?? p.status}</span>
              </div>
              {p.reason && <p className="text-sm" style={muted}>Our note: {p.reason}</p>}
              {p.documents.length > 0 && (
                <ul className="text-sm space-y-1" style={muted}>
                  {KINDS.flatMap((k) => {
                    const d = p.documents.find((x) => x.kind === k.kind)
                    return d ? [(
                      <li key={d.id}>
                        <a href={`/api/partner/professionals/${p.id}/documents/${d.id}`} target="_blank" rel="noopener" className="underline underline-offset-2" style={{ color: '#7a5c24' }}>{k.label}</a>
                        {d.expiresAt ? ` · runs out ${new Date(d.expiresAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}` : ''}
                      </li>
                    )] : []
                  })}
                </ul>
              )}
              {p.missing.length > 0 && <p className="text-sm" style={{ color: '#8a3b2e', fontFamily: 'var(--font-inter)' }}>Still needed: {p.missing.join('; ')}.</p>}
              {editable && (
                <form onSubmit={(e) => upload(p.id, e)} className="grid grid-cols-1 md:grid-cols-5 gap-2 items-end">
                  <label className="text-xs md:col-span-1" style={muted}>Document
                    <select name="kind" className="mt-1 w-full px-3 min-h-11 text-sm" style={box}>{KINDS.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}</select>
                  </label>
                  <label className="text-xs md:col-span-1" style={muted}>File (PDF or photo, under 4MB)
                    <input name="file" type="file" accept="application/pdf,image/*" className="mt-1 w-full text-sm" />
                  </label>
                  <label className="text-xs" style={muted}>Issued on (certificates)
                    <input name="issuedAt" type="date" className="mt-1 w-full px-3 min-h-11 text-sm" style={box} />
                  </label>
                  <label className="text-xs" style={muted}>Runs out on (if it says)
                    <input name="expiresAt" type="date" className="mt-1 w-full px-3 min-h-11 text-sm" style={box} />
                  </label>
                  <button type="submit" disabled={!!busy} className={btn} style={{ border: '1px solid #14130f', color: '#14130f', fontFamily: 'var(--font-inter)' }}>
                    {busy === `up-${p.id}` && <Loader2 size={14} className="animate-spin" />} Upload
                  </button>
                </form>
              )}
              {canSubmit && (
                <button type="button" disabled={!!busy || p.missing.length > 0} onClick={() => run(`sub-${p.id}`, () => call(`/api/partner/professionals/${p.id}/submit`, { method: 'POST' }), 'Sent for review.')} className={btn} style={{ background: '#14130f', color: '#f4f0e8', fontFamily: 'var(--font-inter)' }}>
                  {busy === `sub-${p.id}` && <Loader2 size={14} className="animate-spin" />} Send for review
                </button>
              )}
            </li>
          )
        })}
      </ul>
      <form onSubmit={add} className="p-5 space-y-3 lux-card">
        <p className="text-xs tracking-[0.16em] uppercase" style={{ color: '#7a5c24', fontFamily: 'var(--font-inter)' }}>Add a professional</p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <label className="text-xs" style={muted}>Full name<input value={name} onChange={(e) => setName(e.target.value)} required className="mt-1 w-full px-3 min-h-11 text-sm" style={box} /></label>
          <label className="text-xs" style={muted}>Phone (optional)<input value={phone} onChange={(e) => setPhone(e.target.value)} className="mt-1 w-full px-3 min-h-11 text-sm" style={box} /></label>
        </div>
        <fieldset className="flex flex-wrap gap-x-5 gap-y-2">
          <legend className="text-xs mb-1" style={muted}>What they do</legend>
          {services.map((s) => (
            <label key={s.key} className="flex items-center gap-2 text-sm" style={muted}>
              <input type="checkbox" checked={picked.includes(s.key)} onChange={(e) => setPicked(e.target.checked ? [...picked, s.key] : picked.filter((k) => k !== s.key))} /> {s.label}
            </label>
          ))}
        </fieldset>
        <button type="submit" disabled={!!busy || !name.trim() || !picked.length} className={btn} style={{ background: '#14130f', color: '#f4f0e8', fontFamily: 'var(--font-inter)' }}>
          {busy === 'add' && <Loader2 size={14} className="animate-spin" />} Add
        </button>
      </form>
    </div>
  )
}
