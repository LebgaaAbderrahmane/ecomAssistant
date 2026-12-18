import { useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowLeft, CheckCircle2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Banner, Button, Input } from '../../components/primitives/index.js'
import { useAuth } from '../../lib/auth.js'
import { AuthShell } from './AuthShell.js'
import { PasswordField } from './PasswordField.js'
import {
  getAuthErrorInfo,
  getAuthFieldErrors,
  isValidEmail,
  type AuthErrorInfo,
} from './authCopy.js'

export function Signup() {
  const navigate = useNavigate()
  const { signup, verifyEmail, isLoading } = useAuth()
  const [shopName, setShopName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [error, setError] = useState<AuthErrorInfo | null>(null)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [isSuccess, setIsSuccess] = useState(false)
  const [code, setCode] = useState(['', '', '', '', '', ''])
  const [verifyError, setVerifyError] = useState<AuthErrorInfo | null>(null)
  const [resendSuccess, setResendSuccess] = useState(false)
  const inputRefs = useRef<(HTMLInputElement | null)[]>([])
  const { t } = useTranslation('auth')
  const devAuth = import.meta.env.VITE_DEV_AUTH === 'true'

  const submit = async () => {
    setFieldErrors({})
    setError(null)

    const fields: Record<string, string> = {}
    const trimmedShopName = shopName.trim()
    if (!trimmedShopName) {
      fields.shopName = t('signup.storeNameRequired')
    } else if (trimmedShopName.length < 2) {
      fields.shopName = t('errors.storeNameMin')
    } else if (trimmedShopName.length > 64) {
      fields.shopName = t('errors.storeNameMax')
    }
    if (!email.trim()) {
      fields.email = t('errors.emailRequired')
    } else if (!isValidEmail(email)) {
      fields.email = t('errors.invalidEmail')
    }
    if (password.length < 8) {
      fields.password = t('signup.passwordMinLength')
    } else if (!/\d/.test(password)) {
      fields.password = t('signup.passwordDigitRequired')
    }
    if (password !== confirmPassword) {
      fields.confirmPassword = t('signup.passwordMismatch')
    }

    if (Object.keys(fields).length > 0) {
      setFieldErrors(fields)
      return
    }

    try {
      await signup(trimmedShopName, email.trim(), password)
      if (devAuth) {
        navigate('/onboarding')
        return
      }
      setIsSuccess(true)
    } catch (err) {
      const apiFields = getAuthFieldErrors(err, t)
      if (Object.keys(apiFields).length > 0) {
        setFieldErrors(apiFields)
        return
      }
      setError(getAuthErrorInfo(err, t))
    }
  }

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    void submit()
  }

  const handleCodeChange = (index: number, value: string) => {
    if (value && !/^\d$/.test(value)) return
    const newCode = [...code]
    newCode[index] = value
    setCode(newCode)
    setVerifyError(null)
    setResendSuccess(false)

    if (value && index < 5) {
      inputRefs.current[index + 1]?.focus()
    }
  }

  const handleCodeKeyDown = (index: number, event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Backspace' && !code[index] && index > 0) {
      inputRefs.current[index - 1]?.focus()
    }
  }

  const handleCodePaste = (event: ClipboardEvent<HTMLDivElement>) => {
    event.preventDefault()
    const pasted = event.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6)
    if (!pasted) return
    const newCode = [...code]
    for (let i = 0; i < pasted.length; i++) {
      newCode[i] = pasted[i]
    }
    setCode(newCode)
    setVerifyError(null)
    const nextIndex = Math.min(pasted.length, 5)
    inputRefs.current[nextIndex]?.focus()
  }

  const handleVerify = async () => {
    const fullCode = code.join('')
    if (fullCode.length !== 6) {
      setVerifyError({ message: t('signup.enterCode'), retryable: false })
      return
    }
    setVerifyError(null)
    try {
      await verifyEmail(email.trim(), fullCode)
      navigate('/onboarding')
    } catch (err) {
      setVerifyError(getAuthErrorInfo(err, t))
    }
  }

  const handleResend = async () => {
    setVerifyError(null)
    setResendSuccess(false)
    try {
      await signup(shopName.trim(), email.trim(), password)
      setCode(['', '', '', '', '', ''])
      setResendSuccess(true)
      inputRefs.current[0]?.focus()
    } catch (err) {
      setVerifyError(getAuthErrorInfo(err, t))
    }
  }

  if (isSuccess) {
    return (
      <AuthShell>
        <div className="text-center">
          <div className="mx-auto mb-4 flex size-12 items-center justify-center rounded-full bg-success-soft text-success">
            <CheckCircle2 className="size-6" aria-hidden />
          </div>
          <h1 className="text-2xl font-semibold text-ink">{t('signup.verifyEmail')}</h1>
          <p className="mt-2 text-sm text-ink-muted">
            {t('signup.codeSent')} <strong className="text-ink">{email}</strong>.
          </p>
        </div>

        <div className="mt-6 space-y-4">
          {verifyError && <Banner tone="danger">{verifyError.message}</Banner>}
          {resendSuccess && <Banner tone="success">{t('signup.resendSuccess')}</Banner>}

          <fieldset>
            <legend className="sr-only">{t('signup.codeLabel')}</legend>
            <div className="flex justify-center gap-2" onPaste={handleCodePaste}>
              {code.map((digit, index) => (
                <input
                  key={index}
                  ref={(el) => {
                    inputRefs.current[index] = el
                  }}
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={1}
                  autoComplete={index === 0 ? 'one-time-code' : 'off'}
                  aria-label={t('signup.codeDigitAria', { index: index + 1 })}
                  aria-invalid={verifyError ? true : undefined}
                  value={digit}
                  onChange={(event) => handleCodeChange(index, event.target.value)}
                  onKeyDown={(event) => handleCodeKeyDown(index, event)}
                  onFocus={(event) => event.currentTarget.select()}
                  className="h-12 w-11 rounded-input border border-line-strong bg-surface text-center text-lg font-semibold text-ink transition-colors focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-600/25"
                />
              ))}
            </div>
          </fieldset>

          <Button
            type="button"
            size="lg"
            loading={isLoading}
            className="w-full"
            onClick={() => void handleVerify()}
          >
            {t('signup.verifyButton')}
          </Button>

          <p className="text-center text-xs text-ink-muted">
            {t('signup.codeNotReceived')}{' '}
            <button
              type="button"
              onClick={() => void handleResend()}
              className="rounded-sm font-medium text-brand-600 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 dark:text-brand-300"
            >
              {t('signup.resend')}
            </button>
          </p>

          <div className="text-center">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setIsSuccess(false)
                setVerifyError(null)
                setResendSuccess(false)
                setCode(['', '', '', '', '', ''])
                setShopName('')
                setEmail('')
                setPassword('')
                setConfirmPassword('')
              }}
            >
              <ArrowLeft className="rtl:rotate-180" aria-hidden />
              {t('signup.changeEmail')}
            </Button>
          </div>
        </div>
      </AuthShell>
    )
  }

  return (
    <AuthShell>
      <div className="mb-6 text-center">
        <h1 className="text-2xl font-semibold text-ink">{t('signup.title')}</h1>
        <p className="mt-1 text-sm text-ink-muted">{t('signup.subtitle')}</p>
      </div>

      <div className="space-y-4">
        {devAuth && <Banner tone="info">{t('dev.hint')}</Banner>}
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
          label={t('signup.storeName')}
          type="text"
          name="shopName"
          autoComplete="organization"
          placeholder={t('signup.storeNamePlaceholder')}
          value={shopName}
          onChange={(event) => setShopName(event.target.value)}
          error={fieldErrors.shopName}
          required
        />
        <Input
          label={t('signup.email')}
          type="email"
          name="email"
          autoComplete="email"
          placeholder={t('signup.emailPlaceholder')}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          error={fieldErrors.email}
          required
        />
        <PasswordField
          label={t('signup.password')}
          hint={t('signup.passwordHint2')}
          value={password}
          onChange={setPassword}
          autoComplete="new-password"
          placeholder={t('signup.passwordHint2')}
          error={fieldErrors.password}
          minLength={8}
          showLabel={t('common.showPassword')}
          hideLabel={t('common.hidePassword')}
          capsLockLabel={t('common.capsLock')}
          required
        />
        <PasswordField
          label={t('signup.confirmPassword')}
          value={confirmPassword}
          onChange={setConfirmPassword}
          autoComplete="new-password"
          placeholder={t('signup.confirmPasswordHint')}
          error={fieldErrors.confirmPassword}
          minLength={8}
          showLabel={t('common.showPassword')}
          hideLabel={t('common.hidePassword')}
          capsLockLabel={t('common.capsLock')}
          required
        />
        <Button type="submit" size="lg" loading={isLoading} className="w-full">
          {t('signup.submit')}
        </Button>
      </form>

      <p className="mt-6 text-center text-sm text-ink-muted">
        {t('signup.hasAccount')}{' '}
        <Link
          to="/login"
          className="rounded-sm font-medium text-brand-600 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 dark:text-brand-300"
        >
          {t('signup.login')}
        </Link>
      </p>
    </AuthShell>
  )
}
