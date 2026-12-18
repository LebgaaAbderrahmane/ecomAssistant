import { useTranslation } from 'react-i18next'
import { CheckCircle2, MessageCircle, Phone, RefreshCw, Smartphone, Trash2, Unplug } from 'lucide-react'
import { cn } from '../../../../lib/cn.js'
import { formatPhone } from '../../../../lib/format.js'
import { Badge, Button, Card } from '../../../../components/primitives/index.js'
import type { WhatsAppFlowStage } from '../useWhatsAppSettingsFlow.js'

export function WhatsAppSessionCard({
  connected,
  hasSession,
  phoneNumber,
  stage,
  onDisconnect,
  onDelete,
  onReconnect,
  onStartQr,
}: {
  connected: boolean
  hasSession: boolean
  phoneNumber: string | null
  stage: WhatsAppFlowStage
  onDisconnect: () => void
  onDelete: () => void
  onReconnect: () => void
  onStartQr: () => void
}) {
  const { t } = useTranslation('settings')
  const busy = stage === 'starting' || stage === 'reconnecting'

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 className="text-sm font-semibold text-ink">{t('whatsapp.sessionStatus')}</h2>
        <Badge variant={connected ? 'success' : 'danger'} className="gap-1">
          {connected ? (
            <CheckCircle2 className="size-3" aria-hidden />
          ) : (
            <Unplug className="size-3" aria-hidden />
          )}
          {connected ? t('whatsapp.connected') : t('whatsapp.disconnected')}
        </Badge>
      </div>

      <div className="flex items-start gap-3">
        <div
          className={cn(
            'flex size-10 shrink-0 items-center justify-center rounded-full',
            connected
              ? 'bg-success-soft text-success'
              : 'bg-surface-sunken text-ink-muted',
          )}
          aria-hidden
        >
          {connected ? <MessageCircle className="size-5" /> : <Phone className="size-5" />}
        </div>
        <div className="min-w-0">
          <p className="text-sm font-medium text-ink" dir="ltr">
            {phoneNumber ? formatPhone(phoneNumber) : t('whatsapp.noNumber')}
          </p>
          {phoneNumber && <p className="text-[13px] text-ink-muted">{t('whatsapp.businessApp')}</p>}
          {!connected && (
            <p className="mt-1 text-xs text-ink-muted">{t('whatsapp.qrHint')}</p>
          )}
        </div>
      </div>

      {connected && (
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" onClick={onDisconnect}>
            <Unplug className="size-4" aria-hidden />
            {t('whatsapp.disconnectBtn')}
          </Button>
          <Button
            variant="outline"
            className="text-danger hover:bg-danger-soft"
            onClick={onDelete}
          >
            <Trash2 className="size-4" aria-hidden />
            {t('whatsapp.deleteSession')}
          </Button>
        </div>
      )}

      {!connected && hasSession && (
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={onReconnect} loading={stage === 'reconnecting'} disabled={busy && stage !== 'reconnecting'}>
            <RefreshCw className="size-4" aria-hidden />
            {stage === 'reconnecting' ? t('whatsapp.reconnecting') : t('whatsapp.reconnect')}
          </Button>
          <Button
            variant="secondary"
            onClick={onStartQr}
            loading={stage === 'starting'}
            disabled={busy && stage !== 'starting'}
          >
            <Smartphone className="size-4" aria-hidden />
            {t('whatsapp.scanNewQr')}
          </Button>
        </div>
      )}

      {!connected && !hasSession && (
        <Button onClick={onStartQr} loading={stage === 'starting'}>
          <Phone className="size-4" aria-hidden />
          {t('whatsapp.connectWhatsApp')}
        </Button>
      )}

      {stage === 'starting' && (
        <p className="text-xs text-ink-muted" role="status" aria-live="polite">
          {t('whatsapp.preparing')}
        </p>
      )}
      {stage === 'reconnecting' && (
        <p className="text-xs text-ink-muted" role="status" aria-live="polite">
          {t('whatsapp.reconnecting')}
        </p>
      )}
    </Card>
  )
}
