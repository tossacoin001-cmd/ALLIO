import { NextResponse, after } from 'next/server'
import { failFrom, partnerSession } from '@/lib/professionals-server'
import { partnerArrive, partnerArrivalView } from '@/lib/arrival-server'
import { notifyConcern } from '@/lib/aftercare-server'

// The partner's side of arrival: on my way, arrived, the customer's code, check-out.
// It never returns the code.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await partnerSession()
  if (s instanceof NextResponse) return s
  const { id } = await params
  try {
    return NextResponse.json(await partnerArrivalView(s.userId, id), { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    return failFrom(e)
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await partnerSession()
  if (s instanceof NextResponse) return s
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  try {
    return NextResponse.json(await partnerArrive(s.userId, id, String(body.action ?? ''), body.code))
  } catch (e) {
    const concernId = (e as { concernId?: string }).concernId
    if (concernId) after(() => notifyConcern(concernId).catch((err) => console.error('Lockout alert failed:', err)))
    return failFrom(e)
  }
}
