import type { ApiError } from '../../lib/api.js'
import { getAuthErrorMessage } from '../../lib/auth-errors.js'

type Translate = (key: string) => string

const MESSAGE_KEYS: Record<string, string> = {
  'Email is required': 'errors.emailRequired',
  'Invalid email address': 'errors.invalidEmail',
  'Password is required': 'errors.passwordRequired',
  'Password must be at least 8 characters': 'signup.passwordMinLength',
  'Password must contain at least one number': 'signup.passwordDigitRequired',
  'Shop name is required': 'signup.storeNameRequired',
  'Shop name must be at least 2 characters': 'errors.storeNameMin',
  'Shop name must be at most 64 characters': 'errors.storeNameMax',
  'Verification code is required': 'errors.codeRequired',
  'Code must be exactly 6 digits': 'errors.codeLength',
  'Code must contain only numbers': 'errors.codeNumeric',
  'Invalid reset code': 'errors.invalidResetCode',
  'Reset code expired or invalid': 'errors.expiredResetCode',
  'Invalid verification code': 'errors.invalidCode',
  'Verification code expired or invalid': 'errors.expiredCode',
  'Merchant not found or email not verified': 'errors.noAccount',
  'Trop de tentatives. Veuillez réessayer dans 15 minutes.': 'errors.tooManyAttempts',
}

export interface AuthErrorInfo {
  message: string
  retryable: boolean
}

function isApiError(err: unknown): err is ApiError {
  return typeof err === 'object' && err !== null && 'status' in err && 'message' in err
}

function translateMessage(message: string, t: Translate): string | undefined {
  const key = MESSAGE_KEYS[message]
  return key ? t(key) : undefined
}

export function getAuthErrorInfo(err: unknown, t: Translate): AuthErrorInfo {
  if (isApiError(err)) {
    if (err.status === 400 && err.message === 'Validation failed') {
      return { message: t('errors.validationFailed'), retryable: false }
    }
    const mapped = translateMessage(err.message, t)
    if (mapped) return { message: mapped, retryable: err.status >= 500 }
    return { message: getAuthErrorMessage(err), retryable: err.status >= 500 }
  }
  const retryable = err instanceof TypeError || !(err instanceof Error)
  return { message: getAuthErrorMessage(err), retryable }
}

export function getAuthFieldErrors(err: unknown, t: Translate): Record<string, string> {
  if (!isApiError(err) || !err.errors?.length) return {}
  const fields: Record<string, string> = {}
  for (const { field, message } of err.errors) {
    fields[field] = translateMessage(message, t) ?? t('errors.fixFields')
  }
  return fields
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
}

export function isStrongPassword(password: string): boolean {
  return password.length >= 8 && /\d/.test(password)
}
