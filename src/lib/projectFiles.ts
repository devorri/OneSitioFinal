import { supabase } from '../supabaseClient'
import { compressImage } from './imageOpt'
import { computeProjectMilestones } from './projectChecklist'
import type { FileCategory, GeoSource, ProjectFile, ProjectStatus } from './types'

export async function sha256OfFile(file: Blob) {
  const buf = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('')
}

export interface PhotoMeta {
  latitude: number | null
  longitude: number | null
  takenAt: string | null
}

/**
 * Reads GPS + DateTimeOriginal from a JPEG's EXIF block (phone cameras with location on).
 * Returns nulls for PNG/HEIC or photos with location stripped (e.g. sent through Messenger).
 */
export async function readPhotoMeta(file: Blob): Promise<PhotoMeta> {
  const empty: PhotoMeta = { latitude: null, longitude: null, takenAt: null }
  try {
    const view = new DataView(await file.slice(0, 256 * 1024).arrayBuffer())
    if (view.getUint16(0) !== 0xffd8) return empty
    let off = 2
    while (off + 4 < view.byteLength) {
      const marker = view.getUint16(off)
      const size = view.getUint16(off + 2)
      if (marker === 0xffe1 && view.getUint32(off + 4) === 0x45786966) return parseTiff(view, off + 10) // "Exif"
      if ((marker & 0xff00) !== 0xff00) break
      off += 2 + size
    }
  } catch {
    /* unreadable — treat as no metadata */
  }
  return empty
}

function parseTiff(v: DataView, start: number): PhotoMeta {
  const little = v.getUint16(start) === 0x4949
  const u16 = (o: number) => v.getUint16(start + o, little)
  const u32 = (o: number) => v.getUint32(start + o, little)

  const readIfd = (ifdOff: number) => {
    const tags = new Map<number, { type: number; count: number; valueOff: number }>()
    const n = u16(ifdOff)
    for (let i = 0; i < n; i++) {
      const e = ifdOff + 2 + i * 12
      const type = u16(e + 2)
      const count = u32(e + 4)
      const bytes = count * ({ 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 }[type] ?? 1)
      tags.set(u16(e), { type, count, valueOff: bytes > 4 ? u32(e + 8) : e + 8 })
    }
    return tags
  }
  const ascii = (t?: { count: number; valueOff: number }) => {
    if (!t) return null
    let s = ''
    for (let i = 0; i < t.count - 1; i++) s += String.fromCharCode(v.getUint8(start + t.valueOff + i))
    return s
  }
  const rationals = (t?: { count: number; valueOff: number }) => {
    if (!t) return null
    const out: number[] = []
    for (let i = 0; i < t.count; i++) {
      const den = u32(t.valueOff + i * 8 + 4)
      out.push(den ? u32(t.valueOff + i * 8) / den : 0)
    }
    return out
  }

  const ifd0 = readIfd(u32(4))
  let takenAt: string | null = null
  const exifPtr = ifd0.get(0x8769)
  if (exifPtr) {
    const exif = readIfd(u32(exifPtr.valueOff))
    const raw = ascii(exif.get(0x9003)) ?? ascii(ifd0.get(0x0132))
    const m = raw?.match(/^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/)
    // camera clocks have no timezone; assume Philippine time
    if (m) takenAt = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}+08:00`
  }

  let latitude: number | null = null
  let longitude: number | null = null
  const gpsPtr = ifd0.get(0x8825)
  if (gpsPtr) {
    const gps = readIfd(u32(gpsPtr.valueOff))
    const latRef = gps.get(1) ? String.fromCharCode(v.getUint8(start + gps.get(1)!.valueOff)) : 'N'
    const lngRef = gps.get(3) ? String.fromCharCode(v.getUint8(start + gps.get(3)!.valueOff)) : 'E'
    const lat = rationals(gps.get(2))
    const lng = rationals(gps.get(4))
    if (lat && lng && lat.length === 3 && lng.length === 3) {
      const la = lat[0] + lat[1] / 60 + lat[2] / 3600
      const lo = lng[0] + lng[1] / 60 + lng[2] / 3600
      if (la || lo) {
        latitude = latRef === 'S' ? -la : la
        longitude = lngRef === 'W' ? -lo : lo
      }
    }
  }
  return { latitude, longitude, takenAt }
}

export function currentPosition(): Promise<{ latitude: number; longitude: number }> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('This device has no location service.'))
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ latitude: p.coords.latitude, longitude: p.coords.longitude }),
      () => reject(new Error('Location permission was denied. Allow location for this site, or type the coordinates.')),
      { enableHighAccuracy: true, timeout: 15000 },
    )
  })
}

export interface UploadInput {
  projectId: string
  category: FileCategory
  kind: string
  file: File
  title?: string
  caption?: string
  latitude?: number | null
  longitude?: number | null
  geoSource?: GeoSource | null
  takenAt?: string | null
}

export async function uploadProjectFile(i: UploadInput) {
  let uploadBlob: Blob = i.file
  let ext = (i.file.name.split('.').pop() || (i.category === 'document' ? 'pdf' : 'jpg')).toLowerCase().slice(0, 5)
  let contentType = i.file.type || (i.category === 'document' ? 'application/pdf' : 'image/jpeg')

  if (i.category === 'photo') {
    const opt = await compressImage(i.file, { maxSide: 1600, quality: 0.82 })
    uploadBlob = opt.blob
    ext = opt.ext
    contentType = opt.mimeType
  }

  // Compute SHA-256 on the exact bytes uploaded so checkFileIntegrity() always matches
  const sha = await sha256OfFile(uploadBlob)
  const path = `projects/${i.projectId}/${i.kind}-${Date.now()}.${ext}`
  const { error: upErr } = await supabase.storage.from('project-files').upload(path, uploadBlob, {
    contentType,
  })
  if (upErr) throw upErr
  const url = supabase.storage.from('project-files').getPublicUrl(path).data.publicUrl

  const { data, error } = await supabase
    .from('project_files')
    .insert({
      project_id: i.projectId,
      category: i.category,
      kind: i.kind,
      title: i.title?.trim() || null,
      file_path: path,
      file_url: url,
      file_name: i.file.name,
      mime_type: contentType,
      size_bytes: uploadBlob.size,
      sha256: sha,
      caption: i.caption?.trim() || null,
      taken_at: i.takenAt ?? null,
      latitude: i.latitude ?? null,
      longitude: i.longitude ?? null,
      geo_source: i.latitude != null ? i.geoSource ?? 'manual' : null,
    })
    .select('*')
    .single()
  if (error) {
    await supabase.storage.from('project-files').remove([path])
    throw error
  }
  await syncProjectProgress(i.projectId).catch(() => {})
  return data as ProjectFile
}

export async function deleteProjectFile(f: ProjectFile) {
  const { error } = await supabase.from('project_files').delete().eq('id', f.id)
  if (error) throw error
  await supabase.storage.from('project-files').remove([f.file_path])
  await syncProjectProgress(f.project_id).catch(() => {})
}

/**
 * Recalculates a project's progress (0–100%) and milestone status from its
 * uploaded documents and geotagged photos, then persists it to `projects`.
 */
export async function syncProjectProgress(projectId: string) {
  const [{ data: proj }, { data: files }] = await Promise.all([
    supabase.from('projects').select('status, progress').eq('id', projectId).maybeSingle(),
    supabase.from('project_files').select('kind, category, latitude').eq('project_id', projectId),
  ])
  if (!proj || !files) return
  const current = proj as { status: ProjectStatus; progress: number }
  const summary = computeProjectMilestones(files as { kind: string; category: FileCategory; latitude: number | null }[])

  // Auto-advance status when higher-phase milestone proofs exist; never allow
  // 'completed' without 100% completion proofs, while letting staff manually
  // mark a project 'ongoing' while gathering Phase 2–4 documents.
  let nextStatus: ProjectStatus = current.status
  if (summary.derivedStatus === 'completed') {
    nextStatus = 'completed'
  } else if (summary.derivedStatus === 'ongoing') {
    nextStatus = 'ongoing'
  } else if (current.status === 'completed') {
    nextStatus = 'ongoing'
  }

  if (current.progress !== summary.progress || current.status !== nextStatus) {
    await supabase
      .from('projects')
      .update({ progress: summary.progress, status: nextStatus })
      .eq('id', projectId)
  }
}

/** Re-downloads the public file and checks it still matches the SHA-256 recorded on the ledger. */
export async function checkFileIntegrity(f: ProjectFile) {
  const res = await fetch(f.file_url, { cache: 'no-store' })
  if (!res.ok) return false
  return (await sha256OfFile(await res.blob())) === f.sha256
}
