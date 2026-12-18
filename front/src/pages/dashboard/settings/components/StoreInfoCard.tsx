import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'
import { Banner, Button, Card, Skeleton } from '../../../../components/primitives/index.js'
import { api } from '../../../../lib/api.js'

interface ShopInfo {
  name: string
  email: string
  phone: string
  currency: string
  timezone: string
  plan_name: string
  domain: string
}

export function StoreInfoCard() {
  const { t } = useTranslation('settings')
  const { t: tc } = useTranslation('common')
  const query = useQuery({
    queryKey: ['store-connection', 'shop-info'],
    queryFn: () => api.get<ShopInfo>('/store-connection/shopify/shop-info'),
  })

  const fields: Array<{ label: string; value: string }> = query.data
    ? [
        { label: t('store.shopName'), value: query.data.name || '—' },
        { label: t('store.email'), value: query.data.email || '—' },
        { label: t('store.phone'), value: query.data.phone || '—' },
        { label: t('store.currency'), value: query.data.currency || '—' },
        { label: t('store.timezone'), value: query.data.timezone || '—' },
        { label: t('store.plan'), value: query.data.plan_name || '—' },
      ]
    : []

  return (
    <Card className="space-y-4">
      <h2 className="text-sm font-semibold text-ink">{t('store.shopInfo')}</h2>
      {query.isPending ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, index) => (
            <div key={index} className="space-y-1.5">
              <Skeleton className="h-3 w-20" />
              <Skeleton className="h-4 w-32" />
            </div>
          ))}
        </div>
      ) : query.isError ? (
        <Banner
          tone="warning"
          title={t('store.noShopInfo')}
          action={
            <Button variant="secondary" size="sm" onClick={() => void query.refetch()}>
              {tc('retry')}
            </Button>
          }
        />
      ) : (
        <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {fields.map((field) => (
            <div key={field.label} className="min-w-0">
              <dt className="text-xs text-ink-muted">{field.label}</dt>
              <dd className="mt-0.5 truncate text-sm font-medium text-ink">{field.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </Card>
  )
}
