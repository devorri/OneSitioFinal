export type Role = 'resident' | 'secretary' | 'treasurer' | 'captain' | 'admin' | 'dpwh'
export type Verification = 'unverified' | 'pending' | 'verified' | 'rejected'
export type RequestStatus = 'pending' | 'under_review' | 'approved' | 'ready' | 'released' | 'rejected' | 'cancelled'
export type PaymentStatus = 'unpaid' | 'cash_pending' | 'paid' | 'waived'
export type PaymentMethod = 'gcash' | 'maya' | 'qrph' | 'card' | 'cash'
export type ProjectStatus = 'proposed' | 'ongoing' | 'completed'
export type LedgerType = 'allocation' | 'collection' | 'disbursement' | 'project_update' | 'adjustment'
export type Fund = 'general' | 'development' | 'digital_revenue'

export interface AiVerificationReport {
  risk_level: 'low' | 'medium' | 'high'
  verdict: 'likely_authentic' | 'needs_closer_check' | 'suspicious'
  ai_generated_likelihood: 'low' | 'medium' | 'high'
  ai_generated_notes?: string
  tampering_detected: boolean
  tampering_notes?: string
  id_valid_appearance: boolean
  detected_id_type?: string
  face_match: 'likely_match' | 'uncertain' | 'mismatch' | 'no_selfie'
  face_match_notes?: string
  profile_match: 'match' | 'partial' | 'mismatch'
  profile_match_notes?: string
  extracted?: {
    full_name?: string
    birth_date?: string
    id_number?: string
    address?: string
  }
  findings?: string[]
  recommendation?: string
  model?: string
  checked_at?: string
  checked_by?: string
}

export interface Profile {
  id: string
  resident_code: string | null
  email: string | null
  first_name: string
  middle_name: string | null
  last_name: string
  suffix: string | null
  birth_date: string | null
  gender?: string | null
  civil_status: string | null
  mobile: string | null
  purok: string | null
  street_address: string | null
  is_household_head: boolean
  role: Role
  verification_status: Verification
  id_type: string | null
  id_number: string | null
  id_image_path: string | null
  selfie_path: string | null
  ocr_text: string | null
  verification_note: string | null
  verified_at: string | null
  verified_by?: string | null
  ai_verification?: AiVerificationReport | null
  ai_checked_at?: string | null
  avatar_url: string | null
  created_at: string
  updated_at: string
}

export interface HouseholdMember {
  id: string
  head_id: string
  full_name: string
  relationship: string
  gender?: string | null
  birth_date: string | null
  created_at: string
}

export interface DocumentType {
  code: string
  name: string
  description: string | null
  fee: number
  processing_time: string | null
  requirements: string[]
  active: boolean
  sort_order: number
}

export interface DocumentRequest {
  id: string
  reference_code: string
  requester_id: string
  household_member_id: string | null
  beneficiary_name: string
  document_type: string
  purpose: string
  fee: number
  status: RequestStatus
  payment_status: PaymentStatus
  staff_note: string | null
  created_at: string
  updated_at: string
  released_at: string | null
  document_types?: { name: string } | null
  profiles?: Pick<Profile, 'first_name' | 'last_name' | 'resident_code' | 'email' | 'mobile' | 'purok' | 'street_address' | 'avatar_url'> | null
}

export interface RequestEvent {
  id: number
  request_id: string
  status: RequestStatus
  note: string | null
  actor_id: string | null
  created_at: string
}

export interface Payment {
  id: string
  request_id: string
  payer_id: string
  amount: number
  method: PaymentMethod
  reference_no: string
  created_at: string
}

export interface Project {
  id: string
  title: string
  location: string | null
  description: string | null
  budget: number
  contractor: string | null
  status: ProjectStatus
  progress: number
  image_url: string | null
  start_date: string | null
  end_date: string | null
  project_code: string | null
  category: string | null
  fund_source: string | null
  procurement_mode: string | null
  philgeps_ref: string | null
  contract_amount: number | null
  contractor_license: string | null
  contractor_address: string | null
  latitude: number | null
  longitude: number | null
  verification_status: ProjectVerification
  submitted_at: string | null
  verified_at: string | null
  verified_by: string | null
  verification_remarks: string | null
  created_at: string
  updated_at: string
}

export type ProjectVerification = 'draft' | 'submitted' | 'verified' | 'needs_revision' | 'flagged'
export type FileCategory = 'document' | 'photo'
export type GeoSource = 'exif' | 'device' | 'manual'

export interface ProjectFile {
  id: string
  project_id: string
  category: FileCategory
  kind: string
  title: string | null
  file_path: string
  file_url: string
  file_name: string | null
  mime_type: string | null
  size_bytes: number | null
  sha256: string
  caption: string | null
  taken_at: string | null
  latitude: number | null
  longitude: number | null
  geo_source: GeoSource | null
  uploaded_by: string | null
  created_at: string
}

export type Verdict = 'verified' | 'needs_revision' | 'flagged'

export interface ProjectVerificationRow {
  id: string
  project_id: string
  verifier_id: string
  verdict: Verdict
  remarks: string | null
  site_inspected: boolean
  inspection_date: string | null
  checklist: Record<string, boolean>
  created_at: string
}

export type ReportReason =
  | 'does_not_exist' | 'not_started' | 'abandoned' | 'incomplete' | 'poor_quality'
  | 'overpriced' | 'wrong_details' | 'fake_photos' | 'other'
export type ReportStatus = 'open' | 'under_review' | 'resolved' | 'dismissed'

export interface ProjectReport {
  id: string
  project_id: string
  reporter_id?: string
  reason: ReportReason
  details: string
  evidence_path: string | null
  latitude: number | null
  longitude: number | null
  status: ReportStatus
  response: string | null
  handled_by: string | null
  handled_at: string | null
  created_at: string
  projects?: Pick<Project, 'title' | 'location'> | null
}

export interface ReportCount {
  project_id: string
  open_count: number
  total_count: number
}

export interface LedgerBlock {
  block_number: number
  prev_hash: string
  hash: string
  payload: string
  entry_type: LedgerType
  fund: Fund
  title: string
  description: string | null
  amount: number
  reference: string | null
  project_id: string | null
  created_at: string
}

export interface FundSummary {
  fund: Fund
  allocated: number
  collected: number
  disbursed: number
  balance: number
  entries: number
}

export interface TrackResult {
  reference_code: string
  document_name: string
  beneficiary: string
  status: RequestStatus
  payment_status: PaymentStatus
  created_at: string
  updated_at: string
}

export type NotificationKind = 'verification' | 'request' | 'payment' | 'project' | 'report' | 'announcement' | 'concern' | 'system'
export type NotificationTone = 'blue' | 'green' | 'amber' | 'red' | 'gray'

export interface AppNotification {
  id: string
  user_id: string
  kind: NotificationKind
  tone: NotificationTone
  title: string
  body: string | null
  link: string | null
  read_at: string | null
  created_at: string
}

export interface FaqItem {
  q: string
  a: string
}

export interface BarangaySettings {
  barangay_name: string
  hall_address: string
  office_hours_label: string
  open_hour: number
  close_hour: number
  contact_phone: string | null
  contact_email: string | null
  captain_name: string
  secretary_name: string
  treasurer_name: string
  faqs: FaqItem[]
}

export type AnnouncementCategory = 'general' | 'advisory' | 'emergency' | 'event' | 'health' | 'assistance'

export interface Announcement {
  id: string
  title: string
  body: string
  category: AnnouncementCategory
  pinned: boolean
  published: boolean
  expires_at: string | null
  created_by: string | null
  created_at: string
  updated_at: string
}

export type ConcernCategory = 'streetlight' | 'drainage' | 'garbage' | 'road' | 'peace_order' | 'health' | 'other'
export type ConcernPriority = 'low' | 'normal' | 'urgent'
export type ConcernStatus = 'open' | 'in_progress' | 'resolved' | 'closed'

export interface CommunityConcern {
  id: string
  ticket_code: string
  reporter_id: string
  category: ConcernCategory
  priority: ConcernPriority
  purok: string | null
  location_detail: string | null
  title: string
  description: string
  photo_path: string | null
  latitude: number | null
  longitude: number | null
  status: ConcernStatus
  staff_response: string | null
  handled_by: string | null
  handled_at: string | null
  created_at: string
  updated_at: string
  profiles?: Pick<Profile, 'first_name' | 'last_name' | 'resident_code' | 'email' | 'mobile' | 'purok'> | null
}

export type NameChangeStatus = 'pending' | 'approved' | 'rejected'

export interface NameChangeRequest {
  id: string
  user_id: string
  old_first_name: string
  old_middle_name: string | null
  old_last_name: string
  old_suffix: string | null
  new_first_name: string
  new_middle_name: string | null
  new_last_name: string
  new_suffix: string | null
  reason: string
  status: NameChangeStatus
  admin_note: string | null
  reviewed_by: string | null
  reviewed_at: string | null
  created_at: string
  updated_at: string
  profiles?: Pick<Profile, 'first_name' | 'last_name' | 'resident_code' | 'email' | 'purok' | 'avatar_url' | 'verification_status'> | null
}
