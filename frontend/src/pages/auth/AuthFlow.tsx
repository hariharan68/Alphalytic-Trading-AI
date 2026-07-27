import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Zap, Lock, AtSign, Eye, EyeOff, CheckCircle2, XCircle, MailCheck } from 'lucide-react'
import { forgotPassword, resetPassword, verifyEmail } from '../../api/endpoints'
import { getErrorMessage } from '../../api/client'
import { useToast } from '../../components/ui/Toast'

const INPUT_CLS =
  'w-full rounded-xl border border-white/10 bg-white/5 py-3.5 text-sm text-white outline-none transition-all placeholder:text-slate-500 focus:border-[#e2562a] focus:bg-white/[0.07] focus:ring-2 focus:ring-[#e2562a]/25 hover:border-white/20'

const BTN_CLS =
  'w-full rounded-xl bg-[#e2562a] py-3 text-sm font-semibold text-white transition-all hover:bg-[#b8431f] hover:shadow-lg hover:shadow-[#e2562a]/20 disabled:cursor-not-allowed disabled:opacity-60'

/** Centered dark auth card, matching the login screen's aesthetic. */
function AuthShell({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center overflow-hidden bg-[#0a0c10] px-6 py-12">
      <div className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-[#e2562a]/10 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-16 -left-8 h-48 w-48 rounded-full bg-[#f0763f]/10 blur-3xl" />
      <div className="relative w-full max-w-md">
        <div className="mb-6 flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#e2562a] text-white">
            <Zap size={17} fill="currentColor" />
          </span>
          <span className="font-bold text-white">Strikfin</span>
        </div>
        <h1 className="text-2xl font-bold text-white">{title}</h1>
        {subtitle && <p className="mt-2 text-sm text-slate-400">{subtitle}</p>}
        <div className="mt-7">{children}</div>
      </div>
    </div>
  )
}

/** Optional dev-only link surfaced when SMTP isn't configured. */
function DevLink({ href }: { href?: string | null }) {
  if (!href) return null
  return (
    <div className="mt-5 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
      <div className="font-semibold">Dev mode — email not sent</div>
      <a href={href} className="mt-1 block break-all font-mono text-amber-300 underline hover:text-amber-100">
        {href}
      </a>
    </div>
  )
}

function BackToLogin() {
  return (
    <p className="mt-7 text-center text-sm text-slate-500">
      <Link to="/login" className="font-semibold text-[#f0763f] hover:text-[#e2562a]">
        ← Back to login
      </Link>
    </p>
  )
}

// ═══════════════════════════════════════════════════════════════
// Forgot password — request a reset link
// ═══════════════════════════════════════════════════════════════
export function ForgotPasswordPage() {
  const toast = useToast()
  const [email, setEmail] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [sent, setSent] = useState(false)
  const [devLink, setDevLink] = useState<string | null>(null)

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (submitting) return
    setSubmitting(true)
    try {
      const res = await forgotPassword(email)
      setDevLink(res.dev_link ?? null)
      setSent(true)
    } catch (err) {
      toast.error(getErrorMessage(err, 'Could not send reset link'))
    } finally {
      setSubmitting(false)
    }
  }

  if (sent) {
    return (
      <AuthShell title="Check your email" subtitle={`If an account exists for ${email}, a password reset link is on its way.`}>
        <div className="flex items-center gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm text-emerald-200">
          <MailCheck size={20} className="shrink-0 text-emerald-400" />
          The link expires in 60 minutes. Didn't get it? Check spam or try again.
        </div>
        <DevLink href={devLink} />
        <BackToLogin />
      </AuthShell>
    )
  }

  return (
    <AuthShell title="Forgot your password?" subtitle="Enter your email and we'll send you a reset link.">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="relative">
          <AtSign size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500" />
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            required
            autoComplete="email"
            className={`${INPUT_CLS} pl-11 pr-4`}
          />
        </div>
        <button type="submit" disabled={submitting} className={BTN_CLS}>
          {submitting ? 'Sending…' : 'Send reset link'}
        </button>
      </form>
      <BackToLogin />
    </AuthShell>
  )
}

// ═══════════════════════════════════════════════════════════════
// Reset password — set a new password from the emailed token
// ═══════════════════════════════════════════════════════════════
export function ResetPasswordPage() {
  const toast = useToast()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const token = params.get('token') || ''

  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [show, setShow] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [done, setDone] = useState(false)

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (submitting) return
    if (password.length < 8) {
      toast.error('Password must be at least 8 characters')
      return
    }
    if (password !== confirm) {
      toast.error('Passwords do not match')
      return
    }
    setSubmitting(true)
    try {
      await resetPassword(token, password)
      setDone(true)
      toast.success('Password updated — please sign in')
      setTimeout(() => navigate('/login', { replace: true }), 2500)
    } catch (err) {
      toast.error(getErrorMessage(err, 'This link is invalid or has expired'))
    } finally {
      setSubmitting(false)
    }
  }

  if (!token) {
    return (
      <AuthShell title="Invalid reset link" subtitle="This link is missing its token. Request a new one.">
        <p className="text-center text-sm text-slate-500">
          <Link to="/forgot-password" className="font-semibold text-[#f0763f] hover:text-[#e2562a]">
            Request a new reset link
          </Link>
        </p>
      </AuthShell>
    )
  }

  if (done) {
    return (
      <AuthShell title="Password updated" subtitle="You can now sign in with your new password.">
        <div className="flex items-center gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm text-emerald-200">
          <CheckCircle2 size={20} className="shrink-0 text-emerald-400" />
          Redirecting you to login…
        </div>
        <BackToLogin />
      </AuthShell>
    )
  }

  return (
    <AuthShell title="Set a new password" subtitle="Choose a strong password you don't use elsewhere.">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="relative">
          <Lock size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500" />
          <input
            type={show ? 'text' : 'password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="New password (min 8 characters)"
            required
            autoComplete="new-password"
            className={`${INPUT_CLS} pl-11 pr-11`}
          />
          <button
            type="button"
            onClick={() => setShow((s) => !s)}
            aria-label={show ? 'Hide password' : 'Show password'}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 transition-colors hover:text-slate-300"
          >
            {show ? <Eye size={17} /> : <EyeOff size={17} />}
          </button>
        </div>
        <div className="relative">
          <Lock size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500" />
          <input
            type={show ? 'text' : 'password'}
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            placeholder="Confirm new password"
            required
            autoComplete="new-password"
            className={`${INPUT_CLS} pl-11 pr-4`}
          />
        </div>
        <button type="submit" disabled={submitting} className={BTN_CLS}>
          {submitting ? 'Updating…' : 'Update password'}
        </button>
      </form>
      <BackToLogin />
    </AuthShell>
  )
}

// ═══════════════════════════════════════════════════════════════
// Verify email — auto-confirm from the emailed token
// ═══════════════════════════════════════════════════════════════
type VerifyState = 'verifying' | 'ok' | 'error'

export function VerifyEmailPage() {
  const [params] = useSearchParams()
  const token = params.get('token') || ''
  const [state, setState] = useState<VerifyState>('verifying')
  const [error, setError] = useState('')
  const ran = useRef(false)

  useEffect(() => {
    if (ran.current) return // guard React StrictMode double-invoke (token is single-use)
    ran.current = true
    if (!token) {
      setState('error')
      setError('This verification link is missing its token.')
      return
    }
    void verifyEmail(token)
      .then(() => setState('ok'))
      .catch((err) => {
        setState('error')
        setError(getErrorMessage(err, 'This link is invalid or has expired'))
      })
  }, [token])

  return (
    <AuthShell
      title={
        state === 'verifying' ? 'Verifying your email…' : state === 'ok' ? 'Email verified' : 'Verification failed'
      }
      subtitle={
        state === 'verifying'
          ? 'One moment while we confirm your address.'
          : state === 'ok'
            ? 'Your email is confirmed. You can now sign in.'
            : undefined
      }
    >
      {state === 'ok' && (
        <div className="flex items-center gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm text-emerald-200">
          <CheckCircle2 size={20} className="shrink-0 text-emerald-400" />
          All set — welcome to Strikfin.
        </div>
      )}
      {state === 'error' && (
        <div className="flex items-center gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200">
          <XCircle size={20} className="shrink-0 text-rose-400" />
          {error}
        </div>
      )}
      {state === 'verifying' && (
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
          <div className="h-full w-1/3 animate-pulse rounded-full bg-[#e2562a]" />
        </div>
      )}
      <BackToLogin />
    </AuthShell>
  )
}
