import { NextResponse, after } from 'next/server'
import { failFrom, partnerSession } from '@/lib/professionals-server'
import { notifyProposal, partnerView, proposeAssignment, withdrawProposal } from '@/lib/assignments-server'

// The partner's side of "who is coming" on one session booking.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await partnerSession()
  if (s instanceof NextResponse) return s
  const { id } = await params
  try {
    return NextResponse.json(await partnerView(s.userId, id))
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
    const r = await proposeAssignment(s.userId, id, String(body.professionalId ?? ''))
    after(() => notifyProposal(id, r.professionalName, r.approval).catch((e) => console.error('Assignment email failed:', e)))
    return NextResponse.json({ assignment: { id: r.row.id, status: r.row.status } }, { status: 201 })
  } catch (e) {
    return failFrom(e)
  }
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await partnerSession()
  if (s instanceof NextResponse) return s
  const { id } = await params
  try {
    await withdrawProposal(s.userId, id)
    return NextResponse.json({ ok: true })
  } catch (e) {
    return failFrom(e)
  }
}
