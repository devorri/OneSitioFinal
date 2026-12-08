// Turns raw OCR text from a Philippine ID into structured form fields.
// Supports PhilSys National ID, LTO Driver's License, UMID, Postal ID, Passport,
// COMELEC Voter's ID/Certificate, Senior Citizen ID, and Student IDs.
import { appNow } from './clock'

export interface ParsedId {
  firstName: string
  middleName: string
  lastName: string
  suffix: string
  birthDate: string // YYYY-MM-DD
  address: string
  idNumber: string
  sex: '' | 'Male' | 'Female'
  idType: string
}

const MONTHS: Record<string, number> = {
  JAN: 1, JANUARY: 1, ENERO: 1,
  FEB: 2, FEBRUARY: 2, PEBRERO: 2,
  MAR: 3, MARCH: 3, MARSO: 3,
  APR: 4, APRIL: 4, ABRIL: 4,
  MAY: 5, MAYO: 5,
  JUN: 6, JUNE: 6, HUNYO: 6,
  JUL: 7, JULY: 7, HULYO: 7,
  AUG: 8, AUGUST: 8, AGOSTO: 8,
  SEP: 9, SEPT: 9, SEPTEMBER: 9, SETYEMBRE: 9,
  OCT: 10, OCTOBER: 10, OKTUBRE: 10,
  NOV: 11, NOVEMBER: 11, NOBYEMBRE: 11,
  DEC: 12, DECEMBER: 12, DISYEMBRE: 12,
}
const MONTH_RE = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join('|')

const LABELS = {
  last: /\b(APEL[YI1L]DO|LAST\s*NAME|SURNAME|FAMILY\s*NAME)\b/i,
  given: /\b(MGA\s*PANGALAN|GIVEN\s*NAMES?|FIRST\s*NAME)\b/i,
  middle: /\b(GITNANG\s*APEL[YI1L]DO|MIDDLE\s*NAME)\b/i,
  fullName: /\b(PANGALAN|FULL\s*NAME|STUDENT\s*NAME|NAME)\b/i,
  dob: /\b(KAPANGANAKAN|DATE\s*OF\s*BIRTH|BIRTH\s*DATE|BIRTHDATE|BIRTHDAY|B-?DAY|DOB)\b/i,
  address: /\b(TIRAHAN|ADDRESS|RESIDENCE)\b/i,
  sex: /\b(KASARIAN|SEX|GENDER)\b/i,
  idNo: /\b(ID\s*(NUMBER|NO\.?)|PCN|PSN|CRN|PRN|VIN|LICENSE\s*NO\.?|PASSPORT\s*NO\.?|STUDENT\s*(ID|NO\.?)|OSCA\s*ID)\b/i,
}

const LABEL_WORDS =
  /\b(GITNANG\s*APEL[YI1L]DO|APEL[YI1L]DO|LAST\s*NAMES?|FIRST\s*NAMES?|MIDDLE\s*NAMES?|GIVEN\s*NAMES?|SURNAME|FAMILY\s*NAME|MGA\s*PANGALAN|FULL\s*NAME|STUDENT\s*NAME|PANGALAN|NAMES?|PETSA\s*NG\s*KAPANGANAKAN|KAPANGANAKAN|DATE\s*OF\s*BIRTH|BIRTH\s*DATE|BIRTHDATE|BIRTHDAY|B-?DAY|DOB|TIRAHAN|ADDRESS|RESIDENCE|KASARIAN|SEX|GENDER|NATIONALITY|CITIZENSHIP)\b/gi

const ANY_LABEL =
  /\b(APEL[YI1L]DO|LAST\s*NAME|SURNAME|PANGALAN|NAMES?|KAPANGANAKAN|DATE\s*OF|BIRTH|DOB|B-?DAY|TIRAHAN|ADDRESS|KASARIAN|SEX|GENDER|CITIZENSHIP|NATIONALITY|BLOOD|HEIGHT|WEIGHT|EXP|EXPIRY|EXPIRATION|VALID|ISSUE|SIGNATURE|LAGDA|PRN|PCN|PSN|CRN|VIN|[1I]D\s*(NUMBER|NO)|LICENSE\s*NO|STUDENT\s*NO)\b/i

const NOISE_PHRASE =
  /\b(REPUBLI[CK]\s+OF\s+THE\s+PHILIPPINES|REPUBLIKA\s+NG\s+PILIPINAS|PAMBANSANG\s+PAGKAKAKILANLAN|PHILIPPINE\s+IDENTIFICATION\s+CARD|UNIFIED\s+MULTI-?PURPOSE\s+ID|LAND\s+TRANSPORTATION\s+OFFICE|DEPARTMENT\s+OF\s+TRANSPORTATION|COMMISSION\s+ON\s+ELECTIONS|PHILIPPINE\s+POSTAL\s+CORPORATION|OFFICE\s+FOR\s+SENIOR\s+CITIZENS\s+AFFAIRS|SPECIMEN|SAMPLE)\b/gi

const ADDRESS_ABBR = new Set(['ST', 'RD', 'NO', 'DR', 'AVE', 'BLK', 'LOT', 'PH', 'PRK', 'BRGY'])
const SUFFIXES = new Set(['JR', 'JR.', 'SR', 'SR.', 'II', 'III', 'IV', 'V'])
const PARTICLES = new Set(['DE', 'DEL', 'DELA', 'DELOS', 'DELAS', 'LOS', 'LAS', 'LA', 'SAN', 'STA', 'STA.', 'STO', 'STO.', 'SANTA', 'SANTO', 'DI', 'VAN', 'VON', 'MC'])
const ROMAN_PUROK: Record<string, string> = { I: '1', II: '2', III: '3', IV: '4', V: '5', VI: '6', VII: '7' }

/** Auto-detects the Philippine ID type from OCR text. */
export function detectIdType(raw: string): string {
  const u = raw.toUpperCase()
  if (/PHILSYS|PAMBANSANG\s+PAGKAKAKILANLAN|PHILIPPINE\s+IDENTIFICATION|\b\d{4}-\d{4}-\d{4}-\d{4}\b/.test(u)) {
    return 'Philippine National ID (PhilSys)'
  }
  if (/LAND\s+TRANSPORTATION|DRIVER['’]?S?\s+LICENSE|\b[A-Z]\d{2}-\d{2}-\d{6}\b/.test(u)) {
    return "Driver's License (LTO)"
  }
  if (/UNIFIED\s+MULTI|UMID|\bCRN[-\s]?\d{4}-\d{7}-\d\b/.test(u)) {
    return 'UMID'
  }
  if (/POSTAL\s+ID|PHLPOST|PHILIPPINE\s+POSTAL|\bPRN\b/.test(u)) {
    return 'Postal ID'
  }
  if (/PASSPORT|PASAPORTE|P<PHL/.test(u)) {
    return 'Philippine Passport'
  }
  if (/COMELEC|COMMISSION\s+ON\s+ELECTIONS|VOTER['’]?S?\s+(ID|CERT)|\bVIN\b/.test(u)) {
    return "COMELEC Voter's ID / Certificate"
  }
  if (/SENIOR\s+CITIZEN|OSCA/.test(u)) {
    return 'Senior Citizen ID'
  }
  if (/STUDENT\s+(ID|NO|NUMBER)|SCHOOL\s+ID|LRN\b|GRADE\s+\d|UNIVERSITY|COLLEGE|HIGH\s+SCHOOL/.test(u)) {
    return 'Student ID (ages 15–17)'
  }
  return ''
}

/** Fixes common OCR slips while keeping line breaks intact. */
function normalize(raw: string) {
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/[“”"«»_~©®]/g, ' ')
    // Separate jammed bilingual slashes like "Apelyido/Last" or "Pangalan|Name"
    .replace(/([A-Za-z])[/|]([A-Za-z])/g, '$1 / $2')
    // Common letter/digit OCR confusions in months and years
    .replace(/(\d)\s*0CT\b/gi, '$1 OCT')
    .replace(/\b0CT\b/gi, 'OCT')
    .replace(/\bN0V\b/gi, 'NOV')
    .replace(/\b[1lI]9(\d{2})\b/g, '19$1')
    .replace(/\b20(\d)[OQD]\b/g, '20$10')
    .replace(/\b19(\d)[OQD]\b/g, '19$10')
    .replace(/\b(\d{4})[O](\d)\b/g, '$10$2')
    .replace(/[ \t]+/g, ' ')
}

/** Keeps plausible name tokens: handles uppercase & title-case OCR output cleanly. */
function cleanName(s: string) {
  return s
    .replace(LABEL_WORDS, ' ')
    .replace(NOISE_PHRASE, ' ')
    .replace(/[^A-Za-zÑñ.,' -]/g, ' ')
    .split(/\s+/)
    .filter((t) => {
      const core = t.replace(/[.,'-]/g, '')
      if (!core) return false
      if (core.length === 1) return /^[A-Za-zÑñ]\.?$/.test(t)
      // Reject noisy mixed-case gibberish like "aBcD", accept UPPERCASE or TitleCase
      return /^[A-ZÑ][A-ZÑ'.-]*$/.test(t) || /^[A-ZÑ][a-zñ'.-]+$/.test(t)
    })
    .join(' ')
    .toUpperCase()
    .trim()
}

function cleanAddressLine(line: string) {
  const tokens = line
    .replace(LABEL_WORDS, ' ')
    .replace(NOISE_PHRASE, ' ')
    .replace(/[^A-Za-z0-9Ññ.,#'\-/ ]/g, ' ')
    .split(/\s+/)
    .filter((t) => {
      const core = t.replace(/[.,]/g, '')
      if (!core || /^[-/#']+$/.test(core)) return false
      if (/\d/.test(core)) return true
      if (/^[A-ZÑ'-]{2,}$/.test(core)) return core.length > 2 || ADDRESS_ABBR.has(core) || core in ROMAN_PUROK
      return /^[A-ZÑ][a-zñ]{2,}$/.test(core)
    })
  return tokens.join(' ')
}

const PROVINCES =
  /\b(BULACAN|PAMPANGA|METRO MANILA|NCR|RIZAL|CAVITE|LAGUNA|BATANGAS|NUEVA ECIJA|TARLAC|ZAMBALES|BATAAN|PANGASINAN|QUEZON|AURORA|CEBU|DAVAO(?: DEL (?:SUR|NORTE))?|ILOILO|NEGROS (?:OCCIDENTAL|ORIENTAL)|LEYTE|ALBAY|CAMARINES (?:SUR|NORTE)|BENGUET|ILOCOS (?:NORTE|SUR)|LA UNION|ISABELA|CAGAYAN|PALAWAN|BOHOL|MISAMIS (?:ORIENTAL|OCCIDENTAL))\b/gi

function cleanAddress(parts: string[]) {
  let joined = parts
    .map(cleanAddressLine)
    .filter(Boolean)
    .join(', ')
    .replace(/\s+,/g, ',')
    .replace(/,(\s*,)+/g, ',')
  const hits = [...joined.matchAll(PROVINCES)]
  const last = hits[hits.length - 1]
  if (last && last.index !== undefined) joined = joined.slice(0, last.index + last[0].length)
  return joined.replace(/^[,\s]+|[,\s]+$/g, '').trim()
}

/** Lines holding the value after a label: the rest of the same line, then the next non-label line(s). */
function partsAfter(lines: string[], re: RegExp, opts: { take?: number; exclude?: RegExp; stop?: RegExp } = {}) {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const m = line.match(re)
    if (!m || (opts.exclude && opts.exclude.test(line))) continue
    const out: string[] = []
    const rest = line
      .slice((m.index ?? 0) + m[0].length)
      .replace(LABEL_WORDS, ' ')
      .replace(/^[\s:/.,|-]+/, '')
    if (/[A-Za-z0-9]{2,}/.test(rest)) out.push(rest.trim())
    const take = opts.take ?? 1
    for (let j = i + 1; j < lines.length && out.length < take; j++) {
      const next = lines[j].trim()
      if (!next) continue
      if (ANY_LABEL.test(next) && !/\d{4}/.test(next)) break
      if (opts.stop && opts.stop.test(next)) break
      out.push(next)
    }
    if (out.length) return out
  }
  return []
}

const valueAfter = (lines: string[], re: RegExp, opts: { take?: number; exclude?: RegExp } = {}) =>
  partsAfter(lines, re, opts).join(' ')

function toIsoDate(y: number, m: number, d: number) {
  if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return ''
  const date = new Date(y, m - 1, d)
  if (date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d) return ''
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

/** All dates found in a string, as YYYY-MM-DD strings. */
export function findDates(s: string): string[] {
  const out: string[] = []
  const t = s.toUpperCase().replace(/[,.]/g, ' ')
  let m: RegExpExecArray | null

  // 15 JAN 1998 / 15-JAN-1998 / 15/JAN/1998
  const reDMY = new RegExp(`\\b(\\d{1,2})[\\s/-]+(${MONTH_RE})[\\s/-]+(19\\d{2}|20\\d{2})\\b`, 'g')
  while ((m = reDMY.exec(t))) out.push(toIsoDate(+m[3], MONTHS[m[2]], +m[1]))

  // JAN 15 1998 / JANUARY 5, 2001 / MAY-04-1999
  const reMDY = new RegExp(`\\b(${MONTH_RE})[\\s/-]+(\\d{1,2})[\\s/-]+(19\\d{2}|20\\d{2})\\b`, 'g')
  while ((m = reMDY.exec(t))) out.push(toIsoDate(+m[3], MONTHS[m[1]], +m[2]))

  // 1998 JAN 15 / 1998-JAN-15
  const reYMonD = new RegExp(`\\b(19\\d{2}|20\\d{2})[\\s/-]+(${MONTH_RE})[\\s/-]+(\\d{1,2})\\b`, 'g')
  while ((m = reYMonD.exec(t))) out.push(toIsoDate(+m[1], MONTHS[m[2]], +m[3]))

  // 1998/05/15 or 1998-05-15 or 1998.05.15
  const reYMD = /\b(19\d{2}|20\d{2})[/.-](\d{1,2})[/.-](\d{1,2})\b/g
  while ((m = reYMD.exec(s))) out.push(toIsoDate(+m[1], +m[2], +m[3]))

  // 05/15/1998 or 15/05/1998 (PH uses MM/DD/YYYY first, falls back to DD/MM/YYYY)
  const reNum = /\b(\d{1,2})[/.-](\d{1,2})[/.-](19\d{2}|20\d{2})\b/g
  while ((m = reNum.exec(s))) out.push(toIsoDate(+m[3], +m[1], +m[2]) || toIsoDate(+m[3], +m[2], +m[1]))

  return [...new Set(out.filter(Boolean))]
}

function plausibleBirth(iso: string) {
  const y = +iso.slice(0, 4)
  return y >= 1900 && y <= appNow().getFullYear() - 1
}

/** "MARIA CLARA SANTOS DELA CRUZ JR" → first / middle / last / suffix (Filipino order: given, middle, last). */
export function splitFullName(full: string) {
  let tokens = full.toUpperCase().split(/\s+/).filter(Boolean)
  let suffix = ''
  if (tokens.length > 1 && SUFFIXES.has(tokens[tokens.length - 1])) suffix = tokens.pop()!.replace('.', '')
  if (tokens.length === 0) return { first: '', middle: '', last: '', suffix }
  if (tokens.length === 1) return { first: tokens[0], middle: '', last: '', suffix }

  let start = tokens.length - 1
  while (start - 1 > 0 && PARTICLES.has(tokens[start - 1])) start--
  const last = tokens.slice(start).join(' ')
  tokens = tokens.slice(0, start)

  let middle = ''
  if (tokens.length >= 3 || (tokens.length === 2 && /^[A-Z]\.?$/.test(tokens[1]))) {
    let mStart = tokens.length - 1
    while (mStart - 1 > 0 && PARTICLES.has(tokens[mStart - 1])) mStart--
    middle = tokens.slice(mStart).join(' ')
    tokens = tokens.slice(0, mStart)
  }
  return { first: tokens.join(' '), middle, last, suffix }
}

/** "JUAN SANTOS" (given + middle, as on LTO licenses) → first JUAN, middle SANTOS */
export function splitGivenMiddle(s: string) {
  const tokens = s.toUpperCase().split(/\s+/).filter(Boolean)
  let suffix = ''
  if (tokens.length > 1 && SUFFIXES.has(tokens[tokens.length - 1])) suffix = tokens.pop()!.replace('.', '')
  if (tokens.length < 2) return { first: tokens.join(' '), middle: '', suffix }
  let mStart = tokens.length - 1
  while (mStart - 1 > 0 && PARTICLES.has(tokens[mStart - 1])) mStart--
  return { first: tokens.slice(0, mStart).join(' '), middle: tokens.slice(mStart).join(' '), suffix }
}

export function extractIdNumber(text: string): string {
  const t = text.toUpperCase()
  const candidates = (t.match(/\d[\d -]{7,24}\d/g) ?? []).map((c) => c.replace(/\s+/g, ''))
  const patterns = [
    /^\d{4}-\d{4}-\d{4}-\d{4}$/, // PhilSys PCN
    /^\d{4}-\d{4}-\d{4}$/,       // 12-digit ID
    /^\d{4}-\d{7}-\d$/,          // UMID CRN
    /^\d{2}-\d{7}-\d$/,          // SSS
  ]
  for (const re of patterns) {
    const hit = candidates.find((c) => re.test(c))
    if (hit) return hit
  }
  // 16 digits with spaces (PhilSys OCR missed dashes)
  const philsysSpaced = t.match(/\b(\d{4})[\s.-](\d{4})[\s.-](\d{4})[\s.-](\d{4})\b/)
  if (philsysSpaced) return `${philsysSpaced[1]}-${philsysSpaced[2]}-${philsysSpaced[3]}-${philsysSpaced[4]}`

  const lto = t.match(/\b[A-Z]\d{2}[- ]?\d{2}[- ]?\d{6}\b/)
  if (lto) return lto[0].replace(/\s+/g, '-')

  const postal = t.match(/\bPRN\s*[:#-]?\s*([A-Z0-9-]{8,20})\b/)
  if (postal) return postal[1]

  const passport = t.match(/\b[A-Z]{1,2}\d{7}[A-Z]?\b/)
  if (passport) return passport[0]

  const labeled = valueAfter(text.split('\n'), LABELS.idNo).toUpperCase().match(/[A-Z0-9-]{5,}/)
  if (labeled && /\d/.test(labeled[0])) return labeled[0]

  const plain = candidates.find((c) => /^\d{9,16}$/.test(c.replace(/-/g, '')) && !/^(19|20)\d{2}$/.test(c))
  return plain ?? ''
}

export const titleCase = (s: string) =>
  s.toLowerCase().replace(/(^|[\s\-'.])([a-zñ])/g, (_, p: string, c: string) => p + c.toUpperCase())

export function parseIdText(raw: string): ParsedId {
  const text = normalize(raw)
  const lines = text
    .split('\n')
    .map((l) => l.replace(NOISE_PHRASE, ' ').replace(/\s+/g, ' ').trim())
    .filter((l) => l.length >= 2)

  // ---- names ----
  let last = cleanName(valueAfter(lines, LABELS.last, { exclude: LABELS.middle }))
  let first = cleanName(valueAfter(lines, LABELS.given))
  let middle = cleanName(valueAfter(lines, LABELS.middle))
  let suffix = ''

  // LTO / comma-separated style: "LAST NAME, FIRST NAME, MIDDLE NAME" header + "DELA CRUZ, JUAN SANTOS"
  const ltoHeader = lines.findIndex((l) => /LAST\s*NAME\s*,\s*FIRST/i.test(l))
  if (ltoHeader >= 0) {
    const valueLine = lines.slice(ltoHeader + 1, ltoHeader + 5).find((l) => l.includes(','))
    if (valueLine) {
      const [l, rest = ''] = valueLine.split(',', 2)
      last = cleanName(l)
      const parts = splitGivenMiddle(cleanName(rest))
      first = parts.first
      middle = parts.middle
      suffix = parts.suffix
    }
  }

  // Fallback comma name line like "DELA CRUZ, JUAN SANTOS" when no separate labels matched
  if (!first && !last) {
    const commaLine = lines.find(
      (l) => !ANY_LABEL.test(l) && !/\d/.test(l) && /^[A-ZÑ][A-ZÑ\s'-]{1,25},\s*[A-ZÑ][A-ZÑ\s'.-]{2,35}$/.test(l),
    )
    if (commaLine) {
      const [l, rest = ''] = commaLine.split(',', 2)
      last = cleanName(l)
      const parts = splitGivenMiddle(cleanName(rest))
      first = parts.first
      middle = parts.middle
      suffix = parts.suffix
    }
  }

  if (!first && !last) {
    const full = cleanName(valueAfter(lines, LABELS.fullName, { exclude: /APEL[YI1L]DO|LAST|FIRST|MIDDLE|GIVEN|SURNAME/i }))
    if (full) {
      const parts = splitFullName(full)
      first = parts.first
      middle = parts.middle
      last = parts.last
      suffix = parts.suffix
    }
  } else if (first) {
    const tail = first.split(' ').pop() ?? ''
    if (SUFFIXES.has(tail) && first.includes(' ')) {
      suffix = tail.replace('.', '')
      first = first.slice(0, -tail.length).trim()
    }
  }

  // ---- birth date ----
  let birthDate: string
  const dobValue = valueAfter(lines, LABELS.dob, { take: 2 })
  const labeled = findDates(dobValue).filter(plausibleBirth)
  if (labeled.length) {
    birthDate = labeled[0]
  } else {
    const dates = lines
      .filter((l) => !/(EXP|VALID|ISSUE|ISSUED)/i.test(l))
      .flatMap((l) => findDates(l))
      .filter(plausibleBirth)
      .sort()
    birthDate = dates[0] ?? ''
  }

  // ---- sex ----
  const sexLine = (valueAfter(lines, LABELS.sex) + ' ' + lines.join(' ')).toUpperCase()
  const sex: ParsedId['sex'] = /\bFEMALE\b|\bBABAE\b/.test(sexLine) ? 'Female' : /\bMALE\b|\bLALAKI\b/.test(sexLine) ? 'Male' : ''

  // ---- address ----
  let address = cleanAddress(
    partsAfter(lines, LABELS.address, {
      take: 3,
      stop: /^\W*\d[\d\s-]{7,}\d\W*$|\d{4}-\d{3,4}-\d|\b(PRN|PCN|PSN|CRN|VIN|[1I]D\s*(NUMBER|NO)|LICENSE\s*NO|EXP)/i,
    }).map((l) => l.split(/\b(CITIZENSHIP|FILIPINO|SAMPLE|SPECIMEN)\b/i)[0]),
  )

  // Fallback: if no "Address" label was read, look for a line mentioning Talampas / Bustos / Bulacan / Purok
  if (!address) {
    const addrIdx = lines.findIndex((l) => /\b(TALAMPAS|BUSTOS|BULACAN|PUROK|PRK)\b/i.test(l))
    if (addrIdx >= 0) {
      address = cleanAddress(lines.slice(addrIdx, addrIdx + 2))
    }
  }

  return {
    firstName: titleCase(first),
    middleName: titleCase(middle),
    lastName: titleCase(last),
    suffix: suffix ? titleCase(suffix) : '',
    birthDate,
    address: titleCase(address),
    idNumber: extractIdNumber(text),
    sex,
    idType: detectIdType(raw),
  }
}

/**
 * Maps an ID address onto the registration form (house no. + purok dropdown), and checks if it's in Talampas.
 * Handles "595 PUROK 6 TALAMPAS", "PRK VI TALAMPAS", "BLK 3 LOT 5 P-4 TALAMPAS, BUSTOS, BULACAN".
 */
export function addressToForm(address: string, puroks: string[]) {
  const up = address.toUpperCase()
  let purok = ''
  const numMatch = up.match(/\b(?:PUROK|PRK\.?|P)\s*[-#.]?\s*([1-7])\b/)
  const romanMatch = !numMatch ? up.match(/\b(?:PUROK|PRK\.?)\s*[-#.]?\s*(VII|VI|IV|V|III|II|I)\b/) : null
  const digit = numMatch?.[1] ?? (romanMatch ? ROMAN_PUROK[romanMatch[1]] : '')
  if (digit) purok = puroks.find((p) => p.toUpperCase() === `PUROK ${digit}`) ?? ''

  const cut = address.search(/\b(PUROK|PRK|SITIO|BRGY|BARANGAY|TALAMPAS|BUSTOS)\b/i)
  const before = (cut === -1 ? address : address.slice(0, cut)).replace(/[\s,]+$/, '').trim()

  const blkLot = before.match(/\b(BLK\.?\s*\d+\s*LOT\s*\d+[A-Z]?)\b/i)
  const h = before.match(/(?:^|\s)(?:NO\.?\s*|#)?(\d+[A-Z]?(?:[-/][0-9A-Z]+)?)\b/i)
  const houseNo = blkLot ? blkLot[1].replace(/\./g, '').replace(/\s+/g, ' ').toUpperCase().slice(0, 15) : h ? h[1].toUpperCase() : ''

  return { purok, houseNo, inTalampas: /\bTALAMPAS\b/.test(up) }
}
