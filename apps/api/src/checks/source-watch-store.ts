import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { judge, type Watch, type WatchDeps, type WatchReport } from './source-watch'
import type { ManualSource, WatchedSource } from './source-watch-sources'

export interface BaselineEntry {
  url: string
  hash: string | null
  savedOn: string | null
  lastFailure?: string
}

export interface BaselineFile {
  sources: Record<string, BaselineEntry>
}

export function loadBaselines(filePath: string): BaselineFile {
  if (!existsSync(filePath)) return { sources: {} }
  const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as Partial<BaselineFile>
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    !parsed.sources ||
    typeof parsed.sources !== 'object'
  ) {
    throw new Error(`Invalid baselines file: ${filePath}`)
  }
  return { sources: { ...parsed.sources } }
}

export function saveBaselines(filePath: string, data: BaselineFile): void {
  const sorted: Record<string, BaselineEntry> = {}
  for (const key of Object.keys(data.sources).sort()) {
    const e = data.sources[key]
    sorted[key] = e.lastFailure
      ? { url: e.url, hash: e.hash, savedOn: e.savedOn, lastFailure: e.lastFailure }
      : { url: e.url, hash: e.hash, savedOn: e.savedOn }
  }
  mkdirSync(dirname(filePath), { recursive: true })
  writeFileSync(filePath, `${JSON.stringify({ sources: sorted }, null, 2)}\n`, 'utf8')
}

export function watchesFromBaselines(
  sources: readonly WatchedSource[],
  baselines: BaselineFile
): Watch[] {
  return sources.map((s) => {
    const saved = baselines.sources[s.citation]
    return {
      id: s.citation,
      citation: s.citation,
      url: s.url,
      lastHash: saved?.hash ?? null,
      lastFailure: saved?.lastFailure ?? null,
    }
  })
}

export function fileWatchDeps(
  filePath: string,
  sources: readonly WatchedSource[],
  baselines: BaselineFile,
  fetchText: WatchDeps['fetchText'],
  today: string
): WatchDeps {
  const urlById = new Map(sources.map((s) => [s.citation, s.url]))

  return {
    fetchText,
    async saveHash(watchId, hash) {
      const prev = baselines.sources[watchId]
      baselines.sources[watchId] = {
        url: urlById.get(watchId) ?? prev?.url ?? '',
        hash,
        savedOn: today,
      }
      saveBaselines(filePath, baselines)
    },
    async saveFailure(watchId, reason) {
      const prev = baselines.sources[watchId]
      const url = urlById.get(watchId) ?? prev?.url ?? ''
      if (reason === null) {
        if (!prev) return
        if (prev.hash === null) {
          delete baselines.sources[watchId]
        } else {
          baselines.sources[watchId] = { url, hash: prev.hash, savedOn: prev.savedOn }
        }
      } else {
        baselines.sources[watchId] = {
          url,
          hash: prev?.hash ?? null,
          savedOn: prev?.savedOn ?? null,
          lastFailure: reason,
        }
      }
      saveBaselines(filePath, baselines)
    },
  }
}

export interface AcceptResult {
  citation: string
  previousHash: string | null
  hash: string
  changed: boolean
}

// Called by hand after a person has reviewed a changed regulation and updated (or confirmed) the rule.
export async function acceptSource(
  citation: string,
  sources: readonly WatchedSource[],
  baselines: BaselineFile,
  filePath: string,
  fetchText: WatchDeps['fetchText'],
  today: string
): Promise<AcceptResult> {
  const source = sources.find((s) => s.citation === citation)
  if (!source) {
    throw new Error(`Unknown eCFR source: "${citation}"`)
  }
  const { text, reason } = await fetchText(source.url)
  const j = judge(text, null, reason)
  if (j.kind === 'could-not-check') {
    throw new Error(`Could not read ${citation}: ${j.reason}`)
  }
  const previousHash = baselines.sources[citation]?.hash ?? null
  baselines.sources[citation] = {
    url: source.url,
    hash: j.hash,
    savedOn: today,
  }
  saveBaselines(filePath, baselines)
  return { citation, previousHash, hash: j.hash, changed: previousHash !== j.hash }
}

export function formatRunSummary(
  reports: readonly WatchReport[],
  manual: readonly ManualSource[]
): string {
  const counts = {
    unchanged: 0,
    changed: 0,
    'first-run': 0,
    'could-not-check': 0,
  }
  for (const r of reports) counts[r.kind] += 1

  const lines: string[] = [
    `eCFR: ${reports.length} checked (${counts.unchanged} unchanged, ${counts.changed} changed, ${counts['first-run']} first-run, ${counts['could-not-check']} could not check)`,
  ]

  const tickets = reports.filter((r) => r.ticket !== null)
  if (tickets.length > 0) {
    lines.push('', 'Tickets to file by hand:')
    for (const r of tickets) {
      lines.push(`- ${r.ticket!.title}`)
      for (const bodyLine of r.ticket!.body.split('\n')) {
        lines.push(`  ${bodyLine}`)
      }
    }
  }

  const suppressed = reports.filter((r) => r.action === 'still-failing')
  if (suppressed.length > 0) {
    lines.push(
      '',
      `Still failing (no new ticket drafted): ${suppressed.map((r) => r.citation).join(', ')}`
    )
  }

  const due = manual.filter((m) => m.due)
  const checkedDates = manual
    .map((m) => m.lastChecked)
    .filter((d): d is string => d !== null)
    .sort()
  const oldest = checkedDates[0] ?? 'none'
  lines.push('', `Manual review: ${due.length} of ${manual.length} due (oldest check: ${oldest})`)
  for (const m of due) {
    lines.push(`- ${m.citations.join(', ')} — ${m.reason}`)
    if (m.url) lines.push(`  Source: ${m.url}`)
  }

  return lines.join('\n')
}
