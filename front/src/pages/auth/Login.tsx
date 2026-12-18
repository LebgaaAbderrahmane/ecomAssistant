import { useEffect, useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Banner, Button, Input } from '../../components/primitives/index.js'
import { useAuth } from '../../lib/auth.js'
import { AuthShell } from './AuthShell.js'
import { PasswordField } from './PasswordField.js'
import { getAuthErrorInfo, getAuthFieldErrors, type AuthErrorInfo } from './authCopy.js'

export function Login() {
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams] = useSearchParams()
  const { login, isLoading } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<AuthErrorInfo | null>(null)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const { t } = useTranslation('auth')
  const devAuth = import.meta.env.VITE_DEV_AUTH === 'true'
  const resetSuccess = Boolean((location.state as { resetSuccess?: boolean } | null)?.resetSuccess)

  useEffect(() => {
    if (searchParams.get('error') === 'google_failed') {
      setError({ message: t('login.googleFailed'), retryable: false })
    }
  }, [searchParams, t])

  const submit = async () => {
    setError(null)
    setFieldErrors({})
    try {
      await login(email, password)
      navigate('/dashboard')
    } catch (err) {
      const fields = getAuthFieldErrors(err, t)
      if (Object.keys(fields).length > 0) {
        setFieldErrors(fields)
        return
      }
      setError(getAuthErrorInfo(err, t))
    }
  }

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    void submit()
  }

  return (
    <AuthShell>
      <div className="mb-6 text-center">
        <h1 className="text-2xl font-semibold text-ink">{t('login.title')}</h1>
        <p className="mt-1 text-sm text-ink-muted">{t('login.subtitle')}</p>
      </div>

      <div className="space-y-4">
        {devAuth && (
          <Banner tone="info">{t('dev.hint')}</Banner>
        )}

        {resetSuccess && !error && (
          <Banner tone="success">{t('login.resetSuccess')}</Banner>
        )}

        {error && (
          <Banner
            tone="danger"
            action={
              error.retryable ? (
                <Button type="button" variant="secondary" size="sm" loading={isLoading} onClick={() => void submit()}>
                  {t('common.retry')}
                </Button>
              ) : undefined
            }
          >
            {error.message}
          </Banner>
        )}
      </div>

      <form onSubmit={handleSubmit} className="mt-4 space-y-4" noValidate>
        <Input
          label={t('login.emailLabel')}
          type="email"
          name="email"
          autoComplete="email"
          placeholder={t('login.emailPlaceholder')}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          error={fieldErrors.email}
          required
        />

        <PasswordField
          label={t('login.passwordLabel')}
          value={password}
          onChange={setPassword}
          autoComplete="current-password"
          placeholder="••••••••"
          error={fieldErrors.password}
          required
          showLabel={t('common.showPassword')}
          hideLabel={t('common.hidePassword')}
          capsLockLabel={t('common.capsLock')}
        />

        <div className="flex items-center justify-end">
          <Link
            to="/forgot-password"
            className="rounded-sm text-[13px] font-medium text-brand-600 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 dark:text-brand-300"
          >
            {t('login.forgotPassword')}
          </Link>
        </div>

        <Button type="submit" size="lg" loading={isLoading} className="w-full">
          {t('login.submit')}
        </Button>
      </form>

      <div className="my-5 flex items-center gap-3">
        <div className="h-px flex-1 bg-line" />
        <span className="text-xs text-ink-faint">{t('login.or')}</span>
        <div className="h-px flex-1 bg-line" />
      </div>

      <Button
        type="button"
        variant="outline"
        size="lg"
        className="w-full"
        onClick={() => {
          window.location.href = '/auth/google'
        }}
      >
        <svg viewBox="0 0 24 24" className="size-4" aria-hidden>
          <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z" />
          <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
          <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
          <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
        </svg>
        {t('login.google')}
      </Button>

      <p className="mt-6 text-center text-sm text-ink-muted">
        {t('login.noAccount')}{' '}
        <Link
          to="/signup"
          className="rounded-sm font-medium text-brand-600 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 dark:text-brand-300"
        >
          {t('login.createAccount')}
        </Link>
      </p>
    </AuthShell>
  )
}
