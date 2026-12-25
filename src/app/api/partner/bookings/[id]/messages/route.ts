import { NextResponse, after } from 'next/server'
import { failFrom, partnerSession } from '@/lib/professionals-server'
import { asPartner, notifyMessage, readThread, writeMessage } from '@/lib/messages-server'

export const maxDuration = 60

// The partner's side of the thread. Reading it marks it read.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await partnerSession()
  if (s instanceof NextResponse) return s
  const { id } = await params
  try {
    return NextResponse.json(await readThread(await asPartner(s.userId, id)), { headers: { 'Cache-Control': 'no-store' } })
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
    const viewer = await asPartner(s.userId, id)
    const { id: messageId, sentAt } = await writeMessage(viewer, body && typeof body === 'object' ? body : {})
    if (sentAt) after(() => notifyMessage(viewer, sentAt).catch((e) => console.error('Message email failed:', e)))
    return NextResponse.json({ id: messageId }, { status: 201 })
  } catch (e) {
    return failFrom(e)
  }
}
