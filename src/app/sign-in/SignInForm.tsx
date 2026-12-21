'use client'

import { useState } from 'react'
import Link from 'next/link'
import AuthShell, { AuthError, AuthField, AuthSubmit } from '@/components/auth/AuthShell'
import Turnstile, { CaptchaNotice, useCaptcha } from '@/components/auth/Turnstile'
import { authClient, safeRedirect } from '@/lib/auth-client'
import { authErrorMessage } from '@/lib/auth-errors'

export default function SignInForm({ redirectUrl }: { redirectUrl: string | null }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const captcha = useCaptcha()

  const next = safeRedirect(redirectUrl)
  const signUpHref = redirectUrl ? `/sign-up?redirect_url=${encodeURIComponent(redirectUrl)}` : '/sign-up'

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!captcha.gate.canSubmit) return
    setLoading(true)
    setError(null)
    const { data, error } = await authClient.signIn.email(
      { email: email.trim(), password },
      { headers: captcha.headers }
    )
    setLoading(false)
    if (error) {
      captcha.reset()
      setError(authErrorMessage('sign-in', error))
      return
    }
    // Accounts with 2FA get twoFactorRedirect; the client plugin navigates.
    if (data && 'twoFactorRedirect' in data && data.twoFactorRedirect) return
    window.location.href = next
  }

  return (
    <AuthShell
      title="Welcome Back"
      footer={
        <>
          New to ALLIO?{' '}
          <Link href={signUpHref} className="inline-flex items-center min-h-11 text-lux-gold hover:text-lux-gold-light">
            Create an account
          </Link>
        </>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-5">
        <AuthError message={error} />
        <AuthField label="Email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <AuthField
          label="Password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <div className="text-right -mt-2">
          <Link href="/forgot-password" className="inline-flex items-center min-h-11 text-xs text-lux-gold hover:text-lux-gold-light" style={{ fontFamily: 'var(--font-inter)' }}>
            Forgot password?
          </Link>
        </div>
        <Turnstile onToken={captcha.onToken} onStatus={captcha.onStatus} resetKey={captcha.resetKey} />
        <CaptchaNotice notice={captcha.gate.notice} onRetry={captcha.reset} />
        <AuthSubmit loading={loading} disabled={!captcha.gate.canSubmit} waitingLabel={captcha.gate.label}>Sign In</AuthSubmit>
      </form>
    </AuthShell>
  )
}
