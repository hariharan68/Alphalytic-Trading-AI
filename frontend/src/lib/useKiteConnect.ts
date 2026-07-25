import { useCallback, useEffect, useRef, useState } from 'react'
import { clearKiteToken, getKiteLogin, getKiteStatus, type KiteStatus } from '../api/endpoints'
import { getErrorMessage } from '../api/client'
import { useToast } from '../components/ui/Toast'

const POLL_INTERVAL_MS = 2000
const POLL_TIMEOUT_MS = 3 * 60 * 1000

export type ConnectPhase = 'idle' | 'connecting'

/**
 * Zerodha Kite OAuth popup + poll flow (mirrors useFyersConnect). Zerodha
 * redirects the popup to the backend callback, which exchanges the request_token
 * and closes; the parent polls /auth/kite/status until connected. Kite sessions
 * expire ~06:00 IST, so a daily reconnect is expected.
 */
export function useKiteConnect() {
  const toast = useToast()
  const [status, setStatus] = useState<KiteStatus | null>(null)
  const [loadingStatus, setLoadingStatus] = useState(true)
  const [phase, setPhase] = useState<ConnectPhase>('idle')
  const [disconnecting, setDisconnecting] = useState(false)

  const popupRef = useRef<Window | null>(null)
  const pollTimer = useRef<number | null>(null)
  const pollDeadline = useRef<number>(0)

  const stopPolling = useCallback(() => {
    if (pollTimer.current !== null) {
      window.clearInterval(pollTimer.current)
      pollTimer.current = null
    }
  }, [])

  const refreshStatus = useCallback(async (): Promise<KiteStatus | null> => {
    try {
      const s = await getKiteStatus()
      setStatus(s)
      return s
    } catch (e) {
      setStatus(null)
      console.error('Kite status check failed:', getErrorMessage(e))
      return null
    }
  }, [])

  useEffect(() => {
    void (async () => {
      await refreshStatus()
      setLoadingStatus(false)
    })()
  }, [refreshStatus])

  useEffect(() => {
    return () => {
      stopPolling()
      if (popupRef.current && !popupRef.current.closed) popupRef.current.close()
    }
  }, [stopPolling])

  const finish = useCallback(
    (connected: boolean) => {
      stopPolling()
      setPhase('idle')
      if (popupRef.current && !popupRef.current.closed) popupRef.current.close()
      popupRef.current = null
      if (connected) toast.success('Zerodha connected — live data is now active')
    },
    [stopPolling, toast],
  )

  const connect = useCallback(async () => {
    setPhase('connecting')
    const popup = window.open('about:blank', 'kite_login', 'width=480,height=720')
    popupRef.current = popup
    if (!popup) {
      setPhase('idle')
      toast.error('Popup blocked. Please allow popups for this site and retry.')
      return
    }
    let login
    try {
      login = await getKiteLogin()
    } catch (e) {
      finish(false)
      toast.error(getErrorMessage(e, 'Could not start Zerodha login'))
      return
    }
    popup.location.href = login.login_url

    pollDeadline.current = Date.now() + POLL_TIMEOUT_MS
    pollTimer.current = window.setInterval(async () => {
      if (popupRef.current && popupRef.current.closed) {
        const s = await refreshStatus()
        finish(Boolean(s?.connected))
        return
      }
      if (Date.now() > pollDeadline.current) {
        finish(false)
        toast.error('Zerodha connection timed out. Please try again.')
        return
      }
      const s = await refreshStatus()
      if (s?.connected) finish(true)
    }, POLL_INTERVAL_MS)
  }, [finish, refreshStatus, toast])

  const disconnect = useCallback(async () => {
    setDisconnecting(true)
    try {
      await clearKiteToken()
      await refreshStatus()
      toast.success('Zerodha disconnected')
    } catch (e) {
      toast.error(getErrorMessage(e, 'Could not disconnect Zerodha'))
    } finally {
      setDisconnecting(false)
    }
  }, [refreshStatus, toast])

  return {
    status,
    loadingStatus,
    phase,
    disconnecting,
    connected: Boolean(status?.connected),
    hasToken: Boolean(status?.has_token),
    connect,
    disconnect,
  }
}
