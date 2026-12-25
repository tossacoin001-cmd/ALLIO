import { NextResponse } from 'next/server'
import { requireStaffApi } from '@/lib/admin-auth'
import { failFrom } from '@/lib/professionals-server'
import { staffThread } from '@/lib/messages-server'

// The only way ALLIO staff can read a thread: admin or the bookings team, with
// a reason that goes on the audit log. A POST, so a link can never open one.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const staff = await requireStaffApi()
  if (!staff) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!(staff.role === 'admin' || (staff.role === 'team' && staff.areas.includes('bookings')))) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 })
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  try {
    return NextResponse.json(await staffThread(staff.userId, id, body?.reason), { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    return failFrom(e)
  }
}
