import { NavLink, Navigate, Outlet, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Bot, MapPin, Phone, Store, Truck, User, type LucideIcon } from 'lucide-react'
import { Page } from '../../../components/layout/Page.js'
import { cn } from '../../../lib/cn.js'

const tabItems: Array<{ id: string; labelKey: string; icon: LucideIcon }> = [
  { id: 'agent', labelKey: 'tabs.agent', icon: Bot },
  { id: 'store', labelKey: 'tabs.store', icon: Store },
  { id: 'whatsapp', labelKey: 'tabs.whatsapp', icon: Phone },
  { id: 'wilaya', labelKey: 'tabs.wilaya', icon: MapPin },
  { id: 'delivery', labelKey: 'tabs.delivery', icon: Truck },
  { id: 'account', labelKey: 'tabs.account', icon: User },
]

const validIds = new Set(tabItems.map((item) => item.id))

export function SettingsIndexRedirect() {
  const [searchParams] = useSearchParams()
  const tab = searchParams.get('tab')
  if (tab === 'billing') return <Navigate to="/dashboard/billing" replace />
  const target = tab && validIds.has(tab) ? tab : 'agent'
  return <Navigate to={`/dashboard/settings/${target}`} replace />
}

export function SettingsLayout() {
  const { t } = useTranslation('settings')

  return (
    <Page title={t('title')} description={t('subtitle')} fill>
      <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[auto_minmax(0,1fr)] lg:grid-cols-[220px_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)]">
        <div className="flex min-h-0 min-w-0 flex-col border-b border-line p-2 lg:border-b-0 lg:border-e lg:p-3">
          <nav
            aria-label={t('sectionNavLabel')}
            className="scrollbar-thin flex gap-1 overflow-x-auto rounded-card border border-line bg-surface-sunken p-1 lg:flex-1 lg:flex-col lg:overflow-y-auto lg:rounded-none lg:border-0 lg:bg-transparent lg:p-0"
          >
            {tabItems.map((item) => {
              const Icon = item.icon
              return (
                <NavLink
                  key={item.id}
                  to={`/dashboard/settings/${item.id}`}
                  className={({ isActive }) =>
                    cn(
                      'flex h-10 shrink-0 items-center gap-2.5 rounded-btn px-3 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500',
                      isActive
                        ? 'bg-brand-soft font-semibold text-brand-700 shadow-sm dark:text-brand-300'
                        : 'text-ink-muted hover:bg-surface-sunken hover:text-ink',
                    )
                  }
                >
                  <Icon className="size-4 shrink-0" aria-hidden />
                  <span>{t(item.labelKey)}</span>
                </NavLink>
              )
            })}
          </nav>
        </div>

        <section className="flex min-h-0 min-w-0 flex-col overflow-hidden">
          <Outlet />
        </section>
      </div>
    </Page>
  )
}
