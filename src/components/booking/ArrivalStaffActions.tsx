'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Loader2 } from 'lucide-react'

const field = { background: '#f4f0e8', border: '1px solid #d6cfbf', color: '#14130f', fontFamily: 'var(--font-inter)' }

// ALLIO support steps in: a fresh code, or confirming the start by phone. A
// reason is always needed, and goes on the record.
export default function ArrivalStaffActions({ bookingId, canConfirm }: { bookingId: string; canConfirm: boolean }) {
  const router = useRouter()
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function go(action: 'reissue' | 'confirm') {
    setError('')
    if (reason.trim().length < 10) { setError('Write the reason (a sentence) so it is on the record.'); return }
    setBusy(true)
    try {
      const res = await fetch(`/api/admin/bookings/${bookingId}/arrival`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, reason }) })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) { setError(d.error || 'That did not work'); return }
      toast.success(action === 'reissue' ? 'New code issued' : 'Start confirmed')
      setReason('')
      router.refresh()
    } finally {
      setBusy(false)
    }
  }
  const btn = 'inline-flex items-center justify-center gap-2 min-h-11 px-5 text-xs tracking-[0.14em] uppercase'
  return (
    <div className="mt-3 space-y-2">
      <label className="block text-xs" style={{ color: '#5e584c', fontFamily: 'var(--font-inter)' }}>
        Reason (kept on the record)
        <input name="reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} className="mt-1 w-full h-11 px-3 text-sm" style={field} />
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => go('reissue')} className={btn} style={{ border: '1px solid #14130f', color: '#14130f', fontFamily: 'var(--font-inter)' }}>{busy && <Loader2 size={14} className="animate-spin" />} Issue a new code</button>
        {canConfirm && <button type="button" disabled={busy} onClick={() => go('confirm')} className={btn} style={{ background: '#14130f', color: '#f4f0e8', fontFamily: 'var(--font-inter)' }}>Confirm start by phone</button>}
      </div>
      {error && <p className="text-sm" role="alert" style={{ color: '#8a3b2e', fontFamily: 'var(--font-inter)' }} data-arrival-error>{error}</p>}
    </div>
  )
}
