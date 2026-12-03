import { useId, useState } from 'react'
import { PASSWORD_RULES } from '../lib/password'

function strength(p: string) {
  const passed = PASSWORD_RULES.filter((r) => r.test(p)).length
  const bonus = p.length >= 12 ? 1 : 0
  if (!p) return { level: 0, label: '' }
  if (passed <= 3) return { level: 1, label: 'Weak' }
  if (passed < PASSWORD_RULES.length) return { level: 2, label: 'Fair' }
  return bonus ? { level: 4, label: 'Strong' } : { level: 3, label: 'Good' }
}

interface Props {
  label: string
  value: string
  onChange: (v: string) => void
  placeholder?: string
  autoComplete?: string
  error?: string | null
  /** show the rules checklist + strength meter under the field */
  showRules?: boolean
  /** for "confirm password": shows match / no match */
  matchWith?: string
}

export default function PasswordField({ label, value, onChange, placeholder, autoComplete = 'new-password', error, showRules, matchWith }: Props) {
  const [show, setShow] = useState(false)
  const id = useId()
  const s = strength(value)

  return (
    <div>
      <label className="form-label" htmlFor={id}>{label}</label>
      <div className="pw-wrap">
        <input
          id={id}
          type={show ? 'text' : 'password'}
          className="form-control"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          autoComplete={autoComplete}
          spellCheck={false}
          autoCapitalize="off"
        />
        <button
          type="button"
          className="pw-eye"
          onClick={() => setShow((x) => !x)}
          aria-label={show ? 'Hide password' : 'Show password'}
          title={show ? 'Hide password' : 'Show password'}
        >
          <i className={`bi ${show ? 'bi-eye-slash' : 'bi-eye'}`}></i>
        </button>
      </div>

      {showRules && (
        <>
          <div className={`pw-meter pw-l${s.level}`} aria-hidden="true">
            <span></span><span></span><span></span><span></span>
          </div>
          {s.label && <div className="pw-meter-label">Strength: {s.label}</div>}
          <ul className="pw-rules">
            {PASSWORD_RULES.map((r) => {
              const ok = r.test(value)
              return (
                <li key={r.key} className={ok ? 'ok' : ''}>
                  <i className={`bi ${ok ? 'bi-check-circle-fill' : 'bi-circle'}`}></i> {r.label}
                </li>
              )
            })}
          </ul>
        </>
      )}

      {matchWith !== undefined && value && (
        value === matchWith
          ? <div className="pw-match ok"><i className="bi bi-check-circle-fill"></i> Passwords match</div>
          : <div className="pw-match"><i className="bi bi-x-circle"></i> Passwords don’t match yet</div>
      )}

      {error && <div className="field-error">{error}</div>}
    </div>
  )
}
