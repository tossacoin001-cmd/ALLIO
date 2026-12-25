import { NextResponse, after } from 'next/server'
import { failFrom, partnerSession } from '@/lib/professionals-server'
import { asPartner, reportMessage } from '@/lib/messages-server'
import { notifyConcern } from '@/lib/aftercare-server'

export const maxDuration = 60

// Report the other side's message to ALLIO. The writer is not told.
export async function POST(req: Request, { params }: { params: Promise<{ id: string; messageId: string }> }) {
  const s = await partnerSession()
  if (s instanceof NextResponse) return s
  const { id, messageId } = await params
  const body = await req.json().catch(() => ({}))
  try {
    const concernId = await reportMessage(await asPartner(s.userId, id), messageId, body?.reason)
    if (concernId) after(() => notifyConcern(concernId).catch((e) => console.error('Report alert failed:', e)))
    return NextResponse.json({ ok: true })
  } catch (e) {
    return failFrom(e)
  }
}
