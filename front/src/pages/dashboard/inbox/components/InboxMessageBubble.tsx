import { useTranslation } from 'react-i18next'
import { Check, Clock, RefreshCw, XCircle } from 'lucide-react'
import type { InboxMessage } from '../../../../api/types.js'
import { formatDateTime, formatTime } from '../../../../lib/format.js'
import { Button } from '../../../../components/primitives/index.js'

const PLACEHOLDER_MEDIA = /^\[(image|audio|voice|video|document) message\]$/

export function InboxMessageBubble({
  message,
  language,
  retrying,
  onRetry,
}: {
  message: InboxMessage
  language: string
  retrying: boolean
  onRetry: (messageId: string) => void
}) {
  const { t } = useTranslation('inbox')
  const isCustomer = message.sender === 'CUSTOMER' || message.direction === 'IN'
  const isMerchant = message.sender === 'MERCHANT'
  const content = (message.content || message.text || '').trim()
  const mime = (message.mimeType || '').toLowerCase()
  const contentType = (message.contentType || '').toLowerCase()
  const isImage =
    contentType === 'image' ||
    message.messageType === 'image' ||
    mime.startsWith('image/')
  const isAudio =
    contentType === 'audio' ||
    contentType === 'voice' ||
    message.messageType === 'voice' ||
    mime.startsWith('audio/')
  const mediaKind = message.mediaUrl ? (isImage ? 'image' : isAudio ? 'audio' : 'file') : null
  const showText = Boolean(content) && !(mediaKind && PLACEHOLDER_MEDIA.test(content))
  const senderLabel =
    message.sender === 'CUSTOMER'
      ? t('sender.customer')
      : message.sender === 'MERCHANT'
        ? t('sender.merchant')
        : t('sender.ai')
  const deliveryStatus = message.deliveryStatus ?? 'sent'
  const isOutbound = message.direction === 'OUT'

  return (
    <div className={`flex w-full ${isCustomer ? 'justify-start' : 'justify-end'}`}>
      <div
        className={`flex max-w-[88%] flex-col gap-1 sm:max-w-[78%] ${
          isCustomer ? 'items-start' : 'items-end'
        }`}
      >
        <div className="flex items-center gap-1.5 text-[11px] text-ink-faint">
          <span>{senderLabel}</span>
          <time dateTime={message.createdAt} title={formatDateTime(message.createdAt, language)}>
            {formatTime(message.createdAt, language)}
          </time>
        </div>

        <div
          className={`max-w-full space-y-2 rounded-card border px-3 py-2 text-sm ${
            isCustomer
              ? 'border-line bg-surface text-ink'
              : isMerchant
                ? 'border-brand-600 bg-brand-600 text-white'
                : 'border-brand-line bg-brand-soft text-ink'
          }`}
        >
          {message.mediaUrl && mediaKind === 'image' && (
            <a
              href={message.mediaUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="block overflow-hidden rounded-btn"
            >
              <img
                src={message.mediaUrl}
                alt={showText ? content : t('message.imageAlt')}
                loading="lazy"
                className="max-h-64 w-full max-w-sm object-cover"
              />
            </a>
          )}

          {message.mediaUrl && mediaKind === 'audio' && (
            <div className="space-y-1">
              <audio
                controls
                preload="none"
                src={message.mediaUrl}
                aria-label={t('message.audioLabel')}
                className="max-w-xs"
              />
              {showText && (
                <p className="text-[11px] font-medium opacity-80">{t('message.transcript')}</p>
              )}
            </div>
          )}

          {message.mediaUrl && mediaKind === 'file' && (
            <a
              href={message.mediaUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="block underline underline-offset-2"
            >
              {t('message.download')}
            </a>
          )}

          {showText && <p className="whitespace-pre-wrap break-words">{content}</p>}
        </div>

        {isOutbound && (
          <div className="flex items-center gap-1.5 text-[11px] text-ink-faint">
            {deliveryStatus === 'queued' && (
              <>
                <Clock className="size-3" aria-hidden />
                <span>{t('delivery.queued')}</span>
              </>
            )}
            {deliveryStatus === 'sent' && (
              <>
                <Check className="size-3 text-success" aria-hidden />
                <span>{t('delivery.sent')}</span>
              </>
            )}
            {deliveryStatus === 'failed' && (
              <>
                <XCircle className="size-3 text-danger" aria-hidden />
                <span className="text-danger" title={message.deliveryError ?? t('message.failedHint')}>
                  {t('delivery.failed')}
                </span>
                {isMerchant && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-auto px-0 py-0 text-[11px]"
                    loading={retrying}
                    onClick={() => onRetry(message.id)}
                  >
                    <RefreshCw className="size-3" aria-hidden />
                    {t('message.retry')}
                  </Button>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
