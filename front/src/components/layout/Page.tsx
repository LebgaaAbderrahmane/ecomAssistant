import type { ReactNode } from 'react'
import { Menu, PanelRight, PanelRightOpen, Search } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useSidebar } from '../../lib/sidebar.js'
import { cn } from '../../lib/cn.js'
import { IconButton } from '../primitives/Button.js'
import { Separator } from '../primitives/index.js'
import { HeaderActions } from './HeaderActions.js'
import { CommandPalette, useCommandPalette } from './CommandPalette.js'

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
  const { t } = useTranslation('layout')
  const { collapsed, toggle, openMobile } = useSidebar()
  const palette = useCommandPalette()

  return (
    <div className="flex h-full min-h-0 flex-col">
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
          {collapsed ? <PanelRightOpen aria-hidden /> : <PanelRight aria-hidden />}
        </IconButton>
        <Separator orientation="vertical" className="hidden h-[17px] lg:block" />
        <h1 className="min-w-0 flex-1 truncate text-lg font-semibold text-ink">{title}</h1>

        <button
          type="button"
          onClick={() => palette.setOpen(true)}
          className="hidden h-9 w-full max-w-md items-center gap-2 rounded-btn border border-line bg-surface px-3 text-start text-[13px] text-ink-faint transition-colors hover:border-line-strong hover:text-ink-muted md:flex"
        >
          <Search className="size-4 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1 truncate">{t('search.placeholder')}</span>
          <kbd className="rounded border border-line bg-surface-sunken px-1.5 py-0.5 font-mono text-[10px] text-ink-faint">
            ⌘K
          </kbd>
        </button>
        <IconButton
          aria-label={t('search.title')}
          onClick={() => palette.setOpen(true)}
          size="icon-sm"
          className="md:hidden"
        >
          <Search aria-hidden />
        </IconButton>

        <HeaderActions />
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto ps-0 pe-3 pb-3 sm:pe-6 sm:pb-4">
        <div
          className={cn(
            'min-h-full rounded-panel border border-tabs-active bg-surface p-3 sm:p-4 lg:p-5',
            className,
          )}
        >
          {(description || actions) && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              {description ? (
                <p className="text-sm text-ink-muted">{description}</p>
              ) : (
                <span />
              )}
              {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
            </div>
          )}
          <div className="space-y-6">{children}</div>
        </div>
      </div>

      <CommandPalette open={palette.open} onOpenChange={palette.setOpen} />
    </div>
  )
}
