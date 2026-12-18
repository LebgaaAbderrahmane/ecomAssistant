import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../../../lib/api.js'
import type { StoreStatus } from '../../../api/types.js'

export function normalizeShopDomain(raw: string): string | null {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
  if (!cleaned) return null
  const shop = cleaned.endsWith('.myshopify.com') ? cleaned : `${cleaned}.myshopify.com`
  return /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(shop) ? shop : null
}

export function useStoreConnect(onConnected: () => void | Promise<void>) {
  const [connecting, setConnecting] = useState(false)
  const [errorKey, setErrorKey] = useState<string | null>(null)
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const closedRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const popupRef = useRef<Window | null>(null)
  const onConnectedRef = useRef(onConnected)

  useEffect(() => {
    onConnectedRef.current = onConnected
  }, [onConnected])

  const stop = useCallback(() => {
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

  useEffect(() => () => stop(), [stop])

  const clearError = useCallback(() => setErrorKey(null), [])

  const connect = useCallback(
    (rawShop: string) => {
      const shop = normalizeShopDomain(rawShop)
      if (!shop) {
        setErrorKey('store.shopifyInvalid')
        return
      }
      setErrorKey(null)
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
          if (status.connected) {
            stop()
            void onConnectedRef.current()
          }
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
            stop()
            void onConnectedRef.current()
            return
          }
        } catch {
          // fall through to the closed-window message
        }
        stop()
        setErrorKey('store.windowClosed')
      }, 500)

      timeoutRef.current = setTimeout(() => {
        stop()
        setErrorKey('store.timedOut')
      }, 120000)
    },
    [stop],
  )

  return { connecting, errorKey, connect, clearError }
}
