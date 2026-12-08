/**
 * Stores a resident's pending ID + selfie in IndexedDB when Supabase "Confirm email"
 * delays session creation until the user clicks their email confirmation link.
 * Once they verify in the same browser, AuthCallback automatically finishes the upload.
 */

const DB_NAME = 'onesitio_pending_reg'
const STORE = 'uploads'
const MAX_AGE_MS = 24 * 60 * 60 * 1000 // 24 hours

export interface PendingRegUpload {
  email: string
  idFile: Blob
  idExt: string
  selfie: Blob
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

export async function savePendingUpload(record: Omit<PendingRegUpload, 'savedAt'>): Promise<void> {
  try {
    const db = await openDb()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).put({
        ...record,
        email: record.email.trim().toLowerCase(),
        savedAt: Date.now(),
      })
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error ?? new Error('Failed to save pending upload'))
    })
    db.close()
  } catch {
    // Gracefully ignore in restricted/private contexts — user can still upload on Profile & ID
  }
}

export async function loadPendingUpload(email: string | null | undefined): Promise<PendingRegUpload | null> {
  if (!email) return null
  const key = email.trim().toLowerCase()
  try {
    const db = await openDb()
    const item = await new Promise<PendingRegUpload | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly')
      const req = tx.objectStore(STORE).get(key)
      req.onsuccess = () => resolve(req.result as PendingRegUpload | undefined)
      req.onerror = () => reject(req.error ?? new Error('Failed to read pending upload'))
    })
    db.close()
    if (!item) return null
    if (Date.now() - item.savedAt > MAX_AGE_MS) {
      await clearPendingUpload(key)
      return null
    }
    return item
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
