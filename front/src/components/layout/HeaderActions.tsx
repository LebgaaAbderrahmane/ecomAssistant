import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Bell, Check, Globe, Monitor, Moon, Sun, AlertTriangle, CheckCircle2 } from 'lucide-react'
import { useAuth } from '../../lib/auth.js'
import { useNotifications } from '../../lib/notifications.js'
import { useTheme } from '../../lib/theme.js'
import { formatRelativeTime } from '../../lib/format.js'
import { cn } from '../../lib/cn.js'
import { IconButton } from '../primitives/Button.js'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '../primitives/index.js'

const languages = [
  { value: 'fr', labelKey: 'topbar.languages.fr' },
  { value: 'en', labelKey: 'topbar.languages.en' },
  { value: 'ar', labelKey: 'topbar.languages.ar' },
] as const

const themes = [
  { value: 'light', icon: Sun },
  { value: 'dark', icon: Moon },
  { value: 'system', icon: Monitor },
] as const

function NotificationsMenu() {
  const { t, i18n } = useTranslation('layout')
  const navigate = useNavigate()
  const { notifications, unreadCount, markAsRead, markAllAsRead, whatsappConnected } = useNotifications()
  const [open, setOpen] = useState(false)

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <IconButton
          aria-label={t('topbar.notifications')}
          title={t('topbar.notifications')}
          size="icon-sm"
          variant="secondary"
          className="relative size-9"
        >
          <Bell aria-hidden />
          {!whatsappConnected && whatsappConnected !== undefined && (
            <span className="absolute end-1.5 top-1.5 size-2 rounded-full bg-danger ring-2 ring-canvas" aria-hidden />
          )}
          {unreadCount > 0 && (
            <span className="absolute -end-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-bold text-white">
              {unreadCount > 9 ? '9+' : unreadCount}
            </span>
          )}
        </IconButton>
      </PopoverTrigger>
      <PopoverContent className="w-[min(90vw,360px)] p-0">
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <h3 className="text-sm font-semibold text-ink">{t('topbar.notifications')}</h3>
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={() => void markAllAsRead()}
              className="text-xs font-medium text-brand-600 hover:underline dark:text-brand-300"
            >
              {t('topbar.markAllRead')}
            </button>
          )}
        </div>
        <div className="max-h-80 overflow-y-auto">
          {notifications.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-ink-faint">{t('topbar.noNotifications')}</p>
          ) : (
            notifications.slice(0, 8).map((notif) => {
              const Icon = notif.type.includes('disconnected')
                ? AlertTriangle
                : notif.type.includes('connected')
                  ? CheckCircle2
                  : Bell
              return (
                <button
                  key={notif.id}
                  type="button"
                  onClick={() => {
                    void markAsRead(notif.id)
                    setOpen(false)
                    if (notif.link) navigate(notif.link)
                  }}
                  className={cn(
                    'flex w-full items-start gap-3 border-b border-line-light px-4 py-3 text-start transition-colors last:border-0 hover:bg-surface-sunken',
                    !notif.read && 'bg-brand-soft/40',
                  )}
                >
                  <Icon
                    className={cn(
                      'mt-0.5 size-4 shrink-0',
                      notif.type.includes('disconnected') ? 'text-danger' : notif.type.includes('connected') ? 'text-success' : 'text-ink-faint',
                    )}
                    aria-hidden
                  />
                  <span className="min-w-0 flex-1">
                    <span className={cn('block truncate text-sm', !notif.read ? 'font-medium text-ink' : 'text-ink-muted')}>
                      {notif.title}
                    </span>
                    <span className="mt-0.5 block truncate text-xs text-ink-muted">{notif.message}</span>
                    <span className="mt-1 block text-[11px] text-ink-faint">
                      {formatRelativeTime(notif.createdAt, i18n.language)}
                    </span>
                  </span>
                  {!notif.read && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-brand-600" aria-hidden />}
                </button>
              )
            })
          )}
        </div>
        <div className="border-t border-line p-1">
          <button
            type="button"
            onClick={() => {
              setOpen(false)
              navigate('/dashboard/notifications')
            }}
            className="flex w-full items-center rounded-btn px-2.5 py-2 text-start text-sm text-ink transition-colors hover:bg-surface-sunken"
          >
            {t('topbar.viewAll')}
          </button>
        </div>
      </PopoverContent>
    </Popover>
  )
}

function LanguageMenu() {
  const { t, i18n } = useTranslation('layout')
  const current = (i18n.language || 'fr').split('-')[0]
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton
          aria-label={t('topbar.language')}
          title={t('topbar.language')}
          size="icon-sm"
          variant="secondary"
          className="size-9"
        >
          <Globe aria-hidden />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>{t('topbar.language')}</DropdownMenuLabel>
        {languages.map((language) => (
          <DropdownMenuItem key={language.value} onSelect={() => void i18n.changeLanguage(language.value)}>
            <span className="flex-1">{t(language.labelKey)}</span>
            {current === language.value && <Check className="size-4 text-brand-600" aria-hidden />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function ThemeMenu() {
  const { theme, setTheme } = useTheme()
  const { t } = useTranslation('layout')
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton aria-label={t('topbar.theme')} title={t('topbar.theme')} size="icon-sm" variant="secondary" className="size-9">
          <Sun className="hidden dark:block" aria-hidden />
          <Moon className="dark:hidden" aria-hidden />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>{t('topbar.theme')}</DropdownMenuLabel>
        {themes.map((option) => {
          const Icon = option.icon
          return (
            <DropdownMenuItem key={option.value} onSelect={() => setTheme(option.value)}>
              <Icon className="size-4" aria-hidden />
              <span className="flex-1">{t(`topbar.${option.value}`)}</span>
              {theme === option.value && <Check className="size-4 text-brand-600" aria-hidden />}
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function HeaderActions() {
  return (
    <div className="flex shrink-0 items-center gap-1">
      <NotificationsMenu />
      <LanguageMenu />
      <ThemeMenu />
    </div>
  )
}
