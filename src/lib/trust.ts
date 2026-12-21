// What ALLIO asks of partners and what it may claim about them, in one place.
// Rule: only say we checked what we actually checked.
//
// 'launch'   joining is kept easy; a police character certificate is optional.
// 'verified' the certificate is required. Switch TRUST_STAGE when ALLIO is
//            ready to collect and check it.
export type TrustStage = 'launch' | 'verified'

export const TRUST_STAGE = 'launch' as TrustStage

export function requiresPoliceCertificate(stage: TrustStage = TRUST_STAGE): boolean {
  return stage === 'verified'
}

// The line a customer sees about the professional coming to them. Null when
// there is no approved application, so there is nothing to say.
export function professionalClaim({ applicationApproved, documentsOnFile }: { applicationApproved: boolean; documentsOnFile: string[] }): string | null {
  if (!applicationApproved) return null
  return documentsOnFile.includes('police_clearance')
    ? 'Application reviewed by ALLIO. Police character certificate on file.'
    : 'Application reviewed by ALLIO.'
}
