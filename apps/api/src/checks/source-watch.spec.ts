import { fingerprint, judge, normalizeSourceText } from './source-watch'

// Every text here is FIXTURE: made up for tests, never real regulation text.
const FIXTURE_V1 =
  '<DIV8 N="FIXTURE-1" hierarchy_metadata="{&quot;path&quot;:&quot;/on/_SUBSTITUTE_DATE_/fixture&quot;}">' +
  '<HEAD>FIXTURE section heading</HEAD><P>FIXTURE: Mileage in a personal car is limited to a set rate per mile.</P></DIV8>'
const FIXTURE_V2 = FIXTURE_V1.replace('set rate', 'other rate')
const FIXTURE_REFORMATTED = FIXTURE_V1.replace('<P>', '\n  <P>\n')
const FIXTURE_RESERVED = '<DIV8 N="FIXTURE-1"><HEAD>§ 1.1 [Reserved]</HEAD></DIV8>'

describe('normalizeSourceText', () => {
  it('drops tags, attributes and the date placeholder, and collapses spaces', () => {
    const out = normalizeSourceText(FIXTURE_V1)
    expect(out).not.toMatch(/[<>]/)
    expect(out).not.toContain('_SUBSTITUTE_DATE_')
    expect(out).toContain('FIXTURE: Mileage in a personal car is limited to a set rate per mile.')
  })
})

describe('judge', () => {
  it('treats the first text as a starting copy, not a change', () => {
    expect(judge(FIXTURE_V1, null).kind).toBe('first-run')
  })

  it('ignores reformatting alone', () => {
    const { hash } = judge(FIXTURE_V1, null) as { hash: string }
    expect(judge(FIXTURE_REFORMATTED, hash).kind).toBe('unchanged')
    expect(fingerprint(FIXTURE_REFORMATTED)).toBe(fingerprint(FIXTURE_V1))
  })

  it('flags a changed word', () => {
    const { hash } = judge(FIXTURE_V1, null) as { hash: string }
    expect(judge(FIXTURE_V2, hash).kind).toBe('changed')
  })

  it('treats a short [Reserved] section as a real change rather than a failed download', () => {
    const { hash } = judge(FIXTURE_V1, null) as { hash: string }
    const res = judge(FIXTURE_RESERVED, hash, '')
    expect(res.kind).toBe('changed')
  })

  it('reports a missing or empty download as could-not-check with a non-empty reason', () => {
    expect(judge(null, null, 'timeout')).toEqual({ kind: 'could-not-check', reason: 'timeout' })
    expect(judge('', null)).toEqual({ kind: 'could-not-check', reason: 'empty or too short' })
    expect(judge('<P>FIXTURE short</P>', null, '')).toEqual({
      kind: 'could-not-check',
      reason: 'empty or too short',
    })
  })
})
