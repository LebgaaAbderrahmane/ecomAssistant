import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, Bell, CheckCircle2, Inbox } from 'lucide-react'
import { toast } from 'sonner'
import {
  useMarkAllNotificationsRead,
  useMarkNotificationRead,
  useNotificationsInfinite,
} from '../../api/queries.js'
import type { NotificationItem } from '../../api/types.js'
import { useNotifications } from '../../lib/notifications.js'
import { formatDateTime, formatRelativeTime } from '../../lib/format.js'
import { useInfiniteScroll } from '../../lib/useInfiniteScroll.js'
import { cn } from '../../lib/cn.js'
import { Page } from '../../components/layout/Page.js'
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  SegmentedControl,
  Skeleton,
  Spinner,
} from '../../components/primitives/index.js'

function iconFor(type: string) {
  if (type.includes('disconnected')) return AlertTriangle
  if (type.includes('reconnected') || type.includes('connected')) return CheckCircle2
  return Bell
}

function iconTone(type: string) {
  if (type.includes('disconnected')) return 'bg-danger-soft text-danger'
  if (type.includes('reconnected') || type.includes('connected')) return 'bg-success-soft text-success'
  return 'bg-surface-sunken text-ink-muted'
}

export function Notifications() {
  const { t, i18n } = useTranslation('notifications')
  const { t: tc } = useTranslation('common')
  const navigate = useNavigate()
  const { fetchNotifications } = useNotifications()

  const [tab, setTab] = useState<'all' | 'unread'>('all')
  const unreadOnly = tab === 'unread'

  const notificationsQuery = useNotificationsInfinite(unreadOnly)
  const markReadMutation = useMarkNotificationRead()
  const markAllMutation = useMarkAllNotificationsRead()

  const notifications = useMemo(
    () => notificationsQuery.data?.pages.flatMap((page) => page.data) ?? [],
    [notificationsQuery.data],
  )
  const unreadCount = notificationsQuery.data?.pages.at(-1)?.unreadCount ?? 0

  const loadMoreRef = useInfiniteScroll({
    hasNextPage: Boolean(notificationsQuery.hasNextPage),
    isFetchingNextPage: notificationsQuery.isFetchingNextPage,
    fetchNextPage: notificationsQuery.fetchNextPage,
  })

  useEffect(() => {
    document.title = `${t('title')} — EcomAssistant`
  }, [t])

  const handleNotificationClick = async (notification: NotificationItem) => {
    if (!notification.read) {
      try {
        await markReadMutation.mutateAsync(notification.id)
        void fetchNotifications()
      } catch {
        toast.error(t('markReadError'))
      }
    }
    if (notification.link) navigate(notification.link)
  }

  const handleMarkAll = async () => {
    try {
      await markAllMutation.mutateAsync()
      void fetchNotifications()
      toast.success(t('allRead'))
    } catch {
      toast.error(tc('updateError'))
    }
  }

  return (
    <Page title={t('title')} description={t('subtitle')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SegmentedControl
          value={tab}
          onValueChange={(value) => setTab(value as 'all' | 'unread')}
          aria-label={t('title')}
          options={[
            { value: 'all', label: t('tabs.all') },
            { value: 'unread', label: t('tabs.unread') },
          ]}
        />
        <Button
          variant="secondary"
          size="sm"
          loading={markAllMutation.isPending}
          disabled={unreadCount === 0}
          onClick={() => void handleMarkAll()}
        >
          {t('markAllRead')}
        </Button>
      </div>

      {notificationsQuery.isPending ? (
        <div className="space-y-3 rounded-card border border-line bg-surface p-4">
          {Array.from({ length: 5 }).map((_, index) => (
            <div key={index} className="flex items-start gap-3">
              <Skeleton className="size-8 shrink-0 rounded-full" />
              <div className="min-w-0 flex-1 space-y-1.5">
                <Skeleton className="h-4 w-2/3 max-w-xs" />
                <Skeleton className="h-3 w-full max-w-md" />
                <Skeleton className="h-3 w-24" />
              </div>
              <Skeleton className="h-5 w-12 rounded-full" />
            </div>
          ))}
        </div>
      ) : notificationsQuery.isError ? (
        <ErrorState
          title={tc('loadError')}
          onRetry={() => void notificationsQuery.refetch()}
          retryLabel={tc('retry')}
        />
      ) : notifications.length === 0 ? (
        <EmptyState
          icon={<Inbox className="size-5" />}
          title={unreadOnly ? t('emptyUnread') : t('empty')}
          action={
            unreadOnly ? (
              <Button variant="secondary" size="sm" onClick={() => setTab('all')}>
                {t('tabs.all')}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <div className="overflow-hidden rounded-card border border-line bg-surface">
            <ul>
              {notifications.map((notification) => {
                const Icon = iconFor(notification.type)
                return (
                  <li key={notification.id} className="border-b border-line-light last:border-0">
                    <button
                      type="button"
                      onClick={() => void handleNotificationClick(notification)}
                      className={cn(
                        'flex w-full items-start gap-3 px-4 py-3.5 text-start transition-colors hover:bg-surface-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500',
                        !notification.read && 'bg-brand-soft/30',
                      )}
                    >
                      <span
                        className={cn(
                          'mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full',
                          iconTone(notification.type),
                        )}
                        aria-hidden
                      >
                        <Icon className="size-4" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                          <span
                            className={cn(
                              'truncate text-sm',
                              !notification.read
                                ? 'font-semibold text-ink'
                                : 'font-medium text-ink-secondary',
                            )}
                          >
                            {notification.title}
                          </span>
                          {!notification.read && (
                            <span className="size-2 shrink-0 rounded-full bg-brand-600" aria-hidden />
                          )}
                        </span>
                        <span className="mt-0.5 line-clamp-2 block text-sm text-ink-muted">
                          {notification.message}
                        </span>
                        <time
                          dateTime={notification.createdAt}
                          title={formatDateTime(notification.createdAt, i18n.language)}
                          className="mt-1 block font-mono text-xs text-ink-faint"
                        >
                          {formatRelativeTime(notification.createdAt, i18n.language)}
                        </time>
                      </span>
                      {notification.link && (
                        <Badge variant="info" className="mt-0.5 shrink-0">
                          {t('view')}
                        </Badge>
                      )}
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>

          <div
            ref={loadMoreRef}
            className="flex min-h-10 items-center justify-center py-2"
            aria-live="polite"
          >
            {notificationsQuery.isFetchingNextPage ? (
              <span className="inline-flex items-center gap-2 text-xs text-ink-muted">
                <Spinner className="size-4" />
                {tc('loading')}
              </span>
            ) : !notificationsQuery.hasNextPage ? (
              <span className="text-xs text-ink-faint">{t('end')}</span>
            ) : null}
          </div>
        </>
      )}
    </Page>
  )
}
