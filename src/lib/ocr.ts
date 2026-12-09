import { supabase } from '../supabaseClient'
import { detectIdType, parseIdText, type ParsedId } from './idParser'

export interface CropRect {
  x: number // all 0..1, relative to the rotated image
  y: number
  w: number
  h: number
}

export const FULL_CROP: CropRect = { x: 0, y: 0, w: 1, h: 1 }

export interface OcrResult {
  text: string
  parsed: ParsedId
  confidence: number
  rotation: number
  crop: CropRect
  engine?: 'tesseract' | 'gemini'
}

const MAX_SOURCE = 2400

function canvas(w: number, h: number) {
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(w))
  c.height = Math.max(1, Math.round(h))
  return c
}

export async function loadBitmap(file: Blob) {
  return createImageBitmap(file)
}

/** Draws the image rotated by `deg` (clockwise) onto a white canvas whose longest side is <= maxSide. */
export function renderRotated(img: ImageBitmap, deg: number, maxSide = MAX_SOURCE) {
  const scale = Math.min(1, maxSide / Math.max(img.width, img.height))
  const w = img.width * scale
  const h = img.height * scale
  const rad = (deg * Math.PI) / 180
  const cw = Math.abs(w * Math.cos(rad)) + Math.abs(h * Math.sin(rad))
  const ch = Math.abs(w * Math.sin(rad)) + Math.abs(h * Math.cos(rad))
  const c = canvas(cw, ch)
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, c.width, c.height)
  ctx.translate(c.width / 2, c.height / 2)
  ctx.rotate(rad)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, -w / 2, -h / 2, w, h)
  return c
}

/**
 * Conservative skew detector (-12°..12°).
 * Only rotates when the detected angle beats 0° by a clear margin so tabletop textures don't falsely tilt straight IDs.
 */
export function detectSkew(img: ImageBitmap): number {
  const W = 500
  const H = Math.round((img.height * W) / img.width)
  const c = canvas(W, H)
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(img, 0, 0, W, H)
  const { data } = ctx.getImageData(0, 0, W, H)

  const lum = new Float32Array(W * H)
  let sum = 0
  for (let i = 0; i < lum.length; i++) {
    const v = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]
    lum[i] = v
    sum += v
  }
  const mean = sum / lum.length
  let varSum = 0
  for (let i = 0; i < lum.length; i++) varSum += (lum[i] - mean) ** 2
  const thr = mean - 0.65 * Math.sqrt(varSum / lum.length)

  const xs: number[] = []
  const ys: number[] = []
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (lum[y * W + x] < thr) {
        xs.push(x - W / 2)
        ys.push(y - H / 2)
      }
    }
  }
  if (xs.length < 400) return 0

  const size = Math.ceil(Math.hypot(W, H)) + 2
  const offset = size / 2
  const bins = new Float64Array(size)

  const scoreAngle = (deg: number) => {
    const t = (deg * Math.PI) / 180
    const s = Math.sin(t)
    const co = Math.cos(t)
    bins.fill(0)
    for (let i = 0; i < xs.length; i++) bins[Math.floor(xs[i] * s + ys[i] * co + offset)]++
    let sc = 0
    for (let i = 1; i < size; i++) sc += (bins[i] - bins[i - 1]) ** 2
    return sc
  }

  const zeroScore = scoreAngle(0)
  let best = 0
  let bestScore = zeroScore
  for (let d = -12; d <= 12; d += 0.5) {
    if (d === 0) continue
    const sc = scoreAngle(d)
    if (sc > bestScore) {
      bestScore = sc
      best = d
    }
  }
  // Require a strong 25%+ improvement over 0° before auto-tilting
  return bestScore > zeroScore * 1.25 ? best : 0
}

/**
 * Conservative auto-crop around all high-contrast text regions with generous padding so ID numbers & addresses aren't clipped.
 */
export function autoCrop(img: ImageBitmap, deg: number): CropRect {
  const r = renderRotated(img, deg, 500)
  const W = r.width
  const H = r.height
  const { data } = r.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, W, H)
  const lum = new Float32Array(W * H)
  for (let i = 0; i < lum.length; i++) lum[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]

  const integ = new Float64Array((W + 1) * (H + 1))
  for (let y = 0; y < H; y++) {
    let row = 0
    for (let x = 0; x < W; x++) {
      row += lum[y * W + x]
      integ[(y + 1) * (W + 1) + x + 1] = integ[y * (W + 1) + x + 1] + row
    }
  }
  const R = 4
  const CELL = 10
  const gw = Math.floor(W / CELL)
  const gh = Math.floor(H / CELL)
  if (gw < 5 || gh < 5) return FULL_CROP
  const density = new Float32Array(gw * gh)
  for (let y = 0; y < gh * CELL; y++) {
    const y0 = Math.max(0, y - R)
    const y1 = Math.min(H, y + R + 1)
    for (let x = 0; x < gw * CELL; x++) {
      const x0 = Math.max(0, x - R)
      const x1 = Math.min(W, x + R + 1)
      const sum = integ[y1 * (W + 1) + x1] - integ[y0 * (W + 1) + x1] - integ[y1 * (W + 1) + x0] + integ[y0 * (W + 1) + x0]
      const mean = sum / ((y1 - y0) * (x1 - x0))
      if (mean - lum[y * W + x] > 32) density[Math.floor(y / CELL) * gw + Math.floor(x / CELL)] += 1 / (CELL * CELL)
    }
  }

  // Dilate by 2 cells so separated header ID numbers / footer addresses stay connected to the card
  const on = new Uint8Array(gw * gh)
  for (let i = 0; i < on.length; i++) on[i] = density[i] > 0.07 ? 1 : 0
  const dil = new Uint8Array(gw * gh)
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      let hit = 0
      for (let dy = -2; dy <= 2 && !hit; dy++) {
        const ny = y + dy
        if (ny < 0 || ny >= gh) continue
        for (let dx = -2; dx <= 2; dx++) {
          const nx = x + dx
          if (nx >= 0 && nx < gw && on[ny * gw + nx]) {
            hit = 1
            break
          }
        }
      }
      dil[y * gw + x] = hit
    }
  }

  const seen = new Uint8Array(gw * gh)
  let best = { score: 0, x0: 0, y0: 0, x1: gw - 1, y1: gh - 1, cells: 0 }
  const queue: number[] = []
  for (let start = 0; start < dil.length; start++) {
    if (!dil[start] || seen[start]) continue
    queue.length = 0
    queue.push(start)
    seen[start] = 1
    let score = 0
    let cells = 0
    let x0 = gw, y0 = gh, x1 = 0, y1 = 0
    for (let qi = 0; qi < queue.length; qi++) {
      const i = queue[qi]
      const x = i % gw
      const y = (i - x) / gw
      score += density[i]
      cells++
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
      const nbrs = [y > 0 ? i - gw : -1, y < gh - 1 ? i + gw : -1, x > 0 ? i - 1 : -1, x < gw - 1 ? i + 1 : -1]
      for (const n of nbrs) {
        if (n >= 0 && dil[n] && !seen[n]) {
          seen[n] = 1
          queue.push(n)
        }
      }
    }
    if (score > best.score) best = { score, x0, y0, x1, y1, cells }
  }

  const total = gw * gh
  if (best.cells < total * 0.05) return FULL_CROP
  const padX = Math.max(2, (best.x1 - best.x0 + 1) * 0.1)
  const padY = Math.max(2, (best.y1 - best.y0 + 1) * 0.1)
  const x = Math.max(0, best.x0 - padX) / gw
  const y = Math.max(0, best.y0 - padY) / gh
  const w = Math.min(gw, best.x1 + 1 + padX) / gw - x
  const h = Math.min(gh, best.y1 + 1 + padY) / gh - y
  // Avoid clipping tiny regions or useless full-frame crops
  if (w * h < 0.25 || w * h > 0.88) return FULL_CROP
  return { x, y, w, h }
}

/** Rotate → crop → resize to ~2000px wide → grayscale → contrast stretch → light unsharp mask. */
export function prepareForOcr(img: ImageBitmap, deg: number, crop: CropRect = FULL_CROP) {
  const rotated = renderRotated(img, deg)
  const sx = crop.x * rotated.width
  const sy = crop.y * rotated.height
  const sw = Math.max(20, crop.w * rotated.width)
  const sh = Math.max(20, crop.h * rotated.height)
  const scale = Math.min(2.6, Math.max(0.5, 2000 / sw))
  const out = canvas(sw * scale, sh * scale)
  const ctx = out.getContext('2d', { willReadFrequently: true })!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(rotated, sx, sy, sw, sh, 0, 0, out.width, out.height)

  const img2 = ctx.getImageData(0, 0, out.width, out.height)
  const d = img2.data
  const w = out.width
  const h = out.height
  const hist = new Uint32Array(256)
  const gray = new Uint8ClampedArray(w * h)
  for (let i = 0; i < gray.length; i++) {
    const v = Math.round(0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2])
    gray[i] = v
    hist[v]++
  }

  const total = gray.length
  let acc = 0
  let lo = 0
  let hi = 255
  for (let v = 0; v < 256; v++) {
    acc += hist[v]
    if (acc >= total * 0.015) { lo = v; break }
  }
  acc = 0
  for (let v = 255; v >= 0; v--) {
    acc += hist[v]
    if (acc >= total * 0.015) { hi = v; break }
  }
  const range = Math.max(1, hi - lo)
  const stretched = new Uint8ClampedArray(w * h)
  for (let i = 0; i < gray.length; i++) {
    stretched[i] = Math.max(0, Math.min(255, Math.round(((gray[i] - lo) * 255) / range)))
  }

  // Light 3×3 unsharp mask to crisp up phone-camera text edges
  for (let y = 0; y < h; y++) {
    const yUp = y > 0 ? y - 1 : 0
    const yDn = y < h - 1 ? y + 1 : h - 1
    for (let x = 0; x < w; x++) {
      const xLt = x > 0 ? x - 1 : 0
      const xRt = x < w - 1 ? x + 1 : w - 1
      const idx = y * w + x
      const blur =
        (stretched[yUp * w + x] + stretched[yDn * w + x] + stretched[y * w + xLt] + stretched[y * w + xRt] + stretched[idx] * 2) / 6
      const sharp = Math.max(0, Math.min(255, Math.round(stretched[idx] + 0.75 * (stretched[idx] - blur))))
      d[idx * 4] = d[idx * 4 + 1] = d[idx * 4 + 2] = sharp
    }
  }
  ctx.putImageData(img2, 0, 0)
  return out
}

const filled = (p: ParsedId) =>
  [p.firstName && p.lastName, p.birthDate, p.idNumber, p.address].filter(Boolean).length

function mergeParsed(primary: ParsedId, secondary: ParsedId): ParsedId {
  const out = { ...primary }
  if (!primary.firstName && !primary.lastName && (secondary.firstName || secondary.lastName)) {
    out.firstName = secondary.firstName
    out.middleName = secondary.middleName
    out.lastName = secondary.lastName
    out.suffix = secondary.suffix
  } else {
    if (!out.firstName && secondary.firstName) out.firstName = secondary.firstName
    if (!out.middleName && secondary.middleName) out.middleName = secondary.middleName
    if (!out.lastName && secondary.lastName) out.lastName = secondary.lastName
    if (!out.suffix && secondary.suffix) out.suffix = secondary.suffix
  }
  if (!out.birthDate && secondary.birthDate) out.birthDate = secondary.birthDate
  if (!out.idNumber && secondary.idNumber) out.idNumber = secondary.idNumber
  if (!out.address && secondary.address) out.address = secondary.address
  if (!out.sex && secondary.sex) out.sex = secondary.sex
  if (!out.idType && secondary.idType) out.idType = secondary.idType
  return out
}

/**
 * Reads a Philippine ID in the browser with automatic full-frame fallback so bad auto-crops never lose fields.
 */
export async function scanId(
  file: Blob,
  opts: { rotation?: number; crop?: CropRect } = {},
  onProgress?: (p: number, label: string) => void,
): Promise<OcrResult> {
  onProgress?.(0.03, 'Preparing photo')
  const img = await loadBitmap(file)
  try {
    const manual = opts.rotation !== undefined || opts.crop !== undefined
    const rotation = opts.rotation ?? detectSkew(img)
    const crop = opts.crop ?? autoCrop(img, rotation)
    const prepared = prepareForOcr(img, rotation, crop)
    const usedAutoTransform = !manual && (rotation !== 0 || crop.w < 0.99 || crop.h < 0.99)

    onProgress?.(0.1, 'Loading OCR engine')
    const { createWorker, PSM } = await import('tesseract.js')
    let pass = 1
    const totalPasses = usedAutoTransform ? 3 : 2
    const worker = await createWorker('eng', 1, {
      logger: (m) => {
        if (m.status === 'recognizing text') {
          const span = 0.85 / totalPasses
          onProgress?.(0.12 + (pass - 1) * span + m.progress * span, `Reading ID${pass > 1 ? ` (pass ${pass})` : ''}`)
        }
      },
    })
    try {
      await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO })
      const a = await worker.recognize(prepared)
      let parsed = parseIdText(a.data.text)
      let text = a.data.text
      let confidence = a.data.confidence
      let bestRotation = rotation
      let bestCrop = crop

      // Pass 2: if auto-crop or auto-skew was applied and fields are missing, retry full uncropped frame!
      if (filled(parsed) < 4 && usedAutoTransform) {
        pass = 2
        const fullPrepared = prepareForOcr(img, 0, FULL_CROP)
        await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO })
        const f = await worker.recognize(fullPrepared)
        const parsedF = parseIdText(f.data.text)
        const fBetter = filled(parsedF) > filled(parsed) || (filled(parsedF) === filled(parsed) && f.data.confidence > confidence)
        parsed = fBetter ? mergeParsed(parsedF, parsed) : mergeParsed(parsed, parsedF)
        if (fBetter) {
          bestRotation = 0
          bestCrop = FULL_CROP
        }
        text = `${text}\n---\n${f.data.text}`
        confidence = Math.max(confidence, f.data.confidence)
      }

      // Final sparse-text pass if fields are still missing
      if (filled(parsed) < 4) {
        pass = usedAutoTransform ? 3 : 2
        const target = bestCrop === FULL_CROP && bestRotation === 0 && usedAutoTransform ? prepareForOcr(img, 0, FULL_CROP) : prepared
        await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT })
        const b = await worker.recognize(target)
        const parsedB = parseIdText(b.data.text)
        const bFirst = filled(parsedB) > filled(parsed) || (filled(parsedB) === filled(parsed) && b.data.confidence > confidence)
        parsed = bFirst ? mergeParsed(parsedB, parsed) : mergeParsed(parsed, parsedB)
        text = `${text}\n---\n${b.data.text}`
        confidence = Math.max(confidence, b.data.confidence)
      }

      if (!parsed.idType) parsed.idType = detectIdType(text)
      onProgress?.(1, 'Done')
      return { text: text.trim(), parsed, confidence, rotation: bestRotation, crop: bestCrop, engine: 'tesseract' }
    } finally {
      await worker.terminate()
    }
  } finally {
    img.close()
  }
}

/** Resizes an ID photo and calls the `ai-verify-id` Gemini Vision edge function for high-accuracy OCR. */
export async function scanIdWithAi(file: Blob): Promise<OcrResult> {
  const img = await loadBitmap(file)
  let base64: string
  try {
    const rendered = renderRotated(img, 0, 1600)
    const dataUrl = rendered.toDataURL('image/jpeg', 0.88)
    base64 = dataUrl.split(',')[1] ?? ''
  } finally {
    img.close()
  }

  const { data, error } = await supabase.functions.invoke('ai-verify-id', {
    body: { action: 'ocr_scan', image_base64: base64, mime_type: 'image/jpeg' },
  })
  let message = (data as { error?: string } | null)?.error
  if (error && !message) {
    const ctx = (error as { context?: { json?: () => Promise<{ error?: string }> } }).context
    message = typeof ctx?.json === 'function' ? (await ctx.json().catch(() => null))?.error : undefined
    message ??= /failed to send a request/i.test(error.message)
      ? 'AI Smart Read (ai-verify-id) is not deployed on Supabase yet. Standard OCR was used instead.'
      : error.message
  }
  if (message) throw new Error(message)

  const p = (data as { parsed?: Record<string, string> })?.parsed ?? {}
  const rawText = p.rawText || [p.firstName, p.middleName, p.lastName, p.birthDate, p.idNumber, p.address].filter(Boolean).join(' ')
  return {
    text: rawText,
    parsed: {
      firstName: p.firstName ?? '',
      middleName: p.middleName ?? '',
      lastName: p.lastName ?? '',
      suffix: p.suffix ?? '',
      birthDate: /^\d{4}-\d{2}-\d{2}$/.test(p.birthDate ?? '') ? p.birthDate : '',
      address: p.address ?? '',
      idNumber: p.idNumber ?? '',
      sex: p.sex === 'Male' || p.sex === 'Female' ? p.sex : '',
      idType: p.idType || detectIdType(rawText),
    },
    confidence: 98,
    rotation: 0,
    crop: FULL_CROP,
    engine: 'gemini',
  }
}

/** True when both names appear somewhere in the OCR text (used by staff when reviewing). */
export function nameFoundInText(text: string, first: string, last: string) {
  const norm = (s: string) => s.toUpperCase().replace(/[^A-ZÑ]/g, '')
  const hay = norm(text)
  const f = norm(first.split(' ')[0] || '')
  const l = norm(last)
  return f.length > 1 && l.length > 1 && hay.includes(f) && hay.includes(l)
}
