import { RULE_SETS } from '@ad/types'
import { ecfrReader } from './source-watch-ecfr'
import { ECFR_SOURCES } from './source-watch-sources'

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
    const read = ecfrReader(get)
    expect(await read(PAGE)).toEqual({ text: SECTION, reason: '' })
    await read(PAGE)
    expect(get.mock.calls.map(([url]) => url)).toEqual([
      'https://www.ecfr.gov/api/versioner/v1/titles.json',
      'https://www.ecfr.gov/api/versioner/v1/full/2026-01-02/title-2.xml?part=200&section=200.475',
      'https://www.ecfr.gov/api/versioner/v1/full/2026-01-02/title-2.xml?part=200&section=200.475',
    ])
  })

  it('refuses a block page that answers 200', async () => {
    const page = '<html><title>FIXTURE Request Access</title><body>FIXTURE</body></html>'
    const read = ecfrReader(service(() => new Response(page)))
    expect(await read(PAGE)).toEqual({ text: null, reason: 'not the section asked for' })
  })

  it('reports a section that is not there', async () => {
    const read = ecfrReader(service(() => new Response('{}', { status: 404 })))
    expect(await read(PAGE)).toEqual({ text: null, reason: 'HTTP 404' })
  })

  it('reports a network failure instead of throwing', async () => {
    const read = ecfrReader(jest.fn().mockRejectedValue(new Error('FIXTURE timeout')))
    expect(await read(PAGE)).toEqual({ text: null, reason: 'FIXTURE timeout' })
  })
})

describe('ECFR_SOURCES', () => {
  const rules = RULE_SETS.flatMap((s) => s.versions.flatMap((v) => v.rules))
  const watched = new Set(ECFR_SOURCES.map((s) => s.citation))

  it('covers every page a rule links to', () => {
    const urls = new Set(ECFR_SOURCES.map((s) => s.url))
    const linked = rules.flatMap((r) => (r.url?.includes('ecfr.gov') ? [r.url] : []))
    expect(linked.filter((u) => !urls.has(u))).toEqual([])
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
})
