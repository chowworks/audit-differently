import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runWatch } from './source-watch'
import type { ManualSource, WatchedSource } from './source-watch-sources'
import {
  acceptSource,
  fileWatchDeps,
  formatRunSummary,
  loadBaselines,
  watchesFromBaselines,
} from './source-watch-store'

// Every text here is FIXTURE: made up for tests, never real regulation text.
const FIXTURE_V1 =
  '<DIV8 N="1.1"><HEAD>FIXTURE</HEAD><P>FIXTURE: Mileage in a personal car is limited to a set rate per mile.</P></DIV8>'
const FIXTURE_V2 = FIXTURE_V1.replace('set rate', 'other rate')

const SOURCES: WatchedSource[] = [
  { citation: 'FIXTURE 1 CFR 1.1', url: 'https://example.invalid/fixture-1' },
]

describe('source-watch file store', () => {
  let dir: string
  let filePath: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'source-watch-test-'))
    filePath = join(dir, 'baselines.json')
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('saves a starting copy on disk, detects a change without overwriting it, and updates on accept', async () => {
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

    // 2. Changed text drafts a ticket and keeps the old saved copy on disk.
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
    expect(r2[0].ticket).not.toBeNull()
    expect(loadBaselines(filePath).sources['FIXTURE 1 CFR 1.1'].hash).toBe(savedV1.hash)

    // 3. After a person reviews the rule, acceptSource saves the new copy.
    const b3 = loadBaselines(filePath)
    const accepted = await acceptSource(
      'FIXTURE 1 CFR 1.1',
      SOURCES,
      b3,
      filePath,
      async () => ({ text: FIXTURE_V2, reason: '' }),
      '2026-12-31'
    )
    expect(accepted.changed).toBe(true)
    expect(accepted.previousHash).toBe(savedV1.hash)
    expect(loadBaselines(filePath).sources['FIXTURE 1 CFR 1.1'].savedOn).toBe('2026-12-31')

    // 4. Next run sees unchanged.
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

  it('persists a download failure across runs so the same broken source drafts one ticket, then resets on recovery', async () => {
    const b1 = loadBaselines(filePath)
    const r1 = await runWatch(
      watchesFromBaselines(SOURCES, b1),
      fileWatchDeps(
        filePath,
        SOURCES,
        b1,
        async () => ({ text: null, reason: 'HTTP 503' }),
        '2026-12-29'
      ),
      { dryRun: false }
    )
    expect(r1[0].ticket?.title).toContain('Could not check')
    expect(loadBaselines(filePath).sources['FIXTURE 1 CFR 1.1'].lastFailure).toBe('HTTP 503')

    const b2 = loadBaselines(filePath)
    const r2 = await runWatch(
      watchesFromBaselines(SOURCES, b2),
      fileWatchDeps(
        filePath,
        SOURCES,
        b2,
        async () => ({ text: null, reason: 'HTTP 503' }),
        '2027-01-05'
      ),
      { dryRun: false }
    )
    expect(r2[0].kind).toBe('could-not-check')
    expect(r2[0].action).toBe('still-failing')
    expect(r2[0].ticket).toBeNull()

    const b3 = loadBaselines(filePath)
    const r3 = await runWatch(
      watchesFromBaselines(SOURCES, b3),
      fileWatchDeps(
        filePath,
        SOURCES,
        b3,
        async () => ({ text: FIXTURE_V1, reason: '' }),
        '2027-01-12'
      ),
      { dryRun: false }
    )
    expect(r3[0].kind).toBe('first-run')
    expect(loadBaselines(filePath).sources['FIXTURE 1 CFR 1.1'].lastFailure).toBeUndefined()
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
    ).rejects.toThrow('Unknown eCFR source')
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

  it('formats a readable summary with tickets, suppressed failures and due manual sources', () => {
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
      ],
      manual
    )
    expect(out).toContain(
      'eCFR: 2 checked (0 unchanged, 1 changed, 0 first-run, 1 could not check)'
    )
    expect(out).toContain('[Checks] Source text changed: FIXTURE 1 CFR 1.1')
    expect(out).toContain('Still failing (no new ticket drafted): FIXTURE 1 CFR 1.2')
    expect(out).toContain('Manual review: 1 of 1 due (oldest check: 2026-01-01)')
    expect(out).toContain('FIXTURE State Law 1 — scheduled update due 2027-01-01')
  })
})
