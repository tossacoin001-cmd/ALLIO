import { NextResponse } from 'next/server'
import { getSession } from '@/lib/admin-auth'
import { fail, failFrom } from '@/lib/professionals-server'
import { customerState, decideAssignment } from '@/lib/assignments-server'

// The booker sees who is coming and answers a proposed change.
export async function GET(_req: Request, { params }: { params: Promise<{ reference: string }> }) {
  const session = await getSession()
  if (!session) return fail('Sign in first', 401)
  const { reference } = await params
  try {
    return NextResponse.json(await customerState(session.user.id, reference))
  } catch (e) {
    return failFrom(e)
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ reference: string }> }) {
  const session = await getSession()
  if (!session) return fail('Sign in first', 401)
  const { reference } = await params
  const body = await req.json().catch(() => ({}))
  try {
    await decideAssignment(session.user.id, reference, String(body.decision ?? ''), body.reason)
    return NextResponse.json({ ok: true })
  } catch (e) {
    return failFrom(e)
  }
}
