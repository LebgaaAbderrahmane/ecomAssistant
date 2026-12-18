import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  CheckCircle2,
  MessageCircle,
  RefreshCw,
  Smartphone,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import {
  Banner,
  Button,
  Card,
  ErrorState,
  Input,
  Skeleton,
  Spinner,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../../components/primitives/index.js'
import { api } from '../../lib/api.js'
import { formatPhone } from '../../lib/format.js'
import { queryKeys, useWhatsAppStatus } from '../../api/queries.js'
import type { WhatsAppSessionStatus } from '../../api/types.js'

type Stage =
  | 'idle'
  | 'starting'
  | 'qr'
  | 'pairing'
  | 'reconnecting'
  | 'connected'
  | 'disconnected'
  | 'timeout'
  | 'error'

type Mode = 'qr' | 'pairing'
type RetryAction = 'qr' | 'pairing' | 'reconnect'

const QR_TTL_SECONDS = 20
const POLL_INTERVAL_MS = 3000
const MAX_POLL_ATTEMPTS = 40
const REDIRECT_DELAY_MS = 2500

const isConnectedStatus = (status?: string) => status === 'connected' || status === 'ready'

export function WhatsAppSetup() {
  const navigate = useNavigate()
  const { t } = useTranslation('onboarding')
  const queryClient = useQueryClient()
  const { data: session, isLoading, isError, refetch } = useWhatsAppStatus()

  const [mode, setMode] = useState<Mode>('qr')
  const [flowStage, setFlowStage] = useState<Stage | null>(null)
  const [qrBase64, setQrBase64] = useState('')
  const [qrSeconds, setQrSeconds] = useState(QR_TTL_SECONDS)
  const [refreshing, setRefreshing] = useState(false)
  const [pairingPhone, setPairingPhone] = useState('')
  const [pairingPhoneTouched, setPairingPhoneTouched] = useState(false)
  const [pairingCode, setPairingCode] = useState('')
  const [errorKey, setErrorKey] = useState<string | null>(null)

  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const qrTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const generationRef = useRef(0)
  const attemptsRef = useRef(0)
  const refreshingRef = useRef(false)
  const retryActionRef = useRef<RetryAction>('qr')

  const serverStage: Stage = isConnectedStatus(session?.status)
    ? 'connected'
    : session?.status === 'disconnected'
      ? 'disconnected'
      : 'idle'
  const stage: Stage = flowStage ?? serverStage

  const clearPolling = useCallback(() => {
    if (pollRef.current) {
      clearInterval(pollRef.current)
      pollRef.current = null
    }
    if (qrTimerRef.current) {
      clearInterval(qrTimerRef.current)
      qrTimerRef.current = null
    }
  }, [])

  const resetRefreshState = useCallback(() => {
    refreshingRef.current = false
    setRefreshing(false)
  }, [])

  const handleConnected = useCallback(() => {
    clearPolling()
    generationRef.current += 1
    resetRefreshState()
    setFlowStage('connected')
    void queryClient.invalidateQueries({ queryKey: queryKeys.whatsappStatus() })
  }, [clearPolling, queryClient, resetRefreshState])

  const handlePollDisconnected = useCallback(() => {
    clearPolling()
    generationRef.current += 1
    resetRefreshState()
    if (retryActionRef.current === 'reconnect') setErrorKey('whatsapp.reconnectError')
    setFlowStage('disconnected')
    void queryClient.invalidateQueries({ queryKey: queryKeys.whatsappStatus() })
  }, [clearPolling, queryClient, resetRefreshState])

  const handleTimeout = useCallback(() => {
    clearPolling()
    generationRef.current += 1
    resetRefreshState()
    setFlowStage('timeout')
  }, [clearPolling, resetRefreshState])

  const startPolling = useCallback(() => {
    if (pollRef.current) clearInterval(pollRef.current)
    attemptsRef.current = 0
    const generation = generationRef.current

    pollRef.current = setInterval(async () => {
      if (generation !== generationRef.current) return
      if (attemptsRef.current >= MAX_POLL_ATTEMPTS) {
        handleTimeout()
        return
      }
      attemptsRef.current += 1
      try {
        const result = await api.get<WhatsAppSessionStatus>('/whatsapp/session/status')
        if (generation !== generationRef.current) return
        if (isConnectedStatus(result.status)) {
          handleConnected()
          return
        }
        // A QR refresh recreates the session, so a transient "disconnected"
        // while that request is in flight must not end the flow.
        if (result.status === 'disconnected' && !refreshingRef.current) {
          handlePollDisconnected()
          return
        }
        if (attemptsRef.current >= MAX_POLL_ATTEMPTS) handleTimeout()
      } catch {
        if (generation !== generationRef.current) return
        if (attemptsRef.current >= MAX_POLL_ATTEMPTS) handleTimeout()
      }
    }, POLL_INTERVAL_MS)
  }, [handleConnected, handlePollDisconnected, handleTimeout])

  const startQrCountdown = useCallback(() => {
    if (qrTimerRef.current) clearInterval(qrTimerRef.current)
    const generation = generationRef.current
    let remaining = QR_TTL_SECONDS
    setQrSeconds(remaining)

    qrTimerRef.current = setInterval(() => {
      if (generation !== generationRef.current) return
      remaining -= 1
      if (remaining <= 0) {
        if (qrTimerRef.current) {
          clearInterval(qrTimerRef.current)
          qrTimerRef.current = null
        }
        setQrSeconds(0)
        if (!refreshingRef.current) requestQr({ initial: false, generation })
        return
      }
      setQrSeconds(remaining)
    }, 1000)
  }, [])

  const requestQr = useCallback(
    async ({ initial, generation }: { initial: boolean; generation?: number }) => {
      if (!initial && refreshingRef.current) return
      refreshingRef.current = true
      if (initial) {
        retryActionRef.current = 'qr'
        clearPolling()
        generationRef.current += 1
        attemptsRef.current = 0
        setMode('qr')
        setErrorKey(null)
        setPairingCode('')
        setQrBase64('')
        setFlowStage('starting')
      } else {
        setRefreshing(true)
      }

      const activeGeneration = generation ?? generationRef.current
      try {
        const result = await api.post<{ qrBase64?: string; connected?: boolean }>('/whatsapp/session', {})
        if (activeGeneration !== generationRef.current) return
        if (result.connected || !result.qrBase64) {
          handleConnected()
          return
        }
        setQrBase64(result.qrBase64)
        setFlowStage('qr')
        setErrorKey(null)
        startQrCountdown()
        if (initial || !pollRef.current) startPolling()
      } catch {
        if (activeGeneration !== generationRef.current) return
        clearPolling()
        generationRef.current += 1
        resetRefreshState()
        setQrBase64('')
        setErrorKey(initial ? 'whatsapp.connectionError' : 'whatsapp.refreshError')
        setFlowStage('error')
      } finally {
        if (activeGeneration === generationRef.current) resetRefreshState()
      }
    },
    [clearPolling, handleConnected, resetRefreshState, startPolling, startQrCountdown],
  )

  useEffect(() => {
    if (session && isConnectedStatus(session.status) && stage === 'connected') {
      const timer = setTimeout(() => navigate('/onboarding/agent'), REDIRECT_DELAY_MS)
      return () => clearTimeout(timer)
    }
    return undefined
  }, [navigate, session, stage])

  useEffect(() => {
    return () => {
      clearPolling()
      generationRef.current += 1
    }
  }, [clearPolling])

  const normalizedPhone = pairingPhone.replace(/[\s-]/g, '')
  const phoneValid = /^\+?\d{8,15}$/.test(normalizedPhone)
  const visiblePhoneError =
    pairingPhoneTouched && !phoneValid ? t('whatsapp.pairingPhoneInvalid') : undefined

  const requestPairingCode = useCallback(async () => {
    setPairingPhoneTouched(true)
    const phone = pairingPhone.replace(/[\s-]/g, '')
    if (!/^\+?\d{8,15}$/.test(phone)) return

    clearPolling()
    generationRef.current += 1
    attemptsRef.current = 0
    retryActionRef.current = 'pairing'
    resetRefreshState()
    setMode('pairing')
    setErrorKey(null)
    setPairingCode('')
    setQrBase64('')
    setFlowStage('starting')

    const generation = generationRef.current
    try {
      const result = await api.post<{ code: string; sessionId: string }>(
        '/whatsapp/session/pairing-code',
        { phoneNumber: phone },
      )
      if (generation !== generationRef.current) return
      setPairingCode(result.code)
      setFlowStage('pairing')
      startPolling()
    } catch {
      if (generation !== generationRef.current) return
      clearPolling()
      generationRef.current += 1
      resetRefreshState()
      setErrorKey('whatsapp.pairingError')
      setFlowStage('error')
    }
  }, [clearPolling, pairingPhone, resetRefreshState, startPolling])

  const handleReconnect = useCallback(async () => {
    clearPolling()
    generationRef.current += 1
    attemptsRef.current = 0
    retryActionRef.current = 'reconnect'
    resetRefreshState()
    setErrorKey(null)
    setFlowStage('reconnecting')
    const generation = generationRef.current
    try {
      await api.post('/whatsapp/session/reconnect', {})
      if (generation !== generationRef.current) return
      startPolling()
    } catch {
      if (generation !== generationRef.current) return
      clearPolling()
      generationRef.current += 1
      resetRefreshState()
      setErrorKey('whatsapp.reconnectError')
      setFlowStage('disconnected')
    }
  }, [clearPolling, resetRefreshState, startPolling])

  const handleRetry = useCallback(() => {
    if (retryActionRef.current === 'pairing') void requestPairingCode()
    else if (retryActionRef.current === 'reconnect') void handleReconnect()
    else void requestQr({ initial: true })
  }, [handleReconnect, requestPairingCode, requestQr])

  const resetToIdle = useCallback(() => {
    clearPolling()
    generationRef.current += 1
    resetRefreshState()
    setErrorKey(null)
    setPairingCode('')
    setQrBase64('')
    setPairingPhoneTouched(false)
    setFlowStage(null)
  }, [clearPolling, resetRefreshState])

  const handleModeChange = useCallback(
    (value: string) => {
      const next = value === 'pairing' ? 'pairing' : 'qr'
      if (next === mode) return
      resetToIdle()
      setMode(next)
    },
    [mode, resetToIdle],
  )

  if (isLoading) {
    return (
      <div className="space-y-6">
        <div className="space-y-2">
          <Skeleton className="h-8 w-56" />
          <Skeleton className="h-4 w-full max-w-md" />
        </div>
        <Card className="flex flex-col items-center gap-4 py-10">
          <Skeleton className="size-16 rounded-full" />
          <Skeleton className="h-5 w-48" />
          <Skeleton className="h-10 w-40" />
        </Card>
        <span className="sr-only" role="status">
          {t('whatsapp.loading')}
        </span>
      </div>
    )
  }

  if (isError) {
    return (
      <ErrorState
        title={t('whatsapp.loadError')}
        description={t('whatsapp.loadErrorDescription')}
        onRetry={() => void refetch()}
        retryLabel={t('whatsapp.retry')}
      />
    )
  }

  const startNewQr = () => void requestQr({ initial: true })
  const isPairing = mode === 'pairing'
  const showSkip = stage !== 'connected'

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">{t('whatsapp.title')}</h1>
        <p className="mt-1 text-sm text-ink-muted">{t('whatsapp.description')}</p>
      </div>

      {stage === 'connected' ? (
        <Card className="flex flex-col items-center gap-4 py-10 text-center">
          <div className="flex size-16 items-center justify-center rounded-full bg-success-soft text-success">
            <CheckCircle2 className="size-8" aria-hidden />
          </div>
          <div role="status" aria-live="polite">
            <p className="text-lg font-semibold text-ink">{t('whatsapp.connected')}</p>
            {session?.phoneNumber && (
              <p className="mt-1 text-sm font-medium text-ink-muted" dir="ltr">
                {formatPhone(session.phoneNumber)}
              </p>
            )}
            <p className="mt-2 text-sm text-ink-muted">{t('whatsapp.connectedDescription')}</p>
          </div>
          <Button size="lg" onClick={() => navigate('/onboarding/agent')}>
            {t('whatsapp.continue')}
          </Button>
          <p className="text-xs text-ink-faint">{t('whatsapp.redirecting')}</p>
        </Card>
      ) : (
        <>
          {stage === 'disconnected' && (
            <Banner tone="warning" title={t('whatsapp.disconnectedTitle')}>
              <p>{t('whatsapp.disconnectedDescription')}</p>
              {session?.phoneNumber && (
                <p className="mt-1 font-medium" dir="ltr">
                  {formatPhone(session.phoneNumber)}
                </p>
              )}
              {errorKey && <p className="mt-2">{t(errorKey)}</p>}
            </Banner>
          )}

          {stage !== 'timeout' && stage !== 'error' && (
          <Tabs value={mode} onValueChange={handleModeChange}>
            <TabsList>
              <TabsTrigger value="qr">{t('whatsapp.modeQr')}</TabsTrigger>
              <TabsTrigger value="pairing">{t('whatsapp.modePairing')}</TabsTrigger>
            </TabsList>

            <TabsContent value="qr">
              <Card className="space-y-5">
                {(stage === 'idle' || stage === 'disconnected') && (
                  <div className="flex flex-col items-center gap-4 py-4 text-center">
                    <div className="flex size-16 items-center justify-center rounded-full bg-brand-soft text-brand-700 dark:text-brand-300">
                      <MessageCircle className="size-8" aria-hidden />
                    </div>
                    <div>
                      <p className="text-sm font-medium text-ink">{t('whatsapp.instruction')}</p>
                      <p className="mt-1 text-[13px] text-ink-muted">{t('whatsapp.qrSteps')}</p>
                    </div>
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      {stage === 'disconnected' && session?.hasSession !== false && (
                        <Button onClick={() => void handleReconnect()} loading={false}>
                          {t('whatsapp.reconnect')}
                        </Button>
                      )}
                      <Button
                        variant={stage === 'disconnected' && session?.hasSession !== false ? 'secondary' : 'primary'}
                        onClick={startNewQr}
                      >
                        {stage === 'disconnected' && session?.hasSession !== false
                          ? t('whatsapp.scanNewQr')
                          : t('whatsapp.connectButton')}
                      </Button>
                    </div>
                  </div>
                )}

                {stage === 'starting' && (
                  <div className="flex flex-col items-center gap-4 py-10 text-center">
                    <Spinner className="size-8" />
                    <p className="text-sm text-ink-muted" role="status" aria-live="polite">
                      {t('whatsapp.configuring')}
                    </p>
                  </div>
                )}

                {stage === 'reconnecting' && (
                  <div className="flex flex-col items-center gap-4 py-10 text-center">
                    <Spinner className="size-8" />
                    <p className="text-sm text-ink-muted" role="status" aria-live="polite">
                      {t('whatsapp.reconnecting')}
                    </p>
                  </div>
                )}

                {stage === 'qr' && (
                  <div className="flex flex-col items-center gap-4">
                    <p className="text-sm font-medium text-ink">{t('whatsapp.scanQR')}</p>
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
                    <p className="text-xs text-ink-muted">
                      {t('whatsapp.qrRefreshHint', { seconds: qrSeconds })}
                    </p>
                    <div className="flex items-center gap-2 text-sm text-ink-muted" role="status" aria-live="polite">
                      <Spinner className="size-4" />
                      <span>{t('whatsapp.waitingScan')}</span>
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void requestQr({ initial: false })}
                      loading={refreshing}
                      disabled={refreshing}
                    >
                      <RefreshCw aria-hidden />
                      {t('whatsapp.refreshQr')}
                    </Button>
                  </div>
                )}
              </Card>
            </TabsContent>

            <TabsContent value="pairing">
              <Card className="space-y-5">
                {(stage === 'idle' || stage === 'disconnected') && (
                  <div className="space-y-4">
                    <Input
                      label={t('whatsapp.pairingPhoneLabel')}
                      placeholder={t('whatsapp.pairingPhonePlaceholder')}
                      hint={t('whatsapp.pairingPhoneHint')}
                      value={pairingPhone}
                      onChange={(event) => setPairingPhone(event.target.value)}
                      onBlur={() => setPairingPhoneTouched(true)}
                      error={visiblePhoneError}
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                      dir="ltr"
                    />
                    <Button
                      onClick={() => void requestPairingCode()}
                      loading={false}
                      disabled={!phoneValid}
                    >
                      {t('whatsapp.generateCode')}
                    </Button>
                  </div>
                )}

                {stage === 'starting' && isPairing && (
                  <div className="flex flex-col items-center gap-4 py-10 text-center">
                    <Spinner className="size-8" />
                    <p className="text-sm text-ink-muted" role="status" aria-live="polite">
                      {t('whatsapp.generatingCode')}
                    </p>
                  </div>
                )}

                {stage === 'pairing' && isPairing && (
                  <div className="flex flex-col items-center gap-4 text-center">
                    <div className="flex size-16 items-center justify-center rounded-full bg-brand-soft text-brand-700 dark:text-brand-300">
                      <Smartphone className="size-8" aria-hidden />
                    </div>
                    <p className="max-w-md text-sm text-ink-muted">
                      {t('whatsapp.pairingCodeInstruction')}
                    </p>
                    <div
                      className="rounded-card border border-line bg-surface-sunken px-6 py-4"
                      aria-label={t('whatsapp.pairingCodeLabel')}
                    >
                      <p className="font-mono text-2xl font-semibold tracking-[0.2em] text-ink" dir="ltr">
                        {pairingCode}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 text-sm text-ink-muted" role="status" aria-live="polite">
                      <Spinner className="size-4" />
                      <span>{t('whatsapp.waitingPairing')}</span>
                    </div>
                  </div>
                )}
              </Card>
            </TabsContent>
          </Tabs>
          )}

          {(stage === 'timeout' || stage === 'error') && (
            <Card className="flex flex-col items-center gap-4 py-8 text-center" role="alert">
              <div className="flex size-12 items-center justify-center rounded-full bg-danger-soft text-danger">
                <AlertTriangle className="size-6" aria-hidden />
              </div>
              <div>
                <p className="text-base font-semibold text-ink">
                  {stage === 'timeout' ? t('whatsapp.timeoutTitle') : t('whatsapp.errorTitle')}
                </p>
                <p className="mt-1 max-w-md text-sm text-ink-muted">
                  {stage === 'timeout'
                    ? t('whatsapp.timeoutDescription')
                    : t(errorKey ?? 'whatsapp.connectionError')}
                </p>
              </div>
              <div className="flex flex-wrap justify-center gap-2">
                <Button onClick={handleRetry}>
                  <RefreshCw aria-hidden />
                  {t('whatsapp.retry')}
                </Button>
                <Button variant="secondary" onClick={resetToIdle}>
                  {t('whatsapp.changeMethod')}
                </Button>
              </div>
            </Card>
          )}

          {showSkip && (
            <div className="flex justify-end">
              <Button variant="ghost" onClick={() => navigate('/onboarding/agent')}>
                {t('whatsapp.skip')}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  )
}
