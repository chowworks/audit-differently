/**
 * Checks the official sources our rule sets cite (eCFR, Delaware Code, the U.S. Code, GSA, Delaware executive
 * orders) against their saved fingerprints in ops/source-watch-baselines.json, and lists any source due for
 * manual review (#228).
 * Reports only: never edits a rule and never opens a GitHub issue.
 *
 *   npm run source-watch -w @ad/api                                                # check and save first-run copies / failures
 *   npm run source-watch -w @ad/api -- --dry-run                                   # check without writing any file
 *   npm run source-watch -w @ad/api -- --failures-file /tmp/failures.json --exit-code  # read-only baselines, persist failures separately
 *   npm run source-watch -w @ad/api -- --accept "2 CFR 200.475" --hash <sha256>    # update one saved copy after reviewing a change
 */
import { RULE_SETS } from '@ad/types'
import { join } from 'node:path'
import { runWatch } from '../src/checks/source-watch'
import { ecfrReader } from '../src/checks/source-watch-ecfr'
import { ALL_SOURCES, isEcfrUrl, manualReviewSources } from '../src/checks/source-watch-sources'
import {
  acceptSource,
  fileWatchDeps,
  formatRunSummary,
  loadBaselines,
  loadFailureState,
  saveFailureState,
  watchesFromBaselines,
} from '../src/checks/source-watch-store'
import { webReader } from '../src/checks/source-watch-web'

const BASELINES = join(__dirname, '../../../ops/source-watch-baselines.json')

function flagValue(args: string[], flag: string): string | undefined {
  const i = args.indexOf(flag)
  return i === -1 ? undefined : args[i + 1]
}

async function main() {
  const args = process.argv.slice(2)
  const dryRun = args.includes('--dry-run')
  const exitCode = args.includes('--exit-code')
  const hasAccept = args.includes('--accept')
  const hasFailuresFile = args.includes('--failures-file')
  const today = new Date().toISOString().slice(0, 10)
  const baselines = loadBaselines(BASELINES)
  const ecfr = ecfrReader()
  const web = webReader()
  const fetchText = (url: string) => (isEcfrUrl(url) ? ecfr(url) : web(url))

  if (hasAccept) {
    const citation = flagValue(args, '--accept')
    if (!citation) {
      console.error(
        'Missing citation after --accept, e.g. --accept "2 CFR 200.475" --hash <fingerprint>'
      )
      process.exit(1)
    }
    const expectedHash = flagValue(args, '--hash')
    const res = await acceptSource(citation, ALL_SOURCES, baselines, BASELINES, fetchText, today, {
      expectedHash,
      dryRun,
    })
    if (res.saved) {
      console.log(
        res.changed
          ? `Updated saved copy for ${res.citation} (${res.hash.slice(0, 12)}) in ops/source-watch-baselines.json.`
          : `${res.citation} already matches the saved copy (${res.hash.slice(0, 12)}).`
      )
    } else {
      console.log(
        res.changed
          ? `Dry run: would update saved copy for ${res.citation} (${res.hash.slice(0, 12)}); nothing written.`
          : `Dry run: ${res.citation} already matches the saved copy (${res.hash.slice(0, 12)}).`
      )
    }
    return
  }

  let separateFailures: { path: string; state: Record<string, string> } | undefined
  if (hasFailuresFile) {
    const failuresPath = flagValue(args, '--failures-file')
    if (!failuresPath) {
      console.error('Missing path after --failures-file')
      process.exit(1)
    }
    separateFailures = { path: failuresPath, state: loadFailureState(failuresPath) }
  }

  const reports = await runWatch(
    watchesFromBaselines(ALL_SOURCES, baselines, separateFailures?.state),
    fileWatchDeps(BASELINES, ALL_SOURCES, baselines, fetchText, today, separateFailures),
    {
      dryRun,
      saveStart: !dryRun && !separateFailures,
      concurrency: 3,
    }
  )

  // Always write the separate failures file on non-dry runs so Actions cache always finds the file.
  if (separateFailures && !dryRun) {
    saveFailureState(separateFailures.path, separateFailures.state)
  }

  const manual = manualReviewSources(RULE_SETS, today)
  console.log(formatRunSummary(reports, manual))

  const hasFindings =
    reports.some((r) => r.ticket !== null || r.action === 'would-save-start') ||
    manual.some((m) => m.due)
  if (exitCode && hasFindings) process.exit(2)
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
