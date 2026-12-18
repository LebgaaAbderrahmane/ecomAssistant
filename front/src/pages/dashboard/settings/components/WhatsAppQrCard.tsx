import { useTranslation } from 'react-i18next'
import { RefreshCw } from 'lucide-react'
import { Button, Card, Spinner } from '../../../../components/primitives/index.js'

export function WhatsAppQrCard({
  qrBase64,
  qrSeconds,
  refreshing,
  onRefresh,
  onCancel,
}: {
  qrBase64: string
  qrSeconds: number
  refreshing: boolean
  onRefresh: () => void
  onCancel: () => void
}) {
  const { t } = useTranslation('settings')
  const { t: tc } = useTranslation('common')

  return (
    <Card className="space-y-5">
      <h2 className="text-sm font-semibold text-ink">{t('whatsapp.connectionMethod')}</h2>
      <div className="flex flex-col items-center gap-4">
        <p className="text-center text-sm font-medium text-ink">{t('whatsapp.scanQR')}</p>
        <div className="relative rounded-card border border-line bg-white p-3">
          <img
            src={`data:image/png;base64,${qrBase64}`}
            alt={t('whatsapp.qrLabel')}
            className="size-56 sm:size-64"
          />
          {refreshing && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 rounded-card bg-surface/90 p-3 text-center">
              <Spinner />
              <span className="text-xs font-medium text-ink-muted" role="status" aria-live="polite">
                {t('whatsapp.qrRefreshing')}
              </span>
            </div>
          )}
        </div>
        <p className="text-xs text-ink-muted">{t('whatsapp.qrRefreshHint', { seconds: qrSeconds })}</p>
        <div className="flex items-center gap-2 text-sm text-ink-muted" role="status" aria-live="polite">
          <Spinner className="size-4" />
          <span>{t('whatsapp.waitingScan')}</span>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={onRefresh}
            loading={refreshing}
            disabled={refreshing}
          >
            <RefreshCw className="size-4" aria-hidden />
            {t('whatsapp.refreshQr')}
          </Button>
          <Button variant="ghost" size="sm" onClick={onCancel}>
            {tc('cancel')}
          </Button>
        </div>
      </div>
    </Card>
  )
}
