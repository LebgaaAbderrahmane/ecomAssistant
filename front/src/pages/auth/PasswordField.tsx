import { useState, type KeyboardEvent, type ReactNode } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { Field, IconButton } from '../../components/primitives/index.js'
import { cn } from '../../lib/cn.js'

interface PasswordFieldProps {
  label: string
  value: string
  onChange: (value: string) => void
  autoComplete: string
  showLabel: string
  hideLabel: string
  capsLockLabel: string
  error?: string
  hint?: ReactNode
  placeholder?: string
  required?: boolean
  minLength?: number
  id?: string
}

export function PasswordField({
  label,
  value,
  onChange,
  autoComplete,
  showLabel,
  hideLabel,
  capsLockLabel,
  error,
  hint,
  placeholder,
  required,
  minLength,
  id,
}: PasswordFieldProps) {
  const [visible, setVisible] = useState(false)
  const [capsLock, setCapsLock] = useState(false)

  const updateCapsLock = (event: KeyboardEvent<HTMLInputElement>) => {
    if (typeof event.getModifierState === 'function') {
      setCapsLock(event.getModifierState('CapsLock'))
    }
  }

  return (
    <Field
      id={id}
      label={label}
      error={error}
      required={required}
      hint={capsLock ? capsLockLabel : hint}
    >
      {({ inputId, describedBy, invalid }) => (
        <div className="relative">
          <input
            id={inputId}
            type={visible ? 'text' : 'password'}
            autoComplete={autoComplete}
            placeholder={placeholder}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            required={required}
            minLength={minLength}
            onKeyDown={updateCapsLock}
            onKeyUp={updateCapsLock}
            onBlur={() => setCapsLock(false)}
            aria-invalid={invalid || undefined}
            aria-describedby={describedBy}
            className={cn(
              'h-10 w-full rounded-input border bg-surface ps-3 pe-11 text-sm text-ink placeholder:text-ink-faint transition-colors focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-600/25 disabled:cursor-not-allowed disabled:opacity-60',
              invalid
                ? 'border-danger focus:border-danger focus:ring-danger/20'
                : 'border-line-strong',
            )}
          />
          <IconButton
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label={visible ? hideLabel : showLabel}
            aria-pressed={visible}
            title={visible ? hideLabel : showLabel}
            onClick={() => setVisible((current) => !current)}
            className="absolute end-1 top-1/2 -translate-y-1/2 text-ink-muted"
          >
            {visible ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
          </IconButton>
        </div>
      )}
    </Field>
  )
}
