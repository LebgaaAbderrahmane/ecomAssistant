import { createPortal } from 'react-dom'
import { useLayoutEffect, type ReactNode } from 'react'
import { cn } from '../../lib/cn.js'
import { usePageChrome } from './pageChrome.js'

export function Page({
  title,
  description,
  actions,
  children,
  className,
}: {
  title: string
  description?: string
  actions?: ReactNode
  children: ReactNode
  className?: string
}) {
  const { setTitle, actionsTarget } = usePageChrome()

  useLayoutEffect(() => {
    setTitle(title)
  }, [setTitle, title])

  return (
    <>
      {actions && actionsTarget ? createPortal(actions, actionsTarget) : null}
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 overflow-y-auto ps-0 pe-3 pb-3 sm:pe-6 sm:pb-4">
          <div
            className={cn(
              'min-h-full animate-fade-in rounded-panel border border-tabs-active bg-surface p-3 sm:p-4 lg:p-5',
              className,
            )}
          >
            {description && (
              <div className="mb-4">
                <p className="text-sm text-ink-muted">{description}</p>
              </div>
            )}
            <div className="space-y-6">{children}</div>
          </div>
        </div>
      </div>
    </>
  )
}
