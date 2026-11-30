import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { CONSENT_VERSION } from '../lib/consent'
const EFFECTIVE = 'November 2026'

interface Doc {
  key: 'privacy' | 'terms'
  icon: string
  title: string
  subtitle: string
  agree: string
  body: ReactNode
}

const PRIVACY: Doc = {
  key: 'privacy',
  icon: 'bi-shield-lock',
  title: 'Data Privacy Notice',
  subtitle: 'Republic Act No. 10173 — Data Privacy Act of 2012',
  agree:
    'I have read and understood the Data Privacy Notice, and I give my consent to Barangay Talampas to collect and process my personal information for the purposes stated above.',
  body: (
    <>
      <p className="doc-meta">Effective {EFFECTIVE} · Version {CONSENT_VERSION}</p>
      <p>
        Barangay Talampas, Bustos, Bulacan, through the OneSitio portal, respects your right to privacy. This notice explains
        what personal information we collect when you register, why we collect it, how we protect it, and what rights you have
        under the Data Privacy Act of 2012 (Republic Act No. 10173), its Implementing Rules and Regulations, and issuances of the
        National Privacy Commission (NPC).
      </p>

      <h3>1. Who is responsible for your data</h3>
      <p>
        The Sangguniang Barangay ng Talampas is the personal information controller for data collected through OneSitio.
        Questions and requests about your data may be brought to the Barangay&apos;s Data Protection Officer at the Barangay Hall,
        Barangay Talampas, Bustos, Bulacan 3007, Monday to Friday, 8:00 AM – 5:00 PM.
      </p>

      <h3>2. What we collect</h3>
      <ul>
        <li><b>Identity details:</b> full name, suffix, birth date, age, and civil status.</li>
        <li><b>Contact details:</b> mobile number and email address.</li>
        <li><b>Address:</b> purok/sitio and house number or street.</li>
        <li><b>Valid ID:</b> ID type, ID number, a photo of your ID, and the text read from it by our OCR scanner.</li>
        <li><b>Selfie:</b> a photo of your face, used to match you with your ID.</li>
        <li><b>Household:</b> if you are a head of household, the names and details of members you add.</li>
        <li><b>Transactions:</b> your document requests, their status, payments, and pickup records.</li>
        <li><b>Account data:</b> login records and, if you sign up with Google or Facebook, the name and email those services share.</li>
      </ul>

      <h3>3. Why we collect it</h3>
      <ul>
        <li>To confirm that you are a real resident of Barangay Talampas before you can request documents.</li>
        <li>To prepare, process, and release barangay clearances, certificates, and other documents you request.</li>
        <li>To accept and record payments for document fees.</li>
        <li>To send you updates about your account and requests.</li>
        <li>To keep accurate barangay records as required by law and for audit purposes.</li>
      </ul>
      <p>We do not sell your personal information, and we do not use it for advertising.</p>

      <h3>4. The public transparency ledger</h3>
      <p>
        OneSitio publishes a public, tamper-evident ledger of barangay funds. When you pay a document fee, the ledger shows only the
        request reference code, the amount, and the payment method. It never shows your name, address, ID, selfie, or contact details.
      </p>

      <h3>5. Who can see your data</h3>
      <ul>
        <li>Authorized barangay staff (such as the Barangay Secretary, Treasurer, and Punong Barangay) who need it to verify you or process your request.</li>
        <li>Payment providers (such as GCash, Maya, or card processors), only for the details needed to complete a payment.</li>
        <li>Our hosting and database provider, which stores the data on our behalf under security safeguards.</li>
        <li>Government agencies or courts, only when required by law.</li>
      </ul>

      <h3>6. How we protect it</h3>
      <p>
        Your ID photo and selfie are stored in a private storage area that only you and authorized staff can open. Access to records is
        controlled by role-based security rules, connections are encrypted, and staff actions on requests are logged. No system is
        completely secure, so we will notify you and the NPC of any personal data breach as required by law.
      </p>
      <p>
        If you upload a profile photo, it is stored with a link that is not listed publicly but can be opened by anyone who has the link.
      </p>

      <h3>7. How long we keep it</h3>
      <p>
        We keep your information only for as long as your account is active and as needed for the purposes above, or for longer when
        government records-retention rules require it. After that, it is securely deleted or anonymized.
      </p>

      <h3>8. Your rights as a data subject</h3>
      <ul>
        <li><b>Right to be informed</b> about how your data is collected and used.</li>
        <li><b>Right to access</b> the personal data we hold about you.</li>
        <li><b>Right to rectification</b> of inaccurate or outdated data.</li>
        <li><b>Right to erasure or blocking</b> of data that is no longer needed or was unlawfully obtained.</li>
        <li><b>Right to object</b> to processing, including withdrawing your consent.</li>
        <li><b>Right to data portability</b> — to get a copy of your data in a commonly used format.</li>
        <li><b>Right to damages</b> for harm caused by inaccurate, false, or unlawfully used data.</li>
        <li><b>Right to file a complaint</b> with the National Privacy Commission.</li>
      </ul>
      <p>
        Withdrawing your consent may mean we can no longer process document requests for you online, but it will not affect processing
        that already happened before you withdrew.
      </p>

      <h3>9. Minors</h3>
      <p>
        Residents aged 15 to 17 may register. By registering, they confirm that a parent or guardian is aware of this registration.
      </p>

      <h3>10. Changes to this notice</h3>
      <p>
        We may update this notice. If the changes are significant, we will ask for your consent again the next time you use OneSitio.
      </p>
    </>
  ),
}

const TERMS: Doc = {
  key: 'terms',
  icon: 'bi-file-earmark-text',
  title: 'Terms and Conditions',
  subtitle: 'Rules for using the OneSitio portal',
  agree: 'I have read, understood, and agree to be bound by the OneSitio Terms and Conditions.',
  body: (
    <>
      <p className="doc-meta">Effective {EFFECTIVE} · Version {CONSENT_VERSION}</p>
      <p>
        These Terms and Conditions govern your use of OneSitio, the online services portal of Barangay Talampas, Bustos, Bulacan. By
        creating an account, you agree to these terms. If you do not agree, please do not register.
      </p>

      <h3>1. Who can register</h3>
      <ul>
        <li>OneSitio accounts are for residents of Barangay Talampas who are at least 15 years old.</li>
        <li>Each person may have only one account. Do not register on behalf of another person; heads of household should add members through the Household page instead.</li>
      </ul>

      <h3>2. Truthful information</h3>
      <p>
        You must give complete, accurate, and current information, and upload a genuine, valid ID and a real photo of yourself. Giving
        false information or using another person&apos;s identity or documents may lead to suspension of your account and may be punishable
        under the Revised Penal Code and other applicable laws.
      </p>

      <h3>3. Account verification</h3>
      <p>
        New accounts are reviewed by the Barangay Secretary. Automatic reading of your ID (OCR) only helps fill in the form; the final decision
        is made by barangay staff. You can only request documents after your account is verified. The barangay may ask for additional proof
        of residency.
      </p>

      <h3>4. Keeping your account secure</h3>
      <p>
        You are responsible for keeping your password private and for all activity under your account. Tell the Barangay Hall right away if
        you think someone else has used your account.
      </p>

      <h3>5. Document requests</h3>
      <ul>
        <li>Requests are processed during Barangay Hall office hours. Processing times shown on the site are estimates.</li>
        <li>The barangay may approve, ask for more information on, or decline a request in line with its policies and the law.</li>
        <li>Documents are released at the Barangay Hall. Bring your reference code and a valid ID when claiming.</li>
        <li>A document issued through OneSitio is valid only for the purpose stated on it.</li>
      </ul>

      <h3>6. Fees and payments</h3>
      <ul>
        <li>Fees are shown before you pay and follow the barangay&apos;s approved schedule of fees. Some documents are free.</li>
        <li>You may pay online through the available payment options or in cash at the Barangay Hall.</li>
        <li>Questions about payments or refunds are handled at the Barangay Hall.</li>
      </ul>

      <h3>7. Acceptable use</h3>
      <p>You agree not to:</p>
      <ul>
        <li>Try to access other residents&apos; accounts or data, or areas of the system you are not allowed to use.</li>
        <li>Upload files that are fake, edited to mislead, offensive, or harmful (such as viruses).</li>
        <li>Disrupt, overload, or try to break the security of the portal.</li>
        <li>Use the portal for any unlawful purpose.</li>
      </ul>

      <h3>8. Transparency ledger</h3>
      <p>
        The public ledger is provided for transparency. It is a record of fund entries, not an official audit report. Official financial
        reports remain those approved and published by the barangay and the Commission on Audit.
      </p>

      <h3>9. Suspension and termination</h3>
      <p>
        The barangay may suspend or close accounts that break these terms. You may ask the Barangay Hall to close your account at any time,
        subject to records the barangay must keep by law.
      </p>

      <h3>10. Availability and liability</h3>
      <p>
        We work to keep OneSitio available and accurate, but the portal may be unavailable at times for maintenance or because of issues beyond
        our control. Barangay Hall walk-in services remain available.
      </p>

      <h3>11. Project notice</h3>
      <p>
        OneSitio is a student project inspired by the proposed CADENA Act (Senate Bill No. 1506). Unless the barangay has formally adopted it,
        it is not an official government service.
      </p>

      <h3>12. Changes to these terms</h3>
      <p>
        We may update these terms. Significant changes will be shown to you, and continuing to use OneSitio after that means you accept them.
      </p>

      <h3>13. Governing law</h3>
      <p>These terms are governed by the laws of the Republic of the Philippines.</p>
    </>
  ),
}

const DOCS = [PRIVACY, TERMS]

/**
 * Blocking consent screen. In "required" mode the user must scroll to the end of each document
 * and tick its checkbox before continuing. In "review" mode everything is unlocked and it can be closed.
 */
export default function ConsentGate({
  onAccept,
  onClose,
  review = false,
}: {
  onAccept?: () => void
  onClose?: () => void
  review?: boolean
}) {
  const navigate = useNavigate()
  const [index, setIndex] = useState(0)
  const [readTo, setReadTo] = useState<number[]>(review ? [100, 100] : [0, 0])
  const [checked, setChecked] = useState<boolean[]>(review ? [true, true] : [false, false])
  const boxRef = useRef<HTMLDivElement>(null)

  const doc = DOCS[index]
  const finished = readTo[index] >= 100
  const isLast = index === DOCS.length - 1

  const measure = useCallback(() => {
    const el = boxRef.current
    if (!el) return
    const max = el.scrollHeight - el.clientHeight
    const pct = max <= 4 ? 100 : Math.min(100, Math.round(((el.scrollTop + 6) / max) * 100))
    setReadTo((r) => (pct > r[index] ? r.map((v, i) => (i === index ? pct : v)) : r))
  }, [index])

  // new document: start at the top, then measure (short documents count as read)
  useEffect(() => {
    const el = boxRef.current
    if (el) el.scrollTop = 0
    const raf = requestAnimationFrame(measure)
    return () => cancelAnimationFrame(raf)
  }, [index, measure])

  // lock page scroll while the gate is open
  useEffect(() => {
    const html = document.documentElement
    const prev = html.style.overflow
    html.style.overflow = 'hidden'
    return () => {
      html.style.overflow = prev
    }
  }, [])

  const toggle = (v: boolean) => setChecked((c) => c.map((x, i) => (i === index ? v : x)))

  const primary = () => {
    if (!checked[index]) return
    if (!isLast) setIndex(index + 1)
    else if (review) onClose?.()
    else onAccept?.()
  }

  return (
    <div className="consent-backdrop" data-lenis-prevent>
      <div className="consent" role="dialog" aria-modal="true" aria-labelledby="consent-title">
        <div className="consent-head">
          <div className="consent-steps">
            {DOCS.map((d, i) => (
              <button
                type="button"
                key={d.key}
                className={`consent-step ${i === index ? 'current' : ''} ${checked[i] ? 'done' : ''}`}
                onClick={() => (review || i < index || checked[i - 1] ? setIndex(i) : undefined)}
                disabled={!review && i > index && !checked[i - 1]}
              >
                <span className="num">{checked[i] ? <i className="bi bi-check-lg"></i> : i + 1}</span>
                {d.title}
              </button>
            ))}
          </div>
          {review && (
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
              <i className="bi bi-x-lg"></i>
            </button>
          )}
        </div>

        <div className="consent-title">
          <i className={`bi ${doc.icon}`}></i>
          <div>
            <h2 id="consent-title">{doc.title}</h2>
            <p>{doc.subtitle}</p>
          </div>
        </div>

        <div className="consent-progress" aria-hidden="true">
          <span style={{ width: `${readTo[index]}%` }}></span>
        </div>

        <div className="consent-body" ref={boxRef} onScroll={measure} tabIndex={0}>
          {doc.body}
          <div className="consent-end">
            <i className="bi bi-check2-circle"></i> End of {doc.title}
          </div>
        </div>

        <div className="consent-foot">
          {!finished && (
            <div className="consent-hint">
              <i className="bi bi-arrow-down-circle"></i> Scroll to the end to continue ({readTo[index]}% read)
            </div>
          )}
          <label className={`consent-check ${finished ? '' : 'locked'}`}>
            <input type="checkbox" checked={checked[index]} disabled={!finished} onChange={(e) => toggle(e.target.checked)} />
            <span>{doc.agree}</span>
          </label>

          <div className="consent-actions">
            {review ? (
              <span />
            ) : index === 0 ? (
              <button type="button" className="btn btn-ghost" onClick={() => navigate('/')}>
                Decline
              </button>
            ) : (
              <button type="button" className="btn btn-line" onClick={() => setIndex(index - 1)}>
                <i className="bi bi-arrow-left"></i> Back
              </button>
            )}
            <button type="button" className="btn btn-ink" onClick={primary} disabled={!checked[index]}>
              {!isLast ? (
                <>Next <i className="bi bi-arrow-right"></i></>
              ) : review ? (
                'Close'
              ) : (
                <>I agree, continue <i className="bi bi-arrow-right"></i></>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
