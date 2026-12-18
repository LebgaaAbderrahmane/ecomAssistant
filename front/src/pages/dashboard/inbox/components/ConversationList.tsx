import type { MutableRefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { MessageSquare } from 'lucide-react'
import type { ConversationSummary } from '../../../../api/types.js'
import { formatDateTime, formatPhone, formatRelativeTime } from '../../../../lib/format.js'
import { cn } from '../../../../lib/cn.js'
import {
  Badge,
  EmptyState,
  ErrorState,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Spinner,
} from '../../../../components/primitives/index.js'

const FILTERS = ['all', 'needs_human', 'escalated', 'mine'] as const

export function ConversationList({
  conversations,
  total,
  isLoading,
  isError,
  onRetry,
  hasNextPage,
  isFetchingNextPage,
  sentinelRef,
  selectedId,
  onSelect,
  filter,
  onFilterChange,
  searchInput,
  onSearchInputChange,
}: {
  conversations: ConversationSummary[]
  total: number
  isLoading: boolean
  isError: boolean
  onRetry: () => void
  hasNextPage: boolean
  isFetchingNextPage: boolean
  sentinelRef: MutableRefObject<HTMLDivElement | null>
  selectedId: string | null
  onSelect: (id: string) => void
  filter: string
  onFilterChange: (filter: string) => void
  searchInput: string
  onSearchInputChange: (value: string) => void
}) {
  const { t, i18n } = useTranslation('inbox')
  const { t: tc } = useTranslation('common')
  const language = i18n.language
  const filterLabel = (value: (typeof FILTERS)[number]) => {
    if (value === 'needs_human') return t('list.filterNeedsHuman')
    if (value === 'escalated') return t('list.filterEscalated')
    if (value === 'mine') return t('list.filterMine')
    return t('list.filterAll')
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="shrink-0 space-y-3 border-b border-line p-3">
        <Input
          label={t('list.searchLabel')}
          placeholder={t('list.searchPlaceholder')}
          value={searchInput}
          onChange={(event) => onSearchInputChange(event.target.value)}
        />
        <div className="space-y-1.5">
          <Label>{t('list.filter')}</Label>
          <Select value={filter} onValueChange={onFilterChange}>
            <SelectTrigger aria-label={t('list.filter')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {FILTERS.map((value) => (
                <SelectItem key={value} value={value}>
                  {filterLabel(value)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <p className="text-xs text-ink-muted">{t('list.countTotal', { count: total })}</p>
      </div>

      <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">
        {isLoading ? (
          <div className="space-y-3 p-3">
            {Array.from({ length: 6 }).map((_, index) => (
              <div key={index} className="space-y-2 rounded-card border border-line p-3">
                <div className="flex justify-between gap-2">
                  <Skeleton className="h-4 w-28" />
                  <Skeleton className="h-3 w-10" />
                </div>
                <Skeleton className="h-3 w-full" />
                <Skeleton className="h-4 w-16 rounded-full" />
              </div>
            ))}
          </div>
        ) : isError ? (
          <div className="p-3">
            <ErrorState
              title={t('list.loadError')}
              onRetry={onRetry}
              retryLabel={tc('retry')}
            />
          </div>
        ) : conversations.length === 0 ? (
          <EmptyState
            icon={<MessageSquare className="size-5" />}
            title={filter !== 'all' || searchInput.trim() ? t('list.emptyFiltered') : t('list.empty')}
          />
        ) : (
          <>
            <ul>
              {conversations.map((conversation) => {
                const customer = conversation.customer
                const name = customer.name || customer.phone || t('list.unknownCustomer')
                const preview = conversation.lastMessage?.content?.trim() || t('list.noMessage')
                const timestamp =
                  conversation.lastMessage?.createdAt ??
                  conversation.lastMessageAt ??
                  conversation.createdAt
                const isUnread = conversation.unreadCount > 0
                const isSelected = selectedId === conversation.id
                const isEscalated =
                  Boolean(conversation.escalatedAt) && conversation.status !== 'RESOLVED'
                return (
                  <li key={conversation.id}>
                    <button
                      type="button"
                      onClick={() => onSelect(conversation.id)}
                      aria-current={isSelected ? 'true' : undefined}
                      className={cn(
                        'flex w-full flex-col gap-1.5 border-b border-line-light px-3 py-3 text-start transition-colors hover:bg-surface-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500',
                        isSelected && 'bg-brand-soft/40',
                        isUnread && !isSelected && 'bg-brand-soft/20',
                      )}
                    >
                      <span className="flex items-start justify-between gap-2">
                        <span
                          className={cn(
                            'min-w-0 flex-1 truncate text-sm',
                            isUnread ? 'font-semibold text-ink' : 'font-medium text-ink',
                          )}
                        >
                          {name}
                        </span>
                        <time
                          dateTime={timestamp}
                          title={formatDateTime(timestamp, language)}
                          className="shrink-0 text-[11px] text-ink-faint"
                        >
                          {formatRelativeTime(timestamp, language)}
                        </time>
                      </span>
                      <span
                        className={cn(
                          'line-clamp-1 block text-xs',
                          isUnread ? 'text-ink-muted' : 'text-ink-faint',
                        )}
                      >
                        {preview}
                      </span>
                      <span className="flex flex-wrap items-center gap-1.5">
                        <Badge variant={conversation.takenOverByHuman ? 'info' : 'neutral'}>
                          {conversation.takenOverByHuman ? t('owner.human') : t('owner.ai')}
                        </Badge>
                        {isEscalated && <Badge variant="warning">{t('list.escalated')}</Badge>}
                        {conversation.status === 'RESOLVED' && (
                          <Badge variant="neutral">{t('status.resolved')}</Badge>
                        )}
                        {isUnread && (
                          <span className="ms-auto inline-flex min-w-5 items-center justify-center rounded-full bg-brand-600 px-1.5 text-[11px] font-semibold text-white">
                            {conversation.unreadCount > 9 ? '9+' : conversation.unreadCount}
                          </span>
                        )}
                      </span>
                      <span className="sr-only" dir="ltr">
                        {formatPhone(customer.phone)}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
            <div ref={sentinelRef} className="flex h-10 items-center justify-center">
              {isFetchingNextPage && <Spinner className="size-4" />}
              {!hasNextPage && conversations.length > 0 && (
                <span className="text-xs text-ink-faint">{t('list.end')}</span>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
