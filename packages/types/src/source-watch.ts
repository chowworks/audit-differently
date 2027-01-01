/** A source the weekly check flagged: its text differs from the saved copy, or it could not be read (#228). */
export interface SourceFlag {
  citation: string
  url: string
  status: 'changed' | 'could-not-check'
  /** The fingerprint of the changed text, sent back to mark exactly that change reviewed. */
  hash: string | null
  reason: string | null
  checkedAt: string
}

/** Admin tools → Rule sets: what the weekly check of the official sources found. */
export interface SourceWatchDto {
  /** How many sources are watched. */
  sources: number
  /** The latest check of any source, or null before the first one. */
  checkedAt: string | null
  flags: SourceFlag[]
}
