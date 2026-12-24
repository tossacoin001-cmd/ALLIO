import { NextResponse, after } from 'next/server'
import { getSession } from '@/lib/admin-auth'
import { fail, failFrom } from '@/lib/professionals-server'
import { reportMismatch } from '@/lib/arrival-server'
import { notifyConcern } from '@/lib/aftercare-server'

// "This is not my assigned person": withdraws the code and alerts ALLIO.
export async function POST(req: Request, { params }: { params: Promise<{ reference: string }> }) {
  const session = await getSession()
  if (!session) return fail('Sign in first', 401)
  const { reference } = await params
  const body = await req.json().catch(() => ({}))
  try {
    const { concernId } = await reportMismatch(session.user.id, reference, body.note)
    after(() => notifyConcern(concernId).catch((e) => console.error('Mismatch alert failed:', e)))
    return NextResponse.json({ ok: true })
  } catch (e) {
    return failFrom(e)
  }
}
