import {
  fingerprint,
  judge,
  normalizeSourceText,
  runWatch,
  type Watch,
  type WatchDeps,
} from './source-watch'

// Every text here is FIXTURE: made up for tests, never real regulation text.
const FIXTURE_V1 =
  '<DIV8 N="FIXTURE-1" hierarchy_metadata="{&quot;path&quot;:&quot;/on/_SUBSTITUTE_DATE_/fixture&quot;}">' +
  '<HEAD>FIXTURE section heading</HEAD><P>FIXTURE: Mileage in a personal car is limited to a set rate per mile.</P></DIV8>'
const FIXTURE_V2 = FIXTURE_V1.replace('set rate', 'other rate')
const FIXTURE_REFORMATTED = FIXTURE_V1.replace('<P>', '\n  <P>\n')

const WATCH: Watch = {
  id: 'w1',
  citation: 'FIXTURE 1 CFR 1.1',
  url: 'https://example.invalid/fixture',
  lastHash: null,
}

function deps(text: string | null, reason = 'HTTP 503') {
  return {
    fetchText: jest.fn().mockResolvedValue({ text, reason }),
    saveHash: jest.fn().mockResolvedValue(undefined),
    saveFailure: jest.fn().mockResolvedValue(undefined),
  } satisfies WatchDeps
}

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

  it('reports a missing or empty download as could-not-check', () => {
    expect(judge(null, null, 'timeout').kind).toBe('could-not-check')
    expect(judge('', null).kind).toBe('could-not-check')
    expect(judge('<P>FIXTURE short</P>', null).kind).toBe('could-not-check')
  })
})

describe('runWatch', () => {
  it('saves a starting copy on the first run and drafts no ticket', async () => {
    const d = deps(FIXTURE_V1)
    const [r] = await runWatch([WATCH], d, { dryRun: false })
    expect(r.action).toBe('saved-start')
    expect(r.ticket).toBeNull()
    expect(d.saveHash).toHaveBeenCalledWith('w1', expect.any(String))
  })

  it('does nothing when the text matches the saved copy', async () => {
    const { hash } = judge(FIXTURE_V1, null) as { hash: string }
    const d = deps(FIXTURE_V1)
    const [r] = await runWatch([{ ...WATCH, lastHash: hash }], d, { dryRun: false })
    expect(r.kind).toBe('unchanged')
    expect(r.ticket).toBeNull()
    expect(d.saveHash).not.toHaveBeenCalled()
  })

  it('drafts a change ticket for a person to file, and keeps the old saved copy', async () => {
    const { hash } = judge(FIXTURE_V1, null) as { hash: string }
    const d = deps(FIXTURE_V2)
    const [r] = await runWatch([{ ...WATCH, lastHash: hash }], d, { dryRun: false })
    expect(r.kind).toBe('changed')
    expect(r.ticket?.title).toBe('[Checks] Source text changed: FIXTURE 1 CFR 1.1')
    expect(r.ticket?.body).toContain(WATCH.url)
    expect(d.saveHash).not.toHaveBeenCalled()
  })

  it('drafts a could-not-check ticket for a failed download and saves nothing', async () => {
    const d = deps(null, 'HTTP 503')
    const [r] = await runWatch([WATCH], d, { dryRun: false })
    expect(r.kind).toBe('could-not-check')
    expect(r.ticket?.title).toBe('[Checks] Could not check: FIXTURE 1 CFR 1.1')
    expect(r.ticket?.body).toContain('HTTP 503')
    expect(d.saveHash).not.toHaveBeenCalled()
  })

  it('in dry-run mode, saves no starting copy and records no failure', async () => {
    const d = deps(FIXTURE_V1)
    const [r] = await runWatch([WATCH], d, { dryRun: true })
    expect(r.action).toBe('would-save-start')
    expect(d.saveHash).not.toHaveBeenCalled()

    const f = deps(null, 'HTTP 503')
    await runWatch([WATCH], f, { dryRun: true })
    expect(f.saveFailure).not.toHaveBeenCalled()
  })

  it('records a failure once and stops drafting repeat tickets while the source stays broken', async () => {
    const first = deps(null, 'HTTP 503')
    const [r1] = await runWatch([WATCH], first, { dryRun: false })
    expect(r1.kind).toBe('could-not-check')
    expect(r1.ticket?.title).toBe('[Checks] Could not check: FIXTURE 1 CFR 1.1')
    expect(first.saveFailure).toHaveBeenCalledWith('w1', 'HTTP 503')

    const second = deps(null, 'timeout')
    const [r2] = await runWatch([{ ...WATCH, lastFailure: 'HTTP 503' }], second, { dryRun: false })
    expect(r2.kind).toBe('could-not-check')
    expect(r2.action).toBe('still-failing')
    expect(r2.ticket).toBeNull()
    expect(second.saveFailure).not.toHaveBeenCalled()
    expect(second.saveHash).not.toHaveBeenCalled()
  })

  it('clears a recorded failure once the source downloads again', async () => {
    const { hash } = judge(FIXTURE_V1, null) as { hash: string }
    const d = deps(FIXTURE_V1)
    const [r] = await runWatch([{ ...WATCH, lastHash: hash, lastFailure: 'HTTP 503' }], d, {
      dryRun: false,
    })
    expect(r.kind).toBe('unchanged')
    expect(d.saveFailure).toHaveBeenCalledWith('w1', null)
  })
})
