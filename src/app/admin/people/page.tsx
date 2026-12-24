import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import AdminNavbar from '@/components/AdminNavbar'
import PartnerProfessionals from '@/components/PartnerProfessionals'
import { requireStaff } from '@/lib/admin-auth'
import { prisma } from '@/lib/prisma'
import { GRACE_DAYS, GRACE_STARTS, graceEndsAt } from '@/lib/professionals'
import { presentProfessional, professionalSelect } from '@/lib/professionals-server'
import { SUBCATEGORIES } from '@/lib/taxonomy'

export const metadata: Metadata = { title: 'My professionals' }
export const dynamic = 'force-dynamic'

// A partner's own people: who may come to clients, what is on file for each,
// and where each stands with ALLIO's review.
export default async function PeoplePage() {
  const { userId, role } = await requireStaff()
  if (role !== 'partner') redirect('/admin')
  const rows = await prisma.professional.findMany({ where: { partnerUserId: userId }, select: professionalSelect, orderBy: { createdAt: 'asc' } })
  const people = rows.map((r) => presentProfessional(r)).map((p) => ({
    id: p.id,
    name: p.name,
    phone: p.phone,
    services: p.services,
    status: p.status,
    reason: p.reason,
    missing: p.missing,
    documents: p.documents.map((d) => ({ id: d.id, kind: d.kind, status: d.status, issuedAt: d.issuedAt?.toISOString() ?? null, expiresAt: d.expiresAt?.toISOString() ?? null })),
  }))
  const by = graceEndsAt(GRACE_STARTS).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
  return (
    <div style={{ background: '#f4f0e8', minHeight: '100vh' }}>
      <AdminNavbar role="partner" />
      <div className="pt-28 md:pt-32 pb-8 px-5 md:px-12" style={{ borderBottom: '1px solid rgba(20,19,15,0.14)' }}>
        <div className="max-w-5xl mx-auto">
          <p className="text-xs tracking-[0.3em] uppercase mb-3" style={{ color: '#7a5c24', fontFamily: 'var(--font-inter)' }}>Private services</p>
          <h1 className="text-3xl md:text-4xl" style={{ fontFamily: 'var(--font-playfair)', color: '#14130f' }}>My professionals</h1>
        </div>
      </div>
      <div className="max-w-5xl mx-auto px-5 md:px-12 py-8">
        <PartnerProfessionals
          people={people}
          services={SUBCATEGORIES.private_services.map((s) => ({ key: s.key, label: s.label }))}
          graceNote={`Add each person who will come to a client, with their documents. Our team reviews every one. Listings show what we checked for verified professionals, and no badge until then. Current partners have ${GRACE_DAYS} days, until ${by}, to add their people.`}
        />
      </div>
    </div>
  )
}
