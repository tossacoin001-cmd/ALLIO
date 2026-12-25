import { NextResponse, after } from 'next/server'
import { getSession } from '@/lib/admin-auth'
import { fail, failFrom } from '@/lib/professionals-server'
import { asCustomer, notifyMessage, readThread, writeMessage } from '@/lib/messages-server'

export const maxDuration = 60

// The booker's side of the thread. Reading it marks it read.
export async function GET(_req: Request, { params }: { params: Promise<{ reference: string }> }) {
  const session = await getSession()
  if (!session) return fail('Sign in first', 401)
  const { reference } = await params
  try {
    return NextResponse.json(await readThread(await asCustomer(session.user.id, reference)), { headers: { 'Cache-Control': 'no-store' } })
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
    const viewer = await asCustomer(session.user.id, reference)
    const { id: messageId, sentAt } = await writeMessage(viewer, body && typeof body === 'object' ? body : {})
    if (sentAt) after(() => notifyMessage(viewer, sentAt).catch((e) => console.error('Message email failed:', e)))
    return NextResponse.json({ id: messageId }, { status: 201 })
  } catch (e) {
    return failFrom(e)
  }
}
