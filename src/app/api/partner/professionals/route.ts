import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { audit } from '@/lib/admin-auth'
import { cleanPerson, fail, failFrom, partnerSession, presentProfessional, professionalSelect } from '@/lib/professionals-server'

const MAX_PEOPLE = 50

// A partner's own professionals, and adding one. New people start as invited:
// approving the business never verifies anyone who works for it.
export async function GET() {
  const who = await partnerSession()
  if (who instanceof NextResponse) return who
  const rows = await prisma.professional.findMany({ where: { partnerUserId: who.userId }, select: professionalSelect, orderBy: { createdAt: 'asc' } })
  return NextResponse.json({ professionals: rows.map((p) => presentProfessional(p)) })
}

export async function POST(req: Request) {
  const who = await partnerSession()
  if (who instanceof NextResponse) return who
  const body = await req.json().catch(() => ({}))
  try {
    const data = cleanPerson(body)
    if ((await prisma.professional.count({ where: { partnerUserId: who.userId } })) >= MAX_PEOPLE) return fail('You have reached the limit of 50 professionals. Contact us to add more.', 409)
    const p = await prisma.professional.create({
      data: { partnerUserId: who.userId, name: data.name!, phone: data.phone ?? null, services: data.services! },
      select: professionalSelect,
    })
    await audit(who.userId, 'professional.create', p.id)
    return NextResponse.json(presentProfessional(p), { status: 201 })
  } catch (e) {
    return failFrom(e)
  }
}
