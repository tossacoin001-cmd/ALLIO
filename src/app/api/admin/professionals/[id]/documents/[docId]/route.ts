import { audit, can, getSession } from '@/lib/admin-auth'
import { prisma } from '@/lib/prisma'
import { documentResponse } from '@/lib/professionals-server'

// Staff with the Applications area can open a professional's document. Every
// view is written to the audit log. Anyone else gets a plain 404.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string; docId: string }> }) {
  const session = await getSession()
  if (!session) return new Response('Sign in first', { status: 401 })
  if (!(await can(session.user.id, 'applications'))) return new Response('Not found', { status: 404 })
  const { id, docId } = await params
  const doc = await prisma.professionalDocument.findFirst({ where: { id: docId, professionalId: id } })
  if (!doc) return new Response('Not found', { status: 404 })
  await audit(session.user.id, 'professional.document.view', doc.id, { kind: doc.kind, professionalId: id })
  return documentResponse(doc)
}
