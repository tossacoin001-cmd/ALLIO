'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { MAX_LOAD_FAILURES, captchaErrorIsFinal, captchaGate, captchaPhase, type CaptchaGate, type CaptchaStatus } from '@/lib/auth-errors'
import { fetchRetry } from '@/lib/fetch-retry'

declare global {
  interface Window {
    turnstile?: {
      render: (el: HTMLElement, opts: Record<string, unknown>) => string
      reset: (id?: string) => void
      remove: (id: string) => void
    }
  }
}

// One lookup per page load, shared by every form on it. Null means no check is
// set up; a lookup that cannot get through throws, and is asked again next time.
let keyRequest: Promise<string | null> | null = null
function loadSiteKey(): Promise<string | null> {
  keyRequest ??= fetchRetry('/api/turnstile-config', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error('config'))))
    .then((d: { siteKey?: string | null }) => d.siteKey ?? null)
    .catch((e) => {
      keyRequest = null
      throw e
    })
  return keyRequest
}

// Cloudflare's script, once per page. A failed download can be asked for again.
let scriptRequest: Promise<void> | null = null
function loadScript(): Promise<void> {
  if (window.turnstile) return Promise.resolve()
  scriptRequest ??= new Promise<void>((resolve, reject) => {
    const el = document.createElement('script')
    el.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
    el.async = true
    const failed = () => {
      el.remove()
      scriptRequest = null
      reject(new Error('script'))
    }
    // A blocker can answer with an empty file, which "loads" but does nothing.
    el.onload = () => (window.turnstile ? resolve() : failed())
    el.onerror = failed
    document.head.appendChild(el)
  })
  return scriptRequest
}
const RELOAD_AFTER_MS = [1000, 3000, 6000]

// Cloudflare Turnstile bot check. Renders nothing when no key is set (local
// dev). The key comes from the server when the page opens, so it works however
// it was named in the host settings, and it shows only when the secret that
// checks it exists too. A new resetKey starts the whole check again.
export default function Turnstile({ onToken, onStatus, resetKey }: { onToken: (token: string | null) => void; onStatus?: (status: CaptchaStatus) => void; resetKey?: number }) {
  const ref = useRef<HTMLDivElement>(null)
  const [shown, setShown] = useState(false)

  useEffect(() => {
    let live = true
    let widget: string | null = null
    let started = Date.now()
    let loadFailures = 0
    let checkErrors = 0
    // Set once the outcome is known (passed, waiting for a tick, or hopeless).
    let settled = false

    const report = () => {
      if (!live || settled) return
      const phase = captchaPhase({ elapsedMs: Date.now() - started, loadFailures, checkErrors })
      // A download that never answered is dropped, so "Try again" starts a new one.
      if (phase === 'failed' && !window.turnstile) scriptRequest = null
      onStatus?.(phase)
    }
    const settle = (status: CaptchaStatus) => {
      settled = true
      onStatus?.(status)
    }
    const restart = () => {
      settled = false
      started = Date.now()
      checkErrors = 0
      report()
    }
    const clock = window.setInterval(report, 1000)

    async function run() {
      let siteKey: string | null
      try {
        siteKey = await loadSiteKey()
      } catch {
        if (live) settle('failed')
        return
      }
      if (!live) return
      if (!siteKey) return settle('off')
      setShown(true)
      while (live && !window.turnstile) {
        try {
          await loadScript()
        } catch {
          loadFailures++
          report()
          if (loadFailures >= MAX_LOAD_FAILURES) return
          await new Promise((r) => setTimeout(r, RELOAD_AFTER_MS[loadFailures - 1]))
        }
      }
      if (!live || !ref.current || !window.turnstile) return
      widget = window.turnstile.render(ref.current, {
        sitekey: siteKey,
        theme: 'auto',
        callback: (token: string) => {
          onToken(token)
          settle('ready')
        },
        // A token runs out after a few minutes; the widget fetches a new one by itself.
        'expired-callback': () => {
          onToken(null)
          restart()
        },
        'before-interactive-callback': () => settle('action'),
        'after-interactive-callback': restart,
        // Cloudflare tries again by itself, so one error is not the end.
        'error-callback': (code: unknown) => {
          onToken(null)
          if (captchaErrorIsFinal(code)) settle('failed')
          else {
            settled = false
            checkErrors++
            report()
          }
          return true
        },
        'unsupported-callback': () => settle('failed'),
      })
    }
    report()
    void run()
    return () => {
      live = false
      window.clearInterval(clock)
      if (widget && window.turnstile) window.turnstile.remove(widget)
    }
  }, [onToken, onStatus, resetKey])

  return <div ref={ref} data-turnstile className="flex justify-center" hidden={!shown} />
}

export function captchaHeaders(token: string | null): Record<string, string> | undefined {
  return token ? { 'x-captcha-response': token } : undefined
}

// The check's token and state for a form: the submit button waits for it, and
// a check that cannot load is explained instead of failing silently.
export function useCaptcha() {
  const [token, setToken] = useState<string | null>(null)
  const [status, setStatus] = useState<CaptchaStatus>('loading')
  const [resetKey, setResetKey] = useState(0)
  const onToken = useCallback((t: string | null) => setToken(t), [])
  const onStatus = useCallback((s: CaptchaStatus) => setStatus(s), [])
  // A token is single-use: ask for a fresh one (after a failed submit, or "Try again").
  const reset = useCallback(() => {
    setToken(null)
    setStatus('loading')
    setResetKey((n) => n + 1)
  }, [])
  return { token, status, resetKey, onToken, onStatus, reset, gate: captchaGate(status), headers: captchaHeaders(token) }
}

export function CaptchaNotice({ gate: { notice, canRetry }, onRetry }: { gate: CaptchaGate; onRetry: () => void }) {
  if (!notice) return null
  // Still running: a quiet line, not a warning box.
  if (!canRetry) {
    return (
      <p role="status" className="text-sm text-center" style={{ color: '#5e584c', fontFamily: 'var(--font-inter)' }} data-captcha-notice>
        {notice}
      </p>
    )
  }
  return (
    <div role="status" className="space-y-2 text-sm px-4 py-3" style={{ background: 'rgba(122,92,36,0.08)', border: '1px solid rgba(122,92,36,0.35)', color: '#7a5c24', fontFamily: 'var(--font-inter)' }} data-captcha-notice>
      <p>{notice}</p>
      <button type="button" onClick={onRetry} className="inline-flex items-center min-h-11 px-4 text-xs tracking-[0.14em] uppercase" style={{ border: '1px solid #7a5c24', color: '#7a5c24' }}>
        Try again
      </button>
    </div>
  )
}
