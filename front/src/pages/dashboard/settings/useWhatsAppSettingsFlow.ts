import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { api } from '../../../lib/api.js'
import type { WhatsAppSessionStatus } from '../../../api/types.js'

export type WhatsAppFlowStage = 'idle' | 'starting' | 'qr' | 'reconnecting' | 'timeout' | 'error'
type RetryAction = 'qr' | 'reconnect'

const QR_TTL_SECONDS = 20
const POLL_INTERVAL_MS = 3000
const MAX_POLL_ATTEMPTS = 40

const isConnectedStatus = (status?: string) => status === 'connected' || status === 'ready'

export function useWhatsAppSettingsFlow({
  onConnected,
  refreshStatus,
}: {
  onConnected: () => void | Promise<void>
  refreshStatus: () => void
}) {
  const { t } = useTranslation('settings')
  const [stage, setStage] = useState<WhatsAppFlowStage>('idle')
  const [qrBase64, setQrBase64] = useState('')
  const [qrSeconds, setQrSeconds] = useState(QR_TTL_SECONDS)
  const [refreshing, setRefreshing] = useState(false)
  const [errorKey, setErrorKey] = useState<string | null>(null)

  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const qrTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const generationRef = useRef(0)
  const attemptsRef = useRef(0)
  const refreshingRef = useRef(false)
  const retryActionRef = useRef<RetryAction>('qr')
  const onConnectedRef = useRef(onConnected)
  const refreshStatusRef = useRef(refreshStatus)

  useEffect(() => {
    onConnectedRef.current = onConnected
  }, [onConnected])

  useEffect(() => {
    refreshStatusRef.current = refreshStatus
  }, [refreshStatus])

  const clearPolling = () => {
    if (pollRef.current) {
      clearInterval(pollRef.current)
      pollRef.current = null
    }
    if (qrTimerRef.current) {
      clearInterval(qrTimerRef.current)
      qrTimerRef.current = null
    }
  }

  const resetRefreshState = () => {
    refreshingRef.current = false
    setRefreshing(false)
  }

  useEffect(() => {
    return () => {
      clearPolling()
      generationRef.current += 1
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function handleConnected() {
    clearPolling()
    generationRef.current += 1
    resetRefreshState()
    setQrBase64('')
    setStage('idle')
    toast.success(t('whatsapp.connected'))
    await onConnectedRef.current()
  }

  function failWith(key: string) {
    clearPolling()
    generationRef.current += 1
    resetRefreshState()
    setQrBase64('')
    setStage('error')
    setErrorKey(key)
    toast.error(t(key))
    refreshStatusRef.current()
  }

  function handlePollDisconnected() {
    clearPolling()
    generationRef.current += 1
    resetRefreshState()
    failWith(
      retryActionRef.current === 'reconnect'
        ? 'whatsapp.reconnectError'
        : 'whatsapp.connectionError',
    )
  }

  function handleTimeout() {
    clearPolling()
    generationRef.current += 1
    resetRefreshState()
    setQrBase64('')
    setStage('timeout')
  }

  function startPolling() {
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
          await handleConnected()
          return
        }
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
  }

  function startQrCountdown(generation: number) {
    if (qrTimerRef.current) clearInterval(qrTimerRef.current)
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
        if (!refreshingRef.current) void refreshQr()
        return
      }
      setQrSeconds(remaining)
    }, 1000)
  }

  async function openQr() {
    retryActionRef.current = 'qr'
    clearPolling()
    generationRef.current += 1
    attemptsRef.current = 0
    resetRefreshState()
    setErrorKey(null)
    setQrBase64('')
    setStage('starting')
    const generation = generationRef.current

    try {
      const result = await api.post<{ qrBase64?: string; connected?: boolean }>(
        '/whatsapp/session',
        {},
      )
      if (generation !== generationRef.current) return
      if (result.connected) {
        await handleConnected()
        return
      }
      if (!result.qrBase64) throw new Error('Missing QR code')
      setQrBase64(result.qrBase64)
      setStage('qr')
      setErrorKey(null)
      startQrCountdown(generation)
      startPolling()
    } catch {
      if (generation !== generationRef.current) return
      failWith('whatsapp.connectionError')
    }
  }

  async function refreshQr() {
    if (refreshingRef.current) return
    const generation = generationRef.current
    refreshingRef.current = true
    setRefreshing(true)

    try {
      const result = await api.post<{ qrBase64?: string; connected?: boolean }>(
        '/whatsapp/session',
        {},
      )
      if (generation !== generationRef.current) return
      if (result.connected) {
        await handleConnected()
        return
      }
      if (!result.qrBase64) throw new Error('Missing QR code')
      setQrBase64(result.qrBase64)
      setStage('qr')
      setErrorKey(null)
      startQrCountdown(generation)
      if (!pollRef.current) startPolling()
    } catch {
      if (generation !== generationRef.current) return
      failWith('whatsapp.connectionError')
    } finally {
      if (generation === generationRef.current) resetRefreshState()
    }
  }

  async function reconnect() {
    retryActionRef.current = 'reconnect'
    clearPolling()
    generationRef.current += 1
    attemptsRef.current = 0
    resetRefreshState()
    setErrorKey(null)
    setQrBase64('')
    setStage('reconnecting')
    const generation = generationRef.current

    try {
      await api.post('/whatsapp/session/reconnect', {})
      if (generation !== generationRef.current) return
      startPolling()
    } catch {
      if (generation !== generationRef.current) return
      failWith('whatsapp.reconnectError')
    }
  }

  function retry() {
    if (retryActionRef.current === 'reconnect') void reconnect()
    else void openQr()
  }

  function reset() {
    clearPolling()
    generationRef.current += 1
    resetRefreshState()
    setErrorKey(null)
    setQrBase64('')
    setStage('idle')
    refreshStatusRef.current()
  }

  return {
    stage,
    qrBase64,
    qrSeconds,
    refreshing,
    errorKey,
    openQr,
    refreshQr,
    reconnect,
    retry,
    reset,
  }
}
