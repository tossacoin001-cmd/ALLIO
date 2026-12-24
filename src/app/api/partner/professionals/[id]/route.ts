import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { audit } from '@/lib/admin-auth'
import { cleanPerson, fail, failFrom, loadOwnedProfessional, partnerSession, presentProfessional, professionalSelect } from '@/lib/professionals-server'

const EDITABLE = ['name', 'phone', 'services']

// Edit one of your own professionals. A status can never be set here.
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const who = await partnerSession()
  if (who instanceof NextResponse) return who
  const { id } = await params
  if (!(await loadOwnedProfessional(who.userId, id))) return fail('Not found', 404)
  const body = await req.json().catch(() => ({}))
  const extra = Object.keys(body).filter((k) => !EDITABLE.includes(k))
  if (extra.length) return fail(`You cannot change ${extra.join(', ')} here`, 400)
  try {
    const data = cleanPerson(body, true)
    const p = await prisma.professional.update({ where: { id }, data, select: professionalSelect })
    await audit(who.userId, 'professional.update', id)
    return NextResponse.json(presentProfessional(p))
  } catch (e) {
    return failFrom(e)
  }
}
