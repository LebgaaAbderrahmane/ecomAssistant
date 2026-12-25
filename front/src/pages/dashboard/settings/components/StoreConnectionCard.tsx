import { useTranslation } from 'react-i18next'
import { CheckCircle2, Globe, PackageSearch, RefreshCw, Unplug } from 'lucide-react'
import type { StoreStatus } from '../../../../api/types.js'
import { Badge, Button, Card } from '../../../../components/primitives/index.js'

export function StoreConnectionCard({
  store,
  reconnecting,
  syncing,
  onReconnect,
  onSync,
  onDisconnect,
}: {
  store: StoreStatus
  reconnecting: boolean
  syncing: boolean
  onReconnect: () => void
  onSync: () => void
  onDisconnect: () => void
}) {
  const { t } = useTranslation('settings')

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand-700 dark:text-brand-300">
            <Globe className="size-5" aria-hidden />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-ink">{t('store.connectionInfo')}</h2>
            <p className="mt-0.5 text-sm font-medium text-ink">
              {store.storeName || t('store.shopify')}
            </p>
            {store.storeUrl && (
              <p className="mt-0.5 break-all font-mono text-xs text-ink-muted" dir="ltr">
                {store.storeUrl}
              </p>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="success">
            <CheckCircle2 className="size-3" aria-hidden />
            {t('store.connected')}
          </Badge>
          <Badge variant="outline">{t('store.shopify')}</Badge>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" onClick={onSync} loading={syncing}>
          <PackageSearch className="size-4" aria-hidden />
          {t('store.syncProducts')}
        </Button>
        <Button variant="secondary" onClick={onReconnect} loading={reconnecting}>
          <RefreshCw className="size-4" aria-hidden />
          {t('store.reconnect')}
        </Button>
        <Button
          variant="outline"
          className="text-danger hover:bg-danger-soft"
          onClick={onDisconnect}
        >
          <Unplug className="size-4" aria-hidden />
          {t('store.disconnect')}
        </Button>
      </div>
    </Card>
  )
}
