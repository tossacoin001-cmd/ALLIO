import { NextResponse } from 'next/server'
import { getSession } from '@/lib/admin-auth'
import { fail, failFrom } from '@/lib/professionals-server'
import { customerArrival } from '@/lib/arrival-server'

// The booker's Arrival Pass: who is coming and, inside the window, the code.
export async function GET(_req: Request, { params }: { params: Promise<{ reference: string }> }) {
  const session = await getSession()
  if (!session) return fail('Sign in first', 401)
  const { reference } = await params
  try {
    return NextResponse.json(await customerArrival(session.user.id, reference), { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    return failFrom(e)
  }
}
