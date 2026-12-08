# AI ID Authenticity, Face Match & Smart OCR Setup (Gemini Vision)

OneSitio uses **Google Gemini Vision** inside a Supabase Edge Function (`ai-verify-id`) to help Barangay Staff verify uploaded resident IDs and selfies:

- Detects **AI-generated / synthetic images**, photoshopped text, screen photos, and photocopies
- Compares the **ID photo against the live selfie** (`likely_match`, `uncertain`, `mismatch`)
- Cross-checks the printed name, birth date, ID number, and address against the resident's profile
- Provides an optional **AI Smart Read** boost during resident ID upload when in-browser OCR misses fields

**Important:** Resident uploads are **always accepted** into the system even if AI flags something or the API key isn't configured yet — the **Barangay Secretary / Admin** always reviews the AI report and makes the final Approve / Return decision.

> **Security:** Never put `GEMINI_API_KEY` in `.env` with a `VITE_` prefix or in any `src/` file. It lives only in Supabase Edge Function secrets.

## 1. Run the SQL update
Supabase Dashboard → **SQL Editor** → run `supabase/ai_and_admin.sql` (adds `profiles.ai_verification` and `profiles.ai_checked_at`).

## 2. Get a Gemini API key
1. Open [Google AI Studio](https://aistudio.google.com/apikey)
2. Click **Create API key** and copy the key (`AIza...`)

## 3. Set the secret & deploy the Edge Function
```bash
supabase secrets set GEMINI_API_KEY=AIzaSyXXXXXXXXXXXX
supabase functions deploy ai-verify-id
```

Optional: to pin a specific Gemini model instead of `gemini-flash-latest`:
```bash
supabase secrets set GEMINI_MODEL=gemini-2.5-flash
```

## 4. Test it
1. Log in as a **Staff / Admin** account → go to **Residents & verification** (`/staff/residents`).
2. Open any resident with an uploaded ID and click **Run AI authenticity check**.
3. The AI report appears with risk level, AI-generation check, tampering check, face match, extracted ID data, and findings — and saves automatically to the resident's record.
