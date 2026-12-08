import { supabase } from '../supabaseClient'
import { compressImage } from './imageOpt'

export async function uploadResidentFile(userId: string, kind: 'id' | 'selfie', file: Blob, ext: string) {
  let uploadBlob: Blob = file
  let uploadExt = ext
  let contentType = file.type || (ext === 'pdf' ? 'application/pdf' : 'image/jpeg')

  if (ext !== 'pdf' && (!file.type || file.type.startsWith('image/'))) {
    const opt = await compressImage(file, {
      maxSide: kind === 'selfie' ? 960 : 1600,
      quality: kind === 'selfie' ? 0.82 : 0.84,
    })
    uploadBlob = opt.blob
    uploadExt = opt.ext
    contentType = opt.mimeType
  }

  const path = `${userId}/${kind}-${Date.now()}.${uploadExt}`
  const { error } = await supabase.storage.from('resident-docs').upload(path, uploadBlob, {
    upsert: true,
    contentType,
  })
  if (error) throw error
  return path
}

export async function signedUrl(path: string | null | undefined, seconds = 600) {
  if (!path) return null
  const { data, error } = await supabase.storage.from('resident-docs').createSignedUrl(path, seconds)
  if (error) return null
  return data.signedUrl
}

export function extOf(file: File) {
  const fromName = file.name.split('.').pop()?.toLowerCase()
  if (fromName && fromName.length <= 4) return fromName
  if (file.type === 'application/pdf') return 'pdf'
  if (file.type === 'image/png') return 'png'
  return 'jpg'
}
