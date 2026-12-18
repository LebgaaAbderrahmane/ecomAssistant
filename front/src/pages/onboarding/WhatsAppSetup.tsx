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
import type { WhatsAppQrResponse, WhatsAppSessionStatus } from '../../api/types.js'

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
const QR_REFRESH_BEFORE_EXPIRY_SECONDS = 3
const QR_STALE_RETRIES = 2
const POLL_INITIAL_MS = 2000
const POLL_MAX_MS = 8000
const POLL_BACKOFF = 1.5
const POLL_TIMEOUT_MS = 120000
const STILL_WAITING_MS = 15000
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
  const [qrExpired, setQrExpired] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [stillWaiting, setStillWaiting] = useState(false)
  const [pairingPhone, setPairingPhone] = useState('')
  const [pairingPhoneTouched, setPairingPhoneTouched] = useState(false)
  const [pairingCode, setPairingCode] = useState('')
  const [errorKey, setErrorKey] = useState<string | null>(null)

  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const qrTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const waitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pollingRef = useRef(false)
  const pollDeadlineRef = useRef(0)
  const pollDelayRef = useRef(POLL_INITIAL_MS)
  const generationRef = useRef(0)
  const qrRef = useRef('')
  const qrRemainingRef = useRef(QR_TTL_SECONDS)
  const qrStaleRef = useRef(0)
  const refreshingRef = useRef(false)
  const retryActionRef = useRef<RetryAction>('qr')
  const resumeHandledRef = useRef(false)
  const needsQrRef = useRef(false)

  const serverStage: Stage = isConnectedStatus(session?.status)
    ? 'connected'
    : session?.hasSession && session.status === 'disconnected'
      ? 'disconnected'
      : 'idle'
  const stage: Stage = flowStage ?? serverStage

  const stopPollTimer = () => {
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current)
      pollTimerRef.current = null
    }
  }

  const stopWaitTimer = () => {
    if (waitTimerRef.current) {
      clearTimeout(waitTimerRef.current)
      waitTimerRef.current = null
    }
  }

  const stopQrCountdown = () => {
    if (qrTimerRef.current) {
      clearInterval(qrTimerRef.current)
      qrTimerRef.current = null
    }
  }

  const stopPolling = () => {
    stopPollTimer()
    stopWaitTimer()
    pollingRef.current = false
  }

  const stopAllTimers = () => {
    stopPolling()
    stopQrCountdown()
  }

  const resetRefreshState = () => {
    refreshingRef.current = false
    setRefreshing(false)
  }

  function handleConnected() {
    stopAllTimers()
    needsQrRef.current = false
    generationRef.current += 1
    resetRefreshState()
    setStillWaiting(false)
    setQrBase64('')
    setPairingCode('')
    setQrExpired(false)
    setErrorKey(null)
    setFlowStage('connected')
    void queryClient.invalidateQueries({ queryKey: queryKeys.whatsappStatus() })
    void queryClient.invalidateQueries({ queryKey: queryKeys.onboardingStatus() })
  }

  function handlePollDisconnected() {
    stopAllTimers()
    needsQrRef.current = false
    generationRef.current += 1
    resetRefreshState()
    setStillWaiting(false)
    setQrBase64('')
    setQrExpired(false)
    if (retryActionRef.current === 'reconnect') setErrorKey('whatsapp.reconnectError')
    setFlowStage('disconnected')
    void queryClient.invalidateQueries({ queryKey: queryKeys.whatsappStatus() })
  }

  function handleTimeout() {
    stopAllTimers()
    needsQrRef.current = false
    generationRef.current += 1
    resetRefreshState()
    setStillWaiting(false)
    setQrBase64('')
    setQrExpired(false)
    setFlowStage('timeout')
  }

  function handleError(key: string) {
    stopAllTimers()
    needsQrRef.current = false
    generationRef.current += 1
    resetRefreshState()
    setStillWaiting(false)
    setQrBase64('')
    setQrExpired(false)
    setErrorKey(key)
    setFlowStage('error')
  }

  function schedulePoll(generation: number) {
    if (generation !== generationRef.current || !pollingRef.current) return
    stopPollTimer()
    const remaining = pollDeadlineRef.current - Date.now()
    if (remaining <= 0) {
      handleTimeout()
      return
    }
    const delay = Math.min(pollDelayRef.current, remaining)
    pollTimerRef.current = setTimeout(() => {
      void pollOnce(generation)
    }, delay)
  }

  async function pollOnce(generation: number) {
    if (generation !== generationRef.current) return
    try {
      const result = await api.get<WhatsAppSessionStatus>('/whatsapp/session/status')
      if (generation !== generationRef.current) return
      if (isConnectedStatus(result.status)) {
        handleConnected()
        return
      }
      if (result.status === 'qr_ready' && needsQrRef.current) {
        needsQrRef.current = false
        void resumePendingSession()
        return
      }
      // A QR refresh can briefly report disconnected while the request runs.
      if (result.status === 'disconnected' && !refreshingRef.current) {
        handlePollDisconnected()
        return
      }
    } catch {
      if (generation !== generationRef.current) return
    }
    if (generation !== generationRef.current) return
    if (Date.now() >= pollDeadlineRef.current) {
      handleTimeout()
      return
    }
    pollDelayRef.current = Math.min(
      Math.round(pollDelayRef.current * POLL_BACKOFF),
      POLL_MAX_MS,
    )
    schedulePoll(generation)
  }

  function startPolling() {
    if (pollingRef.current) return
    pollingRef.current = true
    pollDeadlineRef.current = Date.now() + POLL_TIMEOUT_MS
    pollDelayRef.current = POLL_INITIAL_MS
    const generation = generationRef.current
    stopWaitTimer()
    setStillWaiting(false)
    waitTimerRef.current = setTimeout(() => {
      if (generation === generationRef.current) setStillWaiting(true)
    }, STILL_WAITING_MS)
    schedulePoll(generation)
  }

  function startQrCountdown(generation: number) {
    stopQrCountdown()
    let remaining = QR_TTL_SECONDS
    qrRemainingRef.current = remaining
    qrStaleRef.current = 0
    setQrSeconds(remaining)
    setQrExpired(false)

    qrTimerRef.current = setInterval(() => {
      if (generation !== generationRef.current) return
      remaining -= 1
      qrRemainingRef.current = remaining
      if (remaining <= 0) {
        setQrSeconds(0)
        setQrExpired(true)
      } else {
        setQrSeconds(remaining)
      }
      if (
        (remaining === QR_REFRESH_BEFORE_EXPIRY_SECONDS || remaining <= 0) &&
        !refreshingRef.current
      ) {
        void autoRefreshQr(generation)
      }
    }, 1000)
  }

  async function autoRefreshQr(generation: number) {
    if (generation !== generationRef.current || refreshingRef.current) return
    refreshingRef.current = true
    setRefreshing(true)
    let recreate = false

    try {
      const result = await api.get<WhatsAppQrResponse>('/whatsapp/session/qr')
      if (generation !== generationRef.current) return
      if (result.connected) {
        handleConnected()
        return
      }
      if (result.qrBase64 && result.qrBase64 !== qrRef.current) {
        qrRef.current = result.qrBase64
        setQrBase64(result.qrBase64)
        setQrExpired(false)
        setErrorKey(null)
        startQrCountdown(generation)
        return
      }
      qrStaleRef.current += 1
      if (qrRemainingRef.current <= 0 && qrStaleRef.current >= QR_STALE_RETRIES) {
        recreate = true
      }
    } catch {
      if (generation !== generationRef.current) return
      qrStaleRef.current += 1
      if (qrRemainingRef.current <= 0 && qrStaleRef.current >= QR_STALE_RETRIES) {
        recreate = true
      }
    } finally {
      if (generation === generationRef.current) {
        refreshingRef.current = false
        setRefreshing(false)
      }
    }

    if (recreate && generation === generationRef.current) {
      void runQrRequest(generation, false)
    }
  }

  async function runQrRequest(generation: number, initial: boolean) {
    if (!initial) {
      refreshingRef.current = true
      setRefreshing(true)
    }
    try {
      const result = await api.post<{ qrBase64?: string; connected?: boolean }>(
        '/whatsapp/session',
        {},
      )
      if (generation !== generationRef.current) return
      if (result.connected) {
        handleConnected()
        return
      }
      if (!result.qrBase64) throw new Error('Missing QR code')
      needsQrRef.current = false
      qrRef.current = result.qrBase64
      setQrBase64(result.qrBase64)
      setQrExpired(false)
      setErrorKey(null)
      setFlowStage('qr')
      startQrCountdown(generation)
      if (!pollingRef.current) startPolling()
    } catch {
      if (generation !== generationRef.current) return
      handleError(initial ? 'whatsapp.connectionError' : 'whatsapp.refreshError')
    } finally {
      if (generation === generationRef.current) {
        refreshingRef.current = false
        setRefreshing(false)
      }
    }
  }

  function startInitialQr() {
    stopAllTimers()
    needsQrRef.current = false
    resetRefreshState()
    setStillWaiting(false)
    retryActionRef.current = 'qr'
    setMode('qr')
    setErrorKey(null)
    setPairingCode('')
    setQrBase64('')
    setQrExpired(false)
    qrRef.current = ''
    setFlowStage('starting')
    const generation = ++generationRef.current
    void runQrRequest(generation, true)
  }

  function handleManualRefresh() {
    if (refreshingRef.current) return
    void runQrRequest(generationRef.current, false)
  }

  async function resumePendingSession() {
    stopAllTimers()
    needsQrRef.current = true
    resetRefreshState()
    setStillWaiting(false)
    setMode('qr')
    setErrorKey(null)
    setPairingCode('')
    setQrBase64('')
    setQrExpired(false)
    setFlowStage('starting')
    retryActionRef.current = 'qr'
    const generation = ++generationRef.current
    try {
      const result = await api.get<WhatsAppQrResponse>('/whatsapp/session/qr')
      if (generation !== generationRef.current) return
      if (result.connected) {
        handleConnected()
        return
      }
      if (result.qrBase64) {
        needsQrRef.current = false
        qrRef.current = result.qrBase64
        setQrBase64(result.qrBase64)
        setFlowStage('qr')
        startQrCountdown(generation)
        startPolling()
        return
      }
      if (result.pending) {
        startPolling()
        return
      }
      throw new Error('Missing QR code')
    } catch {
      if (generation !== generationRef.current) return
      needsQrRef.current = false
      await runQrRequest(generation, true)
    }
  }

  useEffect(() => {
    if (!session || resumeHandledRef.current) return
    resumeHandledRef.current = true
    if (isConnectedStatus(session.status)) return
    if (session.hasSession === false) return
    if (session.status === 'disconnected') return
    void resumePendingSession()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session])

  useEffect(() => {
    if (stage !== 'connected') return undefined
    const timer = setTimeout(() => navigate('/onboarding/agent'), REDIRECT_DELAY_MS)
    return () => clearTimeout(timer)
  }, [navigate, stage])

  useEffect(() => {
    return () => {
      stopAllTimers()
      generationRef.current += 1
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const normalizedPhone = pairingPhone.replace(/[\s-]/g, '')
  const phoneValid = /^\+?\d{8,15}$/.test(normalizedPhone)
  const visiblePhoneError =
    pairingPhoneTouched && !phoneValid ? t('whatsapp.pairingPhoneInvalid') : undefined

  async function requestPairingCode() {
    setPairingPhoneTouched(true)
    if (!phoneValid) return

    stopAllTimers()
    needsQrRef.current = false
    resetRefreshState()
    setStillWaiting(false)
    retryActionRef.current = 'pairing'
    setMode('pairing')
    setErrorKey(null)
    setPairingCode('')
    setQrBase64('')
    setQrExpired(false)
    setFlowStage('starting')
    const generation = ++generationRef.current

    try {
      const result = await api.post<{ code: string; sessionId: string }>(
        '/whatsapp/session/pairing-code',
        { phoneNumber: normalizedPhone },
      )
      if (generation !== generationRef.current) return
      setPairingCode(result.code)
      setFlowStage('pairing')
      startPolling()
    } catch {
      if (generation !== generationRef.current) return
      handleError('whatsapp.pairingError')
    }
  }

  async function handleReconnect() {
    stopAllTimers()
    needsQrRef.current = false
    resetRefreshState()
    setStillWaiting(false)
    retryActionRef.current = 'reconnect'
    setErrorKey(null)
    setQrBase64('')
    setQrExpired(false)
    setFlowStage('reconnecting')
    const generation = ++generationRef.current
    try {
      await api.post('/whatsapp/session/reconnect', {})
      if (generation !== generationRef.current) return
      startPolling()
    } catch {
      if (generation !== generationRef.current) return
      retryActionRef.current = 'reconnect'
      handleError('whatsapp.reconnectError')
    }
  }

  function handleRetry() {
    if (retryActionRef.current === 'pairing') void requestPairingCode()
    else if (retryActionRef.current === 'reconnect') void handleReconnect()
    else startInitialQr()
  }

  const resetToIdle = useCallback(() => {
    stopAllTimers()
    needsQrRef.current = false
    generationRef.current += 1
    resetRefreshState()
    setStillWaiting(false)
    setErrorKey(null)
    setPairingCode('')
    setQrBase64('')
    setQrExpired(false)
    setPairingPhoneTouched(false)
    setFlowStage(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleModeChange = (value: string) => {
    const next = value === 'pairing' ? 'pairing' : 'qr'
    if (next === mode) return
    resetToIdle()
    setMode(next)
  }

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
                          <Button onClick={() => void handleReconnect()}>
                            {t('whatsapp.reconnect')}
                          </Button>
                        )}
                        <Button
                          variant={
                            stage === 'disconnected' && session?.hasSession !== false
                              ? 'secondary'
                              : 'primary'
                          }
                          onClick={startInitialQr}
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
                      <p className="text-center text-[13px] text-ink-muted">{t('whatsapp.qrSteps')}</p>
                      <div className="relative rounded-card border border-line bg-white p-3">
                        <img
                          src={`data:image/png;base64,${qrBase64}`}
                          alt={t('whatsapp.qrLabel')}
                          className="size-56 sm:size-64"
                        />
                        {(refreshing || qrExpired) && (
                          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 rounded-card bg-surface/90 p-3 text-center">
                            <Spinner />
                            <span className="text-xs font-medium text-ink-muted" role="status" aria-live="polite">
                              {qrExpired && !refreshing
                                ? t('whatsapp.qrExpired')
                                : t('whatsapp.qrRefreshing')}
                            </span>
                          </div>
                        )}
                      </div>
                      <p className="text-xs text-ink-muted" role="timer">
                        {qrSeconds > 0
                          ? t('whatsapp.qrRefreshHint', { seconds: qrSeconds })
                          : t('whatsapp.qrExpired')}
                      </p>
                      <div className="flex items-center gap-2 text-sm text-ink-muted" role="status" aria-live="polite">
                        <Spinner className="size-4" />
                        <span>{t('whatsapp.waitingScan')}</span>
                      </div>
                      {stillWaiting && (
                        <Banner tone="info" title={t('whatsapp.stillWaitingTitle')}>
                          {t('whatsapp.stillWaitingQr')}
                        </Banner>
                      )}
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={handleManualRefresh}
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
                      <Button onClick={() => void requestPairingCode()} disabled={!phoneValid}>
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
                      {stillWaiting && (
                        <Banner tone="info" title={t('whatsapp.stillWaitingTitle')}>
                          {t('whatsapp.stillWaitingPairing')}
                        </Banner>
                      )}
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
