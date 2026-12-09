/**
 * Stores a resident's pending ID + selfie in IndexedDB when Supabase "Confirm email"
 * delays session creation until the user verifies their email and signs in.
 * Automatically flushes and uploads them on AuthCallback, Login, or AuthProvider mount
 * so residents never have to re-upload their ID and selfie in the same browser.
 */
import { supabase } from '../supabaseClient'
import { sendAdminEmail, sendEmailNotification } from './emailjs'
import { compressImage } from './imageOpt'
import { uploadResidentFile } from './storage'
import type { Profile } from './types'

const DB_NAME = 'onesitio_pending_reg'
const STORE = 'uploads'
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000 // 7 days

export interface PendingRegUpload {
  email: string
  idBytes: ArrayBuffer
  idMime: string
  idExt: string
  selfieBytes: ArrayBuffer
  selfieMime: string
  firstName: string
  lastName: string
  mobile: string
  purok: string
  idType: string
  savedAt: number
}

// Legacy shape fallback if an older record was stored as Blob
interface LegacyPendingRegUpload {
  email: string
  idFile?: Blob
  idExt: string
  selfie?: Blob
  firstName: string
  lastName: string
  mobile: string
  purok: string
  idType: string
  savedAt: number
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'))
      return
    }
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: 'email' })
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'))
  })
}

export async function savePendingUpload(record: {
  email: string
  idFile: Blob
  idExt: string
  selfie: Blob
  firstName: string
  lastName: string
  mobile: string
  purok: string
  idType: string
}): Promise<void> {
  try {
    // Pre-compress images and store raw ArrayBuffers so IndexedDB persists reliably across browser restarts
    let idBlob: Blob = record.idFile
    let idExt = record.idExt
    let idMime = record.idFile.type || (idExt === 'pdf' ? 'application/pdf' : 'image/jpeg')
    if (idExt !== 'pdf' && (!record.idFile.type || record.idFile.type.startsWith('image/'))) {
      const opt = await compressImage(record.idFile, { maxSide: 1600, quality: 0.84 })
      idBlob = opt.blob
      idExt = opt.ext
      idMime = opt.mimeType
    }

    const selfieOpt = await compressImage(record.selfie, { maxSide: 960, quality: 0.82 })
    const [idBytes, selfieBytes] = await Promise.all([idBlob.arrayBuffer(), selfieOpt.blob.arrayBuffer()])

    const stored: PendingRegUpload = {
      email: record.email.trim().toLowerCase(),
      idBytes,
      idMime,
      idExt,
      selfieBytes,
      selfieMime: selfieOpt.mimeType,
      firstName: record.firstName,
      lastName: record.lastName,
      mobile: record.mobile,
      purok: record.purok,
      idType: record.idType,
      savedAt: Date.now(),
    }

    const db = await openDb()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).put(stored)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error ?? new Error('Failed to save pending upload'))
    })
    db.close()
  } catch {
    // Gracefully ignore in restricted/private contexts — user can still upload on Profile & ID
  }
}

async function loadRawPending(email: string | null | undefined): Promise<(PendingRegUpload & Partial<LegacyPendingRegUpload>) | null> {
  if (!email) return null
  const key = email.trim().toLowerCase()
  try {
    const db = await openDb()
    const item = await new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly')
      const req = tx.objectStore(STORE).get(key)
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error ?? new Error('Failed to read pending upload'))
    })
    db.close()
    if (!item || typeof item !== 'object') return null
    const rec = item as PendingRegUpload & Partial<LegacyPendingRegUpload>
    if (Date.now() - rec.savedAt > MAX_AGE_MS) {
      await clearPendingUpload(key)
      return null
    }
    return rec
  } catch {
    return null
  }
}

export async function clearPendingUpload(email: string | null | undefined): Promise<void> {
  if (!email) return
  try {
    const db = await openDb()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).delete(email.trim().toLowerCase())
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error ?? new Error('Failed to clear pending upload'))
    })
    db.close()
  } catch {
    // ignore
  }
}

// Deduplicates concurrent flush attempts (e.g. Login + AuthProvider firing together)
const inflightFlushes = new Map<string, Promise<'uploaded' | 'none' | 'failed'>>()

/**
 * Checks if this unverified resident has a queued ID + selfie from registration in IndexedDB.
 * If found, uploads both files to `resident-docs`, updates their profile to `pending`,
 * sends confirmation emails, and clears the local queue.
 */
export function flushPendingRegistrationUpload(profile: Profile | null | undefined): Promise<'uploaded' | 'none' | 'failed'> {
  if (!profile || !profile.email) return Promise.resolve('none')
  if (profile.role !== 'resident' || profile.verification_status !== 'unverified' || profile.id_image_path) {
    return Promise.resolve('none')
  }

  const key = profile.id
  const existing = inflightFlushes.get(key)
  if (existing) return existing

  const task = (async (): Promise<'uploaded' | 'none' | 'failed'> => {
    const pending = await loadRawPending(profile.email)
    if (!pending) return 'none'

    try {
      const idBlob = pending.idBytes
        ? new Blob([pending.idBytes], { type: pending.idMime || 'image/jpeg' })
        : pending.idFile
      const selfieBlob = pending.selfieBytes
        ? new Blob([pending.selfieBytes], { type: pending.selfieMime || 'image/jpeg' })
        : pending.selfie

      if (!idBlob || !selfieBlob) {
        await clearPendingUpload(profile.email)
        return 'none'
      }

      const idPath = await uploadResidentFile(profile.id, 'id', idBlob, pending.idExt || 'jpg')
      const selfiePath = await uploadResidentFile(profile.id, 'selfie', selfieBlob, 'jpg')
      const { error: upErr } = await supabase
        .from('profiles')
        .update({ id_image_path: idPath, selfie_path: selfiePath, verification_status: 'pending' })
        .eq('id', profile.id)
      if (upErr) throw upErr

      await clearPendingUpload(profile.email)

      const full = [pending.firstName, pending.lastName].filter(Boolean).join(' ') || profile.email || 'Resident'
      void sendEmailNotification({
        toEmail: profile.email,
        toName: full,
        subject: '[OneSitio] Registration & ID Received',
        title: 'Your ID is under review',
        message: 'Your email is verified and your valid ID and selfie have been forwarded to the Barangay Secretary for review.',
        referenceCode: profile.resident_code,
        status: 'Pending review',
        actionPath: '/app/profile',
      })
      void sendAdminEmail({
        subject: `[OneSitio] New ID Verification: ${full}`,
        title: 'New resident ID submitted',
        message: `${full} (${pending.purok || 'Talampas'}) verified their email and submitted a ${pending.idType || 'valid ID'} and selfie for verification.`,
        referenceCode: profile.resident_code,
        status: 'Pending review',
        actionPath: `/admin/residents/${profile.id}`,
      })
      return 'uploaded'
    } catch {
      return 'failed'
    } finally {
      inflightFlushes.delete(key)
    }
  })()

  inflightFlushes.set(key, task)
  return task
}
