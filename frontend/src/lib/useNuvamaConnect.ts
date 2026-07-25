import { useCallback, useEffect, useState } from 'react'
import {
  clearNuvamaToken,
  getNuvamaLogin,
  getNuvamaStatus,
  postNuvamaSession,
  type NuvamaStatus,
} from '../api/endpoints'
import { getErrorMessage } from '../api/client'
import { useToast } from '../components/ui/Toast'

/**
 * Nuvama connect flow. Unlike Fyers (OAuth popup that redirects to a backend
 * callback), Nuvama redirects to the app's Redirect URL (127.0.0.1) carrying a
 * `request_id` in the URL. So the reliable flow is: open the login URL, then
 * paste the request_id back. This hook drives that two-step exchange plus the
 * status/disconnect calls.
 */
export function useNuvamaConnect() {
  const toast = useToast()
  const [status, setStatus] = useState<NuvamaStatus | null>(null)
  const [loadingStatus, setLoadingStatus] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [disconnecting, setDisconnecting] = useState(false)

  const refreshStatus = useCallback(async (): Promise<NuvamaStatus | null> => {
    try {
      const s = await getNuvamaStatus()
      setStatus(s)
      return s
    } catch (e) {
      setStatus(null)
      console.error('Nuvama status check failed:', getErrorMessage(e))
      return null
    }
  }, [])

  useEffect(() => {
    void (async () => {
      await refreshStatus()
      setLoadingStatus(false)
    })()
  }, [refreshStatus])

  /** Step 1 — open the Nuvama login page in a new tab. */
  const openLogin = useCallback(async () => {
    try {
      const login = await getNuvamaLogin()
      window.open(login.login_url, '_blank', 'noopener,noreferrer')
      return true
    } catch (e) {
      toast.error(getErrorMessage(e, 'Could not start Nuvama login'))
      return false
    }
  }, [toast])

  /** Step 2 — exchange the pasted request_id for a live session. */
  const submitRequestId = useCallback(
    async (requestId: string): Promise<boolean> => {
      const id = requestId.trim()
      if (!id) {
        toast.error('Paste the request_id from the redirect URL first')
        return false
      }
      setSubmitting(true)
      try {
        const s = await postNuvamaSession(id)
        await refreshStatus()
        if (s.connected) toast.success('Nuvama connected — live data is now active')
        else toast.toast('Nuvama session saved — verify API key/secret if data stays on mock', 'info')
        return true
      } catch (e) {
        toast.error(getErrorMessage(e, 'Could not establish Nuvama session'))
        return false
      } finally {
        setSubmitting(false)
      }
    },
    [refreshStatus, toast],
  )

  const disconnect = useCallback(async () => {
    setDisconnecting(true)
    try {
      await clearNuvamaToken()
      await refreshStatus()
      toast.success('Nuvama disconnected')
    } catch (e) {
      toast.error(getErrorMessage(e, 'Could not disconnect Nuvama'))
    } finally {
      setDisconnecting(false)
    }
  }, [refreshStatus, toast])

  return {
    status,
    loadingStatus,
    submitting,
    disconnecting,
    connected: Boolean(status?.connected),
    hasToken: Boolean(status?.has_token),
    openLogin,
    submitRequestId,
    disconnect,
    refreshStatus,
  }
}
