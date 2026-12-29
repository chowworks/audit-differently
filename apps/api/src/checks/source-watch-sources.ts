import type { RuleSet } from '@ad/types'

// What the watcher reads: the eCFR sections the rule sets cite. Written out by hand, because a rule may cite
// more sections than it links to; the spec fails when a rule cites one that is not here. Sources with no
// clean feed (Delaware Code, executive orders, GSA, the U.S. Code) are listed below for manual review.
const SECTIONS: Record<string, string[]> = {
  '2': [
    '200.307',
    '200.317',
    '200.318',
    '200.319',
    '200.320',
    '200.324',
    '200.331',
    '200.332',
    '200.432',
    '200.439',
    '200.475',
    '2900.1',
    '2900.10',
    '2900.16',
  ],
  '20': ['678.738', '683.200', '683.205', '683.215'],
  '41': [
    '301-10.132',
    '301-10.133',
    '301-10.134',
    '301-10.135',
    '301-10.136',
    '301-10.141',
    '301-10.301',
    '301-10.306',
  ],
  '48': ['31.205-46'],
}

export interface WatchedSource {
  citation: string
  url: string
}

export const ECFR_SOURCES: WatchedSource[] = Object.entries(SECTIONS).flatMap(([title, sections]) =>
  sections.map((section) => ({
    citation: `${title} CFR ${section}`,
    url: `https://www.ecfr.gov/current/title-${title}/section-${section}`,
  }))
)

// Sources with no clean feed (state pages, PDFs, GSA rates, U.S. Code) are checked by hand on a schedule:
// either by the rule set's own `updateDue` date, or quarterly from its `reviewedOn` date.
export const MANUAL_REVIEW_DAYS = 90

export interface ManualSource {
  url: string | null
  citations: string[]
  setIds: string[]
  // Oldest `reviewedOn` across the rule sets that point here; null if any has never been checked.
  lastChecked: string | null
  // Earliest scheduled `updateDue` across those rule sets, or null when none is scheduled.
  updateDue: string | null
  due: boolean
  reason: string | null
}

function daysSince(from: string, to: string): number {
  const [fy, fm, fd] = from.split('-').map(Number)
  const [ty, tm, td] = to.split('-').map(Number)
  return Math.floor((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86_400_000)
}

export function isEcfrUrl(url: string | null): boolean {
  if (!url) return false
  try {
    const host = new URL(url).hostname
    return host === 'www.ecfr.gov' || host === 'ecfr.gov'
  } catch {
    return false
  }
}

export function manualReviewSources(ruleSets: readonly RuleSet[], today: string): ManualSource[] {
  const byKey = new Map<
    string,
    {
      url: string | null
      citations: Set<string>
      setIds: Set<string>
      lastChecked: string | null
      hasNullCheck: boolean
      updateDue: string | null
    }
  >()

  for (const set of ruleSets) {
    const latest = set.versions[set.versions.length - 1]
    if (!latest) continue
    for (const rule of latest.rules) {
      if (isEcfrUrl(rule.url)) continue
      const key = rule.url ?? `citation:${rule.citation}`
      let entry = byKey.get(key)
      if (!entry) {
        entry = {
          url: rule.url,
          citations: new Set(),
          setIds: new Set(),
          lastChecked: latest.reviewedOn,
          hasNullCheck: latest.reviewedOn === null,
          updateDue: set.updateDue,
        }
        byKey.set(key, entry)
      } else {
        if (latest.reviewedOn === null) {
          entry.hasNullCheck = true
          entry.lastChecked = null
        } else if (
          !entry.hasNullCheck &&
          (entry.lastChecked === null || latest.reviewedOn < entry.lastChecked)
        ) {
          entry.lastChecked = latest.reviewedOn
        }
        if (
          set.updateDue !== null &&
          (entry.updateDue === null || set.updateDue < entry.updateDue)
        ) {
          entry.updateDue = set.updateDue
        }
      }
      entry.citations.add(rule.citation)
      entry.setIds.add(set.id)
    }
  }

  return [...byKey.values()].map((e) => {
    let reason: string | null = null
    if (e.updateDue !== null && today >= e.updateDue) {
      reason = `scheduled update due ${e.updateDue}`
    } else if (e.lastChecked === null) {
      reason = 'never checked'
    } else if (daysSince(e.lastChecked, today) > MANUAL_REVIEW_DAYS) {
      reason = `last checked ${e.lastChecked} (over ${MANUAL_REVIEW_DAYS} days ago)`
    }
    return {
      url: e.url,
      citations: [...e.citations],
      setIds: [...e.setIds],
      lastChecked: e.lastChecked,
      updateDue: e.updateDue,
      due: reason !== null,
      reason,
    }
  })
}
