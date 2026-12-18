import { useTranslation } from 'react-i18next'
import { formatPhone } from '../../../../lib/format.js'
import { Card } from '../../../../components/primitives/index.js'

export function WhatsAppSessionDetailsCard({
  connected,
  phoneNumber,
}: {
  connected: boolean
  phoneNumber: string | null
}) {
  const { t } = useTranslation('settings')

  return (
    <Card className="space-y-4">
      <h2 className="text-sm font-semibold text-ink">{t('whatsapp.sessionDetails')}</h2>
      <dl className="space-y-3">
        <div>
          <dt className="text-xs text-ink-muted">{t('whatsapp.phoneNumber')}</dt>
          <dd className="mt-0.5 font-mono text-sm font-medium text-ink tabular" dir="ltr">
            {phoneNumber ? formatPhone(phoneNumber) : '—'}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-ink-muted">{t('whatsapp.status')}</dt>
          <dd
            className={
              connected
                ? 'mt-0.5 text-sm font-medium text-success'
                : 'mt-0.5 text-sm font-medium text-ink-muted'
            }
          >
            {connected ? t('whatsapp.connected') : t('whatsapp.disconnected')}
          </dd>
        </div>
      </dl>
    </Card>
  )
}
