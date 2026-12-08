import { createContext, useContext } from 'react'
import type { AnnouncementCategory, BarangaySettings, FaqItem } from './types'

export const DEFAULT_FAQS: FaqItem[] = [
  {
    q: 'Sino ang maaaring gumawa ng OneSitio account?',
    a: 'Lahat ng residente ng Barangay Talampas na 15 taong gulang pataas. Para sa edad 15–17, puwede ang School ID. Ang head of household ay puwedeng mag-request para sa mga anak o nakatatandang kasama sa bahay.',
  },
  {
    q: 'Paano nabe-verify ang aking account?',
    a: 'I-upload ang litrato ng valid ID at isang selfie. Babasahin ng OCR ang ID para mapabilis ang pag-check, pero ang Kalihim ng Barangay pa rin ang mag-aapruba bago ka makapag-request.',
  },
  {
    q: 'Paano magbayad?',
    a: 'Kapag naaprubahan ang request, puwede kang magbayad online (GCash, Maya, QR Ph, o card) o ng cash sa Barangay Hall. Libre ang Certificate of Indigency.',
  },
  {
    q: 'Ano ang “tamper-evident” ledger?',
    a: 'Bawat alokasyon, koleksyon, at gastos ay naitatala bilang sunod-sunod na block na may SHA-256 hash ng nauna. Kapag may binago, masisira ang chain — at puwede itong i-check ng kahit sino sa Transparency page.',
  },
]

export const DEFAULT_SETTINGS: BarangaySettings = {
  barangay_name: 'Sangguniang Barangay ng Talampas',
  hall_address: 'Barangay Talampas, Bustos, Bulacan 3007',
  office_hours_label: 'Monday – Friday, 8:00 AM – 5:00 PM',
  open_hour: 8,
  close_hour: 17,
  contact_phone: null,
  contact_email: null,
  captain_name: 'Hon. Punong Barangay',
  secretary_name: 'Barangay Secretary',
  treasurer_name: 'Barangay Treasurer',
  faqs: DEFAULT_FAQS,
}

export const announcementCategoryMeta: Record<AnnouncementCategory, { label: string; tone: 'blue' | 'amber' | 'red' | 'green' | 'violet' | 'gray'; icon: string }> = {
  general: { label: 'General', tone: 'blue', icon: 'bi-megaphone' },
  advisory: { label: 'Advisory', tone: 'amber', icon: 'bi-info-circle' },
  emergency: { label: 'Emergency', tone: 'red', icon: 'bi-exclamation-triangle-fill' },
  event: { label: 'Event', tone: 'violet', icon: 'bi-calendar-event' },
  health: { label: 'Health', tone: 'green', icon: 'bi-heart-pulse' },
  assistance: { label: 'Assistance / Ayuda', tone: 'green', icon: 'bi-box2-heart' },
}

export interface SettingsContextValue {
  settings: BarangaySettings
  dbReady: boolean
  refresh: () => Promise<void>
}

export const SettingsContext = createContext<SettingsContextValue>({
  settings: DEFAULT_SETTINGS,
  dbReady: false,
  refresh: async () => {},
})

export function useSettings() {
  return useContext(SettingsContext)
}
