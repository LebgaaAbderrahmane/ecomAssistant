import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Bot, Mail, MessageSquare, PanelRight, User } from 'lucide-react'
import type { ConversationDetail, ConversationSummary, InboxMessage } from '../../../../api/types.js'
import { escalationReasonLabel } from '../../../../lib/escalationReason.js'
import { formatDate, formatPhone } from '../../../../lib/format.js'
import {
  Badge,
  Banner,
  Button,
  EmptyState,
  ErrorState,
  IconButton,
  Skeleton,
} from '../../../../components/primitives/index.js'
import { InboxMessageBubble } from './InboxMessageBubble.js'
import { InboxComposer } from './InboxComposer.js'

function groupMessagesByDay(messages: InboxMessage[], language: string) {
  const groups: Array<{ key: string; label: string; items: InboxMessage[] }> = []
  for (const message of messages) {
    const date = new Date(message.createdAt)
    const key = Number.isNaN(date.getTime())
      ? 'unknown'
      : `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`
    let group = groups[groups.length - 1]
    if (!group || group.key !== key) {
      group = {
        key,
        label: Number.isNaN(date.getTime()) ? '—' : formatDate(date, language),
        items: [],
      }
      groups.push(group)
    }
    group.items.push(message)
  }
  return groups
}

export function ConversationThread({
  conversation,
  detail,
  loading,
  error,
  onRetryLoad,
  whatsappConnected,
  onBack,
  onOpenContext,
  onTakeOver,
  onHandBack,
  onMarkUnread,
  actionPending,
  onSend,
  onSendImage,
  sending,
  onRetryMessage,
}: {
  conversation: ConversationSummary | null
  detail: ConversationDetail | undefined
  loading: boolean
  error: boolean
  onRetryLoad: () => void
  whatsappConnected: boolean
  onBack: () => void
  onOpenContext: () => void
  onTakeOver: () => void
  onHandBack: () => void
  onMarkUnread: () => void
  actionPending: boolean
  onSend: (text: string) => Promise<boolean>
  onSendImage: (file: File, caption: string) => Promise<boolean>
  sending: boolean
  onRetryMessage: (messageId: string) => Promise<void>
}) {
  const { t, i18n } = useTranslation('inbox')
  const { t: te } = useTranslation('escalations')
  const { t: tc } = useTranslation('common')
  const language = i18n.language
  const [retryingId, setRetryingId] = useState<string | null>(null)
  const bottomRef = useRef<HTMLDivElement | null>(null)

  const messages = detail?.messages ?? []
  const groups = useMemo(() => groupMessagesByDay(messages, language), [messages, language])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' })
  }, [conversation?.id, messages.length])

  const handleRetry = async (messageId: string) => {
    setRetryingId(messageId)
    try {
      await onRetryMessage(messageId)
    } finally {
      setRetryingId(null)
    }
  }

  if (!conversation) {
    if (loading) {
      return (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex items-center gap-2 border-b border-line px-3 py-3">
            <IconButton aria-label={t('thread.back')} className="lg:hidden" onClick={onBack}>
              <ArrowLeft className="rtl:rotate-180" aria-hidden />
            </IconButton>
            <Skeleton className="h-5 w-40" />
          </div>
          <div className="flex-1 space-y-3 p-4">
            <Skeleton className="h-14 w-2/3" />
            <Skeleton className="ms-auto h-14 w-1/2" />
            <Skeleton className="h-14 w-3/5" />
          </div>
        </div>
      )
    }
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex items-center gap-2 border-b border-line px-3 py-3">
          <IconButton aria-label={t('thread.back')} className="lg:hidden" onClick={onBack}>
            <ArrowLeft className="rtl:rotate-180" aria-hidden />
          </IconButton>
        </div>
        <ErrorState
          title={t('thread.loadError')}
          onRetry={onRetryLoad}
          retryLabel={tc('retry')}
        />
      </div>
    )
  }

  const customer = conversation.customer
  const customerName = customer.name || customer.phone || t('list.unknownCustomer')
  const isHuman = conversation.takenOverByHuman
  const isEscalated =
    Boolean(conversation.escalatedAt) && conversation.status !== 'RESOLVED'

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <div className="flex shrink-0 flex-wrap items-start justify-between gap-2 border-b border-line px-3 py-3 sm:px-4">
        <div className="flex min-w-0 items-start gap-2">
          <IconButton
            aria-label={t('thread.back')}
            className="mt-0.5 lg:hidden"
            onClick={onBack}
          >
            <ArrowLeft className="rtl:rotate-180" aria-hidden />
          </IconButton>
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold text-ink">{customerName}</h2>
            <p className="font-mono text-xs text-ink-muted tabular" dir="ltr">
              {formatPhone(customer.phone)}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          <Badge variant={isHuman ? 'info' : 'neutral'}>
            {isHuman ? <User className="size-3" aria-hidden /> : <Bot className="size-3" aria-hidden />}
            {isHuman ? t('owner.human') : t('owner.ai')}
          </Badge>
          {isHuman ? (
            <Button variant="secondary" size="sm" onClick={onHandBack} loading={actionPending}>
              <Bot className="size-3.5" aria-hidden />
              {t('thread.handBack')}
            </Button>
          ) : (
            <Button variant="primary" size="sm" onClick={onTakeOver} loading={actionPending}>
              <User className="size-3.5" aria-hidden />
              {t('thread.takeOver')}
            </Button>
          )}
          <Button variant="ghost" size="sm" onClick={onMarkUnread}>
            <Mail className="size-3.5" aria-hidden />
            <span className="hidden sm:inline">{t('thread.markUnread')}</span>
          </Button>
          <Button variant="ghost" size="sm" className="lg:hidden" onClick={onOpenContext}>
            <PanelRight className="size-3.5" aria-hidden />
            <span className="hidden sm:inline">{t('thread.context')}</span>
          </Button>
        </div>
      </div>

      {isEscalated && (
        <div className="shrink-0 px-3 pt-3 sm:px-4">
          <Banner tone="warning" title={t('thread.escalatedBanner')}>
            {conversation.escalationReason ? escalationReasonLabel(te, conversation.escalationReason) : t('thread.escalatedFallback')}
          </Banner>
        </div>
      )}

      <div
        role="log"
        aria-live="polite"
        aria-label={customerName}
        className="scrollbar-thin min-h-0 flex-1 space-y-4 overflow-y-auto bg-surface-sunken/30 px-3 py-4 sm:px-4"
      >
        {loading && !detail ? (
          <div className="space-y-3">
            <Skeleton className="h-14 w-2/3" />
            <Skeleton className="ms-auto h-14 w-1/2" />
            <Skeleton className="h-14 w-3/5" />
          </div>
        ) : error && !detail ? (
          <ErrorState
            title={t('thread.loadError')}
            onRetry={onRetryLoad}
            retryLabel={tc('retry')}
          />
        ) : messages.length === 0 ? (
          <EmptyState
            icon={<MessageSquare className="size-5" />}
            title={t('thread.noMessages')}
            className="py-10"
          />
        ) : (
          groups.map((group) => (
            <div key={group.key} className="space-y-3">
              <div className="flex items-center gap-2">
                <span className="h-px flex-1 bg-line" aria-hidden />
                <span className="rounded-full bg-surface px-2 py-0.5 text-[11px] font-medium text-ink-muted">
                  {group.label}
                </span>
                <span className="h-px flex-1 bg-line" aria-hidden />
              </div>
              {group.items.map((message) => (
                <InboxMessageBubble
                  key={message.id}
                  message={message}
                  language={language}
                  retrying={retryingId === message.id}
                  onRetry={(id) => void handleRetry(id)}
                />
              ))}
            </div>
          ))
        )}
        <div ref={bottomRef} />
      </div>

      <InboxComposer
        conversationId={conversation.id}
        whatsappConnected={whatsappConnected}
        takenOver={conversation.takenOverByHuman}
        sending={sending}
        onSend={onSend}
        onSendImage={onSendImage}
      />
    </div>
  )
}
