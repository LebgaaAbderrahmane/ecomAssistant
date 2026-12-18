import type { ReactNode } from 'react'

export function SettingsSection({ children, footer }: { children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">
        <div className="space-y-5 p-3 sm:p-4 lg:p-5">{children}</div>
      </div>
      {footer && (
        <div className="shrink-0 border-t border-line bg-surface px-3 py-3 sm:px-4 lg:px-5">
          {footer}
        </div>
      )}
    </div>
  )
}
