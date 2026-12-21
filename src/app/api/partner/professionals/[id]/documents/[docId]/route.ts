import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { documentResponse, fail, loadOwnedProfessional, partnerSession } from '@/lib/professionals-server'

// A partner can open the files they uploaded for their own people.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string; docId: string }> }) {
  const who = await partnerSession()
  if (who instanceof NextResponse) return who
  const { id, docId } = await params
  if (!(await loadOwnedProfessional(who.userId, id))) return fail('Not found', 404)
  const doc = await prisma.professionalDocument.findFirst({ where: { id: docId, professionalId: id } })
  if (!doc) return fail('Not found', 404)
  return documentResponse(doc)
}
