import { createHash } from 'node:crypto'

// The comparing part of the source watch (#228): plain code, no AI. The network is passed in, so the logic is tested
// on FIXTURE text alone, with no database and no internet.

/** Downloads one source: its legal text, or why it could not be read. */
export type ReadSource = (url: string) => Promise<{ text: string | null; reason: string }>

// Below this many characters a download counts as empty or broken, not as a regulation — except a removed
// section that explicitly reads "[Reserved]".
export const MIN_TEXT_LENGTH = 50
const RESERVED_SECTION = /\[reserved\]/i

// The named character codes legal text uses. One not listed stays as written.
const NAMED = new Map(
  Object.entries({
    nbsp: ' ',
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    sect: '§',
    para: '¶',
    ndash: '–',
    mdash: '—',
    lsquo: '‘',
    rsquo: '’',
    ldquo: '“',
    rdquo: '”',
    hellip: '…',
    bull: '•',
    middot: '·',
    deg: '°',
    cent: '¢',
    frac12: '½',
    frac14: '¼',
    frac34: '¾',
  })
)

/** "&sect;", "&#167;" and "&#xA7;" all read "§". One pass, so "&amp;sect;" stays the text "&sect;". */
function decodeCharacters(text: string): string {
  return text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (whole, hex, dec, name) => {
    if (name) return NAMED.get(name) ?? whole
    const code = hex ? parseInt(hex, 16) : parseInt(dec, 10)
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole
  })
}

// Only the characters count: tags and their attributes go (eCFR's date placeholder sits in one), character codes
// are read, and every space goes, since a link added mid-sentence or new line breaks would otherwise move one.
export function normalizeSourceText(raw: string): string {
  return decodeCharacters(raw.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, '')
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
