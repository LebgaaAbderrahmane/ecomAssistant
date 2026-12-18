import { Outlet } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { SidebarProvider } from '../../lib/sidebar.js'
import { Sidebar } from './Sidebar.js'

export function AppLayout() {
  const { t } = useTranslation('layout')
  return (
    <SidebarProvider>
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:start-3 focus:top-3 focus:z-[60] focus:rounded-btn focus:bg-surface focus:px-3 focus:py-2 focus:text-sm focus:text-ink focus:shadow-pop"
      >
        {t('nav.skipToContent')}
      </a>
      <div className="flex h-dvh overflow-hidden bg-canvas text-ink">
        <Sidebar />
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <main id="main-content" className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            <Outlet />
          </main>
        </div>
      </div>
    </SidebarProvider>
  )
}
