'use client'

import { useState } from 'react'
import Link from 'next/link'
import AuthShell, { AuthError, AuthField, AuthNotice, AuthSubmit } from '@/components/auth/AuthShell'
import Turnstile, { CaptchaNotice, useCaptcha } from '@/components/auth/Turnstile'
import { authClient } from '@/lib/auth-client'
import { authErrorMessage } from '@/lib/auth-errors'

export default function ForgotPasswordForm() {
  const [email, setEmail] = useState('')
  const [loading, setLoading] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const captcha = useCaptcha()

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!captcha.gate.canSubmit) return
    setLoading(true)
    setError(null)
    const { error } = await authClient.requestPasswordReset(
      { email: email.trim(), redirectTo: '/reset-password' },
      { headers: captcha.headers }
    )
    setLoading(false)
    if (error) {
      captcha.reset()
      setError(authErrorMessage('reset-request', error))
      return
    }
    // Same message whether or not the account exists, so this form can't be
    // used to discover which emails are registered.
    setSent(true)
  }

  return (
    <AuthShell
      title="Reset Password"
      subtitle="Enter your email and we will send you a link to choose a new password."
      footer={
        <Link href="/sign-in" className="inline-flex items-center min-h-11 text-lux-text underline underline-offset-4">
          Back to sign in
        </Link>
      }
    >
      {sent ? (
        <AuthNotice message="If an account exists for that email, a reset link is on its way. It expires in one hour." />
      ) : (
        <form onSubmit={handleSubmit} className="space-y-5">
          <AuthError message={error} />
          <AuthField label="Email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          <Turnstile onToken={captcha.onToken} onStatus={captcha.onStatus} resetKey={captcha.resetKey} />
          <CaptchaNotice notice={captcha.gate.notice} onRetry={captcha.reset} />
          <AuthSubmit loading={loading} disabled={!captcha.gate.canSubmit} waitingLabel={captcha.gate.label}>Send Reset Link</AuthSubmit>
        </form>
      )}
    </AuthShell>
  )
}
