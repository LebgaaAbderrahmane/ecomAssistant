import { Suspense, useCallback, useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { SidebarProvider } from '../../lib/sidebar.js'
import { Sidebar } from './Sidebar.js'
import { AppHeader } from './AppHeader.js'
import { CommandPalette, useCommandPalette } from './CommandPalette.js'
import { BillingNotice } from './BillingNotice.js'
import { PageChromeContext } from './pageChrome.js'
import { RouteFallback } from './RouteFallback.js'

export function AppLayout() {
  const { t } = useTranslation('layout')
  const location = useLocation()
  const palette = useCommandPalette()
  const [chrome, setChrome] = useState({ path: '', title: '' })
  const [actionsTarget, setActionsTarget] = useState<HTMLDivElement | null>(null)
  const [descriptionTarget, setDescriptionTarget] = useState<HTMLDivElement | null>(null)
  const setTitle = useCallback(
    (title: string) => setChrome({ path: location.pathname, title }),
    [location.pathname],
  )
  const pageTitle = chrome.path === location.pathname ? chrome.title : ''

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
          <PageChromeContext.Provider value={{ setTitle, actionsTarget, descriptionTarget }}>
            <AppHeader
              title={pageTitle}
              actionsTarget={setActionsTarget}
              descriptionTarget={setDescriptionTarget}
              onOpenSearch={() => palette.setOpen(true)}
            />
            <main id="main-content" className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
              <BillingNotice />
              <Suspense fallback={<RouteFallback />}>
                <Outlet />
              </Suspense>
            </main>
          </PageChromeContext.Provider>
        </div>
      </div>
      <CommandPalette open={palette.open} onOpenChange={palette.setOpen} />
    </SidebarProvider>
  )
}
