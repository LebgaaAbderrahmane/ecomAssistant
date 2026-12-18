import type { HTMLAttributes } from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '../../lib/cn.js'

const badgeVariants = cva(
  'inline-flex min-h-5 w-fit shrink-0 items-center justify-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap',
  {
    variants: {
      variant: {
        neutral: 'bg-surface-sunken text-ink-muted',
        primary: 'bg-brand-soft text-brand-700 dark:text-brand-300',
        success: 'bg-success-soft text-success',
        warning: 'bg-signal-soft text-signal',
        danger: 'bg-danger-soft text-danger',
        info: 'bg-info-soft text-info',
        outline: 'border border-line text-ink-muted',
      },
    },
    defaultVariants: { variant: 'neutral' },
  },
)

export interface BadgeProps
  extends HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />
}

const statusTone: Record<string, NonNullable<VariantProps<typeof badgeVariants>['variant']>> = {
  pending: 'warning',
  confirmed: 'success',
  shipped: 'info',
  processing: 'info',
  delivered: 'success',
  cancelled: 'danger',
  failed: 'danger',
  no_answer: 'neutral',
  active: 'success',
  paused: 'warning',
  disconnected: 'danger',
  open: 'warning',
  resolved: 'success',
}

export function StatusBadge({
  status,
  label,
  className,
}: {
  status: string
  label?: string
  className?: string
}) {
  const key = status.toLowerCase()
  return (
    <Badge variant={statusTone[key] ?? 'neutral'} className={className}>
      <span className="size-1.5 rounded-full bg-current" aria-hidden />
      {label ?? status}
    </Badge>
  )
}
