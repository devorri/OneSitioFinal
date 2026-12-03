/* ---------------------------------------------------------------------
   Password rules: 8+ chars with uppercase, lowercase, number and symbol
   --------------------------------------------------------------------- */
export const PASSWORD_RULES = [
  { key: 'length', label: 'At least 8 characters', test: (p: string) => p.length >= 8 },
  { key: 'upper', label: 'One uppercase letter (A–Z)', test: (p: string) => /[A-Z]/.test(p) },
  { key: 'lower', label: 'One lowercase letter (a–z)', test: (p: string) => /[a-z]/.test(p) },
  { key: 'number', label: 'One number (0–9)', test: (p: string) => /\d/.test(p) },
  { key: 'special', label: 'One special character (! @ # $ % & * ?)', test: (p: string) => /[^A-Za-z0-9\s]/.test(p) },
  { key: 'space', label: 'No spaces', test: (p: string) => p.length > 0 && !/\s/.test(p) },
] as const

/** null when the password passes every rule, otherwise the first failing rule's message */
export function passwordError(p: string) {
  if (!p) return 'Enter a password'
  const fail = PASSWORD_RULES.find((r) => !r.test(p))
  return fail ? `Password needs: ${fail.label.toLowerCase()}` : null
}
