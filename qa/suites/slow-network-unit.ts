// T-037, pure: what people on a slow connection are told, and when we try again.
// Written before the fix. Run: npx tsx qa/suites/slow-network-unit.ts
//
// The bug: a person on a slow phone hotspot was shown "The security check could
// not load. Turn off content blockers..." after 30 seconds, while the check was
// still running and about to pass. And one dropped request made a whole month
// of a service calendar look fully booked.
let pass = 0, fail = 0
const check = (n: string, ok: boolean, x: unknown = '') => (ok ? (pass++, console.log(`  PASS ${n}`)) : (fail++, console.log(`  FAIL ${n} ${typeof x === 'string' ? x : JSON.stringify(x)}`)))
const load = async <T>(p: string): Promise<T | null> => { try { return (await import(p)) as T } catch (e) { console.log(`  (could not load ${p}: ${(e as Error).message.split('\n')[0]})`); return null } }

type Phase = 'loading' | 'slow' | 'failed'
type Auth = {
  captchaGate: (s: string) => { canSubmit: boolean; label: string | null; notice: string | null; canRetry?: boolean }
  captchaPhase: (a: { elapsedMs: number; loadFailures: number; checkErrors: number }) => Phase
  captchaErrorIsFinal: (code: unknown) => boolean
}
type Retry = { fetchRetry: (url: string, init?: RequestInit, o?: { delays?: number[]; wait?: (ms: number) => Promise<void>; fetcher?: typeof fetch }) => Promise<Response> }

async function main() {
  const auth = await load<Auth>('../../src/lib/auth-errors.ts')
  const retry = await load<Retry>('../../src/lib/fetch-retry.ts')

  console.log('1. How long we wait before saying anything')
  if (!auth?.captchaPhase) check('captchaPhase exists', false)
  else {
    const p = (s: number, loadFailures = 0, checkErrors = 0) => auth.captchaPhase({ elapsedMs: s * 1000, loadFailures, checkErrors })
    check('first seconds: just checking', p(0) === 'loading' && p(8) === 'loading')
    check('at 30 seconds it is slow, not failed', p(30) === 'slow', p(30))
    check('at 75 seconds it is still only slow', p(75) === 'slow', p(75))
    check('it does not wait for ever: after two and a half minutes there is a way out', p(150) === 'failed', p(150))
    check('one dropped download is not a failure', p(3, 1) !== 'failed' && p(3, 2) !== 'failed')
    check('the script failing again and again is', p(20, 4) === 'failed')
    check('one hiccup inside the check is not a failure (Cloudflare retries itself)', p(10, 0, 1) !== 'failed')
    check('many are', p(40, 0, 5) === 'failed')
    check('a set-up mistake on our side is final at once', auth.captchaErrorIsFinal('110200') && auth.captchaErrorIsFinal('400020'))
    check('a network or challenge hiccup is not', !auth.captchaErrorIsFinal('300030') && !auth.captchaErrorIsFinal('600010') && !auth.captchaErrorIsFinal(undefined))
  }

  console.log('2. What a waiting person reads')
  const slow = auth?.captchaGate('slow')
  const alarming = /could not|failed|error|blocker|another browser|another network|security check needed/i
  check('slow: the button waits, still "Checking"', !!slow && !slow.canSubmit && /checking/i.test(slow.label ?? ''), slow)
  check('slow: a calm line says it is still going', !!slow?.notice && /still/i.test(slow.notice), slow)
  check('slow: nothing alarming', !!slow && !alarming.test(`${slow.notice} ${slow.label}`), slow)
  check('slow: no "try again" (it would start the wait over)', !!slow && !slow.canRetry && slow.canSubmit === false)
  const act = auth?.captchaGate('action')
  check('Cloudflare wants a tick: we say so', !!act && !act.canSubmit && /tick/i.test(act.notice ?? '') && !alarming.test(act.notice ?? ''), act)
  const failed = auth?.captchaGate('failed')
  check('truly stuck: a way forward and a human', !!failed && failed.canRetry === true && /try again/i.test(failed.notice ?? '') && /message us/i.test(failed.notice ?? ''), failed)

  console.log('3. Asking again when a request drops')
  if (!retry) check('src/lib/fetch-retry.ts exists', false)
  else {
    const run = async (answers: (number | 'drop')[]) => {
      let calls = 0; const waits: number[] = []
      const fetcher = (async () => { const a = answers[Math.min(calls++, answers.length - 1)]; if (a === 'drop') throw new TypeError('Failed to fetch'); return new Response('{}', { status: a }) }) as unknown as typeof fetch
      let out: number | 'threw'
      try { out = (await retry.fetchRetry('/x', {}, { fetcher, wait: async (ms) => { waits.push(ms) } })).status } catch { out = 'threw' }
      return { out, calls, waits }
    }
    const ok = await run([200]); check('a good answer is used at once', ok.out === 200 && ok.calls === 1)
    const d = await run(['drop', 200]); check('a dropped request is asked again', d.out === 200 && d.calls === 2, d)
    const s = await run([500, 503, 200]); check('so is a server fault', s.out === 200 && s.calls === 3, s)
    check('waiting longer each time', s.waits.length === 2 && s.waits[1] > s.waits[0], s.waits)
    const n = await run([404]); check('a plain "no" is not asked again', n.out === 404 && n.calls === 1, n)
    const r = await run([429]); check('nor is "too many requests" (it would make it worse)', r.out === 429 && r.calls === 1, r)
    const x = await run(['drop']); check('it gives up in the end', x.out === 'threw' && x.calls >= 3 && x.calls <= 5, x)
    const y = await run([500]); check('a lasting server fault is handed back', y.out === 500 && y.calls >= 3, y)
    const ac = new AbortController(); ac.abort(); let c = 0
    try { await retry.fetchRetry('/x', { signal: ac.signal }, { wait: async () => {}, fetcher: (async () => { c++; throw new DOMException('Aborted', 'AbortError') }) as unknown as typeof fetch }) } catch {}
    check('leaving the page stops the retries', c <= 1, c)
  }
  console.log(`${pass} passed, ${fail} failed`)
  process.exit(fail ? 1 : 0)
}
main()
