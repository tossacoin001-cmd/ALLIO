import { NextResponse } from 'next/server'
import { getSession } from '@/lib/admin-auth'
import { fail, failFrom } from '@/lib/professionals-server'
import { setPeople } from '@/lib/assignments-server'

// The booker says who receives the service and who meets the professional on site.
export async function PATCH(req: Request, { params }: { params: Promise<{ reference: string }> }) {
  const session = await getSession()
  if (!session) return fail('Sign in first', 401)
  const { reference } = await params
  const body = await req.json().catch(() => ({}))
  try {
    return NextResponse.json({ people: await setPeople(session.user.id, reference, body) })
  } catch (e) {
    return failFrom(e)
  }
}
