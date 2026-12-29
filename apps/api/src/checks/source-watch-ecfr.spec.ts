import { RULE_SETS, type RuleSet } from '@ad/types'
import { join } from 'node:path'
import { ecfrReader } from './source-watch-ecfr'
import {
  ECFR_SOURCES,
  isEcfrUrl,
  MANUAL_REVIEW_DAYS,
  manualReviewSources,
} from './source-watch-sources'
import { loadBaselines } from './source-watch-store'

// Every response here is FIXTURE: made up for tests, never real regulation text.
const PAGE = 'https://www.ecfr.gov/current/title-2/section-200.475'
const TITLES = JSON.stringify({ titles: [{ number: 2, up_to_date_as_of: '2026-01-02' }] })
const SECTION = '<?xml version="1.0"?>\n<DIV8 N="200.475" TYPE="SECTION"><P>FIXTURE</P></DIV8>'

function service(section: () => Response) {
  return jest.fn(async (url: string | URL | Request) =>
    String(url).endsWith('/titles.json') ? new Response(TITLES) : section()
  )
}

describe('ecfrReader', () => {
  it('asks the web service for the section as of its latest date, not the web page', async () => {
    const get = service(() => new Response(SECTION))
    const read = ecfrReader(get, { retryDelayMs: 0 })
    expect(await read(PAGE)).toEqual({ text: SECTION, reason: '' })
    await read(PAGE)
    expect(get.mock.calls.map(([url]) => url)).toEqual([
      'https://www.ecfr.gov/api/versioner/v1/titles.json',
      'https://www.ecfr.gov/api/versioner/v1/full/2026-01-02/title-2.xml?part=200&section=200.475',
      'https://www.ecfr.gov/api/versioner/v1/full/2026-01-02/title-2.xml?part=200&section=200.475',
    ])
  })

  it('retries a transient 503 and does not cache a failed titles.json fetch', async () => {
    let titlesCalls = 0
    const get = jest.fn(async (url: string | URL | Request) => {
      if (String(url).endsWith('/titles.json')) {
        titlesCalls++
        // First 2 attempts fail (exhausting retries: 1), next call succeeds.
        if (titlesCalls <= 2) return new Response('busy', { status: 503 })
        return new Response(TITLES)
      }
      return new Response(SECTION)
    })
    const read = ecfrReader(get, { retries: 1, retryDelayMs: 0 })
    expect(await read(PAGE)).toEqual({ text: null, reason: 'HTTP 503' })
    expect(await read(PAGE)).toEqual({ text: SECTION, reason: '' })
    expect(titlesCalls).toBe(3)
  })

  it('does not retry a 404', async () => {
    const get = service(() => new Response('{}', { status: 404 }))
    const read = ecfrReader(get, { retries: 2, retryDelayMs: 0 })
    expect(await read(PAGE)).toEqual({ text: null, reason: 'HTTP 404' })
    // 1 call for titles.json + 1 call for the 404 section (no retries).
    expect(get).toHaveBeenCalledTimes(2)
  })

  it('refuses a block page that answers 200', async () => {
    const page = '<html><title>FIXTURE Request Access</title><body>FIXTURE</body></html>'
    const read = ecfrReader(
      service(() => new Response(page)),
      { retryDelayMs: 0 }
    )
    expect(await read(PAGE)).toEqual({ text: null, reason: 'not the section asked for' })
  })

  it('reports a network failure instead of throwing', async () => {
    const read = ecfrReader(jest.fn().mockRejectedValue(new Error('FIXTURE timeout')), {
      retries: 1,
      retryDelayMs: 0,
    })
    expect(await read(PAGE)).toEqual({ text: null, reason: 'FIXTURE timeout' })
  })
})

describe('ECFR_SOURCES', () => {
  const rules = RULE_SETS.flatMap((s) => s.versions.flatMap((v) => v.rules))
  const watched = new Set(ECFR_SOURCES.map((s) => s.citation))

  it('covers every page a rule links to', () => {
    const urls = new Set(ECFR_SOURCES.map((s) => s.url))
    const linked = rules.flatMap((r) => (r.url && isEcfrUrl(r.url) ? [r.url] : []))
    expect(linked.filter((u) => !urls.has(u))).toEqual([])
  })

  it('matches only real ecfr.gov hosts', () => {
    expect(isEcfrUrl('https://www.ecfr.gov/current/title-2/section-200.475')).toBe(true)
    expect(isEcfrUrl('https://ecfr.gov/current/title-2/section-200.475')).toBe(true)
    expect(isEcfrUrl('https://example.invalid/ecfr.gov')).toBe(false)
    expect(isEcfrUrl('https://ecfr.gov.example.invalid/')).toBe(false)
    expect(isEcfrUrl(null)).toBe(false)
  })

  it('covers every CFR section a rule cites, linked or not', () => {
    const cited = rules.flatMap((r) => {
      const [, title, rest] = /^(\d+) CFR (.+)$/.exec(r.citation) ?? []
      if (!title) return []
      const sections = rest.replace(/\([^)]*\)/g, '').match(/301-10\.\d+|31\.205-46|\d+\.\d+/g)
      return (sections ?? []).map((s) => `${title} CFR ${s}`)
    })
    expect(cited.length).toBeGreaterThan(0)
    expect(cited.filter((c) => !watched.has(c))).toEqual([])
  })

  it('has a saved baseline hash and matching URL in ops/source-watch-baselines.json for every source', () => {
    const baselinesPath = join(__dirname, '../../../../ops/source-watch-baselines.json')
    const baselines = loadBaselines(baselinesPath)
    const missing = ECFR_SOURCES.filter((s) => {
      const saved = baselines.sources[s.citation]
      return !saved || saved.url !== s.url || !saved.hash || !/^[a-f0-9]{64}$/.test(saved.hash)
    })
    expect(missing).toEqual([])
  })
})

describe('manualReviewSources', () => {
  it('accounts for every rule in RULE_SETS not covered by eCFR', () => {
    const ecfrUrls = new Set(ECFR_SOURCES.map((s) => s.url))
    const manual = manualReviewSources(RULE_SETS, '2026-12-29')
    const manualUrls = new Set(manual.map((m) => m.url))

    const latestRules = RULE_SETS.flatMap((s) => s.versions[s.versions.length - 1]?.rules ?? [])
    const uncovered = latestRules.filter(
      (r) => !(r.url && ecfrUrls.has(r.url)) && !manualUrls.has(r.url)
    )
    expect(uncovered).toEqual([])
    expect(manual.length).toBeGreaterThan(0)
    expect(manual.every((m) => !m.due)).toBe(true)
  })

  it('flags a source on its scheduled updateDue date', () => {
    const manual = manualReviewSources(RULE_SETS, '2027-01-01')
    const gsa = manual.find((m) => m.url === 'https://www.gsa.gov/mileage')
    expect(gsa?.due).toBe(true)
    expect(gsa?.reason).toContain('2027-01-01')
  })

  it('flags a source that was never checked or checked longer than the review window ago', () => {
    const base: RuleSet = {
      id: 'fixture-set',
      number: 99,
      name: 'FIXTURE',
      summary: 'FIXTURE',
      awards: 'FIXTURE',
      loaded: true,
      updateDue: null,
      versions: [
        {
          version: 'FIXTURE',
          effectiveFrom: '2026-01-01',
          reviewedOn: '2026-01-01',
          rules: [
            {
              id: 'fixture-1',
              citation: 'FIXTURE 1',
              covers: 'fixture',
              outcome: 'allowed',
              plain: 'FIXTURE',
              url: 'https://example.invalid/fixture-a',
            },
          ],
        },
      ],
    }

    const fresh = manualReviewSources([base], '2026-03-01')
    expect(fresh[0].due).toBe(false)

    const stale = manualReviewSources([base], '2026-05-01')
    expect(stale[0].due).toBe(true)
    expect(stale[0].reason).toContain(`over ${MANUAL_REVIEW_DAYS} days ago`)

    const unchecked: RuleSet = {
      ...base,
      id: 'fixture-set-2',
      versions: [{ ...base.versions[0], reviewedOn: null }],
    }
    const shared = manualReviewSources([base, unchecked], '2026-02-01')
    expect(shared).toHaveLength(1)
    expect(shared[0].lastChecked).toBeNull()
    expect(shared[0].due).toBe(true)
    expect(shared[0].reason).toBe('never checked')
  })
})
