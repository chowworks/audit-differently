#!/usr/bin/env bash
# Runs the regulation source watcher (#228) and posts to the team's Google Chat space (GOOGLE_CHAT_WEBHOOK) only
# when a source changed, a download failed, a baseline is missing, or a manual-review source is due. Never opens
# GitHub issues.
# Modes:
#   run    run source-watch against main's baselines (with FAILURES_FILE for repeat-failure suppression)
#   error  post a single "couldn't run" alert (called by the workflow's if: failure() step)
#   test   post one test message to Chat, nothing else
set -euo pipefail

# Chat reads <...> as markup (<users/all> pings the whole space), so drop the brackets from anything we didn't write.
clean() { printf '%s' "${1//[<>]/}"; }

chat() { # text [thread key]
  if [ -z "${GOOGLE_CHAT_WEBHOOK:-}" ]; then
    echo "GOOGLE_CHAT_WEBHOOK is not set; not posting:"
    printf '%s\n' "$1"
    return 0
  fi
  local url="$GOOGLE_CHAT_WEBHOOK" sep='?' body
  if [ -n "${2:-}" ]; then
    case "$url" in *\?*) sep='&' ;; esac
    url="${url}${sep}messageReplyOption=REPLY_MESSAGE_FALLBACK_TO_NEW_THREAD"
  fi
  body=$(jq -n --arg text "$1" --arg key "${2:-}" \
    '{text: $text} + (if $key == "" then {} else {thread: {threadKey: $key}} end)')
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
  echo "::warning::Posting to Google Chat failed with $status: $(head -c 500 "$reply" | tr '\n' ' ')"
  rm -f "$reply"
  return 1
}

write_summary() {
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
    {
      echo "### Weekly regulation source watch"
      echo ""
      echo '```'
      printf '%s\n' "$1"
      echo '```'
    } >> "$GITHUB_STEP_SUMMARY"
  fi
}

case "${1:-run}" in
  test)
    chat "Source watch test message. ${RUN_URL:-}" "${REPO#*/}-source-watch-test"
    ;;
  error)
    chat "⚠️ The weekly regulation source watch couldn't run. ${RUN_URL:-}" "${REPO#*/}-source-watch-error"
    ;;
  run)
    watch_args=(--exit-code)
    if [ -n "${FAILURES_FILE:-}" ]; then
      watch_args+=(--failures-file "$FAILURES_FILE")
    else
      watch_args+=(--dry-run)
    fi

    out=$(mktemp)
    set +e
    npm run --silent source-watch -w @ad/api -- "${watch_args[@]}" >"$out" 2>&1
    rc=$?
    set -e
    report=$(cat "$out")
    rm -f "$out"
    printf '%s\n' "$report"
    write_summary "$report"

    if [ "$rc" -eq 0 ]; then
      echo "No source changes or due manual reviews."
      exit 0
    elif [ "$rc" -eq 2 ]; then
      # Keep well below Google Chat's 4096-character limit; the full output is in the Actions run summary.
      cleaned=$(clean "$report")
      if [ "${#cleaned}" -gt 3000 ]; then
        excerpt="${cleaned:0:2900}
… (shortened; see the Actions run summary for the full list)"
      else
        excerpt="$cleaned"
      fi
      msg="📋 Weekly regulation source watch found items to review (file tickets by hand):

${excerpt}"
      if [ -n "${RUN_URL:-}" ]; then
        msg="${msg}

Run: ${RUN_URL}"
      fi
      chat "$msg" "${REPO#*/}-source-watch"
      exit 0
    else
      # Let the workflow's if: failure() step send the single "couldn't run" Chat alert.
      echo "::error::source-watch exited with $rc."
      exit 1
    fi
    ;;
  *)
    echo "Usage: $0 [run|error|test]" >&2
    exit 1
    ;;
esac
