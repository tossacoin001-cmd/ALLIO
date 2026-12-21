'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Script from 'next/script'
import { captchaGate, type CaptchaStatus } from '@/lib/auth-errors'

declare global {
  interface Window {
    turnstile?: {
      render: (el: HTMLElement, opts: Record<string, unknown>) => string
      reset: (id?: string) => void
      remove: (id: string) => void
    }
  }
}

// One lookup per page load, shared by every form on it.
let keyRequest: Promise<string | null> | null = null
function loadSiteKey(): Promise<string | null> {
  keyRequest ??= fetch('/api/turnstile-config', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .then((d: { siteKey?: string | null } | null) => d?.siteKey ?? null)
    .catch(() => {
      keyRequest = null
      return null
    })
  return keyRequest
}

// Cloudflare Turnstile bot check. Renders nothing when no key is set (local
// dev). The key comes from the server when the page opens, so it works however
// it was named in the host settings, and it shows only when the secret that
// checks it exists too.
export default function Turnstile({ onToken, onStatus, resetKey }: { onToken: (token: string | null) => void; onStatus?: (status: CaptchaStatus) => void; resetKey?: number }) {
  const ref = useRef<HTMLDivElement>(null)
  const widgetId = useRef<string | null>(null)
  const [siteKey, setSiteKey] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    void loadSiteKey().then((k) => {
      if (!live) return
      setSiteKey(k)
      if (!k) onStatus?.('off')
    })
    return () => {
      live = false
    }
  }, [onStatus])

  useEffect(() => {
    if (!siteKey) return
    let cancelled = false
    onStatus?.('loading')
    // If no token arrives (script blocked, network down) say so instead of leaving the button dead.
    const giveUp = window.setTimeout(() => onStatus?.('failed'), 30_000)
    const done = () => window.clearTimeout(giveUp)

    // The script loads asynchronously; poll until window.turnstile exists.
    const poll = window.setInterval(mount, 250)
    function mount() {
      if (cancelled || !ref.current || !window.turnstile || widgetId.current) return
      window.clearInterval(poll)
      widgetId.current = window.turnstile.render(ref.current, {
        sitekey: siteKey,
        theme: 'auto',
        callback: (token: string) => {
          done()
          onToken(token)
          onStatus?.('ready')
        },
        // A token runs out after a few minutes; the widget fetches a new one by itself.
        'expired-callback': () => {
          onToken(null)
          onStatus?.('loading')
        },
        'error-callback': () => {
          onToken(null)
          onStatus?.('failed')
        },
        'unsupported-callback': () => onStatus?.('failed'),
      })
    }
    mount()
    return () => {
      cancelled = true
      done()
      window.clearInterval(poll)
      if (widgetId.current && window.turnstile) window.turnstile.remove(widgetId.current)
      widgetId.current = null
    }
  }, [siteKey, onToken, onStatus])

  // A token is single-use, after a failed submit the widget must issue a new one.
  useEffect(() => {
    if (resetKey && widgetId.current && window.turnstile) {
      window.turnstile.reset(widgetId.current)
      onToken(null)
      onStatus?.('loading')
    }
  }, [resetKey, onToken, onStatus])

  if (!siteKey) return null
  return (
    <>
      <Script src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit" strategy="afterInteractive" onError={() => onStatus?.('failed')} />
      <div ref={ref} data-turnstile className="flex justify-center" />
    </>
  )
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

export function CaptchaNotice({ notice, onRetry }: { notice: string | null; onRetry: () => void }) {
  if (!notice) return null
  return (
    <div role="status" className="space-y-2 text-sm px-4 py-3" style={{ background: 'rgba(122,92,36,0.08)', border: '1px solid rgba(122,92,36,0.35)', color: '#7a5c24', fontFamily: 'var(--font-inter)' }} data-captcha-notice>
      <p>{notice}</p>
      <button type="button" onClick={onRetry} className="inline-flex items-center min-h-11 px-4 text-xs tracking-[0.14em] uppercase" style={{ border: '1px solid #7a5c24', color: '#7a5c24' }}>
        Try again
      </button>
    </div>
  )
}
