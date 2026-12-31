import { RULE_SETS } from '@ad/types'
import { ecfrReader } from './source-watch-ecfr'
import { ALL_SOURCES, isEcfrUrl } from './source-watch-sources'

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

describe('watched sources', () => {
  const rules = RULE_SETS.flatMap((s) => s.versions.flatMap((v) => v.rules))
  const watched = new Set(ALL_SOURCES.map((s) => s.citation))

  it('covers every page a rule links to', () => {
    const pages = new Set(ALL_SOURCES.map((s) => s.url.split('#')[0]))
    expect(rules.filter((r) => !r.url || !pages.has(r.url))).toEqual([])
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

  it('covers every Delaware Code section a rule cites', () => {
    const cited = rules.flatMap((r) =>
      [...r.citation.matchAll(/(\d+) Del\. C\. (\d+[A-Z]?)/g)].map(
        ([, t, s]) => `${t} Del. C. ${s}`
      )
    )
    expect(cited.length).toBeGreaterThan(0)
    expect(cited.filter((c) => !watched.has(c))).toEqual([])
  })
})
