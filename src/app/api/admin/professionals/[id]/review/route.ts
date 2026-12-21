import { NextResponse } from 'next/server'
import { can, getSession } from '@/lib/admin-auth'
import { REVIEW_ACTIONS, fail, failFrom, reviewProfessional, type ReviewAction } from '@/lib/professionals-server'

// ALLIO's decision on a professional: verify, ask for more, reject, suspend or
// reinstate. Only staff with the Applications area; nobody else can set a
// status, and every decision is logged with who made it and why.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession()
  if (!session) return fail('Sign in first', 401)
  if (!(await can(session.user.id, 'applications'))) return fail('Not allowed', 403)
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  const action = String(body.action ?? '') as ReviewAction
  if (!REVIEW_ACTIONS.includes(action)) return fail('Unknown action')
  try {
    return NextResponse.json({ status: await reviewProfessional(session.user.id, id, action, body.reason) })
  } catch (e) {
    return failFrom(e)
  }
}
