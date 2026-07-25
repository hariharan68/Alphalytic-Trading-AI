import { useCallback, useEffect, useState } from 'react'
import {
  deactivateBroker,
  getMarketSource,
  revokeBroker,
  setMarketSource,
  type MarketSource,
  type MarketVendor,
  type OnSwitch,
} from '../api/endpoints'
import { getErrorMessage } from '../api/client'
import { useToast } from '../components/ui/Toast'

/**
 * Owns the "which broker serves live data" state and the switch/deactivate/revoke
 * actions. The active vendor is mutually exclusive — switching to one broker
 * deactivates (or revokes) the other, enforced server-side. Every mutation
 * returns the fresh MarketSource, so the UI stays in sync without a re-fetch.
 */
export function useMarketSource() {
  const toast = useToast()
  const [source, setSource] = useState<MarketSource | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<MarketVendor | null>(null)

  const refresh = useCallback(async (): Promise<MarketSource | null> => {
    try {
      const s = await getMarketSource()
      setSource(s)
      return s
    } catch (e) {
      console.error('market source load failed:', getErrorMessage(e))
      return null
    }
  }, [])

  useEffect(() => {
    void (async () => {
      await refresh()
      setLoading(false)
    })()
  }, [refresh])

  const switchTo = useCallback(
    async (vendor: MarketVendor, onSwitch: OnSwitch = 'deactivate') => {
      setBusy(vendor)
      try {
        const s = await setMarketSource(vendor, onSwitch)
        setSource(s)
        toast.success(`Live data now served by ${labelOf(vendor)}`)
      } catch (e) {
        toast.error(getErrorMessage(e, `Could not switch to ${labelOf(vendor)}`))
      } finally {
        setBusy(null)
      }
    },
    [toast],
  )

  const deactivate = useCallback(
    async (vendor: MarketVendor) => {
      setBusy(vendor)
      try {
        const s = await deactivateBroker(vendor)
        setSource(s)
        toast.success(`${labelOf(vendor)} deactivated — token kept`)
      } catch (e) {
        toast.error(getErrorMessage(e, `Could not deactivate ${labelOf(vendor)}`))
      } finally {
        setBusy(null)
      }
    },
    [toast],
  )

  const revoke = useCallback(
    async (vendor: MarketVendor) => {
      setBusy(vendor)
      try {
        const s = await revokeBroker(vendor)
        setSource(s)
        toast.success(`${labelOf(vendor)} disconnected — token revoked`)
      } catch (e) {
        toast.error(getErrorMessage(e, `Could not revoke ${labelOf(vendor)}`))
      } finally {
        setBusy(null)
      }
    },
    [toast],
  )

  return { source, loading, busy, refresh, switchTo, deactivate, revoke }
}

export function labelOf(vendor: MarketVendor): string {
  return vendor === 'fyers'
    ? 'Fyers'
    : vendor === 'nuvama'
      ? 'Nuvama'
      : vendor === 'kite'
        ? 'Zerodha'
        : 'Mock'
}
