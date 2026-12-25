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

// 'slow': still running, just taking its time. 'action': Cloudflare wants a tick.
export type CaptchaStatus = 'off' | 'loading' | 'slow' | 'action' | 'ready' | 'failed'

const SLOW_AFTER_MS = 12_000
const GIVE_UP_AFTER_MS = 120_000
export const MAX_LOAD_FAILURES = 4
const MAX_CHECK_ERRORS = 5

// Where a check that has not passed yet stands. Slow is not failed: on a slow
// connection or a busy computer it often passes after a minute.
export function captchaPhase(a: { elapsedMs: number; loadFailures: number; checkErrors: number }): 'loading' | 'slow' | 'failed' {
  if (a.loadFailures >= MAX_LOAD_FAILURES || a.checkErrors >= MAX_CHECK_ERRORS || a.elapsedMs >= GIVE_UP_AFTER_MS) return 'failed'
  return a.elapsedMs >= SLOW_AFTER_MS ? 'slow' : 'loading'
}

// Cloudflare error codes that waiting cannot fix (wrong key or address,
// unsupported browser). Everything else it retries by itself.
export const captchaErrorIsFinal = (code: unknown): boolean => /^(110[1245]\d\d|4000[27]0)$/.test(String(code ?? ''))

export type CaptchaGate = { canSubmit: boolean; label: string | null; notice: string | null; canRetry: boolean }

// Whether the submit button may be pressed, and what to tell the person.
export function captchaGate(status: CaptchaStatus): CaptchaGate {
  switch (status) {
    case 'loading':
      return { canSubmit: false, label: 'Checking…', notice: null, canRetry: false }
    case 'slow':
      return { canSubmit: false, label: 'Checking…', notice: 'Still checking your connection. This can take a little longer on a slow network. You can fill in your details while you wait.', canRetry: false }
    case 'action':
      return { canSubmit: false, label: 'One quick tick', notice: 'Please tick the box above to continue.', canRetry: false }
    case 'failed':
      return { canSubmit: false, label: 'Security check needed', notice: 'We could not finish the security check. Please try again. If it keeps happening, reload the page or try another browser, or message us and we will help you in.', canRetry: true }
    default:
      return { canSubmit: true, label: null, notice: null, canRetry: false }
  }
}
