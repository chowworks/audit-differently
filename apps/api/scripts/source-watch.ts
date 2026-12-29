/**
 * Checks the official eCFR sections our rule sets cite against their saved fingerprints in
 * ops/source-watch-baselines.json, and lists any non-eCFR sources due for manual review (#228).
 * Reports only: never edits a rule and never opens a GitHub issue.
 *
 *   npm run source-watch -w @ad/api                             # check and save first-run copies / failures
 *   npm run source-watch -w @ad/api -- --dry-run                # check without writing the file
 *   npm run source-watch -w @ad/api -- --accept "2 CFR 200.475" # update one saved copy after reviewing a change
 *   npm run source-watch -w @ad/api -- --exit-code              # exit 2 when a ticket or manual review is due
 */
import { RULE_SETS } from '@ad/types'
import { join } from 'node:path'
import { runWatch } from '../src/checks/source-watch'
import { ecfrReader } from '../src/checks/source-watch-ecfr'
import { ECFR_SOURCES, manualReviewSources } from '../src/checks/source-watch-sources'
import {
  acceptSource,
  fileWatchDeps,
  formatRunSummary,
  loadBaselines,
  watchesFromBaselines,
} from '../src/checks/source-watch-store'

const BASELINES = join(__dirname, '../../../ops/source-watch-baselines.json')

async function main() {
  const args = process.argv.slice(2)
  const dryRun = args.includes('--dry-run')
  const exitCode = args.includes('--exit-code')
  const acceptIdx = args.indexOf('--accept')
  const today = new Date().toISOString().slice(0, 10)
  const baselines = loadBaselines(BASELINES)
  const fetchText = ecfrReader()

  if (acceptIdx !== -1) {
    const citation = args[acceptIdx + 1]
    if (!citation) {
      console.error('Missing citation after --accept, e.g. --accept "2 CFR 200.475"')
      process.exit(1)
    }
    const res = await acceptSource(citation, ECFR_SOURCES, baselines, BASELINES, fetchText, today)
    console.log(
      res.changed
        ? `Updated saved copy for ${res.citation} (${res.hash.slice(0, 12)}) in ops/source-watch-baselines.json.`
        : `${res.citation} already matches the saved copy (${res.hash.slice(0, 12)}).`
    )
    return
  }

  const reports = await runWatch(
    watchesFromBaselines(ECFR_SOURCES, baselines),
    fileWatchDeps(BASELINES, ECFR_SOURCES, baselines, fetchText, today),
    { dryRun }
  )
  const manual = manualReviewSources(RULE_SETS, today)
  console.log(formatRunSummary(reports, manual))

  const hasFindings = reports.some((r) => r.ticket !== null) || manual.some((m) => m.due)
  if (exitCode && hasFindings) process.exit(2)
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
