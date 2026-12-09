import type { FileCategory, ProjectStatus, ProjectVerification, ReportReason, ReportStatus, Verdict } from './types'

/**
 * What a barangay must file before DPWH can verify a project.
 * Keep `kind` codes and the `requiredFrom` rules in sync with
 * public.project_missing_requirements() in supabase/dpwh_verification.sql.
 */
export type Phase = 'planning' | 'procurement' | 'award' | 'implementation' | 'completion' | 'other'

export interface Requirement {
  kind: string
  category: FileCategory
  phase: Phase
  label: string
  /** what has to be inside the PDF / visible in the photo */
  mustShow: string[]
  /** project status from which this item becomes required; null = optional */
  requiredFrom: ProjectStatus | null
  /** fixed percentage weight toward 0-100% project progress (0 for optional items) */
  weight: number
}

export const MILESTONE_PHASES: { phase: Exclude<Phase, 'other'>; shortLabel: string; weight: number }[] = [
  { phase: 'planning', shortLabel: 'Planning & budget', weight: 20 },
  { phase: 'procurement', shortLabel: 'Procurement', weight: 15 },
  { phase: 'award', shortLabel: 'Award & contract', weight: 20 },
  { phase: 'implementation', shortLabel: 'Implementation', weight: 25 },
  { phase: 'completion', shortLabel: 'Completion', weight: 20 },
]

export const phaseLabel: Record<Phase, string> = {
  planning: '1 · Planning & budget',
  procurement: '2 · Procurement',
  award: '3 · Award & contract',
  implementation: '4 · Implementation',
  completion: '5 · Completion',
  other: 'Other / optional',
}

export const DOCUMENTS: Requirement[] = [
  {
    kind: 'program_of_work', category: 'document', phase: 'planning', requiredFrom: 'proposed', weight: 4,
    label: 'Program of Work (POW) & Detailed Cost Estimate',
    mustShow: [
      'Project name, exact location (purok/street), and scope of work',
      'Approved Budget for the Contract (ABC) and source of fund',
      'Breakdown: materials, labor, equipment, indirect costs (OCM, profit, VAT)',
      'Target duration in calendar days',
      'Prepared by (engineer), reviewed by, approved by Punong Barangay — with signatures',
    ],
  },
  {
    kind: 'bill_of_materials', category: 'document', phase: 'planning', requiredFrom: 'proposed', weight: 4,
    label: 'Bill of Materials / Bill of Quantities',
    mustShow: [
      'Item no., description and specification (e.g. "Portland cement, Type 1, 40 kg")',
      'Quantity and unit (bags, cu.m., pcs, l.m.)',
      'Unit cost and total cost per item',
      'Grand total that matches the POW / ABC',
      'Signed by the preparer and the Punong Barangay',
    ],
  },
  {
    kind: 'plans_specs', category: 'document', phase: 'planning', requiredFrom: 'proposed', weight: 4,
    label: 'Plans, drawings & technical specifications',
    mustShow: [
      'Site/vicinity map showing where the project is',
      'Layout and dimensions (length, width, thickness)',
      'Signed and sealed by a licensed civil engineer / architect',
    ],
  },
  {
    kind: 'appropriation', category: 'document', phase: 'planning', requiredFrom: 'proposed', weight: 4,
    label: 'Barangay Resolution / Appropriation Ordinance',
    mustShow: [
      'Sangguniang Barangay resolution or ordinance approving the project and amount',
      'Proof the project is in the Annual Investment Program (AIP) and PPMP / APP',
      'Resolution number and date, with SB members’ signatures',
    ],
  },
  {
    kind: 'procurement_posting', category: 'document', phase: 'procurement', requiredFrom: 'ongoing', weight: 5,
    label: 'Invitation to Bid / Request for Quotation + PhilGEPS posting',
    mustShow: [
      'Copy of the ITB or RFQ',
      'PhilGEPS reference number and posting dates',
      'Certificate of posting at the barangay hall / conspicuous places',
    ],
  },
  {
    kind: 'abstract_of_bids', category: 'document', phase: 'procurement', requiredFrom: 'ongoing', weight: 5,
    label: 'Abstract of Bids / Quotations',
    mustShow: [
      'All bidders or suppliers who submitted, with their offered prices',
      'Who was the lowest calculated / responsive bid',
      'Signed by the BAC members',
    ],
  },
  {
    kind: 'bac_resolution', category: 'document', phase: 'procurement', requiredFrom: 'ongoing', weight: 5,
    label: 'BAC Resolution recommending award',
    mustShow: ['Mode of procurement used', 'Winning contractor and contract amount', 'BAC chair and members’ signatures'],
  },
  {
    kind: 'notice_of_award', category: 'document', phase: 'award', requiredFrom: 'ongoing', weight: 5,
    label: 'Notice of Award',
    mustShow: ['Contractor name and amount', 'Date of award', 'Contractor’s signed conformity'],
  },
  {
    kind: 'contract', category: 'document', phase: 'award', requiredFrom: 'ongoing', weight: 5,
    label: 'Contract Agreement / Purchase Order',
    mustShow: ['Contract amount (must not exceed the ABC)', 'Scope, duration and payment terms', 'Signed by Punong Barangay and contractor'],
  },
  {
    kind: 'notice_to_proceed', category: 'document', phase: 'award', requiredFrom: 'ongoing', weight: 5,
    label: 'Notice to Proceed',
    mustShow: ['Official start date', 'Contract duration and target completion date', 'Contractor’s acknowledgment'],
  },
  {
    kind: 'contractor_credentials', category: 'document', phase: 'award', requiredFrom: 'ongoing', weight: 5,
    label: 'Contractor credentials',
    mustShow: [
      'PCAB contractor’s license (category and validity)',
      'DTI or SEC registration, Mayor’s/Business permit',
      'PhilGEPS registration and TIN / BIR registration',
    ],
  },
  {
    kind: 'accomplishment_report', category: 'document', phase: 'implementation', requiredFrom: 'ongoing', weight: 7,
    label: 'Statement of Work Accomplished / Progress report',
    mustShow: ['Percent accomplishment per item of work', 'Billing number and amount', 'Signed by the project engineer / inspector'],
  },
  {
    kind: 'certificate_completion', category: 'document', phase: 'completion', requiredFrom: 'completed', weight: 10,
    label: 'Certificate of Completion & Inspection and Acceptance Report',
    mustShow: ['Actual completion date', 'Findings of the inspection team', 'Acceptance signed by the Punong Barangay and inspectors'],
  },
  {
    kind: 'disbursement_vouchers', category: 'document', phase: 'other', requiredFrom: null, weight: 0,
    label: 'Disbursement vouchers / Obligation Requests',
    mustShow: ['Check or ADA number', 'Amount paid per billing', 'Matches ledger disbursements'],
  },
  {
    kind: 'other_document', category: 'document', phase: 'other', requiredFrom: null, weight: 0,
    label: 'Other supporting documents',
    mustShow: ['Test results, variation orders, extension requests, etc.'],
  },
]

export const PHOTOS: Requirement[] = [
  {
    kind: 'photo_before', category: 'photo', phase: 'planning', requiredFrom: 'proposed', weight: 4,
    label: 'Before — actual site condition',
    mustShow: [
      'Wide shot of the exact site before any work',
      'A fixed landmark (house, post, sign) so the same angle can be repeated later',
      'Geotag (GPS) and date/time',
    ],
  },
  {
    kind: 'photo_billboard', category: 'photo', phase: 'implementation', requiredFrom: 'ongoing', weight: 6,
    label: 'Project billboard / signboard on site',
    mustShow: [
      'Project name, location, contractor, contract cost',
      'Date started, target completion date, source of fund, implementing office',
      'No names or faces of politicians',
    ],
  },
  {
    kind: 'photo_materials', category: 'photo', phase: 'implementation', requiredFrom: 'ongoing', weight: 6,
    label: 'Materials delivered on site',
    mustShow: ['Delivered materials with labels/brands visible', 'Quantities that can be matched to the Bill of Materials', 'Geotag and date'],
  },
  {
    kind: 'photo_during', category: 'photo', phase: 'implementation', requiredFrom: 'ongoing', weight: 6,
    label: 'During — work in progress',
    mustShow: ['Same angle as the “before” photo', 'Workers / equipment doing the work', 'One set per progress billing, geotagged'],
  },
  {
    kind: 'photo_after', category: 'photo', phase: 'completion', requiredFrom: 'completed', weight: 10,
    label: 'After — finished project',
    mustShow: ['Same angle as the “before” photo', 'Whole length / area of the work', 'Geotag and date'],
  },
  {
    kind: 'photo_inspection', category: 'photo', phase: 'other', requiredFrom: null, weight: 0,
    label: 'Inspection with DPWH / BAC / COA',
    mustShow: ['Inspection team on site', 'Measurements being taken (tape, ruler)'],
  },
  {
    kind: 'photo_gallery', category: 'photo', phase: 'other', requiredFrom: null, weight: 0,
    label: 'Additional proof / gallery photo',
    mustShow: ['Clear site or progress photo providing additional visual proof for residents and DPWH'],
  },
]

export const ALL_REQUIREMENTS = [...DOCUMENTS, ...PHOTOS]
export const requirementByKind = Object.fromEntries(ALL_REQUIREMENTS.map((r) => [r.kind, r])) as Record<string, Requirement>
export const kindLabel = (kind: string) => requirementByKind[kind]?.label ?? kind

const STATUS_ORDER: ProjectStatus[] = ['proposed', 'ongoing', 'completed']

export function isRequired(r: Requirement, status: ProjectStatus) {
  if (!r.requiredFrom) return false
  return STATUS_ORDER.indexOf(status) >= STATUS_ORDER.indexOf(r.requiredFrom)
}

/** mirrors project_missing_requirements(): photos only count when geotagged */
export function missingRequirements(status: ProjectStatus, files: { kind: string; category: FileCategory; latitude: number | null }[]) {
  return ALL_REQUIREMENTS.filter(
    (r) => isRequired(r, status) && !files.some((f) => f.kind === r.kind && (f.category === 'document' || f.latitude != null)),
  )
}

export interface MilestonePhaseProgress {
  phase: Exclude<Phase, 'other'>
  label: string
  shortLabel: string
  weight: number
  earned: number
  done: number
  total: number
  complete: boolean
}

export interface ProjectMilestoneSummary {
  progress: number
  derivedStatus: ProjectStatus
  phases: MilestonePhaseProgress[]
  completedItems: number
  totalItems: number
}

/**
 * Computes fixed milestone progress (0–100%) strictly from uploaded documents
 * and geotagged photos. Mirrors compute_project_progress() in SQL.
 *
 * Weights (total 100%):
 *  1. Planning & budget  — 20% (5 items × 4%)
 *  2. Procurement        — 15% (3 items × 5%)
 *  3. Award & contract   — 20% (4 items × 5%)
 *  4. Implementation     — 25% (7% + 6% + 6% + 6%)
 *  5. Completion         — 20% (2 items × 10%)
 */
export function computeProjectMilestones(
  files: { kind: string; category: FileCategory; latitude: number | null }[],
): ProjectMilestoneSummary {
  const isFulfilled = (r: Requirement) =>
    files.some((f) => f.kind === r.kind && (f.category === 'document' || f.latitude != null))

  const weighted = ALL_REQUIREMENTS.filter((r) => r.weight > 0)
  let progress = 0
  let completedItems = 0
  let hasOngoingProof = false

  const phases: MilestonePhaseProgress[] = MILESTONE_PHASES.map((mp) => {
    const items = weighted.filter((r) => r.phase === mp.phase)
    let earned = 0
    let done = 0
    for (const r of items) {
      if (isFulfilled(r)) {
        earned += r.weight
        done += 1
        completedItems += 1
        if (mp.phase !== 'planning') hasOngoingProof = true
      }
    }
    progress += earned
    return {
      phase: mp.phase,
      label: phaseLabel[mp.phase],
      shortLabel: mp.shortLabel,
      weight: mp.weight,
      earned,
      done,
      total: items.length,
      complete: items.length > 0 && done === items.length,
    }
  })

  const clamped = Math.max(0, Math.min(100, progress))
  const completionPhase = phases.find((p) => p.phase === 'completion')
  const derivedStatus: ProjectStatus =
    clamped >= 100 && completionPhase?.complete
      ? 'completed'
      : hasOngoingProof
        ? 'ongoing'
        : 'proposed'

  return {
    progress: clamped,
    derivedStatus,
    phases,
    completedItems,
    totalItems: weighted.length,
  }
}

/* ------------------------------------------------------------------ */

type Tone = 'gray' | 'blue' | 'amber' | 'green' | 'red' | 'violet'

export const projectVerificationMeta: Record<ProjectVerification, { label: string; tone: Tone; icon: string; public: string }> = {
  draft: { label: 'Not yet submitted', tone: 'gray', icon: 'bi-hourglass', public: 'Hindi pa na-verify ng DPWH' },
  submitted: { label: 'Awaiting DPWH', tone: 'blue', icon: 'bi-send', public: 'Sinusuri ng DPWH' },
  verified: { label: 'DPWH verified', tone: 'green', icon: 'bi-patch-check-fill', public: 'Na-verify ng DPWH' },
  needs_revision: { label: 'Needs revision', tone: 'amber', icon: 'bi-arrow-repeat', public: 'Kulang ang dokumento' },
  flagged: { label: 'Flagged by DPWH', tone: 'red', icon: 'bi-exclamation-octagon-fill', public: 'May problema ayon sa DPWH' },
}

export const verdictMeta: Record<Verdict, { label: string; tone: Tone; help: string }> = {
  verified: { label: 'Verify', tone: 'green', help: 'Documents are complete, amounts match, and the work exists as described.' },
  needs_revision: { label: 'Needs revision', tone: 'amber', help: 'Something is missing, unclear, or doesn’t match. The barangay must fix and re-submit.' },
  flagged: { label: 'Flag as suspicious', tone: 'red', help: 'Work does not exist, is overpriced, or documents look falsified. Shown publicly.' },
}

export const reportReasonLabel: Record<ReportReason, string> = {
  does_not_exist: 'Walang ganitong proyekto sa lugar (ghost project)',
  not_started: 'Hindi pa nasisimulan pero “ongoing” ang nakalagay',
  abandoned: 'Tinigil / iniwan ang proyekto',
  incomplete: 'Hindi tapos pero “completed” ang nakalagay',
  poor_quality: 'Mababa ang kalidad / sira agad',
  overpriced: 'Masyadong mahal para sa nagawa',
  wrong_details: 'Mali ang lokasyon, kontratista, o detalye',
  fake_photos: 'Hindi tugma / peke ang mga litrato',
  other: 'Iba pa',
}

export const reportStatusMeta: Record<ReportStatus, { label: string; tone: Tone }> = {
  open: { label: 'Open', tone: 'amber' },
  under_review: { label: 'Under review', tone: 'blue' },
  resolved: { label: 'Resolved', tone: 'green' },
  dismissed: { label: 'Dismissed', tone: 'gray' },
}

export const PROCUREMENT_MODES = [
  'Competitive (Public) Bidding',
  'Small Value Procurement',
  'Negotiated Procurement',
  'Direct Contracting',
  'Shopping',
  'By Administration',
]

export const FUND_SOURCES = [
  '20% Development Fund',
  'General Fund',
  'SK Fund',
  'LGSF / National grant',
  'Municipal / Provincial aid',
  'Calamity (LDRRM) Fund',
]

export function mapsLink(lat: number, lng: number) {
  return `https://www.google.com/maps?q=${lat},${lng}`
}

/** distance in metres between two coordinates (for "photo taken X m from the project site") */
export function distanceM(aLat: number, aLng: number, bLat: number, bLng: number) {
  const R = 6371000
  const toRad = (d: number) => (d * Math.PI) / 180
  const dLat = toRad(bLat - aLat)
  const dLng = toRad(bLng - aLng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

export function fmtBytes(n: number | null | undefined) {
  if (!n) return '—'
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}
