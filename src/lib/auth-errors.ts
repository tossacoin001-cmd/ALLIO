// What a person is told when sign-in, sign-up or a password reset fails.
// Pure: no browser, no server. Before this, every failure except "too many
// tries" was shown as "Email or password is incorrect" (sign-in) or "Something
// went wrong" (reset), so someone whose human check had not finished, or who
// hit a fault on our side, was told their password was wrong.

export type AuthAction = 'sign-in' | 'sign-up' | 'reset-request' | 'reset'
type Err = { status?: number; code?: string; message?: string } | null | undefined

const CAPTCHA_CODES = ['MISSING_RESPONSE', 'VERIFICATION_FAILED']

// The human check (Cloudflare Turnstile) refused or never received a token.
export function isCaptchaError(err: Err): boolean {
  if (!err) return false
  if (err.code && CAPTCHA_CODES.some((c) => err.code === c || err.code!.startsWith(`${c}`))) return true
  return /captcha/i.test(err.message ?? '')
}

const CHECK_MESSAGE = 'The security check did not complete. Reload the page and try again. If it keeps failing, turn off content blockers, or try another browser or network.'

export function authErrorMessage(action: AuthAction, err: Err): string {
  const status = err?.status
  if (status === 429) {
    if (action === 'reset-request') return 'Too many requests. Please wait a few minutes.'
    return 'Too many attempts. Please wait a minute and try again.'
  }
  if (isCaptchaError(err)) return CHECK_MESSAGE
  if (action === 'sign-in' && err?.code === 'INVALID_EMAIL_OR_PASSWORD') return 'Email or password is incorrect.'
  // Our side, or no connection at all (no status): never the person's fault.
  if (!status || status >= 500) {
    if (action === 'reset-request') return 'We could not send the email just now. Please try again in a few minutes.'
    return 'We could not reach ALLIO just now. Check your connection and try again in a moment.'
  }
  switch (action) {
    case 'sign-in':
      if (status === 401 || err?.code === 'INVALID_EMAIL_OR_PASSWORD') return 'Email or password is incorrect.'
      return 'We could not sign you in. Please try again.'
    case 'sign-up':
      if (err?.code?.startsWith('USER_ALREADY_EXISTS')) return 'An account with this email already exists. Sign in instead.'
      return 'We could not create your account. Please check your details and try again.'
    case 'reset':
      return 'This reset link is invalid or has expired. Please request a new one.'
    default:
      return 'Something went wrong. Please try again.'
  }
}

export type CaptchaStatus = 'off' | 'loading' | 'ready' | 'failed'

// Whether the submit button may be pressed, and what to tell the person.
export function captchaGate(status: CaptchaStatus): { canSubmit: boolean; label: string | null; notice: string | null } {
  if (status === 'loading') return { canSubmit: false, label: 'Checking…', notice: null }
  if (status === 'failed') {
    return { canSubmit: false, label: 'Security check needed', notice: 'The security check could not load. Reload the page, turn off content blockers, or try another browser or network. You can also message us and we will help you in.' }
  }
  return { canSubmit: true, label: null, notice: null }
}
