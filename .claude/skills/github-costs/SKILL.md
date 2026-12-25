---
name: github-costs
description: Rules for changing this repository's GitHub Actions workflows without breaking merges or deploys or raising the Actions bill. Read before editing .github/workflows or the rulesets.
---

# GitHub Actions costs and rules for this repository

Every job is billed by the minute, rounded up per job. Copilot's reviews also bill as Actions minutes in a private
repository. Keep the minutes down without weakening a check.

## Don't break these

- **The required check is the job named `Lint, Typecheck, Build, Test`** (ruleset "Main", on main and develop). Renaming
  it blocks every pull request until the ruleset is changed. Never add `paths` or `paths-ignore` to CI: that check
  would stay pending and the pull request couldn't merge.
- **Never cancel a run on main.** CI's `concurrency` cancels an older run only for `pull_request`. A run on main deploys,
  and it waits for the one ahead of it.
- **The deploy jobs (Railway config, API, web, Better Stack) use the `production` environment**, whose secrets reach
  only runs from main. Don't move a token to repository secrets, and don't merge a job that has no secret into one that
  does.
- Changes to the deploy jobs run only on main, so the pull request can't prove them. Watch the first deploy after the
  merge.

## Keep minutes down

- **Push once.** Each push to a pull request runs CI (about 3 to 4 billed minutes) and a Copilot review (about 5).
  Run lint, format:check, typecheck and the tests that changed before pushing, and push a batch of fixes together.
- **Short jobs use `ubuntu-slim`** (1 core, a third of the price, at most 15 minutes, with bash, curl, jq, gh and node).
  That covers the chat alerts, the CI alerts and the issue labeller. Builds, tests and deploys stay on `ubuntu-latest`.
- **Every job has `timeout-minutes`**, a little above its slowest normal run.
- Merging two short jobs saves a rounded-up minute. Only do it when they share a runner and secrets.

## Secret scanning

GitHub's secret scanning and CodeQL don't run on a private repository without paid add-ons. CI runs gitleaks instead (pinned by version and
checksum), over the checked-out files and over each commit the pull request or push adds. When it flags a made-up value in a test or example, add
`// gitleaks:allow` to that line, or list it in `.gitleaksignore` where a comment can't go. A real secret that was
ever pushed must be replaced, not marked.
