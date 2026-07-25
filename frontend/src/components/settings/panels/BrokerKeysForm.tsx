import { useState } from 'react'
import { Copy, Check } from 'lucide-react'
import { getErrorMessage } from '../../../api/client'
import { useToast } from '../../ui/Toast'

export interface KeyField {
  name: string
  label: string
  placeholder?: string
  secret?: boolean
}

/**
 * Generic broker "Enter Keys" form (the Create App → Enter Keys step of the
 * setup wizard). Shows the exact redirect URI to register (copyable) + a docs
 * link, then the app-credential inputs. Secret fields are write-only — the
 * backend never returns them, so they always render empty. Used for both Fyers
 * (App ID + Secret) and Nuvama (API Key + Secret + Client ID).
 */
export function BrokerKeysForm({
  fields,
  redirectUri,
  docHref,
  docLabel,
  onSave,
  onCancel,
  saveLabel = 'Save & continue',
}: {
  fields: KeyField[]
  redirectUri?: string
  docHref?: string
  docLabel?: string
  onSave: (values: Record<string, string>) => Promise<boolean>
  onCancel?: () => void
  saveLabel?: string
}) {
  const toast = useToast()
  const [values, setValues] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [copied, setCopied] = useState(false)

  const set = (name: string, v: string) => setValues((cur) => ({ ...cur, [name]: v }))
  const allFilled = fields.every((f) => (values[f.name] ?? '').trim().length > 0)

  const copyRedirect = async () => {
    if (!redirectUri) return
    try {
      await navigator.clipboard.writeText(redirectUri)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      toast.error('Could not copy — select and copy manually')
    }
  }

  const submit = async () => {
    if (!allFilled) return
    setSaving(true)
    try {
      const ok = await onSave(values)
      if (ok) setValues({})
    } catch (e) {
      toast.error(getErrorMessage(e, 'Could not save credentials'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="stk-connect-form">
      {redirectUri && (
        <div className="stk-connect-form__hint">
          In your broker app, register this <b>exact</b> Redirect URL:
          <div className="stk-connect-form__row" style={{ marginTop: 6 }}>
            <input className="stk-input" readOnly value={redirectUri} onFocus={(e) => e.target.select()} />
            <button type="button" className="stk-btn" onClick={() => void copyRedirect()}>
              {copied ? <Check size={14} /> : <Copy size={14} />}
            </button>
          </div>
          {docHref && (
            <a href={docHref} target="_blank" rel="noreferrer" style={{ color: 'var(--stk-accent)' }}>
              {docLabel ?? 'Open broker dashboard ↗'}
            </a>
          )}
        </div>
      )}

      {fields.map((f) => (
        <div className="stk-connect-form__row" key={f.name}>
          <input
            className="stk-input"
            type={f.secret ? 'password' : 'text'}
            placeholder={f.label + (f.placeholder ? ` (${f.placeholder})` : '')}
            autoComplete={f.secret ? 'new-password' : 'off'}
            value={values[f.name] ?? ''}
            onChange={(e) => set(f.name, e.target.value)}
          />
        </div>
      ))}

      <div className="stk-connect-form__row">
        <button
          type="button"
          className="stk-btn stk-btn--primary"
          disabled={saving || !allFilled}
          onClick={() => void submit()}
        >
          {saving ? 'Saving…' : saveLabel}
        </button>
        {onCancel && (
          <button type="button" className="stk-btn" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </div>
  )
}
