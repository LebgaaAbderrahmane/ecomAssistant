import * as DialogPrimitive from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../lib/cn.js'
import { IconButton } from './Button.js'

export const Dialog = DialogPrimitive.Root
export const DialogTrigger = DialogPrimitive.Trigger
export const DialogClose = DialogPrimitive.Close

export function DialogContent({
  title,
  description,
  children,
  className,
  side = 'center',
}: {
  title: string
  description?: string
  children: ReactNode
  className?: string
  side?: 'center' | 'end' | 'start'
}) {
  const { t } = useTranslation('common')
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-[rgb(16_32_27/0.45)] animate-fade-in" />
      <DialogPrimitive.Content
        className={cn(
          'fixed z-50 flex max-h-[90dvh] flex-col bg-surface shadow-drawer focus:outline-none',
          side === 'center'
            ? 'inset-x-0 top-1/2 mx-auto w-[min(92vw,520px)] -translate-y-1/2 rounded-drawer p-5'
            : side === 'start'
              ? 'inset-y-0 start-0 h-dvh max-h-none w-[min(86vw,300px)] border-e border-line'
              : 'inset-y-0 end-0 h-dvh max-h-none w-[min(92vw,520px)] rounded-s-drawer border-s border-line',
          className,
        )}
      >
        <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
          <div>
            <DialogPrimitive.Title className="text-base font-semibold text-ink">
              {title}
            </DialogPrimitive.Title>
            {description && (
              <DialogPrimitive.Description className="mt-0.5 text-[13px] text-ink-muted">
                {description}
              </DialogPrimitive.Description>
            )}
          </div>
          <DialogPrimitive.Close asChild>
            <IconButton aria-label={t('close')} size="icon-sm">
              <X aria-hidden />
            </IconButton>
          </DialogPrimitive.Close>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  )
}

export function DrawerContent({
  title,
  description,
  children,
  className,
}: {
  title: string
  description?: string
  children: ReactNode
  className?: string
}) {
  return (
    <DialogContent title={title} description={description} side="end" className={className}>
      {children}
    </DialogContent>
  )
}
