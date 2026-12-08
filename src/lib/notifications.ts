import { supabase } from '../supabaseClient'
import type { AppNotification, NotificationKind, Profile } from './types'

export const notificationIcon: Record<NotificationKind, string> = {
  verification: 'bi-person-check',
  request: 'bi-file-earmark-text',
  payment: 'bi-wallet2',
  project: 'bi-cone-striped',
  report: 'bi-flag',
  announcement: 'bi-megaphone',
  concern: 'bi-life-preserver',
  system: 'bi-bell',
}

/**
 * Fallback notifications derived from live database state when `public.notifications`
 * has not been migrated yet, so the bell is immediately useful out of the box.
 */
export async function loadDerivedNotifications(
  profile: Profile,
  variant: 'resident' | 'staff' | 'dpwh',
): Promise<AppNotification[]> {
  const items: AppNotification[] = []

  if (variant === 'resident') {
    if (profile.verification_status === 'rejected') {
      items.push({
        id: `derived-verify-${profile.updated_at}`,
        user_id: profile.id,
        kind: 'verification',
        tone: 'red',
        title: 'ID verification returned',
        body: profile.verification_note || 'Please resubmit a clearer ID and selfie.',
        link: '/app/profile',
        read_at: null,
        created_at: profile.updated_at,
      })
    } else if (profile.verification_status === 'verified' && profile.verified_at) {
      items.push({
        id: `derived-verified-${profile.verified_at}`,
        user_id: profile.id,
        kind: 'verification',
        tone: 'green',
        title: 'Account verified!',
        body: 'You can now request barangay clearances and certificates.',
        link: '/app/request',
        read_at: profile.verified_at,
        created_at: profile.verified_at,
      })
    }

    const { data: reqs } = await supabase
      .from('document_requests')
      .select('id, reference_code, status, payment_status, fee, updated_at, document_types(name)')
      .eq('requester_id', profile.id)
      .in('status', ['approved', 'ready', 'rejected'])
      .order('updated_at', { ascending: false })
      .limit(8)

    for (const r of reqs ?? []) {
      const docName = (r as { document_types?: { name?: string } | null }).document_types?.name ?? 'Document'
      if (r.status === 'approved' && r.payment_status === 'unpaid' && Number(r.fee) > 0) {
        items.push({
          id: `derived-req-pay-${r.id}`,
          user_id: profile.id,
          kind: 'payment',
          tone: 'amber',
          title: `${r.reference_code} approved — payment needed`,
          body: `Pay ₱${Number(r.fee).toFixed(2)} for your ${docName}.`,
          link: `/app/requests/${r.id}`,
          read_at: null,
          created_at: r.updated_at,
        })
      } else if (r.status === 'ready') {
        items.push({
          id: `derived-req-ready-${r.id}`,
          user_id: profile.id,
          kind: 'request',
          tone: 'green',
          title: `${r.reference_code} is ready for pickup!`,
          body: `Claim your ${docName} at the Barangay Hall.`,
          link: `/app/requests/${r.id}`,
          read_at: null,
          created_at: r.updated_at,
        })
      } else if (r.status === 'rejected') {
        items.push({
          id: `derived-req-rej-${r.id}`,
          user_id: profile.id,
          kind: 'request',
          tone: 'red',
          title: `${r.reference_code} was rejected`,
          body: `Open your ${docName} request for staff notes.`,
          link: `/app/requests/${r.id}`,
          read_at: null,
          created_at: r.updated_at,
        })
      }
    }
    return items.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
  }

  if (variant === 'staff') {
    const [pendingIds, openReqs, openReports] = await Promise.all([
      supabase.from('profiles').select('id, first_name, last_name, email, updated_at').eq('verification_status', 'pending').order('updated_at', { ascending: false }).limit(5),
      supabase.from('document_requests').select('id, reference_code, beneficiary_name, status, payment_status, updated_at, document_types(name)').in('status', ['pending', 'under_review', 'approved']).order('updated_at', { ascending: false }).limit(8),
      supabase.from('project_reports').select('id, reason, created_at, projects(title)').in('status', ['open', 'under_review']).order('created_at', { ascending: false }).limit(5),
    ])

    for (const p of pendingIds.data ?? []) {
      items.push({
        id: `derived-id-${p.id}`,
        user_id: profile.id,
        kind: 'verification',
        tone: 'amber',
        title: `ID pending review: ${[p.first_name, p.last_name].filter(Boolean).join(' ') || p.email}`,
        body: 'Verify or return this resident’s ID submission.',
        link: '/staff/residents',
        read_at: null,
        created_at: p.updated_at,
      })
    }
    for (const r of openReqs.data ?? []) {
      const docName = (r as { document_types?: { name?: string } | null }).document_types?.name ?? 'Document'
      if (r.status === 'approved' && r.payment_status !== 'paid') continue
      items.push({
        id: `derived-sreq-${r.id}`,
        user_id: profile.id,
        kind: r.status === 'approved' ? 'payment' : 'request',
        tone: r.status === 'approved' ? 'green' : 'blue',
        title: r.status === 'approved' ? `${r.reference_code} paid — ready to prepare` : `Request ${r.reference_code} · ${docName}`,
        body: `For ${r.beneficiary_name}.`,
        link: `/staff/requests?open=${r.id}`,
        read_at: null,
        created_at: r.updated_at,
      })
    }
    for (const rp of openReports.data ?? []) {
      const pTitle = (rp as { projects?: { title?: string } | null }).projects?.title ?? 'Project'
      items.push({
        id: `derived-srpt-${rp.id}`,
        user_id: profile.id,
        kind: 'report',
        tone: 'red',
        title: `Open citizen report: ${pTitle}`,
        body: `Reason: ${String(rp.reason).replace(/_/g, ' ')}`,
        link: '/staff/reports',
        read_at: null,
        created_at: rp.created_at,
      })
    }
    return items.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
  }

  // DPWH
  const [submitted, reports] = await Promise.all([
    supabase.from('projects').select('id, title, location, submitted_at, updated_at').eq('verification_status', 'submitted').order('submitted_at', { ascending: false }).limit(6),
    supabase.from('project_reports').select('id, reason, created_at, projects(title)').in('status', ['open', 'under_review']).order('created_at', { ascending: false }).limit(5),
  ])
  for (const p of submitted.data ?? []) {
    items.push({
      id: `derived-dproj-${p.id}`,
      user_id: profile.id,
      kind: 'project',
      tone: 'blue',
      title: `Project awaiting verification: ${p.title}`,
      body: p.location || 'Barangay Talampas',
      link: `/dpwh/projects/${p.id}`,
      read_at: null,
      created_at: p.submitted_at || p.updated_at,
    })
  }
  for (const rp of reports.data ?? []) {
    const pTitle = (rp as { projects?: { title?: string } | null }).projects?.title ?? 'Project'
    items.push({
      id: `derived-drpt-${rp.id}`,
      user_id: profile.id,
      kind: 'report',
      tone: 'red',
      title: `Open citizen report: ${pTitle}`,
      body: `Reason: ${String(rp.reason).replace(/_/g, ' ')}`,
      link: '/dpwh/reports',
      read_at: null,
      created_at: rp.created_at,
    })
  }
  return items.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
}
