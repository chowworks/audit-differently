#!/usr/bin/env bash
# Posts to the team's Google Chat space and keeps one GitHub issue open per problem, for the "CI alerts" workflow
# (.github/workflows/ci-alerts.yml, issue #189). Modes:
#   audit     run the same audit CI runs; on a high or critical advisory post to Chat and open (or update) an issue,
#             and close that issue once the audit is clean again
#   ci-run    after a CI run on main: on failure post the failed jobs and steps and open (or comment on) an issue;
#             on success close that issue
#   test      post one test message to Chat, nothing else
# Needs GH_TOKEN, REPO and, to post, GOOGLE_CHAT_WEBHOOK (without it, it says so and posts nothing). ci-run also
# needs RUN_ID, RUN_URL, CONCLUSION, HEAD_SHA and HEAD_MESSAGE.
set -euo pipefail

ASSIGNEE="${ASSIGNEE:-ludakhris}"
AUDIT_TITLE='[Platform] High-severity advisory in shipped dependencies'
CI_TITLE='[Platform] CI is failing on main'

# Chat reads <...> as markup (<users/all> pings the whole space), so drop the brackets from anything we didn't write.
clean() { printf '%s' "${1//[<>]/}"; }

# Returns 1 when Chat never took the message, which (set -e) fails the run so the miss shows in Actions; every
# caller posts last, after its issue is filed.
chat() { # text [thread key]
  if [ -z "${GOOGLE_CHAT_WEBHOOK:-}" ]; then
    echo "GOOGLE_CHAT_WEBHOOK is not set; not posting:"
    printf '%s\n' "$1"
    return 0
  fi
  local url="$GOOGLE_CHAT_WEBHOOK" sep='?' body
  # Chat refuses messageReplyOption on a message with no thread (400), so it goes only with a thread key.
  if [ -n "${2:-}" ]; then
    case "$url" in *\?*) sep='&' ;; esac
    url="${url}${sep}messageReplyOption=REPLY_MESSAGE_FALLBACK_TO_NEW_THREAD"
  fi
  body=$(jq -n --arg text "$1" --arg key "${2:-}" \
    '{text: $text} + (if $key == "" then {} else {thread: {threadKey: $key}} end)')
  # Up to 5 tries with exponential backoff (waits of 10, 20, 40 and 80 seconds) while Chat is unreachable, rate
  # limiting or failing (5xx). Any other answer is final: the same message would be refused again.
  local try wait="${CHAT_RETRY_WAIT:-10}" status reply
  reply=$(mktemp)
  for try in 1 2 3 4 5; do
    status=$(curl -sS --max-time 15 -o "$reply" -w '%{http_code}' -X POST \
      -H 'Content-Type: application/json; charset=UTF-8' --data "$body" "$url") || status=000
    case "$status" in
      2??) rm -f "$reply"; return 0 ;;
      000 | 429 | 5??) ;;
      *) break ;;
    esac
    [ "$try" -lt 5 ] || break
    echo "Posting to Google Chat failed with $status (try $try of 5); trying again in ${wait}s." >&2
    sleep "$wait"
    wait=$((wait * 2))
  done
  # Chat's own reason (never the webhook address, which is the secret).
  echo "::warning::Posting to Google Chat failed with $status: $(head -c 500 "$reply" | tr '\n' ' ')"
  rm -f "$reply"
  return 1
}

# The open issue this workflow filed under a title, as JSON ({number, body, html_url}), or nothing.
open_issue() {
  gh api "repos/$REPO/issues?state=open&creator=github-actions%5Bbot%5D&per_page=100" |
    jq -c --arg t "$1" 'map(select(.title == $t and (.pull_request | not))) | first // empty | {number, body, html_url}'
}

new_issue() { # title body -> prints "number url"
  local made
  made=$(gh api "repos/$REPO/issues" -f title="$1" -f body="$2" --jq '"\(.number) \(.html_url)"')
  # Best effort: the issue counts even if the assignee can't be set.
  gh api "repos/$REPO/issues/${made%% *}/assignees" -f "assignees[]=$ASSIGNEE" >/dev/null ||
    echo "::warning::Could not assign $ASSIGNEE." >&2
  echo "$made"
}

comment() { gh api "repos/$REPO/issues/$1/comments" -f body="$2" >/dev/null; }
close_issue() { gh api -X PATCH "repos/$REPO/issues/$1" -f state=closed -f state_reason=completed >/dev/null; }
key() { echo "${REPO#*/}-issue-$1"; }

audit() {
  local report advisories count fingerprint table issue number url
  # npm audit exits non-zero when it finds something, so its answer is read from the JSON, not the exit code.
  report=$(npm audit --omit=dev --json 2>/dev/null || true)
  if ! jq -e '.vulnerabilities' >/dev/null 2>&1 <<<"$report"; then
    chat "⚠️ The daily dependency audit couldn't run. ${RUN_URL:-}" "${REPO#*/}-audit-error"
    echo "::error::npm audit gave no report."
    exit 1
  fi
  # Each high or critical advisory once, with the package it is in and whether npm can fix it.
  advisories=$(jq -c '[.vulnerabilities[] as $v | $v.via[] | objects
      | select(.severity == "high" or .severity == "critical")
      | {name, title, url, severity, range,
         fix: ($v.fixAvailable
           | if . == true then "yes, `npm audit fix`"
             elif . == false or . == null then "no patched version yet"
             else "only by moving \(.name) to \(.version)" + (if .isSemVerMajor then " (a breaking change)" else "" end)
             end)}]
    | unique_by(.url)' <<<"$report")
  count=$(jq length <<<"$advisories")
  issue=$(open_issue "$AUDIT_TITLE")

  if [ "$count" -eq 0 ]; then
    echo "No high or critical advisory."
    if [ -n "$issue" ]; then
      number=$(jq -r .number <<<"$issue")
      comment "$number" "The daily audit found no high or critical advisory, so this is closed. ${RUN_URL:-}"
      close_issue "$number"
      chat "✅ The dependency audit is clean again; closed issue #$number." "$(key "$number")"
    fi
    return 0
  fi

  # The whole record, so a new fix, severity or range refreshes the issue too, not only a new advisory.
  fingerprint=$(jq -cS 'sort_by(.url)' <<<"$advisories" | sha256sum | cut -c1-16)
  table=$(jq -r '"| Package | Severity | Advisory | Affected | Fix |", "| --- | --- | --- | --- | --- |",
      (.[] | "| `\(.name)` | \(.severity) | [\(.title | gsub("\\|"; "/"))](\(.url)) | \(.range | gsub("\\|"; "\\|")) | \(.fix) |")' \
    <<<"$advisories")
  local body="The daily audit (\`npm audit --omit=dev --audit-level=high\`, the same check CI runs) found $count high or critical advisory(ies) in shipped dependencies. CI on \`main\` fails until they are fixed.

$table

Run \`npm ls <package>\` to see what pulls a package in. Prefer a patched version through the root \`overrides\` (as for unzipper in #188) over \`npm audit fix --force\` when that would downgrade a direct dependency.

Found by ${RUN_URL:-the CI alerts workflow}. This issue closes itself once the audit is clean.
<!-- audit-fingerprint: $fingerprint -->"
  local names
  # In backticks: a scoped package (@types/node) is otherwise an @mention in this public repository.
  names=$(jq -r '[.[] | "`\(.name)` (\(.severity))"] | join(", ")' <<<"$advisories")

  if [ -z "$issue" ]; then
    read -r number url < <(new_issue "$AUDIT_TITLE" "$body")
    chat "🚨 New high-severity advisory in shipped dependencies: $(clean "$names"). CI on main will fail until it is fixed.
$url" "$(key "$number")"
  elif ! grep -q "audit-fingerprint: $fingerprint" <<<"$(jq -r .body <<<"$issue")"; then
    number=$(jq -r .number <<<"$issue")
    url=$(jq -r .html_url <<<"$issue")
    gh api -X PATCH "repos/$REPO/issues/$number" -f body="$body" >/dev/null
    comment "$number" "The advisories changed: now $names. The description is updated. ${RUN_URL:-}"
    chat "🚨 The dependency advisories changed: $(clean "$names").
$url" "$(key "$number")"
  else
    echo "Same advisories as open issue #$(jq -r .number <<<"$issue"); nothing to post."
  fi
}

ci_run() {
  local issue number url
  # A pass closes the issue only when it is main's head: an older commit passing says nothing about main now. A
  # failure is reported when it is main's head or the commit's first run (a push that failed while a newer one was
  # still running is real, and that newer run's pass closes it); a re-run of an older commit failing is not.
  # Assigned on its own line so a failed lookup fails the job (set -e) instead of looking like an old commit.
  local main_sha
  main_sha=$(gh api "repos/$REPO/commits/main" --jq .sha)
  if [ "$main_sha" != "$HEAD_SHA" ] && { [ "$CONCLUSION" = success ] || [ "${RUN_ATTEMPT:-1}" != 1 ]; }; then
    echo "${HEAD_SHA:0:7} is no longer main's head; nothing to report."
    return 0
  fi
  # Alerts can arrive out of order: an older push's failure handled after main's head already passed is stale.
  if [ "$main_sha" != "$HEAD_SHA" ]; then
    local head_passed
    head_passed=$(gh api "repos/$REPO/actions/workflows/ci.yml/runs?head_sha=$main_sha&event=push&per_page=20" \
      --jq '[.workflow_runs[] | select(.conclusion == "success")] | length')
    if [ "$head_passed" != 0 ]; then
      echo "main's head ${main_sha:0:7} already passed CI; ${HEAD_SHA:0:7}'s failure is stale."
      return 0
    fi
  fi
  issue=$(open_issue "$CI_TITLE")
  if [ "$CONCLUSION" = success ]; then
    if [ -n "$issue" ]; then
      number=$(jq -r .number <<<"$issue")
      comment "$number" "CI passed on \`main\` again at ${HEAD_SHA:0:7}, so this is closed. $RUN_URL"
      close_issue "$number"
      chat "✅ CI on main is green again; closed issue #$number." "$(key "$number")"
    fi
    return 0
  fi

  local failed subject
  # The failed jobs, each with its failed steps.
  failed=$(gh api "repos/$REPO/actions/runs/$RUN_ID/jobs?per_page=100" |
    jq -r '.jobs[] | select(.conclusion == "failure" or .conclusion == "timed_out")
      | "- **\(.name)**" + ([.steps[]? | select(.conclusion == "failure") | .name] | join(", ") | if . == "" then "" else ": " + . end)
        + " ([log](\(.html_url)))"')
  [ -n "$failed" ] || failed="- (no job failed: the run ended $CONCLUSION, e.g. \`ci.yml\` could not start; see the run)"
  subject=$(clean "${HEAD_MESSAGE%%$'\n'*}")
  # Shown in backticks in the issue, so an @name in it mentions nobody.
  subject=${subject//\`/}
  local details="CI ended \`$CONCLUSION\` on \`main\` at ${HEAD_SHA:0:7} (\`${subject}\`): $RUN_URL

$failed"

  if [ -z "$issue" ]; then
    read -r number url < <(new_issue "$CI_TITLE" "$details

Nothing deploys from \`main\` until CI passes. If the audit step failed, the daily audit also files the advisory details in their own issue. This issue closes itself when CI on \`main\` passes again.")
  else
    number=$(jq -r .number <<<"$issue")
    url=$(jq -r .html_url <<<"$issue")
    comment "$number" "$details"
  fi
  chat "🔴 CI ended $CONCLUSION on main at ${HEAD_SHA:0:7}: *${subject}*
$(sed -e 's/\*\*//g' -e 's/ (\[log\](.*))$//' <<<"$failed")
$RUN_URL
Issue: $url" "$(key "$number")"
}

case "${1:-}" in
  audit) audit ;;
  ci-run) ci_run ;;
  # Threaded like every real alert, so the test sends what they send.
  test) chat "🧪 Test message from the CI alerts workflow: Google Chat is wired up. ${RUN_URL:-}" "${REPO#*/}-alerts-test" ;;
  *) echo "usage: $0 audit|ci-run|test" >&2; exit 2 ;;
esac
