import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Banner, Button, Input, buttonVariants } from '../../components/primitives/index.js'
import { api } from '../../lib/api.js'
import { cn } from '../../lib/cn.js'
import { AuthShell } from './AuthShell.js'
import { getAuthErrorInfo, isValidEmail, type AuthErrorInfo } from './authCopy.js'

export function ForgotPassword() {
  const { t } = useTranslation('auth')
  const [email, setEmail] = useState('')
  const [fieldError, setFieldError] = useState('')
  const [error, setError] = useState<AuthErrorInfo | null>(null)
  const [sent, setSent] = useState(false)
  const [isLoading, setIsLoading] = useState(false)

  const submit = async () => {
    setFieldError('')
    setError(null)
    if (!email.trim()) {
      setFieldError(t('errors.emailRequired'))
      return
    }
    if (!isValidEmail(email)) {
      setFieldError(t('errors.invalidEmail'))
      return
    }
    setIsLoading(true)
    try {
      await api.post('/auth/forgot-password', { email: email.trim() })
      setSent(true)
    } catch (err) {
      setError(getAuthErrorInfo(err, t))
    } finally {
      setIsLoading(false)
    }
  }

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    void submit()
  }

  const backLink = (
    <p className="mt-6 text-center text-sm text-ink-muted">
      <Link
        to="/login"
        className="rounded-sm font-medium text-brand-600 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 dark:text-brand-300"
      >
        {t('common.backToLogin')}
      </Link>
    </p>
  )

  if (sent) {
    return (
      <AuthShell>
        <div className="mb-6 text-center">
          <h1 className="text-2xl font-semibold text-ink">{t('forgot.sentTitle')}</h1>
        </div>
        <Banner tone="success">
          {t('forgot.sentDescription', { email: email.trim() })}
        </Banner>
        <Link
          to={`/reset-password?email=${encodeURIComponent(email.trim())}`}
          className={cn(buttonVariants({ size: 'lg' }), 'mt-6 w-full')}
        >
          {t('forgot.enterCode')}
        </Link>
        {backLink}
      </AuthShell>
    )
  }

  return (
    <AuthShell>
      <div className="mb-6 text-center">
        <h1 className="text-2xl font-semibold text-ink">{t('forgot.title')}</h1>
        <p className="mt-1 text-sm text-ink-muted">{t('forgot.subtitle')}</p>
      </div>

      {error && (
        <div className="mb-4">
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
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        <Input
          label={t('forgot.emailLabel')}
          type="email"
          name="email"
          autoComplete="email"
          placeholder={t('forgot.emailPlaceholder')}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          error={fieldError}
          required
        />
        <Button type="submit" size="lg" loading={isLoading} className="w-full">
          {t('forgot.submit')}
        </Button>
      </form>

      {backLink}
    </AuthShell>
  )
}
