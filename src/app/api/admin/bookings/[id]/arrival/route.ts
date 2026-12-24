import { NextResponse } from 'next/server'
import { requireStaffApi } from '@/lib/admin-auth'
import { failFrom } from '@/lib/professionals-server'
import { staffArrival } from '@/lib/arrival-server'

// ALLIO support steps in: a new code, or confirming the start by phone.
// Admin or the bookings team only, always with a reason that goes on the record.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const staff = await requireStaffApi()
  if (!staff) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (staff.role === 'partner') return NextResponse.json({ error: 'Unauthorized' }, { status: 403 })
  if (!(staff.role === 'admin' || (staff.role === 'team' && staff.areas.includes('bookings')))) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 })
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  try {
    await staffArrival(staff.userId, id, String(body.action ?? ''), body.reason)
    return NextResponse.json({ ok: true })
  } catch (e) {
    return failFrom(e)
  }
}
