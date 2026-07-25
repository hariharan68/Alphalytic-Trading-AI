import { useCallback, useEffect, useState } from 'react'
import {
  getFyersCredentials,
  getKiteCredentials,
  getNuvamaCredentials,
  saveFyersCredentials,
  saveKiteCredentials,
  saveNuvamaCredentials,
  type FyersCredentials,
  type KiteCredentials,
  type NuvamaCredentials,
} from '../api/endpoints'
import { useToast } from '../components/ui/Toast'

/**
 * Loads + saves each broker's app credentials (Fyers App ID/Secret, Nuvama API
 * key/secret/client id). `configured` drives whether the panel shows the "Enter
 * Keys" step or the Connect step. Secrets are write-only — never read back.
 */
export function useBrokerCredentials() {
  const toast = useToast()
  const [fyers, setFyers] = useState<FyersCredentials | null>(null)
  const [nuvama, setNuvama] = useState<NuvamaCredentials | null>(null)
  const [kite, setKite] = useState<KiteCredentials | null>(null)

  const refresh = useCallback(async () => {
    try {
      setFyers(await getFyersCredentials())
    } catch {
      /* leave null → treated as not configured */
    }
    try {
      setNuvama(await getNuvamaCredentials())
    } catch {
      /* ignore */
    }
    try {
      setKite(await getKiteCredentials())
    } catch {
      /* ignore */
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const saveFyers = useCallback(
    async (v: Record<string, string>) => {
      await saveFyersCredentials(v.app_id, v.secret_id)
      await refresh()
      toast.success('Fyers keys saved')
      return true
    },
    [refresh, toast],
  )

  const saveNuvama = useCallback(
    async (v: Record<string, string>) => {
      await saveNuvamaCredentials(v.api_key, v.api_secret, v.client_id)
      await refresh()
      toast.success('Nuvama keys saved')
      return true
    },
    [refresh, toast],
  )

  const saveKite = useCallback(
    async (v: Record<string, string>) => {
      await saveKiteCredentials(v.api_key, v.api_secret, v.client_id ?? '')
      await refresh()
      toast.success('Zerodha keys saved')
      return true
    },
    [refresh, toast],
  )

  return {
    fyers,
    nuvama,
    kite,
    fyersConfigured: Boolean(fyers?.configured),
    nuvamaConfigured: Boolean(nuvama?.configured),
    kiteConfigured: Boolean(kite?.configured),
    refresh,
    saveFyers,
    saveNuvama,
    saveKite,
  }
}
