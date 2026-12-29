import { createHash } from 'node:crypto'

// The watcher's core, for now run by hand. It reports and never edits a rule or opens a ticket: for a change
// or a failed download it hands back the ticket's title and body, and a person files the ticket (owner's
// decision, 2026-12-21). The network and the saved copies are passed in, so the logic is tested on FIXTURE
// text alone, with no database and no internet.

// Below this many characters a download counts as empty or broken, not as a regulation.
export const MIN_TEXT_LENGTH = 50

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
  if (text === null || normalizeSourceText(text).length < MIN_TEXT_LENGTH) {
    return { kind: 'could-not-check', reason: failure }
  }
  const hash = fingerprint(text)
  if (lastHash === null) return { kind: 'first-run', hash }
  return hash === lastHash
    ? { kind: 'unchanged', hash }
    : { kind: 'changed', hash, previousHash: lastHash }
}

export interface Watch {
  id: string
  citation: string
  url: string
  lastHash: string | null
  // Set while the source has been failing to download, so later runs don't draft a repeat ticket.
  lastFailure?: string | null
}

export interface WatchDeps {
  fetchText: (url: string) => Promise<{ text: string | null; reason: string }>
  saveHash: (watchId: string, hash: string) => Promise<void>
  saveFailure?: (watchId: string, reason: string | null) => Promise<void>
}

export type WatchAction = 'none' | 'saved-start' | 'would-save-start' | 'still-failing'

export interface Ticket {
  title: string
  body: string
}

export interface WatchReport {
  citation: string
  kind: Judgement['kind']
  action: WatchAction
  // Present for a change or a failed download: what a person files by hand. Null otherwise.
  ticket: Ticket | null
}

// A change keeps the old saved copy on purpose: the baseline moves only when someone has fixed the rule,
// so an unreviewed change keeps showing until it is dealt with. With dryRun, nothing is saved.
export async function runWatch(
  watches: Watch[],
  deps: WatchDeps,
  opts: { dryRun: boolean }
): Promise<WatchReport[]> {
  const reports: WatchReport[] = []
  for (const w of watches) {
    const { text, reason } = await deps.fetchText(w.url)
    const j = judge(text, w.lastHash, reason)

    if (j.kind === 'unchanged') {
      if (w.lastFailure && !opts.dryRun) await deps.saveFailure?.(w.id, null)
      reports.push({ citation: w.citation, kind: j.kind, action: 'none', ticket: null })
    } else if (j.kind === 'first-run') {
      if (!opts.dryRun) {
        await deps.saveHash(w.id, j.hash)
        if (w.lastFailure) await deps.saveFailure?.(w.id, null)
      }
      reports.push({
        citation: w.citation,
        kind: j.kind,
        action: opts.dryRun ? 'would-save-start' : 'saved-start',
        ticket: null,
      })
    } else if (j.kind === 'changed') {
      if (w.lastFailure && !opts.dryRun) await deps.saveFailure?.(w.id, null)
      reports.push({
        citation: w.citation,
        kind: j.kind,
        action: 'none',
        ticket: {
          title: `[Checks] Source text changed: ${w.citation}`,
          body: `Source: ${w.url}\n\nThe official text differs from the saved copy. A person checks whether the rule is affected.`,
        },
      })
    } else if (w.lastFailure) {
      // Already failing on an earlier run: report it in the summary, but don't draft a repeat ticket.
      reports.push({
        citation: w.citation,
        kind: j.kind,
        action: 'still-failing',
        ticket: null,
      })
    } else {
      if (!opts.dryRun) await deps.saveFailure?.(w.id, j.reason)
      reports.push({
        citation: w.citation,
        kind: j.kind,
        action: 'none',
        ticket: {
          title: `[Checks] Could not check: ${w.citation}`,
          body: `Source: ${w.url}\n\nThe download failed or came back empty (${j.reason}).`,
        },
      })
    }
  }
  return reports
}
