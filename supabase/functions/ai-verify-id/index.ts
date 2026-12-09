// POST /functions/v1/ai-verify-id
//   1. { action: "verify_resident", resident_id } (Staff/Admin only)
//      Downloads the resident's private ID photo and selfie from `resident-docs`,
//      runs Gemini Vision authenticity, AI-generation/tampering detection, face match,
//      and OCR extraction, saves the report to profiles.ai_verification, and returns it.
//      NOTE: Uploads are NEVER auto-rejected; staff always makes the final decision.
//   2. { action: "ocr_scan", image_base64, mime_type } (Any user registering or updating ID)
//      Reads Philippine ID fields with Gemini Vision as an accurate boost/fallback to Tesseract OCR.
//
// Secrets required (set via Supabase Dashboard → Edge Functions → Secrets, or CLI — NEVER put GEMINI_API_KEY in frontend .env):
//   supabase secrets set GEMINI_API_KEY=your_key
//   Optional: supabase secrets set GEMINI_MODEL=gemini-3.5-flash-lite
import { GoogleGenAI } from 'npm:@google/genai'
import { createClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

function adminClient() {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

function guessMime(path: string, blobType?: string): string {
  if (blobType && blobType.startsWith('image/')) return blobType
  const ext = path.split('.').pop()?.toLowerCase()
  if (ext === 'png') return 'image/png'
  if (ext === 'webp') return 'image/webp'
  if (ext === 'pdf') return 'application/pdf'
  return 'image/jpeg'
}

function normalizeApiKey(raw: string): string {
  const trimmed = raw.trim()
  // Support keys pasted as Base64 (e.g. QVEu... -> AQ.... or QUl6... -> AIza...)
  if (!trimmed.startsWith('AQ.') && !trimmed.startsWith('AIza') && /^[A-Za-z0-9+/=]+$/.test(trimmed)) {
    try {
      const decoded = atob(trimmed).trim()
      if (decoded.startsWith('AQ.') || decoded.startsWith('AIza')) return decoded
    } catch {
      // keep trimmed
    }
  }
  return trimmed
}

function getAi() {
  const rawKey = Deno.env.get('GEMINI_API_KEY') || Deno.env.get('AI_API_KEY')
  if (!rawKey) {
    throw new Error('GEMINI_API_KEY is not configured in Supabase secrets. Set GEMINI_API_KEY in Supabase Dashboard → Edge Functions → Secrets.')
  }
  return new GoogleGenAI({ apiKey: normalizeApiKey(rawKey) })
}

const MODEL = () => Deno.env.get('GEMINI_MODEL') || 'gemini-3.5-flash-lite'

function parseJsonSafe<T>(raw: string | undefined): T {
  const cleaned = (raw ?? '{}').trim().replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/```$/i, '').trim()
  return JSON.parse(cleaned) as T
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  try {
    const body = (await req.json().catch(() => ({}))) as {
      action?: string
      resident_id?: string
      image_base64?: string
      mime_type?: string
    }

    // -----------------------------------------------------------------
    // ACTION 1: OCR SCAN (for registration / profile ID upload)
    // -----------------------------------------------------------------
    if (body.action === 'ocr_scan') {
      if (!body.image_base64 || body.image_base64.length > 8_000_000) {
        return json({ error: 'Please provide a valid ID image (under 6 MB).' }, 400)
      }
      const ai = getAi()
      const mimeType = body.mime_type && /^image\/(jpeg|jpg|png|webp)$/i.test(body.mime_type) ? body.mime_type : 'image/jpeg'
      const response = await ai.models.generateContent({
        model: MODEL(),
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: `Extract the identity details from this Philippine government or school ID photo.
Return ONLY valid JSON with these exact keys (use empty string "" if unreadable or not present):
{
  "firstName": "",
  "middleName": "",
  "lastName": "",
  "suffix": "",
  "birthDate": "YYYY-MM-DD or empty string",
  "address": "full address line as printed",
  "idNumber": "ID/PCN/CRN/license number",
  "sex": "Male or Female or empty string",
  "idType": "best match from: Philippine National ID (PhilSys), COMELEC Voter's ID / Certificate, UMID, Driver's License (LTO), Postal ID, Student ID (ages 15–17), Senior Citizen ID, Philippine Passport, or empty string",
  "rawText": "plain text transcription of the ID"
}
Use Title Case for names (e.g. "Juan", "Dela Cruz"). Never invent values not visible on the ID.`,
              },
              { inlineData: { mimeType, data: body.image_base64 } },
            ],
          },
        ],
        config: { responseMimeType: 'application/json', temperature: 0.1 },
      })

      const parsed = parseJsonSafe<Record<string, string>>(response.text)
      return json({ parsed, model: MODEL() })
    }

    // -----------------------------------------------------------------
    // ACTION 2: STAFF AI AUTHENTICITY, TAMPERING & FACE MATCH CHECK
    // -----------------------------------------------------------------
    if (body.action !== 'verify_resident' || !body.resident_id) {
      return json({ error: 'Bad request.' }, 400)
    }

    // Authenticate caller and ensure they are barangay staff
    const userClient = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
      auth: { persistSession: false },
    })
    const { data: auth } = await userClient.auth.getUser()
    if (!auth?.user) return json({ error: 'Please sign in again.' }, 401)

    const admin = adminClient()
    const { data: caller } = await admin.from('profiles').select('role').eq('id', auth.user.id).maybeSingle()
    if (!caller || !['secretary', 'treasurer', 'captain', 'admin'].includes(String(caller.role))) {
      return json({ error: 'Only barangay staff can run AI verification checks.' }, 403)
    }

    const { data: resident, error: resErr } = await admin
      .from('profiles')
      .select('id, first_name, middle_name, last_name, suffix, birth_date, purok, street_address, id_type, id_number, id_image_path, selfie_path')
      .eq('id', body.resident_id)
      .maybeSingle()
    if (resErr || !resident) return json({ error: 'Resident not found.' }, 404)
    if (!resident.id_image_path) return json({ error: 'Resident has not uploaded an ID photo yet.' }, 400)

    // Download private ID and selfie from storage
    const { data: idBlob, error: idErr } = await admin.storage.from('resident-docs').download(resident.id_image_path)
    if (idErr || !idBlob) return json({ error: 'Could not read the resident’s ID file from storage.' }, 500)
    const idBytes = new Uint8Array(await idBlob.arrayBuffer())
    const idBase64 = bytesToBase64(idBytes)
    const idMime = guessMime(resident.id_image_path, idBlob.type)

    let selfiePart: { inlineData: { mimeType: string; data: string } } | null = null
    if (resident.selfie_path) {
      const { data: sBlob } = await admin.storage.from('resident-docs').download(resident.selfie_path)
      if (sBlob) {
        const sBytes = new Uint8Array(await sBlob.arrayBuffer())
        selfiePart = { inlineData: { mimeType: guessMime(resident.selfie_path, sBlob.type), data: bytesToBase64(sBytes) } }
      }
    }

    const declaredName = [resident.first_name, resident.middle_name, resident.last_name, resident.suffix].filter(Boolean).join(' ')
    const declaredAddress = [resident.street_address, resident.purok, 'Talampas, Bustos, Bulacan'].filter(Boolean).join(' ')

    const prompt = `You are an identity-verification assistant helping the Barangay Secretary of Barangay Talampas, Bustos, Bulacan review a resident's uploaded Valid ID${selfiePart ? ' and live Selfie' : ''}.
Your report is advisory only — the Barangay Secretary always makes the final approval decision.

Declared resident details:
- Full Name: ${declaredName || '(blank)'}
- Birth Date: ${resident.birth_date || '(blank)'}
- Address: ${declaredAddress}
- Declared ID Type: ${resident.id_type || '(blank)'}
- Declared ID Number: ${resident.id_number || '(blank)'}

Carefully inspect the attached image(s) for:
1. AI-generated / synthetic image indicators (warped/garbled microtext, nonsensical seals/watermarks, unnatural skin texture, AI-generated portraits, fake Philippine ID layouts).
2. Tampering / spoofing indicators (photoshopped text boxes, mismatched fonts, pasted headshots, photo taken of another phone/computer screen with moire or bezels, black-and-white photocopy, blank/unrelated photo).
3. ID legibility and whether it resembles a genuine Philippine ID (PhilSys, LTO, UMID, Postal, Voter's, Passport, Student ID, Senior Citizen ID).
4. ${selfiePart ? 'Face comparison between the ID photo and the selfie, plus whether the selfie appears to be a live person vs a photo of a screen/printout.' : 'No selfie was uploaded — set face_match to "no_selfie".'}
5. Consistency between what is printed on the ID and the declared profile details above.

Return ONLY valid JSON with this exact structure:
{
  "risk_level": "low | medium | high",
  "verdict": "likely_authentic | needs_closer_check | suspicious",
  "ai_generated_likelihood": "low | medium | high",
  "ai_generated_notes": "short explanation of AI-generation cues or lack thereof",
  "tampering_detected": false,
  "tampering_notes": "short explanation of editing, screen-capture, or spoofing signs",
  "id_valid_appearance": true,
  "detected_id_type": "detected ID type",
  "face_match": "likely_match | uncertain | mismatch | no_selfie",
  "face_match_notes": "short explanation comparing the ID photo and selfie",
  "profile_match": "match | partial | mismatch",
  "profile_match_notes": "short comparison of printed name, birth date, ID number, and address against declared details",
  "extracted": {
    "full_name": "",
    "birth_date": "",
    "id_number": "",
    "address": ""
  },
  "findings": ["concise bullet point 1", "concise bullet point 2"],
  "recommendation": "clear 1-2 sentence guidance for the Barangay Secretary"
}`

    const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [
      { text: prompt },
      { text: 'Image 1 — Uploaded Valid ID:' },
      { inlineData: { mimeType: idMime, data: idBase64 } },
    ]
    if (selfiePart) {
      parts.push({ text: 'Image 2 — Uploaded Resident Selfie:' }, selfiePart)
    }

    const ai = getAi()
    const response = await ai.models.generateContent({
      model: MODEL(),
      contents: [{ role: 'user', parts }],
      config: { responseMimeType: 'application/json', temperature: 0.1 },
    })

    const report = parseJsonSafe<Record<string, unknown>>(response.text)
    const checkedAt = new Date().toISOString()
    const savedPayload = {
      ...report,
      model: MODEL(),
      checked_at: checkedAt,
      checked_by: auth.user.id,
    }

    // Best-effort persist to profiles.ai_verification (still succeeds even if ai_and_admin.sql wasn't run yet)
    const { error: saveErr } = await admin
      .from('profiles')
      .update({ ai_verification: savedPayload, ai_checked_at: checkedAt })
      .eq('id', resident.id)

    return json({ report: savedPayload, saved: !saveErr, save_note: saveErr?.message ?? null })
  } catch (e) {
    console.error('ai-verify-id error', e)
    const message = e instanceof Error ? e.message : 'AI verification error'
    const status = message.includes('GEMINI_API_KEY') ? 503 : 500
    return json({ error: message }, status)
  }
})
