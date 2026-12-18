import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ShoppingBag } from 'lucide-react'
import { Banner, Button, Card, Input } from '../../../../components/primitives/index.js'
import { normalizeShopDomain } from '../useStoreConnect.js'

export function ConnectStoreCard({
  connecting,
  errorKey,
  onConnect,
  onClearError,
}: {
  connecting: boolean
  errorKey: string | null
  onConnect: (shop: string) => void
  onClearError: () => void
}) {
  const { t } = useTranslation('settings')
  const { t: tc } = useTranslation('common')
  const [domain, setDomain] = useState('')
  const [touched, setTouched] = useState(false)

  const shopDomain = normalizeShopDomain(domain)
  const domainError =
    touched && domain.trim().length > 0 && !shopDomain ? t('store.shopifyInvalid') : undefined

  const submit = () => {
    setTouched(true)
    if (!shopDomain) return
    onConnect(domain)
  }

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand-700 dark:text-brand-300">
            <ShoppingBag className="size-5" aria-hidden />
          </div>
          <div>
            <h2 className="text-base font-semibold text-ink">{t('store.connectTitle')}</h2>
            <p className="mt-0.5 text-[13px] text-ink-muted">{t('store.platformNote')}</p>
          </div>
        </div>
        <span className="rounded-full bg-surface-sunken px-2 py-0.5 text-xs font-medium text-ink-muted">
          {t('store.disconnected')}
        </span>
      </div>

      <p className="text-sm text-ink-muted">{t('store.noStore')}</p>

      <Input
        label={t('store.shopifyName')}
        placeholder={t('store.shopifyPlaceholder')}
        hint={t('store.shopifyHint')}
        value={domain}
        onChange={(event) => {
          setDomain(event.target.value)
          onClearError()
        }}
        onBlur={() => setTouched(true)}
        error={domainError}
        autoComplete="off"
        spellCheck={false}
        dir="ltr"
      />

      <Button onClick={submit} loading={connecting} disabled={!shopDomain}>
        {connecting ? t('store.connecting') : t('store.connectStore')}
      </Button>

      {errorKey && (
        <Banner
          tone="danger"
          title={t('store.connectionError')}
          action={
            <Button
              variant="secondary"
              size="sm"
              onClick={submit}
              disabled={!shopDomain || connecting}
            >
              {tc('retry')}
            </Button>
          }
        >
          {t(errorKey)}
        </Banner>
      )}
    </Card>
  )
}
