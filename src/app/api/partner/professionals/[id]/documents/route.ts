import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { audit } from '@/lib/admin-auth'
import { storePrivateFile } from '@/lib/partners'
import { revalidateCatalog } from '@/lib/revalidate'
import { checkProfessionalUpload, fail, failFrom, loadOwnedProfessional, partnerSession } from '@/lib/professionals-server'

export const maxDuration = 60

// Add a document for one of your own professionals. A newer upload of the same
// kind replaces the older one for every check; the older one is kept on file.
// Not while they are under review, suspended or rejected.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const who = await partnerSession()
  if (who instanceof NextResponse) return who
  const { id } = await params
  const p = await loadOwnedProfessional(who.userId, id)
  if (!p) return fail('Not found', 404)
  if (['pending', 'suspended', 'rejected'].includes(p.status)) return fail('Documents cannot be changed while this professional is under review, suspended or rejected', 409)
  const form = await req.formData().catch(() => null)
  const file = form?.get('file')
  if (!(file instanceof File)) return fail('No file received')
  const kind = String(form?.get('kind') ?? '')
  try {
    const { issuedAt, expiresAt } = checkProfessionalUpload(kind, file, form?.get('issuedAt'), form?.get('expiresAt'))
    const stored = await storePrivateFile(`professional-docs/${id}`, file)
    const doc = await prisma.professionalDocument.create({
      data: {
        professionalId: id,
        kind,
        fileName: stored.fileName,
        contentType: file.type,
        size: file.size,
        storage: stored.storage,
        blobPathname: stored.blobPathname,
        data: stored.data ? new Uint8Array(stored.data) : null,
        issuedAt,
        expiresAt,
      },
      select: { id: true, kind: true, status: true, issuedAt: true, expiresAt: true },
    })
    await audit(who.userId, 'professional.document.add', id, { kind })
    // A replaced document stops counting as reviewed until ALLIO looks again.
    if (p.status === 'verified') revalidateCatalog()
    return NextResponse.json(doc, { status: 201 })
  } catch (e) {
    return failFrom(e)
  }
}
