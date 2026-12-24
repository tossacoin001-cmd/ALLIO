import Link from 'next/link'
import type { Metadata } from 'next'
import AdminNavbar from '@/components/AdminNavbar'
import ReviewProfessional from '@/components/ReviewProfessional'
import { requireArea } from '@/lib/admin-auth'
import { prisma } from '@/lib/prisma'
import { PROFESSIONAL_STATUSES, documentLabel, effectiveStatus, latestPerKind, missingForVerification, credentialExpiry } from '@/lib/professionals'
import { professionalSelect } from '@/lib/professionals-server'
import { findSubcategory } from '@/lib/taxonomy'

export const metadata: Metadata = { title: 'Professionals | Admin' }
export const dynamic = 'force-dynamic'

const LABEL: Record<string, string> = {
  invited: 'Invited',
  pending: 'Awaiting review',
  needs_review: 'More info needed',
  verified: 'Verified',
  expired: 'Expired',
  suspended: 'Suspended',
  rejected: 'Rejected',
}
const muted = { color: '#5e584c', fontFamily: 'var(--font-inter)' }
const date = (d: Date | null) => (d ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '')

// The review queue for named professionals: who is waiting, what is on file,
// and ALLIO's decision. Opening a document is logged.
export default async function ProfessionalsQueue({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  await requireArea('applications')
  const { status } = await searchParams
  const filter = status && LABEL[status] ? status : 'pending'
  const [rows, counts] = await Promise.all([
    prisma.professional.findMany({ where: { status: filter }, select: { ...professionalSelect, partnerUserId: true }, orderBy: [{ submittedAt: 'asc' }, { createdAt: 'asc' }] }),
    prisma.professional.groupBy({ by: ['status'], _count: { _all: true } }),
  ])
  const brands = new Map(
    (await prisma.partnerProfile.findMany({ where: { userId: { in: [...new Set(rows.map((r) => r.partnerUserId))] } }, select: { userId: true, brandName: true } })).map((b) => [b.userId, b.brandName])
  )
  const countOf = (s: string) => counts.find((c) => c.status === s)?._count._all ?? 0
  const now = new Date()

  return (
    <div style={{ background: '#f4f0e8', minHeight: '100vh' }}>
      <AdminNavbar role="admin" />
      <div className="pt-28 md:pt-32 pb-8 px-5 md:px-12" style={{ borderBottom: '1px solid rgba(20,19,15,0.14)' }}>
        <div className="max-w-6xl mx-auto">
          <p className="text-xs tracking-[0.3em] uppercase mb-3" style={{ color: '#7a5c24', fontFamily: 'var(--font-inter)' }}>
            Partner programme
          </p>
          <h1 className="text-3xl md:text-4xl" style={{ fontFamily: 'var(--font-playfair)', color: '#14130f' }}>
            Professionals
          </h1>
          <p className="mt-2 text-sm max-w-2xl" style={muted}>
            Each person who may come to a client. Approving a business does not verify its people; verify each one here, once their documents are on file and current.
          </p>
        </div>
      </div>
      <div className="max-w-6xl mx-auto px-5 md:px-12 py-8 space-y-6">
        <nav className="flex flex-wrap gap-2" aria-label="Filter by status">
          {PROFESSIONAL_STATUSES.map((s) => (
            <Link
              key={s}
              href={`/admin/professionals?status=${s}`}
              className="inline-flex items-center gap-2 min-h-11 px-4 text-xs tracking-[0.12em] uppercase"
              style={{ border: `1px solid ${filter === s ? '#14130f' : '#d6cfbf'}`, color: filter === s ? '#7a5c24' : '#5e584c', fontFamily: 'var(--font-inter)' }}
            >
              {LABEL[s]} <span style={muted}>{countOf(s)}</span>
            </Link>
          ))}
        </nav>
        {rows.length === 0 ? (
          <p className="py-16 text-center text-sm" style={muted}>
            Nothing here.
          </p>
        ) : (
          <ul className="space-y-4">
            {rows.map((p) => {
              const shown = effectiveStatus(p, now)
              const missing = missingForVerification(p, now)
              return (
                <li key={p.id} className="p-5 space-y-3 lux-card">
                  <div className="flex flex-col md:flex-row md:items-start justify-between gap-2">
                    <div>
                      <p className="text-lg" style={{ fontFamily: 'var(--font-playfair)', color: '#14130f' }}>
                        {p.name}
                      </p>
                      <p className="text-sm" style={muted}>
                        {brands.get(p.partnerUserId) ?? 'Partner'} · {p.services.map((s) => findSubcategory('private_services', s)?.label ?? s).join(', ')}
                        {p.phone ? ` · ${p.phone}` : ''}
                      </p>
                    </div>
                    <span className="text-xs tracking-[0.12em] uppercase" style={{ color: shown === 'verified' ? '#2f6b45' : '#7a5c24', fontFamily: 'var(--font-inter)' }}>
                      {LABEL[shown]}
                      {p.submittedAt && ` · sent ${date(p.submittedAt)}`}
                    </span>
                  </div>
                  {p.statusReason && (
                    <p className="text-sm" style={muted}>
                      Reason on file: {p.statusReason}
                    </p>
                  )}
                  <ul className="text-sm space-y-1" style={muted}>
                    {latestPerKind(p.documents).map((d) => {
                      const e = credentialExpiry(d)
                      return (
                        <li key={d.id}>
                          <a href={`/api/admin/professionals/${p.id}/documents/${d.id}`} target="_blank" rel="noopener" className="underline underline-offset-2" style={{ color: '#7a5c24' }}>
                            {documentLabel(d.kind)}
                          </a>
                          {d.issuedAt ? ` · issued ${date(d.issuedAt)}` : ''}
                          {e ? ` · runs out ${date(e)}` : ''}
                          {d.status === 'approved' ? ' · reviewed' : ''}
                        </li>
                      )
                    })}
                  </ul>
                  {missing.length > 0 && (
                    <p className="text-sm" style={{ color: '#8a3b2e', fontFamily: 'var(--font-inter)' }}>
                      Not ready to verify: {missing.join('; ')}.
                    </p>
                  )}
                  <ReviewProfessional id={p.id} status={p.status} />
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}
