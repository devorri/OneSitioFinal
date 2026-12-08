/**
 * Resizes and compresses an uploaded image in the browser before sending it to Supabase Storage.
 * Keeps PDFs and already-small images untouched; falls back safely to the original file if decoding fails.
 */
export async function compressImage(
  file: Blob,
  opts: { maxSide?: number; quality?: number; minBytes?: number } = {},
): Promise<{ blob: Blob; ext: string; mimeType: string }> {
  const maxSide = opts.maxSide ?? 1600
  const quality = opts.quality ?? 0.82
  const minBytes = opts.minBytes ?? 140 * 1024

  // Leave PDFs or non-image files alone
  if (file.type && !file.type.startsWith('image/')) {
    return {
      blob: file,
      ext: file.type === 'application/pdf' ? 'pdf' : 'bin',
      mimeType: file.type,
    }
  }

  try {
    const bitmap = await createImageBitmap(file)
    try {
      const longest = Math.max(bitmap.width, bitmap.height)
      // Already small enough in both dimensions and bytes — keep original
      if (longest <= maxSide && file.size <= minBytes) {
        const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg'
        return { blob: file, ext, mimeType: file.type || 'image/jpeg' }
      }

      const scale = Math.min(1, maxSide / longest)
      const w = Math.max(1, Math.round(bitmap.width * scale))
      const h = Math.max(1, Math.round(bitmap.height * scale))
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('Canvas unavailable')
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, w, h)
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(bitmap, 0, 0, w, h)

      const encoded = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/jpeg', quality),
      )
      if (encoded && encoded.size < file.size) {
        return { blob: encoded, ext: 'jpg', mimeType: 'image/jpeg' }
      }
    } finally {
      bitmap.close()
    }
  } catch {
    /* fall through to original blob */
  }

  const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg'
  return { blob: file, ext, mimeType: file.type || 'image/jpeg' }
}
