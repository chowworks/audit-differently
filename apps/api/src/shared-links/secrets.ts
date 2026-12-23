import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'

/**
 * The secrets of a shared link (#236). Each is random and only its SHA-256 is kept: the link's token (in its address),
 * the emailed code (hashed with its own access row's id, so two rows' codes never share a hash) and the session the
 * browser holds once the code is entered.
 */
export const newToken = () => randomBytes(32).toString('base64url')

/** Six digits, any of a million, leading zeros kept. */
export const newCode = () => String(randomInt(0, 1_000_000)).padStart(6, '0')

export const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')

export const codeHash = (accessId: string, code: string) => sha256(`${accessId}:${code}`)

/** Whether two hex hashes are the same, in constant time. */
export function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a, 'hex')
  const y = Buffer.from(b, 'hex')
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y)
}

/** A token or session as it reaches us: base64url of 32 bytes, nothing else (anything else is never looked up). */
export const wellFormed = (s: unknown): s is string =>
  typeof s === 'string' && /^[A-Za-z0-9_-]{43}$/.test(s)

/**
 * "jordan@example.org" as "jor•••@example.org": enough for the person to know which inbox to look in. A name of
 * four letters or fewer keeps only its first, so at least three are always hidden.
 */
export function emailHint(email: string): string {
  const at = email.lastIndexOf('@')
  if (at < 1) return '•••'
  return `${email.slice(0, at > 4 ? 3 : 1)}•••${email.slice(at)}`
}
