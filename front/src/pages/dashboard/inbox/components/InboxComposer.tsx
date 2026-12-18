import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Info, Paperclip, Pencil, Send, X } from 'lucide-react'
import { useQuickReplies } from '../../../../api/queries.js'
import { Button, IconButton } from '../../../../components/primitives/index.js'
import { cn } from '../../../../lib/cn.js'
import { QuickRepliesDialog } from './QuickRepliesDialog.js'

const ALLOWED_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
])
const MAX_IMAGE_BYTES = 5 * 1024 * 1024

export function InboxComposer({
  conversationId,
  whatsappConnected,
  takenOver,
  sending,
  onSend,
  onSendImage,
}: {
  conversationId: string
  whatsappConnected: boolean
  takenOver: boolean
  sending: boolean
  onSend: (text: string) => Promise<boolean>
  onSendImage: (file: File, caption: string) => Promise<boolean>
}) {
  const { t } = useTranslation('inbox')
  const [text, setText] = useState('')
  const [imageFile, setImageFile] = useState<File | null>(null)
  const [imagePreview, setImagePreview] = useState<string | null>(null)
  const [imageError, setImageError] = useState<string | null>(null)
  const [manageOpen, setManageOpen] = useState(false)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const quickRepliesQuery = useQuickReplies()

  useEffect(() => {
    setText('')
    setImageFile(null)
    setImageError(null)
  }, [conversationId])

  useEffect(() => {
    if (!imageFile) {
      setImagePreview(null)
      return undefined
    }
    const url = URL.createObjectURL(imageFile)
    setImagePreview(url)
    return () => URL.revokeObjectURL(url)
  }, [imageFile])

  const disabledReason = !whatsappConnected
    ? t('composer.disconnected')
    : !takenOver
      ? t('composer.takeOverFirst')
      : null
  const enabled = !disabledReason
  const quickReplies = quickRepliesQuery.data ?? []

  const clearImage = () => {
    setImageFile(null)
    setImageError(null)
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const handleImageSelect = (file: File | undefined) => {
    if (!file) return
    if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
      setImageError(t('composer.imageInvalidType'))
      clearImage()
      return
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setImageError(t('composer.imageTooLarge'))
      clearImage()
      return
    }
    setImageError(null)
    setImageFile(file)
  }

  const submit = async () => {
    const trimmed = text.trim()
    if (!enabled || sending) return
    if (imageFile) {
      const ok = await onSendImage(imageFile, trimmed)
      if (ok) {
        setText('')
        clearImage()
      }
      return
    }
    if (!trimmed) return
    const ok = await onSend(trimmed)
    if (ok) setText('')
  }

  return (
    <div className="shrink-0 space-y-2.5 border-t border-line bg-surface px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 sm:px-4">
      {disabledReason && (
        <p className="flex items-start gap-1.5 text-xs text-ink-muted" role="status">
          <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>{disabledReason}</span>
        </p>
      )}

      {enabled && (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <p className="text-[11px] font-medium text-ink-faint">
              {t('composer.quickRepliesLabel')}
            </p>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-auto px-1.5 py-0 text-[11px]"
              onClick={() => setManageOpen(true)}
            >
              <Pencil className="size-3" aria-hidden />
              {t('quickReplies.manage')}
            </Button>
          </div>
          {quickReplies.length === 0 ? (
            <p className="text-[11px] text-ink-faint">{t('quickReplies.empty')}</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {quickReplies.map((reply) => (
                <Button
                  key={reply.id}
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="h-auto max-w-full whitespace-normal py-1 text-start text-xs"
                  onClick={() => setText(reply.text)}
                >
                  {reply.text}
                </Button>
              ))}
            </div>
          )}
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        aria-label={t('composer.attachImage')}
        className="sr-only"
        tabIndex={-1}
        data-testid="inbox-image-input"
        onChange={(event) => {
          const file = event.target.files?.[0]
          handleImageSelect(file)
        }}
      />

      {imageFile && (
        <div className="flex items-center gap-2 rounded-card border border-line bg-surface-sunken px-2 py-1.5">
          {imagePreview && (
            <img
              src={imagePreview}
              alt={t('composer.imagePreviewAlt')}
              className="size-12 shrink-0 rounded-btn object-cover"
            />
          )}
          <span className="min-w-0 flex-1 truncate text-xs text-ink-muted" dir="ltr">
            {imageFile.name}
          </span>
          <IconButton
            type="button"
            size="icon-sm"
            aria-label={t('composer.removeImage')}
            title={t('composer.removeImage')}
            onClick={clearImage}
          >
            <X className="size-4" aria-hidden />
          </IconButton>
        </div>
      )}

      {imageError && (
        <p role="alert" className="text-xs text-danger">
          {imageError}
        </p>
      )}

      <div className="flex items-end gap-2">
        <IconButton
          type="button"
          variant="secondary"
          size="icon"
          aria-label={t('composer.attachImage')}
          title={t('composer.attachImage')}
          disabled={!enabled || sending}
          onClick={() => fileInputRef.current?.click()}
        >
          <Paperclip className="size-4" aria-hidden />
        </IconButton>
        <textarea
          id="inbox-composer"
          aria-label={t('composer.placeholder')}
          placeholder={
            imageFile ? t('composer.imageCaptionPlaceholder') : t('composer.placeholder')
          }
          rows={2}
          maxLength={imageFile ? 1024 : 4096}
          value={text}
          disabled={!enabled}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
              event.preventDefault()
              void submit()
            }
          }}
          className={cn(
            'scrollbar-thin min-h-10 flex-1 resize-none rounded-input border border-line-strong bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-faint focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-600/25 disabled:cursor-not-allowed disabled:opacity-60',
          )}
        />
        <Button
          type="button"
          onClick={() => void submit()}
          loading={sending}
          disabled={!enabled || (!text.trim() && !imageFile)}
        >
          <Send className="size-4" aria-hidden />
          {t('composer.send')}
        </Button>
      </div>
      <p className="text-[11px] text-ink-faint">{t('composer.sendHint')}</p>

      <QuickRepliesDialog open={manageOpen} onOpenChange={setManageOpen} />
    </div>
  )
}
