import { projectVerificationMeta } from '../lib/projectChecklist'
import type { ProjectVerification } from '../lib/types'

export function VerificationBadge({ status, publicText = false }: { status: ProjectVerification; publicText?: boolean }) {
  const m = projectVerificationMeta[status]
  return (
    <span className={`vbadge vbadge-${m.tone}`}>
      <i className={`bi ${m.icon}`}></i>
      {publicText ? m.public : m.label}
    </span>
  )
}

export function ReportCountChip({ open, total }: { open: number; total: number }) {
  if (!total) return null
  return (
    <span className={`rchip ${open ? 'rchip-open' : ''}`} title={`${open} open of ${total} citizen reports`}>
      <i className="bi bi-flag"></i> {open ? `${open} report${open > 1 ? 's' : ''}` : `${total} resolved`}
    </span>
  )
}
