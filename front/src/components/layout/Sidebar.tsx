import { Link, NavLink, useNavigate } from 'react-router-dom'
import { ChevronRight, ChevronUp, CreditCard, LogOut, User, Settings } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../../lib/auth.js'
import { useNotifications } from '../../lib/notifications.js'
import { useBillingSummary } from '../../api/queries.js'
import { useSidebar } from '../../lib/sidebar.js'
import { cn } from '../../lib/cn.js'
import {
  Dialog,
  DialogContent,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../primitives/index.js'
import { mainNav, secondaryNav, type NavItem } from './nav.js'

function Brand({ collapsed }: { collapsed: boolean }) {
  return (
    <div
      className={cn(
        'flex h-20 shrink-0 items-center',
        collapsed ? 'justify-center' : 'ps-5 pe-3',
      )}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <img src="/ecomAssistantLogo.svg" alt="" className="size-9 shrink-0" aria-hidden />
        {!collapsed && (
          <span className="truncate text-[17px] font-semibold tracking-tight text-ink">
            EcomAssistant
          </span>
        )}
      </div>
    </div>
  )
}

function NavRow({
  item,
  collapsed,
  badge,
  onNavigate,
}: {
  item: NavItem
  collapsed: boolean
  badge?: number
  onNavigate?: () => void
}) {
  const { t } = useTranslation('layout')
  const Icon = item.icon
  return (
    <NavLink
      to={item.to}
      end={item.end}
      title={collapsed ? t(item.labelKey) : undefined}
      onClick={onNavigate}
      className={({ isActive }) =>
        cn(
          'flex h-[38px] items-center gap-3 rounded-[10px] text-sm font-medium transition-[background-color,color,transform] duration-100 active:scale-[0.98]',
          collapsed ? 'justify-center px-0' : 'px-3',
          isActive
            ? 'bg-brand-soft font-semibold text-brand-700 active:bg-brand-200 dark:text-brand-300 dark:active:bg-brand-200/70'
            : 'text-ink-muted hover:bg-black/5 hover:text-ink active:bg-brand-soft-strong dark:hover:bg-white/5 dark:active:bg-white/15',
        )
      }
    >
      <Icon className={cn('shrink-0', collapsed ? 'size-5' : 'size-[18px]')} aria-hidden />
      {!collapsed && <span className="min-w-0 flex-1 truncate">{t(item.labelKey)}</span>}
      {!collapsed && badge !== undefined && badge > 0 && (
        <span className="ms-auto flex h-5 min-w-5 items-center justify-center rounded-full bg-brand-soft-strong px-1.5 text-[11px] font-semibold text-brand-700 dark:text-brand-300">
          {badge > 9 ? '9+' : badge}
        </span>
      )}
    </NavLink>
  )
}

function NavGroups({
  collapsed,
  unreadCount,
  onNavigate,
}: {
  collapsed: boolean
  unreadCount: number
  onNavigate?: () => void
}) {
  const { t } = useTranslation('layout')
  return (
    <div className={cn('flex flex-col gap-1', collapsed ? 'px-2' : 'ps-4 pe-2')}>
      {!collapsed && (
        <p className="ps-3 pb-1 pt-2 text-xs font-medium text-ink-faint">{t('nav.main')}</p>
      )}
      <nav className="flex flex-col gap-1" aria-label={t('nav.main')}>
        {mainNav.map((item) => (
          <NavRow key={item.to} item={item} collapsed={collapsed} onNavigate={onNavigate} />
        ))}
      </nav>
      <div className="mt-3 flex flex-col gap-1">
        {!collapsed && (
          <p className="ps-3 pb-1 pt-2 text-xs font-medium text-ink-faint">{t('nav.secondary')}</p>
        )}
        <nav className="flex flex-col gap-1" aria-label={t('nav.secondary')}>
          {secondaryNav.map((item) => (
            <NavRow
              key={item.to}
              item={item}
              collapsed={collapsed}
              badge={item.to === '/dashboard/notifications' ? unreadCount : undefined}
              onNavigate={onNavigate}
            />
          ))}
        </nav>
      </div>
    </div>
  )
}

function PlanLink({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useTranslation('layout')
  const { t: tb } = useTranslation('billing')
  const query = useBillingSummary()
  const subscription = query.data?.subscription
  if (!subscription) return null
  let label = t('sidebar.billing')
  if (subscription.status === 'trialing') {
    label = tb('sidebar.trial', { days: subscription.trialDaysLeft })
  } else if (subscription.status === 'active' && subscription.planName) {
    label = tb('sidebar.plan', { plan: subscription.planName })
  } else if (subscription.status === 'past_due') {
    label = tb('sidebar.pastDue')
  } else if (subscription.status === 'expired') {
    label = tb('sidebar.expired')
  } else if (subscription.status === 'canceled') {
    label = tb('sidebar.canceled')
  }
  return (
    <Link
      to="/dashboard/billing"
      onClick={onNavigate}
      className="flex h-9 items-center gap-2 rounded-btn px-2 text-xs font-medium text-ink-muted transition-colors hover:bg-surface-sunken hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
    >
      <CreditCard className="size-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <ChevronRight className="size-3.5 shrink-0 rtl:rotate-180" aria-hidden />
    </Link>
  )
}

function Account({ collapsed, onNavigate }: { collapsed: boolean; onNavigate?: () => void }) {
  const { user, logout } = useAuth()
  const { t } = useTranslation('layout')
  const navigate = useNavigate()
  if (!user) return null

  const displayName = user.shopName || user.name || user.email
  const initial = (displayName || 'M').trim().charAt(0).toUpperCase() || 'M'

  const handleLogout = () => {
    logout()
    navigate('/login')
  }

  const go = (path: string) => {
    onNavigate?.()
    navigate(path)
  }

  const menuItems = (
    <>
      <DropdownMenuItem onSelect={() => go('/dashboard/billing')}>
        <CreditCard className="size-4" aria-hidden />
        {t('topbar.billing')}
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => go('/dashboard/settings/account')}>
        <User className="size-4" aria-hidden />
        {t('topbar.myProfile')}
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => go('/dashboard/settings/account')}>
        <Settings className="size-4" aria-hidden />
        {t('topbar.settings')}
      </DropdownMenuItem>
      <DropdownMenuItem danger onSelect={handleLogout}>
        <LogOut className="size-4" aria-hidden />
        {t('topbar.logout')}
      </DropdownMenuItem>
    </>
  )

  if (collapsed) {
    return (
      <div className="flex justify-center border-t border-line py-3">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              title={displayName}
              aria-label={displayName}
              className="flex size-9 items-center justify-center rounded-[10px] bg-brand-soft text-sm font-bold text-brand-700 transition-[background-color,transform] duration-100 active:scale-95 active:bg-brand-200 dark:text-brand-300 dark:active:bg-brand-200/70"
            >
              {initial}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="right">
            {menuItems}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    )
  }

  return (
    <div className="space-y-2 border-t border-line px-4 pb-3 pt-3">
      <PlanLink onNavigate={onNavigate} />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="flex w-full items-center gap-2 rounded-[10px] bg-surface px-3 py-2.5 text-start transition-colors hover:bg-surface-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 dark:bg-surface-sunken"
          >
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-sm font-bold text-brand-700 dark:text-brand-300">
              {initial}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold text-ink">{displayName}</span>
              <span className="block truncate text-[11px] text-ink-faint" dir="ltr">
                {user.email}
              </span>
            </span>
            <ChevronUp className="size-4 shrink-0 text-ink-faint" aria-hidden />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" side="top" className="min-w-52">
          {menuItems}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

function SidebarBody({
  collapsed,
  onNavigate,
}: {
  collapsed: boolean
  onNavigate?: () => void
}) {
  const { unreadCount } = useNotifications()
  return (
    <>
      <Brand collapsed={collapsed} />
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-4">
        <NavGroups collapsed={collapsed} unreadCount={unreadCount} onNavigate={onNavigate} />
      </div>
      <div className="shrink-0">
        <Account collapsed={collapsed} onNavigate={onNavigate} />
      </div>
    </>
  )
}

export function Sidebar() {
  const { collapsed, mobileOpen, closeMobile } = useSidebar()
  const { t } = useTranslation('layout')
  return (
    <>
      <aside
        aria-label={t('sidebar.menu')}
        className={cn(
          'hidden h-full shrink-0 flex-col bg-canvas transition-[width] duration-200 lg:flex',
          collapsed ? 'w-[80px]' : 'w-[220px]',
        )}
      >
        <SidebarBody collapsed={collapsed} />
      </aside>

      <Dialog open={mobileOpen} onOpenChange={(open) => !open && closeMobile()}>
        <DialogContent title="EcomAssistant" side="start" className="p-0">
          <div className="-mx-5 -my-4 flex h-[calc(100dvh-65px)] flex-col">
            <SidebarBody collapsed={false} onNavigate={closeMobile} />
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
