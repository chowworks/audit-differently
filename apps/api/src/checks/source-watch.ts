import { createHash } from 'node:crypto'

// The comparing part of the source watch (#228): plain code, no AI. The network is passed in, so the logic is tested
// on FIXTURE text alone, with no database and no internet.

/** Downloads one source: its legal text, or why it could not be read. */
export type ReadSource = (url: string) => Promise<{ text: string | null; reason: string }>

// Below this many characters a download counts as empty or broken, not as a regulation — except a removed
// section that explicitly reads "[Reserved]".
export const MIN_TEXT_LENGTH = 50
const RESERVED_SECTION = /\[reserved\]/i

// Strips tags and their attributes (eCFR's date placeholder sits in one), entities and extra spaces,
// so a reformatting is not a change.
export function normalizeSourceText(raw: string): string {
  return raw
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
}

export function fingerprint(raw: string): string {
  return createHash('sha256').update(normalizeSourceText(raw)).digest('hex')
}

export type Judgement =
  | { kind: 'first-run'; hash: string }
  | { kind: 'unchanged'; hash: string }
  | { kind: 'changed'; hash: string; previousHash: string }
  | { kind: 'could-not-check'; reason: string }

export function judge(
  text: string | null,
  lastHash: string | null,
  failure = 'empty or too short'
): Judgement {
  const why = failure || 'empty or too short'
  const clean = text === null ? '' : normalizeSourceText(text)
  if (text === null || (clean.length < MIN_TEXT_LENGTH && !RESERVED_SECTION.test(clean))) {
    return { kind: 'could-not-check', reason: why }
  }
  const hash = fingerprint(text)
  if (lastHash === null) return { kind: 'first-run', hash }
  return hash === lastHash
    ? { kind: 'unchanged', hash }
    : { kind: 'changed', hash, previousHash: lastHash }
}
