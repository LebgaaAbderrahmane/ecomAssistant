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
  stickyTableHeader = false,
  fill = false,
}: {
  title: string
  description?: string
  actions?: ReactNode
  children: ReactNode
  className?: string
  stickyTableHeader?: boolean
  /** Let the page own its scrolling layout instead of the default scroll wrapper. */
  fill?: boolean
}) {
  const { setTitle, actionsTarget, descriptionTarget } = usePageChrome()

  useLayoutEffect(() => {
    setTitle(title)
  }, [setTitle, title])

  return (
    <>
      {actions && actionsTarget ? createPortal(actions, actionsTarget) : null}
      {description && descriptionTarget
        ? createPortal(<span>{description}</span>, descriptionTarget)
        : null}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden pe-3 pb-3 sm:pe-6 sm:pb-4">
        <div
          className={cn(
            'flex min-h-0 flex-1 flex-col overflow-hidden animate-fade-in rounded-panel border border-tabs-active bg-surface',
            className,
          )}
        >
          {fill ? (
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{children}</div>
          ) : (
            <div
              data-page-scroll
              className="scrollbar-thin min-h-0 flex-1 overflow-y-auto"
            >
              {stickyTableHeader && (
                <div
                  aria-hidden
                  className="pointer-events-none sticky top-0 z-30 -mb-3 h-3 bg-surface sm:-mb-4 sm:h-4 lg:-mb-5 lg:h-5"
                />
              )}
              <div className="space-y-6 p-3 sm:p-4 lg:p-5">{children}</div>
            </div>
          )}
        </div>
      </div>
    </>
  )
}
