import { NextResponse, after } from 'next/server'
import { getSession } from '@/lib/admin-auth'
import { fail, failFrom } from '@/lib/professionals-server'
import { asCustomer, reportMessage } from '@/lib/messages-server'
import { notifyConcern } from '@/lib/aftercare-server'

export const maxDuration = 60

// Report the other side's message to ALLIO. The writer is not told.
export async function POST(req: Request, { params }: { params: Promise<{ reference: string; messageId: string }> }) {
  const session = await getSession()
  if (!session) return fail('Sign in first', 401)
  const { reference, messageId } = await params
  const body = await req.json().catch(() => ({}))
  try {
    const concernId = await reportMessage(await asCustomer(session.user.id, reference), messageId, body?.reason)
    if (concernId) after(() => notifyConcern(concernId).catch((e) => console.error('Report alert failed:', e)))
    return NextResponse.json({ ok: true })
  } catch (e) {
    return failFrom(e)
  }
}
