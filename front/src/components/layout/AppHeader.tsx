import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Menu, PanelRight, PanelRightOpen, Search } from 'lucide-react'
import { useSidebar } from '../../lib/sidebar.js'
import { IconButton } from '../primitives/Button.js'
import { Separator } from '../primitives/index.js'
import { HeaderActions } from './HeaderActions.js'
import { routeTitles } from './nav.js'

export function AppHeader({
  title,
  actionsTarget,
  descriptionTarget,
  onOpenSearch,
}: {
  title: string
  actionsTarget: (node: HTMLDivElement | null) => void
  descriptionTarget: (node: HTMLDivElement | null) => void
  onOpenSearch: () => void
}) {
  const { t } = useTranslation('layout')
  const location = useLocation()
  const { collapsed, toggle, openMobile } = useSidebar()

  const route = routeTitles.find(
    (item) => location.pathname === item.prefix || location.pathname.startsWith(`${item.prefix}/`),
  )
  const heading = title || (route ? t(route.labelKey) : '')

  return (
    <header className="sticky top-0 z-40 flex shrink-0 items-center gap-2 bg-canvas px-3 py-3 sm:gap-3 sm:px-6">
      <IconButton
        aria-label={t('nav.openMenu')}
        onClick={openMobile}
        size="icon-sm"
        className="lg:hidden"
      >
        <Menu aria-hidden />
      </IconButton>
      <IconButton
        aria-label={collapsed ? t('nav.expand') : t('nav.collapse')}
        onClick={toggle}
        size="icon-sm"
        className="hidden lg:inline-flex"
      >
        {collapsed ? <PanelRightOpen className="rtl:rotate-180" aria-hidden /> : <PanelRight className="rtl:rotate-180" aria-hidden />}
      </IconButton>
      <Separator orientation="vertical" className="hidden h-[17px] lg:block" />
      <div className="flex min-w-0 flex-1 items-baseline gap-2.5">
        <h1 className="min-w-0 truncate text-lg font-semibold text-ink">{heading}</h1>
        <div
          ref={descriptionTarget}
          className="hidden min-w-0 truncate text-xs font-normal text-ink-muted sm:block"
        />
      </div>

      <div ref={actionsTarget} className="hidden shrink-0 items-center gap-1 sm:flex" />

      <button
        type="button"
        onClick={onOpenSearch}
        className="hidden h-9 w-full max-w-md items-center gap-2 rounded-btn border border-line bg-surface px-3 text-start text-[13px] text-ink-faint transition-colors hover:border-line-strong hover:text-ink-muted md:flex"
      >
        <Search className="size-4 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1 truncate">{t('search.placeholder')}</span>
        <kbd className="rounded border border-line bg-surface-sunken px-1.5 py-0.5 font-mono text-[10px] text-ink-muted">
          ⌘K
        </kbd>
      </button>
      <IconButton
        aria-label={t('search.title')}
        onClick={onOpenSearch}
        size="icon-sm"
        className="md:hidden"
      >
        <Search aria-hidden />
      </IconButton>

      <HeaderActions />
    </header>
  )
}
