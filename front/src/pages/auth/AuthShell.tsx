import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Card } from '../../components/primitives/index.js'

export function AuthShell({ children }: { children: ReactNode }) {
  const { t } = useTranslation('layout')
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-canvas px-4 py-8 text-ink sm:py-12">
      <a
        href="#auth-content"
        className="sr-only focus:not-sr-only focus:fixed focus:start-3 focus:top-3 focus:z-[60] focus:rounded-btn focus:bg-surface focus:px-3 focus:py-2 focus:text-sm focus:text-ink focus:shadow-pop"
      >
        {t('nav.skipToContent')}
      </a>
      <main id="auth-content" className="w-full max-w-[420px]">
        <div className="mb-6 flex flex-col items-center gap-2">
          <img src="/ecomAssistantLogo.svg" alt="" className="size-11" aria-hidden />
          <span className="text-lg font-semibold tracking-tight text-ink">EcomAssistant</span>
        </div>
        <Card className="rounded-panel p-6 shadow-pop sm:p-8">{children}</Card>
      </main>
    </div>
  )
}
