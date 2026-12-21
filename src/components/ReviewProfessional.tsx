'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Loader2 } from 'lucide-react'

const box = { background: '#fbf9f4', border: '1px solid #d6cfbf', color: '#14130f', fontFamily: 'var(--font-inter)' }
const btn = 'inline-flex items-center justify-center gap-2 min-h-11 px-4 text-xs tracking-[0.14em] uppercase disabled:opacity-50'

type Action = 'verify' | 'request_info' | 'reject' | 'suspend' | 'reinstate'
const NEEDS_REASON: Action[] = ['request_info', 'reject', 'suspend']

// ALLIO's decision on one professional. The reason is written to the log, and
// shown to the partner when asking for more or rejecting.
export default function ReviewProfessional({ id, status }: { id: string; status: string }) {
  const router = useRouter()
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState<Action | null>(null)

  const available: Action[] =
    status === 'pending' ? ['verify', 'request_info', 'reject'] : status === 'needs_review' ? ['reject'] : status === 'verified' ? ['suspend'] : status === 'suspended' ? ['reinstate'] : []
  if (!available.length) return null

  async function act(action: Action) {
    if (NEEDS_REASON.includes(action) && !reason.trim()) return toast.error('Write the reason first.')
    setBusy(action)
    try {
      const res = await fetch(`/api/admin/professionals/${id}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, reason }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.missing?.length ? `${data.error}: ${data.missing.join('; ')}` : data.error)
      toast.success('Done.')
      setReason('')
      router.refresh()
    } catch (err) {
      toast.error((err as Error).message || 'Something went wrong.')
    } finally {
      setBusy(null)
    }
  }

  const label: Record<Action, string> = { verify: 'Verify', request_info: 'Ask for more', reject: 'Reject', suspend: 'Suspend', reinstate: 'Reinstate' }
  return (
    <div className="space-y-3 pt-3" style={{ borderTop: '1px solid #d6cfbf' }}>
      <label className="block">
        <span className="block text-xs mb-1" style={{ color: '#5e584c', fontFamily: 'var(--font-inter)' }}>
          Reason (needed to ask for more, reject or suspend)
        </span>
        <textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} className="w-full px-3 py-2 text-sm focus:outline-none resize-y" style={box} />
      </label>
      <div className="flex flex-wrap gap-2">
        {available.map((a) => (
          <button
            key={a}
            type="button"
            disabled={!!busy}
            onClick={() => act(a)}
            className={btn}
            style={a === 'verify' || a === 'reinstate' ? { background: '#14130f', color: '#f4f0e8', fontFamily: 'var(--font-inter)' } : { border: `1px solid ${a === 'request_info' ? 'rgba(232,168,76,0.5)' : 'rgba(138,59,46,0.4)'}`, color: a === 'request_info' ? '#7a5c24' : '#8a3b2e', fontFamily: 'var(--font-inter)' }}
          >
            {busy === a && <Loader2 size={14} className="animate-spin" />} {label[a]}
          </button>
        ))}
      </div>
    </div>
  )
}
