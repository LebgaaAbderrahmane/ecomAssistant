import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Info, Send } from 'lucide-react'
import { Button } from '../../../../components/primitives/index.js'

export function InboxComposer({
  conversationId,
  whatsappConnected,
  takenOver,
  sending,
  onSend,
}: {
  conversationId: string
  whatsappConnected: boolean
  takenOver: boolean
  sending: boolean
  onSend: (text: string) => Promise<boolean>
}) {
  const { t } = useTranslation('inbox')
  const [text, setText] = useState('')

  useEffect(() => {
    setText('')
  }, [conversationId])

  const disabledReason = !whatsappConnected
    ? t('composer.disconnected')
    : !takenOver
      ? t('composer.takeOverFirst')
      : null
  const enabled = !disabledReason

  const quickReplies = [
    t('composer.quickThanks'),
    t('composer.quickChecking'),
    t('composer.quickOrder'),
  ]

  const submit = async () => {
    const trimmed = text.trim()
    if (!enabled || !trimmed || sending) return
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
          <p className="text-[11px] font-medium text-ink-faint">{t('composer.quickRepliesLabel')}</p>
          <div className="flex flex-wrap gap-1.5">
            {quickReplies.map((reply) => (
              <Button
                key={reply}
                type="button"
                variant="secondary"
                size="sm"
                className="h-auto whitespace-normal py-1 text-start text-xs"
                onClick={() => setText(reply)}
              >
                {reply}
              </Button>
            ))}
          </div>
        </div>
      )}

      <div className="flex items-end gap-2">
        <textarea
          id="inbox-composer"
          aria-label={t('composer.placeholder')}
          placeholder={t('composer.placeholder')}
          rows={2}
          maxLength={4096}
          value={text}
          disabled={!enabled}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
              event.preventDefault()
              void submit()
            }
          }}
          className="scrollbar-thin min-h-10 flex-1 resize-none rounded-input border border-line-strong bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-faint focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-600/25 disabled:cursor-not-allowed disabled:opacity-60"
        />
        <Button
          type="button"
          onClick={() => void submit()}
          loading={sending}
          disabled={!enabled || !text.trim()}
        >
          <Send className="size-4" aria-hidden />
          {t('composer.send')}
        </Button>
      </div>
      <p className="text-[11px] text-ink-faint">{t('composer.sendHint')}</p>
    </div>
  )
}
