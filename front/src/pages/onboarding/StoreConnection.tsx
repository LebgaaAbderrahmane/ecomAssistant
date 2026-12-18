import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Globe, RefreshCw, ShoppingBag, Unplug } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import {
  Badge,
  Banner,
  Button,
  Card,
  CardHeader,
  Dialog,
  DialogContent,
  ErrorState,
  Input,
  Skeleton,
} from '../../components/primitives/index.js'
import { api } from '../../lib/api.js'
import { queryKeys, useStoreStatus } from '../../api/queries.js'
import type { StoreStatus } from '../../api/types.js'

function normalizeShopDomain(raw: string): string | null {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
  if (!cleaned) return null
  const shop = cleaned.endsWith('.myshopify.com') ? cleaned : `${cleaned}.myshopify.com`
  return /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(shop) ? shop : null
}

export function StoreConnection() {
  const navigate = useNavigate()
  const { t } = useTranslation('onboarding')
  const queryClient = useQueryClient()
  const { data: store, isLoading, isError, refetch } = useStoreStatus()

  const [domain, setDomain] = useState('')
  const [touched, setTouched] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const [errorKey, setErrorKey] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'danger'; key: string } | null>(null)
  const [disconnecting, setDisconnecting] = useState(false)
  const [reRegistering, setReRegistering] = useState(false)
  const [disconnectOpen, setDisconnectOpen] = useState(false)

  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const closedRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const popupRef = useRef<Window | null>(null)

  const stopConnect = useCallback(() => {
    if (pollRef.current) {
      clearInterval(pollRef.current)
      pollRef.current = null
    }
    if (closedRef.current) {
      clearInterval(closedRef.current)
      closedRef.current = null
    }
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current)
      timeoutRef.current = null
    }
    popupRef.current = null
    setConnecting(false)
  }, [])

  useEffect(() => () => stopConnect(), [stopConnect])

  const finishConnection = useCallback(async () => {
    stopConnect()
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.storeStatus() }),
      queryClient.invalidateQueries({ queryKey: queryKeys.onboardingStatus() }),
    ])
    navigate('/onboarding/whatsapp')
  }, [navigate, queryClient, stopConnect])

  const shopDomain = normalizeShopDomain(domain)
  const domainError = touched && domain.trim().length > 0 && !shopDomain ? t('store.shopifyInvalid') : undefined

  const handleConnect = useCallback(() => {
    setTouched(true)
    const shop = normalizeShopDomain(domain)
    if (!shop) return

    setErrorKey(null)
    setFeedback(null)
    setConnecting(true)

    const popup = window.open(
      `/store-connection/shopify/authenticate?shop=${encodeURIComponent(shop)}`,
      'shopify-oauth',
      'width=600,height=700',
    )

    if (!popup) {
      setConnecting(false)
      setErrorKey('store.popupBlocked')
      return
    }
    popupRef.current = popup

    pollRef.current = setInterval(async () => {
      try {
        const status = await api.get<StoreStatus>('/store-connection/status')
        if (status.connected) void finishConnection()
      } catch {
        // keep polling until popup closes or timeout
      }
    }, 2000)

    closedRef.current = setInterval(async () => {
      if (!popupRef.current?.closed) return
      if (closedRef.current) {
        clearInterval(closedRef.current)
        closedRef.current = null
      }
      try {
        const status = await api.get<StoreStatus>('/store-connection/status')
        if (status.connected) {
          void finishConnection()
          return
        }
      } catch {
        // fall through to the closed-window message
      }
      stopConnect()
      setErrorKey('store.windowClosed')
    }, 500)

    timeoutRef.current = setTimeout(() => {
      stopConnect()
      setErrorKey('store.timedOut')
    }, 120000)
  }, [domain, finishConnection, stopConnect])

  const handleReRegisterWebhooks = useCallback(async () => {
    setReRegistering(true)
    setFeedback(null)
    try {
      await api.post('/store-connection/shopify/re-register-webhooks', {})
      setFeedback({ tone: 'success', key: 'store.webhooksReRegistered' })
    } catch {
      setFeedback({ tone: 'danger', key: 'store.webhooksReRegisterError' })
    } finally {
      setReRegistering(false)
    }
  }, [])

  const handleDisconnect = useCallback(async () => {
    setDisconnecting(true)
    setFeedback(null)
    try {
      await api.post('/store-connection/shopify/disconnect', {})
      setDisconnectOpen(false)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.storeStatus() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.onboardingStatus() }),
      ])
    } catch {
      setFeedback({ tone: 'danger', key: 'store.disconnectError' })
    } finally {
      setDisconnecting(false)
    }
  }, [queryClient])

  if (isLoading) {
    return (
      <div className="space-y-6">
        <div className="space-y-2">
          <Skeleton className="h-8 w-56" />
          <Skeleton className="h-4 w-full max-w-md" />
        </div>
        <Card className="space-y-4">
          <Skeleton className="h-11 w-11 rounded-full" />
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-36" />
        </Card>
        <span className="sr-only" role="status">
          {t('store.loading')}
        </span>
      </div>
    )
  }

  if (isError) {
    return (
      <ErrorState
        title={t('store.loadError')}
        description={t('store.loadErrorDescription')}
        onRetry={() => void refetch()}
        retryLabel={t('store.retry')}
      />
    )
  }

  const connected = Boolean(store?.connected)

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">{t('store.title')}</h1>
        <p className="mt-1 text-sm text-ink-muted">{t('store.description')}</p>
      </div>

      {connected ? (
        <Card className="space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="flex size-11 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand-700 dark:text-brand-300">
                <ShoppingBag className="size-5" aria-hidden />
              </div>
              <div className="min-w-0">
                <p className="text-base font-semibold text-ink">
                  {store?.storeName || t('store.shopify')}
                </p>
                {store?.storeUrl && (
                  <p className="mt-0.5 flex items-center gap-1.5 text-[13px] text-ink-muted">
                    <Globe className="size-3.5 shrink-0" aria-hidden />
                    <span className="break-all">{store.storeUrl}</span>
                  </p>
                )}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="success">
                <CheckCircle2 className="size-3" aria-hidden />
                {t('store.connected')}
              </Badge>
              {store?.source && <Badge variant="outline">{t('store.shopify')}</Badge>}
            </div>
          </div>

          {feedback && (
            <Banner tone={feedback.tone} title={t(feedback.key)} />
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => navigate('/onboarding/whatsapp')}>{t('store.continue')}</Button>
            <Button
              variant="secondary"
              onClick={() => void handleReRegisterWebhooks()}
              loading={reRegistering}
            >
              <RefreshCw aria-hidden />
              {reRegistering ? t('store.reRegistering') : t('store.reRegisterWebhooks')}
            </Button>
            <Button variant="outline" onClick={() => setDisconnectOpen(true)}>
              <Unplug aria-hidden />
              {t('store.disconnect')}
            </Button>
          </div>
        </Card>
      ) : (
        <Card className="space-y-4">
          <CardHeader
            title={
              <span className="flex items-center gap-2">
                <span className="flex size-8 items-center justify-center rounded-full bg-brand-soft text-brand-700 dark:text-brand-300">
                  <ShoppingBag className="size-4" aria-hidden />
                </span>
                {t('store.shopify')}
              </span>
            }
            description={t('store.platformNote')}
          />

          <Input
            label={t('store.shopifyName')}
            placeholder={t('store.shopifyPlaceholder')}
            hint={t('store.shopifyHint')}
            value={domain}
            onChange={(event) => {
              setDomain(event.target.value)
              setErrorKey(null)
            }}
            onBlur={() => setTouched(true)}
            error={domainError}
            autoComplete="off"
            spellCheck={false}
            dir="ltr"
          />

          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={handleConnect} loading={connecting} disabled={!shopDomain}>
              {connecting ? t('store.connecting') : t('store.connectShopify')}
            </Button>
            {connecting && (
              <p className="text-[13px] text-ink-muted" role="status" aria-live="polite">
                {t('store.waitingReturn')}
              </p>
            )}
          </div>
        </Card>
      )}

      {!connected && errorKey && (
        <Banner
          tone="danger"
          title={t('store.connectionError')}
          action={
            <Button variant="secondary" size="sm" onClick={handleConnect} disabled={!shopDomain}>
              {t('store.retry')}
            </Button>
          }
        >
          {t(errorKey)}
        </Banner>
      )}

      {!connected && feedback && <Banner tone={feedback.tone} title={t(feedback.key)} />}

      {!connected && (
        <div className="flex justify-end">
          <Button variant="ghost" onClick={() => navigate('/onboarding/whatsapp')}>
            {t('store.skip')}
          </Button>
        </div>
      )}

      <Dialog open={disconnectOpen} onOpenChange={setDisconnectOpen}>
        <DialogContent
          title={t('store.disconnectTitle')}
          description={t('store.disconnectDescription')}
        >
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={() => setDisconnectOpen(false)} disabled={disconnecting}>
              {t('store.disconnectCancel')}
            </Button>
            <Button variant="danger" onClick={() => void handleDisconnect()} loading={disconnecting}>
              {disconnecting ? t('store.disconnecting') : t('store.disconnectConfirm')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
