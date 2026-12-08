import type { ConcernCategory, ConcernPriority, ConcernStatus } from './types'

type Tone = 'gray' | 'blue' | 'amber' | 'green' | 'red' | 'violet'

export const concernCategoryMeta: Record<ConcernCategory, { label: string; icon: string }> = {
  streetlight: { label: 'Streetlight / Electrical', icon: 'bi-lightbulb' },
  drainage: { label: 'Drainage / Flooding', icon: 'bi-droplet' },
  garbage: { label: 'Garbage / Sanitation', icon: 'bi-trash' },
  road: { label: 'Road / Sidewalk Damage', icon: 'bi-sign-turn-right' },
  peace_order: { label: 'Peace & Order / Noise', icon: 'bi-shield-exclamation' },
  health: { label: 'Health / Emergency', icon: 'bi-heart-pulse' },
  other: { label: 'Other Community Issue', icon: 'bi-chat-left-dots' },
}

export const concernPriorityMeta: Record<ConcernPriority, { label: string; tone: Tone }> = {
  low: { label: 'Low', tone: 'gray' },
  normal: { label: 'Normal', tone: 'blue' },
  urgent: { label: 'Urgent', tone: 'red' },
}

export const concernStatusMeta: Record<ConcernStatus, { label: string; tone: Tone }> = {
  open: { label: 'Open', tone: 'amber' },
  in_progress: { label: 'In progress', tone: 'blue' },
  resolved: { label: 'Resolved', tone: 'green' },
  closed: { label: 'Closed', tone: 'gray' },
}
