import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { MessageSquare } from 'lucide-react'
import { toast } from 'sonner'
import type { ConversationSummary } from '../../../api/types.js'
import {
  useConversationMessages,
  useConversationsInfinite,
  useHandBackConversation,
  useMarkConversationRead,
  useMarkConversationUnread,
  useRetryConversationMessage,
  useSendConversationImage,
  useSendConversationMessage,
  useTakeOverConversation,
  useWhatsAppStatus,
} from '../../../api/queries.js'
import { useInfiniteScroll } from '../../../lib/useInfiniteScroll.js'
import { cn } from '../../../lib/cn.js'
import { Page } from '../../../components/layout/Page.js'
import {
  Button,
  Dialog,
  DialogContent,
  DrawerContent,
  EmptyState,
} from '../../../components/primitives/index.js'
import { ConversationList } from './components/ConversationList.js'
import { ConversationThread } from './components/ConversationThread.js'
import { ConversationContext } from './components/ConversationContext.js'

type ConfirmAction = 'takeover' | 'handback'
const VALID_FILTERS = new Set(['all', 'needs_human', 'escalated', 'mine'])

export function Inbox() {
  const { t } = useTranslation('inbox')
  const { t: tc } = useTranslation('common')
  const [searchParams, setSearchParams] = useSearchParams()

  const selectedId = searchParams.get('conversation')
  const rawFilter = searchParams.get('filter') ?? 'all'
  const filter = VALID_FILTERS.has(rawFilter) ? rawFilter : 'all'
  const search = searchParams.get('q') ?? ''

  const [searchInput, setSearchInput] = useState(search)
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null)
  const [contextOpen, setContextOpen] = useState(false)
  const skipAutoReadRef = useRef<string | null>(null)

  const updateParams = useCallback(
    (updater: (params: URLSearchParams) => void, replace = false) => {
      setSearchParams(
        (previous) => {
          const next = new URLSearchParams(previous)
          updater(next)
          return next
        },
        { replace },
      )
    },
    [setSearchParams],
  )

  const selectConversation = useCallback(
    (id: string | null) => {
      updateParams((params) => {
        if (id) params.set('conversation', id)
        else params.delete('conversation')
      })
    },
    [updateParams],
  )

  useEffect(() => {
    setSearchInput(search)
  }, [search])

  useEffect(() => {
    const trimmed = searchInput.trim()
    if (trimmed === search) return
    const timer = window.setTimeout(() => {
      updateParams((params) => {
        if (trimmed) params.set('q', trimmed)
        else params.delete('q')
      }, true)
    }, 250)
    return () => window.clearTimeout(timer)
  }, [searchInput, search, updateParams])

  useEffect(() => {
    skipAutoReadRef.current = null
    setContextOpen(false)
  }, [selectedId])

  const queryParams = useMemo(
    () => ({
      filter: filter === 'all' ? undefined : filter,
      search: search || undefined,
      limit: 25,
    }),
    [filter, search],
  )

  const conversationsQuery = useConversationsInfinite(queryParams)
  const detailQuery = useConversationMessages(selectedId)
  const whatsappQuery = useWhatsAppStatus()
  const sendMutation = useSendConversationMessage()
  const sendImageMutation = useSendConversationImage()
  const retryMutation = useRetryConversationMessage()
  const markReadMutation = useMarkConversationRead()
  const markUnreadMutation = useMarkConversationUnread()
  const takeOverMutation = useTakeOverConversation()
  const handBackMutation = useHandBackConversation()

  const conversations = useMemo(() => {
    const seen = new Set<string>()
    const result: ConversationSummary[] = []
    for (const page of conversationsQuery.data?.pages ?? []) {
      for (const conversation of page.data) {
        if (seen.has(conversation.id)) continue
        seen.add(conversation.id)
        result.push(conversation)
      }
    }
    return result
  }, [conversationsQuery.data])

  const total = conversationsQuery.data?.pages[0]?.pagination.total ?? conversations.length
  const selectedSummary = conversations.find((item) => item.id === selectedId) ?? null
  const detail = detailQuery.data
  const selectedConversation = detail?.conversation ?? selectedSummary
  const whatsappConnected =
    whatsappQuery.data?.status === 'connected' || whatsappQuery.data?.status === 'ready'

  const sentinelRef = useInfiniteScroll({
    hasNextPage: Boolean(conversationsQuery.hasNextPage),
    isFetchingNextPage: conversationsQuery.isFetchingNextPage,
    fetchNextPage: conversationsQuery.fetchNextPage,
  })

  const unreadCount = detail?.conversation.unreadCount ?? selectedSummary?.unreadCount ?? 0
  const { mutateAsync: markRead } = markReadMutation
  useEffect(() => {
    if (!selectedId) {
      skipAutoReadRef.current = null
      return
    }
    if (skipAutoReadRef.current === selectedId || unreadCount <= 0) return
    skipAutoReadRef.current = selectedId
    void markRead(selectedId)
      .catch(() => {})
      .finally(() => {
        if (skipAutoReadRef.current === selectedId) skipAutoReadRef.current = null
      })
  }, [selectedId, unreadCount, markRead])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const isEditable =
        Boolean(target?.isContentEditable) ||
        ['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName ?? '')
      if (isEditable || event.metaKey || event.ctrlKey || event.altKey) return

      if (event.key === 'j' || event.key === 'k') {
        if (conversations.length === 0) return
        event.preventDefault()
        const index = conversations.findIndex((item) => item.id === selectedId)
        const nextIndex =
          event.key === 'j'
            ? index < 0
              ? 0
              : Math.min(index + 1, conversations.length - 1)
            : index < 0
              ? 0
              : Math.max(index - 1, 0)
        const next = conversations[nextIndex]
        if (next && next.id !== selectedId) selectConversation(next.id)
        return
      }

      if (event.key === 'Enter') {
        if (selectedId) {
          const composer = document.getElementById('inbox-composer') as HTMLTextAreaElement | null
          if (composer && !composer.disabled) {
            event.preventDefault()
            composer.focus()
          }
        } else if (conversations[0]) {
          event.preventDefault()
          selectConversation(conversations[0].id)
        }
        return
      }

      if (event.key === 'Escape' && selectedId) {
        event.preventDefault()
        selectConversation(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [conversations, selectedId, selectConversation])

  const handleSend = async (text: string): Promise<boolean> => {
    if (!selectedId) return false
    try {
      const result = await sendMutation.mutateAsync({ conversationId: selectedId, text })
      if (result.message.deliveryStatus === 'failed') {
        toast.error(t('toasts.sendFailed'))
      }
      return true
    } catch {
      toast.error(t('toasts.sendError'))
      return false
    }
  }

  const handleSendImage = async (file: File, caption: string): Promise<boolean> => {
    if (!selectedId) return false
    try {
      const result = await sendImageMutation.mutateAsync({
        conversationId: selectedId,
        file,
        caption,
      })
      if (result.message.deliveryStatus === 'failed') {
        toast.error(t('toasts.sendFailed'))
      }
      return true
    } catch {
      toast.error(t('toasts.sendError'))
      return false
    }
  }

  const handleRetryMessage = async (messageId: string) => {
    if (!selectedId) return
    try {
      const result = await retryMutation.mutateAsync({ conversationId: selectedId, messageId })
      if (result.message.deliveryStatus === 'failed') {
        toast.error(t('toasts.sendFailed'))
      }
    } catch {
      toast.error(t('toasts.retryError'))
    }
  }

  const handleMarkUnread = async () => {
    if (!selectedId) return
    try {
      skipAutoReadRef.current = selectedId
      await markUnreadMutation.mutateAsync(selectedId)
      toast.success(t('toasts.markedUnread'))
    } catch {
      skipAutoReadRef.current = null
      toast.error(t('toasts.actionError'))
    }
  }

  const actionPending = takeOverMutation.isPending || handBackMutation.isPending
  const handleConfirmAction = async () => {
    if (!selectedId || !confirmAction) return
    try {
      if (confirmAction === 'takeover') {
        await takeOverMutation.mutateAsync(selectedId)
        toast.success(t('toasts.takenOver'))
      } else {
        await handBackMutation.mutateAsync(selectedId)
        toast.success(t('toasts.handedBack'))
      }
      setConfirmAction(null)
    } catch {
      toast.error(t('toasts.actionError'))
    }
  }

  return (
    <Page title={t('title')} description={t('subtitle')} fill>
      <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden lg:grid-cols-[250px_minmax(0,1fr)_260px] xl:grid-cols-[300px_minmax(0,1fr)_320px]">
        <div
          className={cn(
            'min-h-0 min-w-0 flex-col overflow-hidden lg:flex lg:border-e lg:border-line',
            selectedId ? 'hidden' : 'flex',
          )}
        >
          <ConversationList
            conversations={conversations}
            total={total}
            isLoading={conversationsQuery.isPending}
            isError={conversationsQuery.isError}
            onRetry={() => void conversationsQuery.refetch()}
            hasNextPage={Boolean(conversationsQuery.hasNextPage)}
            isFetchingNextPage={conversationsQuery.isFetchingNextPage}
            sentinelRef={sentinelRef}
            selectedId={selectedId}
            onSelect={selectConversation}
            filter={filter}
            onFilterChange={(value) =>
              updateParams((params) => {
                if (value === 'all') params.delete('filter')
                else params.set('filter', value)
              })
            }
            searchInput={searchInput}
            onSearchInputChange={setSearchInput}
          />
        </div>

        <section
          className={cn(
            'min-h-0 min-w-0 flex-col overflow-hidden',
            selectedId ? 'flex' : 'hidden lg:flex',
          )}
        >
          {selectedId ? (
            <ConversationThread
              conversation={selectedConversation}
              detail={detail}
              loading={detailQuery.isPending}
              error={detailQuery.isError}
              onRetryLoad={() => void detailQuery.refetch()}
              whatsappConnected={whatsappConnected}
              onBack={() => selectConversation(null)}
              onOpenContext={() => setContextOpen(true)}
              onTakeOver={() => setConfirmAction('takeover')}
              onHandBack={() => setConfirmAction('handback')}
              onMarkUnread={() => void handleMarkUnread()}
              actionPending={actionPending}
              onSend={handleSend}
              onSendImage={handleSendImage}
              sending={sendMutation.isPending || sendImageMutation.isPending}
              onRetryMessage={handleRetryMessage}
            />
          ) : (
            <EmptyState
              icon={<MessageSquare className="size-5" />}
              title={t('thread.placeholderTitle')}
              description={t('thread.placeholderDescription')}
              className="m-auto"
            />
          )}
        </section>

        <div className="hidden min-h-0 min-w-0 flex-col overflow-hidden border-s border-line lg:flex">
          <div className="shrink-0 border-b border-line px-4 py-3">
            <h2 className="text-sm font-semibold text-ink">{t('context.title')}</h2>
          </div>
          <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">
            <ConversationContext
              detail={detail}
              loading={Boolean(selectedId) && detailQuery.isPending}
            />
          </div>
        </div>
      </div>

      <Dialog open={contextOpen} onOpenChange={setContextOpen}>
        <DrawerContent
          title={t('context.title')}
          description={
            selectedConversation
              ? selectedConversation.customer.name || selectedConversation.customer.phone
              : undefined
          }
        >
          <ConversationContext
            detail={detail}
            loading={Boolean(selectedId) && detailQuery.isPending}
          />
        </DrawerContent>
      </Dialog>

      {confirmAction && (
        <Dialog
          open={Boolean(confirmAction)}
          onOpenChange={(open) => {
            if (!open && !actionPending) setConfirmAction(null)
          }}
        >
          <DialogContent
            title={
              confirmAction === 'takeover'
                ? t('dialogs.takeOverTitle')
                : t('dialogs.handBackTitle')
            }
            description={
              confirmAction === 'takeover'
                ? t('dialogs.takeOverDesc')
                : t('dialogs.handBackDesc')
            }
          >
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                variant="secondary"
                onClick={() => setConfirmAction(null)}
                disabled={actionPending}
              >
                {tc('cancel')}
              </Button>
              <Button onClick={() => void handleConfirmAction()} loading={actionPending}>
                {confirmAction === 'takeover'
                  ? t('thread.takeOver')
                  : t('thread.handBack')}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </Page>
  )
}
