import { useEffect, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Trash2 } from 'lucide-react'
import type { QuickReply } from '../../../../api/types.js'
import {
  useCreateQuickReply,
  useDeleteQuickReply,
  useQuickReplies,
  useUpdateQuickReply,
} from '../../../../api/queries.js'
import {
  Button,
  Dialog,
  DialogContent,
  ErrorState,
  Input,
  Skeleton,
} from '../../../../components/primitives/index.js'

function QuickReplyRow({
  reply,
  busy,
  onSave,
  onDelete,
}: {
  reply: QuickReply
  busy: boolean
  onSave: (id: string, text: string) => Promise<void>
  onDelete: (id: string) => Promise<void>
}) {
  const { t } = useTranslation('inbox')
  const [value, setValue] = useState(reply.text)
  useEffect(() => setValue(reply.text), [reply.text])
  const trimmed = value.trim()
  const dirty = trimmed !== reply.text
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const save = async () => {
    if (!dirty || !trimmed || saving || busy) return
    setSaving(true)
    try {
      await onSave(reply.id, trimmed)
    } finally {
      setSaving(false)
    }
  }

  const remove = async () => {
    if (busy || deleting || saving) return
    setDeleting(true)
    try {
      await onDelete(reply.id)
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Input
        aria-label={t('quickReplies.editLabel')}
        value={value}
        maxLength={500}
        onChange={(event) => setValue(event.target.value)}
        wrapperClassName="min-w-0 flex-1"
        disabled={saving || deleting}
      />
      <Button
        type="button"
        variant="secondary"
        size="sm"
        loading={saving}
        disabled={!dirty || !trimmed || busy || deleting}
        onClick={() => void save()}
      >
        {t('quickReplies.save')}
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        loading={deleting}
        disabled={busy || saving}
        aria-label={t('quickReplies.delete')}
        onClick={() => void remove()}
      >
        <Trash2 className="size-3.5" aria-hidden />
        <span className="sr-only sm:not-sr-only">{t('quickReplies.delete')}</span>
      </Button>
    </div>
  )
}

export function QuickRepliesDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation('inbox')
  const query = useQuickReplies(open)
  const createMutation = useCreateQuickReply()
  const updateMutation = useUpdateQuickReply()
  const deleteMutation = useDeleteQuickReply()
  const [newText, setNewText] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)

  useEffect(() => {
    if (!open) setNewText('')
  }, [open])

  const handleAdd = async (event?: FormEvent) => {
    event?.preventDefault()
    const trimmed = newText.trim()
    if (!trimmed || createMutation.isPending) return
    try {
      await createMutation.mutateAsync(trimmed)
      setNewText('')
      toast.success(t('quickReplies.added'))
    } catch {
      toast.error(t('quickReplies.error'))
    }
  }

  const handleSave = async (id: string, text: string) => {
    setBusyId(id)
    try {
      await updateMutation.mutateAsync({ id, text })
      toast.success(t('quickReplies.saved'))
    } catch {
      toast.error(t('quickReplies.error'))
    } finally {
      setBusyId(null)
    }
  }

  const handleDelete = async (id: string) => {
    setBusyId(id)
    try {
      await deleteMutation.mutateAsync(id)
      toast.success(t('quickReplies.deleted'))
    } catch {
      toast.error(t('quickReplies.error'))
    } finally {
      setBusyId(null)
    }
  }

  const replies = query.data ?? []

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={t('quickReplies.title')}
        description={t('quickReplies.description')}
      >
        <div className="space-y-4">
          {query.isPending ? (
            <div className="space-y-2" aria-busy="true">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : query.isError ? (
            <ErrorState
              title={t('quickReplies.error')}
              onRetry={() => void query.refetch()}
              retryLabel={t('common:retry')}
            />
          ) : (
            <div className="scrollbar-thin max-h-[40vh] space-y-2 overflow-y-auto pe-1">
              {replies.length === 0 ? (
                <p className="py-4 text-center text-sm text-ink-muted">
                  {t('quickReplies.empty')}
                </p>
              ) : (
                replies.map((reply) => (
                  <QuickReplyRow
                    key={reply.id}
                    reply={reply}
                    busy={busyId === reply.id}
                    onSave={handleSave}
                    onDelete={handleDelete}
                  />
                ))
              )}
            </div>
          )}

          <form onSubmit={(event) => void handleAdd(event)} className="space-y-2 border-t border-line pt-4">
            <Input
              label={t('quickReplies.addLabel')}
              placeholder={t('quickReplies.addPlaceholder')}
              value={newText}
              maxLength={500}
              onChange={(event) => setNewText(event.target.value)}
            />
            <div className="flex justify-end">
              <Button
                type="submit"
                size="sm"
                loading={createMutation.isPending}
                disabled={!newText.trim()}
              >
                {t('quickReplies.add')}
              </Button>
            </div>
          </form>
        </div>
      </DialogContent>
    </Dialog>
  )
}
