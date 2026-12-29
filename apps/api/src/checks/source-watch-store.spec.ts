import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fingerprint, runWatch } from './source-watch'
import type { ManualSource, WatchedSource } from './source-watch-sources'
import {
  acceptSource,
  fileWatchDeps,
  formatRunSummary,
  loadBaselines,
  loadFailureState,
  watchesFromBaselines,
} from './source-watch-store'

// Every text here is FIXTURE: made up for tests, never real regulation text.
const FIXTURE_V1 =
  '<DIV8 N="1.1"><HEAD>FIXTURE</HEAD><P>FIXTURE: Mileage in a personal car is limited to a set rate per mile.</P></DIV8>'
const FIXTURE_V2 = FIXTURE_V1.replace('set rate', 'other rate')
const FIXTURE_V3 = FIXTURE_V1.replace('set rate', 'third rate')

const SOURCES: WatchedSource[] = [
  { citation: 'FIXTURE 1 CFR 1.1', url: 'https://example.invalid/fixture-1' },
]

describe('source-watch file store', () => {
  let dir: string
  let filePath: string
  let failuresPath: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'source-watch-test-'))
    filePath = join(dir, 'baselines.json')
    failuresPath = join(dir, 'failures.json')
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('saves a starting copy on disk, requires --hash on accept, honors dry-run, and updates on accept', async () => {
    // 1. First run saves the starting copy.
    const b1 = loadBaselines(filePath)
    const r1 = await runWatch(
      watchesFromBaselines(SOURCES, b1),
      fileWatchDeps(
        filePath,
        SOURCES,
        b1,
        async () => ({ text: FIXTURE_V1, reason: '' }),
        '2026-12-29'
      ),
      { dryRun: false }
    )
    expect(r1[0].kind).toBe('first-run')
    const savedV1 = loadBaselines(filePath).sources['FIXTURE 1 CFR 1.1']
    expect(savedV1.hash).toMatch(/^[a-f0-9]{64}$/)
    expect(savedV1.savedOn).toBe('2026-12-29')

    // 2. Changed text drafts a ticket with the new fingerprint and keeps the old saved copy on disk.
    const v2Hash = fingerprint(FIXTURE_V2)
    const b2 = loadBaselines(filePath)
    const r2 = await runWatch(
      watchesFromBaselines(SOURCES, b2),
      fileWatchDeps(
        filePath,
        SOURCES,
        b2,
        async () => ({ text: FIXTURE_V2, reason: '' }),
        '2026-12-30'
      ),
      { dryRun: false }
    )
    expect(r2[0].kind).toBe('changed')
    expect(r2[0].ticket?.body).toContain(v2Hash)
    expect(loadBaselines(filePath).sources['FIXTURE 1 CFR 1.1'].hash).toBe(savedV1.hash)

    // 3. acceptSource refuses to overwrite an existing baseline without --hash, or when text changed again.
    await expect(
      acceptSource(
        'FIXTURE 1 CFR 1.1',
        SOURCES,
        loadBaselines(filePath),
        filePath,
        async () => ({ text: FIXTURE_V2, reason: '' }),
        '2026-12-31'
      )
    ).rejects.toThrow('--hash')

    await expect(
      acceptSource(
        'FIXTURE 1 CFR 1.1',
        SOURCES,
        loadBaselines(filePath),
        filePath,
        async () => ({ text: FIXTURE_V3, reason: '' }),
        '2026-12-31',
        { expectedHash: v2Hash }
      )
    ).rejects.toThrow('does not match --hash')

    // 4. --dry-run --accept previews without writing the file.
    const dryRes = await acceptSource(
      'FIXTURE 1 CFR 1.1',
      SOURCES,
      loadBaselines(filePath),
      filePath,
      async () => ({ text: FIXTURE_V2, reason: '' }),
      '2026-12-31',
      { expectedHash: v2Hash, dryRun: true }
    )
    expect(dryRes.changed).toBe(true)
    expect(dryRes.saved).toBe(false)
    expect(loadBaselines(filePath).sources['FIXTURE 1 CFR 1.1'].hash).toBe(savedV1.hash)

    // 5. Real accept with matching --hash updates the baseline.
    const accepted = await acceptSource(
      'FIXTURE 1 CFR 1.1',
      SOURCES,
      loadBaselines(filePath),
      filePath,
      async () => ({ text: FIXTURE_V2, reason: '' }),
      '2026-12-31',
      { expectedHash: v2Hash }
    )
    expect(accepted.changed).toBe(true)
    expect(accepted.saved).toBe(true)
    expect(accepted.previousHash).toBe(savedV1.hash)
    expect(loadBaselines(filePath).sources['FIXTURE 1 CFR 1.1'].savedOn).toBe('2026-12-31')

    // 6. Next run sees unchanged.
    const b4 = loadBaselines(filePath)
    const r4 = await runWatch(
      watchesFromBaselines(SOURCES, b4),
      fileWatchDeps(
        filePath,
        SOURCES,
        b4,
        async () => ({ text: FIXTURE_V2, reason: '' }),
        '2027-01-01'
      ),
      { dryRun: false }
    )
    expect(r4[0].kind).toBe('unchanged')
    expect(r4[0].ticket).toBeNull()
  })

  it('persists weekly failures in a separate file without modifying baselines, and clears them on recovery', async () => {
    // Seed a saved baseline first.
    const b0 = loadBaselines(filePath)
    await runWatch(
      watchesFromBaselines(SOURCES, b0),
      fileWatchDeps(
        filePath,
        SOURCES,
        b0,
        async () => ({ text: FIXTURE_V1, reason: '' }),
        '2026-12-29'
      ),
      { dryRun: false }
    )
    const before = loadBaselines(filePath)

    // Weekly run 1: failure recorded only in failuresPath, baselines untouched.
    const f1 = { path: failuresPath, state: loadFailureState(failuresPath) }
    const r1 = await runWatch(
      watchesFromBaselines(SOURCES, loadBaselines(filePath), f1.state),
      fileWatchDeps(
        filePath,
        SOURCES,
        loadBaselines(filePath),
        async () => ({ text: null, reason: 'HTTP 503' }),
        '2027-01-04',
        f1
      ),
      { dryRun: false, saveStart: false }
    )
    expect(r1[0].ticket?.title).toContain('Could not check')
    expect(loadBaselines(filePath)).toEqual(before)
    expect(loadFailureState(failuresPath)['FIXTURE 1 CFR 1.1']).toBe('HTTP 503')

    // Weekly run 2: still failing -> no duplicate ticket.
    const f2 = { path: failuresPath, state: loadFailureState(failuresPath) }
    const r2 = await runWatch(
      watchesFromBaselines(SOURCES, loadBaselines(filePath), f2.state),
      fileWatchDeps(
        filePath,
        SOURCES,
        loadBaselines(filePath),
        async () => ({ text: null, reason: 'timeout' }),
        '2027-01-11',
        f2
      ),
      { dryRun: false, saveStart: false }
    )
    expect(r2[0].action).toBe('still-failing')
    expect(r2[0].ticket).toBeNull()

    // Weekly run 3: recovers -> failure cleared from failuresPath.
    const f3 = { path: failuresPath, state: loadFailureState(failuresPath) }
    const r3 = await runWatch(
      watchesFromBaselines(SOURCES, loadBaselines(filePath), f3.state),
      fileWatchDeps(
        filePath,
        SOURCES,
        loadBaselines(filePath),
        async () => ({ text: FIXTURE_V1, reason: '' }),
        '2027-01-18',
        f3
      ),
      { dryRun: false, saveStart: false }
    )
    expect(r3[0].kind).toBe('unchanged')
    expect(loadFailureState(failuresPath)).toEqual({})
  })

  it('refuses to accept an unknown citation or a broken download', async () => {
    const b = loadBaselines(filePath)
    await expect(
      acceptSource(
        'NO SUCH CITATION',
        SOURCES,
        b,
        filePath,
        async () => ({ text: FIXTURE_V1, reason: '' }),
        '2026-12-29'
      )
    ).rejects.toThrow('Unknown source')
    await expect(
      acceptSource(
        'FIXTURE 1 CFR 1.1',
        SOURCES,
        b,
        filePath,
        async () => ({ text: null, reason: 'HTTP 500' }),
        '2026-12-29'
      )
    ).rejects.toThrow('HTTP 500')
  })

  it('puts due manual reviews ahead of tickets and lists missing saved copies', () => {
    const manual: ManualSource[] = [
      {
        url: 'https://example.invalid/manual',
        citations: ['FIXTURE State Law 1'],
        setIds: ['fixture'],
        lastChecked: '2026-01-01',
        updateDue: '2027-01-01',
        due: true,
        reason: 'scheduled update due 2027-01-01',
      },
    ]
    const out = formatRunSummary(
      [
        {
          citation: 'FIXTURE 1 CFR 1.1',
          kind: 'changed',
          action: 'none',
          ticket: { title: '[Checks] Source text changed: FIXTURE 1 CFR 1.1', body: 'Source: x' },
        },
        {
          citation: 'FIXTURE 1 CFR 1.2',
          kind: 'could-not-check',
          action: 'still-failing',
          ticket: null,
        },
        {
          citation: 'FIXTURE 1 CFR 1.3',
          kind: 'first-run',
          action: 'would-save-start',
          ticket: null,
        },
      ],
      manual
    )
    expect(out).toContain(
      'Sources: 3 checked (0 unchanged, 1 changed, 1 first-run, 1 could not check)'
    )
    expect(out.indexOf('Manual review:')).toBeLessThan(out.indexOf('Tickets to file by hand:'))
    expect(out).toContain('Missing saved copy')
    expect(out).toContain('FIXTURE 1 CFR 1.3')
    expect(out).toContain('[Checks] Source text changed: FIXTURE 1 CFR 1.1')
    expect(out).toContain('Still failing (no new ticket drafted): FIXTURE 1 CFR 1.2')
    expect(out).toContain('FIXTURE State Law 1 — scheduled update due 2027-01-01')
  })

  it('says so when no source needs a manual review', () => {
    expect(formatRunSummary([], [])).toContain('Manual review: none due')
  })
})
