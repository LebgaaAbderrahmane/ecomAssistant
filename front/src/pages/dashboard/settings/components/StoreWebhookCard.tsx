import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import { CheckCircle2, Info, RefreshCw } from 'lucide-react'
import { Badge, Banner, Button, Card, Skeleton } from '../../../../components/primitives/index.js'
import { api } from '../../../../lib/api.js'

interface WebhookInfo {
  id: number
  topic: string
  address: string
}

const EXPECTED_TOPICS = [
  'orders/create',
  'products/create',
  'products/update',
  'products/delete',
]
const EXPECTED_PRODUCT_TOPICS = ['products/create', 'products/update', 'products/delete']

export function StoreWebhookCard() {
  const { t } = useTranslation('settings')
  const { t: tc } = useTranslation('common')
  const [reRegistering, setReRegistering] = useState(false)
  const query = useQuery({
    queryKey: ['store-connection', 'webhooks'],
    queryFn: () => api.get<WebhookInfo[]>('/store-connection/shopify/webhooks'),
  })

  const registeredTopics = (query.data ?? []).map((webhook) => webhook.topic)
  const missingProductWebhooks = EXPECTED_PRODUCT_TOPICS.filter(
    (topic) => !registeredTopics.includes(topic),
  )

  const handleReRegister = async () => {
    setReRegistering(true)
    try {
      await api.post('/store-connection/shopify/re-register-webhooks', {})
      await query.refetch()
      toast.success(t('store.webhooksReRegistered'))
    } catch {
      toast.error(t('store.webhooksReRegisterError'))
    } finally {
      setReRegistering(false)
    }
  }

  return (
    <Card className="space-y-4">
      <h2 className="text-sm font-semibold text-ink">{t('store.webhookHealth')}</h2>

      {query.isPending ? (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {EXPECTED_TOPICS.map((topic) => (
            <Skeleton key={topic} className="h-11 w-full" />
          ))}
        </div>
      ) : query.isError ? (
        <Banner
          tone="danger"
          title={t('store.webhooksLoadError')}
          action={
            <Button variant="secondary" size="sm" onClick={() => void query.refetch()}>
              {tc('retry')}
            </Button>
          }
        />
      ) : (
        <>
          {missingProductWebhooks.length > 0 && (
            <Banner tone="warning">{t('store.webhookMissingWarning')}</Banner>
          )}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {EXPECTED_TOPICS.map((topic) => {
              const isRegistered = registeredTopics.includes(topic)
              return (
                <div
                  key={topic}
                  className="flex items-center justify-between gap-2 rounded-input border border-line px-3 py-2"
                >
                  <span className="font-mono text-xs text-ink" dir="ltr">
                    {topic}
                  </span>
                  <Badge variant={isRegistered ? 'success' : 'danger'}>
                    {isRegistered ? (
                      <CheckCircle2 className="size-3" aria-hidden />
                    ) : (
                      <Info className="size-3" aria-hidden />
                    )}
                    {isRegistered ? t('store.webhooksRegistered') : t('store.webhooksMissing')}
                  </Badge>
                </div>
              )
            })}
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void handleReRegister()}
            loading={reRegistering}
          >
            <RefreshCw className="size-4" aria-hidden />
            {t('store.reRegisterWebhooks')}
          </Button>
        </>
      )}
    </Card>
  )
}
