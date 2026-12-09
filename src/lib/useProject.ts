import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'
import { useRealtimeTables } from './realtime'
import type { Project, ProjectFile, ProjectVerificationRow, ReportCount } from './types'

export interface ProjectBundle {
  project: Project | null
  files: ProjectFile[]
  verifications: ProjectVerificationRow[]
  reports: { open: number; total: number }
}

/** Project + its files, DPWH verification history and citizen report counts. */
export function useProjectBundle(id: string | undefined) {
  const [data, setData] = useState<ProjectBundle | null>(null)
  const [notFound, setNotFound] = useState(false)
  const [tick, setTick] = useState(0)
  const reload = useCallback(() => setTick((n) => n + 1), [])

  useRealtimeTables(['projects', 'project_files', 'project_verifications', 'project_reports'], reload, {
    enabled: Boolean(id),
    debounceMs: 400,
  })

  useEffect(() => {
    if (!id) return
    let cancelled = false
    Promise.all([
      supabase.from('projects').select('*').eq('id', id).maybeSingle(),
      supabase.from('project_files').select('*').eq('project_id', id).order('created_at'),
      supabase.from('project_verifications').select('*').eq('project_id', id).order('created_at', { ascending: false }),
      supabase.rpc('project_report_counts'),
    ]).then(([p, f, v, c]) => {
      if (cancelled) return
      if (!p.data) {
        setNotFound(true)
        return
      }
      const count = ((c.data as ReportCount[] | null) ?? []).find((x) => x.project_id === id)
      setData({
        project: p.data as Project,
        files: (f.data as ProjectFile[]) ?? [],
        verifications: (v.data as ProjectVerificationRow[]) ?? [],
        reports: { open: Number(count?.open_count ?? 0), total: Number(count?.total_count ?? 0) },
      })
    })
    return () => {
      cancelled = true
    }
  }, [id, tick])

  return { data, notFound, reload }
}

export async function loadReportCounts() {
  const { data } = await supabase.rpc('project_report_counts')
  const map = new Map<string, { open: number; total: number }>()
  for (const r of (data as ReportCount[] | null) ?? []) map.set(r.project_id, { open: Number(r.open_count), total: Number(r.total_count) })
  return map
}
