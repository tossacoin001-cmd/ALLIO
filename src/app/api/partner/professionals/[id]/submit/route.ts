import { NextResponse } from 'next/server'
import { failFrom, partnerSession, submitProfessional } from '@/lib/professionals-server'

// Send a professional to ALLIO for review. Refused, with the list of what is
// missing, until every required document is on file and current.
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const who = await partnerSession()
  if (who instanceof NextResponse) return who
  const { id } = await params
  try {
    return NextResponse.json({ status: await submitProfessional(who.userId, id) })
  } catch (e) {
    return failFrom(e)
  }
}
