import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Banner, Button, Input } from '../../components/primitives/index.js'
import { api } from '../../lib/api.js'
import { AuthShell } from './AuthShell.js'
import { PasswordField } from './PasswordField.js'
import {
  getAuthErrorInfo,
  getAuthFieldErrors,
  isStrongPassword,
  isValidEmail,
  type AuthErrorInfo,
} from './authCopy.js'

export function ResetPassword() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { t } = useTranslation('auth')
  const [email, setEmail] = useState(() => searchParams.get('email') ?? '')
  const [code, setCode] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<AuthErrorInfo | null>(null)
  const [isLoading, setIsLoading] = useState(false)

  const submit = async () => {
    setFieldErrors({})
    setError(null)

    const fields: Record<string, string> = {}
    if (!email.trim()) {
      fields.email = t('errors.emailRequired')
    } else if (!isValidEmail(email)) {
      fields.email = t('errors.invalidEmail')
    }
    if (!code) {
      fields.code = t('errors.codeRequired')
    } else if (!/^\d{6}$/.test(code)) {
      fields.code = code.length !== 6 ? t('errors.codeLength') : t('errors.codeNumeric')
    }
    if (newPassword.length < 8) {
      fields.newPassword = t('signup.passwordMinLength')
    } else if (!isStrongPassword(newPassword)) {
      fields.newPassword = t('signup.passwordDigitRequired')
    }
    if (newPassword !== confirmPassword) {
      fields.confirmPassword = t('signup.passwordMismatch')
    }

    if (Object.keys(fields).length > 0) {
      setFieldErrors(fields)
      return
    }

    setIsLoading(true)
    try {
      await api.post('/auth/reset-password', {
        email: email.trim(),
        code,
        newPassword,
      })
      navigate('/login', { replace: true, state: { resetSuccess: true } })
    } catch (err) {
      const apiFields = getAuthFieldErrors(err, t)
      if (Object.keys(apiFields).length > 0) {
        setFieldErrors(apiFields)
        return
      }
      setError(getAuthErrorInfo(err, t))
    } finally {
      setIsLoading(false)
    }
  }

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    void submit()
  }

  return (
    <AuthShell>
      <div className="mb-6 text-center">
        <h1 className="text-2xl font-semibold text-ink">{t('reset.title')}</h1>
        <p className="mt-1 text-sm text-ink-muted">{t('reset.subtitle')}</p>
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
          label={t('reset.emailLabel')}
          type="email"
          name="email"
          autoComplete="email"
          placeholder={t('reset.emailPlaceholder')}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          error={fieldErrors.email}
          required
        />
        <Input
          label={t('reset.codeLabel')}
          type="text"
          name="code"
          inputMode="numeric"
          pattern="[0-9]*"
          maxLength={6}
          autoComplete="one-time-code"
          placeholder={t('reset.codePlaceholder')}
          value={code}
          onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
          error={fieldErrors.code}
          required
        />
        <PasswordField
          label={t('reset.passwordLabel')}
          hint={t('signup.passwordHint2')}
          value={newPassword}
          onChange={setNewPassword}
          autoComplete="new-password"
          placeholder={t('reset.passwordPlaceholder')}
          error={fieldErrors.newPassword}
          minLength={8}
          showLabel={t('common.showPassword')}
          hideLabel={t('common.hidePassword')}
          capsLockLabel={t('common.capsLock')}
          required
        />
        <PasswordField
          label={t('reset.confirmLabel')}
          value={confirmPassword}
          onChange={setConfirmPassword}
          autoComplete="new-password"
          placeholder={t('reset.confirmPlaceholder')}
          error={fieldErrors.confirmPassword}
          minLength={8}
          showLabel={t('common.showPassword')}
          hideLabel={t('common.hidePassword')}
          capsLockLabel={t('common.capsLock')}
          required
        />
        <Button type="submit" size="lg" loading={isLoading} className="w-full">
          {t('reset.submit')}
        </Button>
      </form>

      <p className="mt-6 text-center text-sm text-ink-muted">
        <Link
          to="/login"
          className="rounded-sm font-medium text-brand-600 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 dark:text-brand-300"
        >
          {t('common.backToLogin')}
        </Link>
      </p>
    </AuthShell>
  )
}
