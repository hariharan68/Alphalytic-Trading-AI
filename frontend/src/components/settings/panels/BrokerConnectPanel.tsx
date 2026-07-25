import { useEffect, useRef, useState } from 'react'
import { cn } from '../../../lib/format'
import { useFyersConnect } from '../../../lib/useFyersConnect'
import { useNuvamaConnect } from '../../../lib/useNuvamaConnect'
import { useKiteConnect } from '../../../lib/useKiteConnect'
import { useMarketSource, labelOf } from '../../../lib/useMarketSource'
import { useBrokerCredentials } from '../../../lib/useBrokerCredentials'
import { BrokerKeysForm } from './BrokerKeysForm'

/**
 * Broker data-source switcher + setup wizard. Per broker the flow is
 * Create App → Enter Keys → Connect; exactly one broker serves live data at a
 * time (selecting one deactivates the other, its token kept for instant
 * switch-back; Revoke fully disconnects). Fyers connects via OAuth popup;
 * Nuvama via login-URL + request_id paste. App credentials are saved from here
 * (no .env editing).
 */
export function BrokerConnectPanel() {
  const fyers = useFyersConnect()
  const nuvama = useNuvamaConnect()
  const kite = useKiteConnect()
  const market = useMarketSource()
  const creds = useBrokerCredentials()

  // Keep the active-source banner in sync when a connection flips.
  const fyersConn = fyers.connected
  const nuvamaConn = nuvama.connected
  const kiteConn = kite.connected
  useEffect(() => {
    void market.refresh()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fyersConn, nuvamaConn, kiteConn])

  const active = market.source?.active ?? 'mock'

  return (
    <div className="stk-card">
      <h3 className="stk-section-title">Market Data Source</h3>

      <div className="stk-source-banner">
        <span className="stk-status-dot stk-status-dot--on" />
        <span className="stk-source-banner__label">Live data served by</span>
        <span className="stk-source-banner__vendor">{labelOf(active)}</span>
        {active === 'mock' && (
          <span className="stk-source-banner__label">
            · connect a broker below for real market data
          </span>
        )}
      </div>

      <div className="stk-list">
        <FyersBlock fyers={fyers} market={market} creds={creds} isActive={active === 'fyers'} />
        <NuvamaBlock nuvama={nuvama} market={market} creds={creds} isActive={active === 'nuvama'} />
        <KiteBlock kite={kite} market={market} creds={creds} isActive={active === 'kite'} />
      </div>
    </div>
  )
}

// ───────────────────────────────────────────────────────────────
// Shared row shell + action buttons.
// ───────────────────────────────────────────────────────────────
function BrokerBlock({
  logo,
  name,
  configured,
  connected,
  isActive,
  statusText,
  busy,
  onSetup,
  onUseAsSource,
  onDeactivate,
  onRevoke,
  connectButton,
  children,
}: {
  logo: string
  name: string
  configured: boolean
  connected: boolean
  isActive: boolean
  statusText: string
  busy: boolean
  onSetup: () => void
  onUseAsSource: () => void
  onDeactivate: () => void
  onRevoke: () => void
  connectButton: React.ReactNode
  children?: React.ReactNode
}) {
  return (
    <div className="stk-broker-block">
      <div className="stk-broker-row">
        <span className="stk-broker-row__logo">{logo}</span>
        <div className="stk-broker-row__meta">
          <div className="stk-broker-row__name">{name}</div>
          <div className="stk-broker-row__status">
            <span
              className={cn('stk-status-dot', isActive ? 'stk-status-dot--on' : 'stk-status-dot--off')}
              style={!isActive && connected ? { background: 'var(--stk-call)' } : undefined}
            />
            {statusText}
          </div>
        </div>

        <div className="stk-broker-row__right">
          {!configured ? (
            <button type="button" className="stk-btn stk-btn--primary" onClick={onSetup}>
              Set up keys
            </button>
          ) : !connected ? (
            <>
              {connectButton}
              <button type="button" className="stk-btn" onClick={onSetup} title="Edit keys">
                Keys ✓
              </button>
            </>
          ) : isActive ? (
            <>
              <span className="stk-active-badge">● Active</span>
              <button type="button" className="stk-btn" disabled={busy} onClick={onDeactivate}>
                Deactivate
              </button>
              <button type="button" className="stk-btn stk-btn--danger" disabled={busy} onClick={onRevoke}>
                Revoke
              </button>
            </>
          ) : (
            <>
              <button type="button" className="stk-btn stk-btn--primary" disabled={busy} onClick={onUseAsSource}>
                {busy ? 'Switching…' : 'Use as source'}
              </button>
              <button type="button" className="stk-btn stk-btn--danger" disabled={busy} onClick={onRevoke}>
                Revoke
              </button>
            </>
          )}
        </div>
      </div>
      {children}
    </div>
  )
}

// ───────────────────────────────────────────────────────────────
// Fyers — OAuth popup connect + keys form.
// ───────────────────────────────────────────────────────────────
function FyersBlock({
  fyers,
  market,
  creds,
  isActive,
}: {
  fyers: ReturnType<typeof useFyersConnect>
  market: ReturnType<typeof useMarketSource>
  creds: ReturnType<typeof useBrokerCredentials>
  isActive: boolean
}) {
  const [showKeys, setShowKeys] = useState(false)
  const configured = creds.fyersConfigured

  return (
    <BrokerBlock
      logo="⚡"
      name="Fyers"
      configured={configured}
      connected={fyers.connected}
      isActive={isActive}
      statusText={
        !configured
          ? 'Not configured'
          : fyers.loadingStatus
            ? 'Checking…'
            : fyers.connected
              ? isActive
                ? 'Connected · active data source'
                : 'Connected · standby'
              : fyers.hasToken
                ? 'Token expired'
                : 'Configured · not connected'
      }
      busy={market.busy === 'fyers'}
      onSetup={() => setShowKeys((v) => !v)}
      onUseAsSource={() => void market.switchTo('fyers')}
      onDeactivate={() => void market.deactivate('fyers')}
      onRevoke={async () => {
        await fyers.disconnect()
        await market.refresh()
      }}
      connectButton={
        <button
          type="button"
          className="stk-btn stk-btn--primary"
          disabled={fyers.phase === 'connecting'}
          onClick={() => void fyers.connect()}
        >
          {fyers.phase === 'connecting' ? 'Waiting…' : 'Connect'}
        </button>
      }
    >
      {showKeys && (
        <BrokerKeysForm
          redirectUri={creds.fyers?.redirect_uri}
          docHref="https://myapi.fyers.in/dashboard"
          docLabel="Open Fyers API dashboard ↗"
          fields={[
            { name: 'app_id', label: 'App ID', placeholder: 'ABCDE123XY-100' },
            { name: 'secret_id', label: 'Secret ID', secret: true },
          ]}
          onSave={async (v) => {
            const ok = await creds.saveFyers(v)
            if (ok) setShowKeys(false)
            return ok
          }}
          onCancel={() => setShowKeys(false)}
        />
      )}
    </BrokerBlock>
  )
}

// ───────────────────────────────────────────────────────────────
// Zerodha Kite — OAuth popup connect + keys form.
// ───────────────────────────────────────────────────────────────
function KiteBlock({
  kite,
  market,
  creds,
  isActive,
}: {
  kite: ReturnType<typeof useKiteConnect>
  market: ReturnType<typeof useMarketSource>
  creds: ReturnType<typeof useBrokerCredentials>
  isActive: boolean
}) {
  const [showKeys, setShowKeys] = useState(false)
  const configured = creds.kiteConfigured

  return (
    <BrokerBlock
      logo="🟠"
      name="Zerodha (Kite)"
      configured={configured}
      connected={kite.connected}
      isActive={isActive}
      statusText={
        !configured
          ? 'Not configured'
          : kite.loadingStatus
            ? 'Checking…'
            : kite.connected
              ? isActive
                ? 'Connected · active data source'
                : 'Connected · standby'
              : kite.hasToken
                ? 'Session expired · reconnect (daily ~06:00 IST)'
                : 'Configured · not connected'
      }
      busy={market.busy === 'kite'}
      onSetup={() => setShowKeys((v) => !v)}
      onUseAsSource={() => void market.switchTo('kite')}
      onDeactivate={() => void market.deactivate('kite')}
      onRevoke={async () => {
        await kite.disconnect()
        await market.refresh()
      }}
      connectButton={
        <button
          type="button"
          className="stk-btn stk-btn--primary"
          disabled={kite.phase === 'connecting'}
          onClick={() => void kite.connect()}
        >
          {kite.phase === 'connecting' ? 'Waiting…' : 'Connect'}
        </button>
      }
    >
      {showKeys && (
        <BrokerKeysForm
          redirectUri={creds.kite?.redirect_uri}
          docHref="https://developers.kite.trade/apps"
          docLabel="Open Kite Connect apps ↗"
          fields={[
            { name: 'api_key', label: 'API Key' },
            { name: 'api_secret', label: 'API Secret', secret: true },
            { name: 'client_id', label: 'Zerodha Client ID', placeholder: 'AB1234' },
          ]}
          onSave={async (v) => {
            const ok = await creds.saveKite(v)
            if (ok) setShowKeys(false)
            return ok
          }}
          onCancel={() => setShowKeys(false)}
        />
      )}
    </BrokerBlock>
  )
}

// ───────────────────────────────────────────────────────────────
// Nuvama — keys form + login-URL + request_id paste.
// ───────────────────────────────────────────────────────────────
function NuvamaBlock({
  nuvama,
  market,
  creds,
  isActive,
}: {
  nuvama: ReturnType<typeof useNuvamaConnect>
  market: ReturnType<typeof useMarketSource>
  creds: ReturnType<typeof useBrokerCredentials>
  isActive: boolean
}) {
  const [showKeys, setShowKeys] = useState(false)
  const [showLogin, setShowLogin] = useState(false)
  const [requestId, setRequestId] = useState('')
  const inputRef = useRef<HTMLInputElement | null>(null)
  const configured = creds.nuvamaConfigured

  useEffect(() => {
    if (nuvama.connected) setShowLogin(false)
  }, [nuvama.connected])

  const submit = async () => {
    const ok = await nuvama.submitRequestId(requestId)
    if (ok) {
      setRequestId('')
      await market.refresh()
    }
  }

  return (
    <BrokerBlock
      logo="🟢"
      name="Nuvama"
      configured={configured}
      connected={nuvama.connected}
      isActive={isActive}
      statusText={
        !configured
          ? 'Not configured'
          : nuvama.loadingStatus
            ? 'Checking…'
            : nuvama.connected
              ? isActive
                ? 'Connected · active data source'
                : 'Connected · standby'
              : nuvama.hasToken
                ? 'Session expired'
                : 'Configured · not connected'
      }
      busy={market.busy === 'nuvama'}
      onSetup={() => setShowKeys((v) => !v)}
      onUseAsSource={() => void market.switchTo('nuvama')}
      onDeactivate={() => void market.deactivate('nuvama')}
      onRevoke={async () => {
        await nuvama.disconnect()
        await market.refresh()
      }}
      connectButton={
        <button
          type="button"
          className="stk-btn stk-btn--primary"
          onClick={() => {
            setShowLogin((v) => !v)
            window.setTimeout(() => inputRef.current?.focus(), 50)
          }}
        >
          {showLogin ? 'Cancel' : 'Connect'}
        </button>
      }
    >
      {showKeys && (
        <BrokerKeysForm
          redirectUri={creds.nuvama?.redirect_uri}
          docHref="https://www.nuvamawealth.com/api-connect/"
          docLabel="Open Nuvama API Connect ↗"
          fields={[
            { name: 'api_key', label: 'API Key' },
            { name: 'api_secret', label: 'API Secret', secret: true },
            { name: 'client_id', label: 'Client ID', placeholder: '70194097' },
          ]}
          onSave={async (v) => {
            const ok = await creds.saveNuvama(v)
            if (ok) setShowKeys(false)
            return ok
          }}
          onCancel={() => setShowKeys(false)}
        />
      )}

      {showLogin && !nuvama.connected && configured && (
        <div className="stk-connect-form">
          <div className="stk-connect-form__hint">
            1. Open the Nuvama login page and sign in. 2. You'll be redirected to your Redirect URL
            with a <code>request_id</code> in the address bar. 3. Paste it here.
          </div>
          <div className="stk-connect-form__row">
            <button type="button" className="stk-btn" onClick={() => void nuvama.openLogin()}>
              Open Login ↗
            </button>
            <input
              ref={inputRef}
              className="stk-input"
              placeholder="Paste request_id"
              value={requestId}
              onChange={(e) => setRequestId(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void submit()
              }}
            />
            <button
              type="button"
              className="stk-btn stk-btn--primary"
              disabled={nuvama.submitting || !requestId.trim()}
              onClick={() => void submit()}
            >
              {nuvama.submitting ? 'Connecting…' : 'Submit'}
            </button>
          </div>
        </div>
      )}
    </BrokerBlock>
  )
}
