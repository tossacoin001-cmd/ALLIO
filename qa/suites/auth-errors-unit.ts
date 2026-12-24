// T-034, pure: what a person is told when sign-in or a password reset fails.
// Written before the fix, so it fails until it is done.
// Run: npx tsx qa/suites/auth-errors-unit.ts
//
// The bug this guards: every failure other than "too many tries" was shown as
// "Email or password is incorrect" (sign-in) or "Something went wrong" (reset),
// so a person whose human check did not load, or whose request hit a server
// fault, was told their password was wrong and could not tell what to do.
import { existsSync } from 'node:fs'

let pass = 0, fail = 0
const check = (n: string, ok: boolean, x: unknown = '') => (ok ? (pass++, console.log(`  PASS ${n}`)) : (fail++, console.log(`  FAIL ${n} ${typeof x === 'string' ? x : JSON.stringify(x)}`)))
const load = async <T>(p: string): Promise<T | null> => { try { return (await import(p)) as T } catch (e) { console.log(`  (could not load ${p}: ${(e as Error).message.split('\n')[0]})`); return null } }

type Err = { status?: number; code?: string; message?: string } | null | undefined
type Action = 'sign-in' | 'sign-up' | 'reset-request' | 'reset'
type Lib = {
  authErrorMessage: (action: Action, err: Err) => string
  isCaptchaError: (err: Err) => boolean
  captchaGate: (status: 'off' | 'loading' | 'ready' | 'failed') => { canSubmit: boolean; label: string | null; notice: string | null }
}

async function main() {
  console.log('0. Where it lives')
  check('src/lib/auth-errors.ts exists', existsSync('src/lib/auth-errors.ts'))
  const lib = await load<Lib>('../../src/lib/auth-errors.ts')
  if (!lib) { console.log(`${pass} passed, ${fail + 1} failed`); process.exit(1) }
  const m = lib.authErrorMessage

  console.log('1. Telling the human check apart from a wrong password')
  const missing = { status: 400, code: 'MISSING_RESPONSE', message: 'Missing CAPTCHA response' }
  const failed = { status: 400, code: 'VERIFICATION_FAILED', message: 'Captcha verification failed' }
  check('a missing check is recognised', lib.isCaptchaError(missing))
  check('a failed check is recognised', lib.isCaptchaError(failed))
  check('a wrong password is not a check problem', !lib.isCaptchaError({ status: 401, code: 'INVALID_EMAIL_OR_PASSWORD', message: 'Invalid email or password' }))
  check('nothing at all is not a check problem', !lib.isCaptchaError(null) && !lib.isCaptchaError(undefined))
  for (const action of ['sign-in', 'sign-up', 'reset-request'] as Action[]) {
    for (const e of [missing, failed]) {
      const s = m(action, e)
      check(`${action}: a check problem says so and what to do`, /security check/i.test(s) && /(reload|try again|another)/i.test(s), s)
      check(`${action}: and never blames the password`, !/incorrect|password is wrong|invalid/i.test(s), s)
    }
  }

  console.log('2. A wrong password is still a wrong password')
  check('sign-in 401 says email or password is incorrect', m('sign-in', { status: 401, code: 'INVALID_EMAIL_OR_PASSWORD' }) === 'Email or password is incorrect.')
  check('sign-in with that code and no status says the same', m('sign-in', { code: 'INVALID_EMAIL_OR_PASSWORD' }) === 'Email or password is incorrect.')

  console.log('3. Too many tries')
  check('sign-in 429 asks for a minute', /wait a minute/i.test(m('sign-in', { status: 429 })))
  check('sign-up 429 asks for a minute', /wait a minute/i.test(m('sign-up', { status: 429 })))
  check('reset 429 asks for a few minutes', /few minutes/i.test(m('reset-request', { status: 429 })))

  console.log('4. Our fault is not the person’s fault')
  for (const action of ['sign-in', 'sign-up', 'reset-request'] as Action[]) {
    const s = m(action, { status: 500, message: 'Internal Server Error' })
    check(`${action}: a server fault says it is on our side and to try again`, /(our side|just now|could not|couldn.t)/i.test(s) && /try again/i.test(s), s)
    check(`${action}: and does not blame the password`, !/incorrect|password is wrong/i.test(s), s)
    check(`${action}: no connection (no status) is treated the same way`, m(action, { message: 'Failed to fetch' }) === s || /connection|reach/i.test(m(action, { message: 'Failed to fetch' })))
  }
  check('a reset-email failure says the email could not be sent', /email/i.test(m('reset-request', { status: 500 })))
  check('a 503 is treated as ours too', !/incorrect/i.test(m('sign-in', { status: 503 })))

  console.log('5. Other messages stay as they were')
  check('sign-up: an existing address points to sign-in', /already exists/i.test(m('sign-up', { status: 422, code: 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL' })))
  check('sign-up: other refusals ask to check details', /check your details/i.test(m('sign-up', { status: 422, code: 'INVALID_PASSWORD' })))
  check('reset: a bad or old link says so', /invalid or has expired/i.test(m('reset', { status: 400, code: 'INVALID_TOKEN' })))
  check('reset: a server fault says to try again, not that the link is bad', /try again/i.test(m('reset', { status: 500 })) && !/invalid or has expired/i.test(m('reset', { status: 500 })))
  check('nothing ever prints the words undefined or null', ['sign-in', 'sign-up', 'reset-request', 'reset'].every((a) => ![{}, null, undefined, { status: 418 }].some((e) => /undefined|null|\[object/i.test(m(a as Action, e as Err)))))

  console.log('6. The submit button follows the human check')
  const g = lib.captchaGate
  check('no check configured: submit freely', g('off').canSubmit && g('off').notice === null)
  check('check done: submit freely', g('ready').canSubmit && g('ready').notice === null)
  check('check still running: the button waits and says so', !g('loading').canSubmit && /checking/i.test(g('loading').label ?? ''))
  check('check could not load: the button waits and a notice explains', !g('failed').canSubmit && /security check/i.test(g('failed').notice ?? '') && /(blocker|another browser|another network|reload)/i.test(g('failed').notice ?? ''))

  console.log(`${pass} passed, ${fail} failed`)
  process.exit(fail ? 1 : 0)
}
main()
