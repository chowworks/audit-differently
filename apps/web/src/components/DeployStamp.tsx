import { useEffect, useState } from 'react'
import type { DeployInfo } from '@ad/types'
import { API_URL } from '@/services/api'

const REPO_URL = 'https://github.com/chowworks/audit-differently'

/** One request per page load, however many footers mount. */
let pending: Promise<DeployInfo | null> | null = null
function loadDeployInfo(): Promise<DeployInfo | null> {
  pending ??= fetch(`${API_URL}/api/health/deploy`)
    .then((r) => (r.ok ? (r.json() as Promise<DeployInfo>) : null))
    .catch(() => null)
  return pending
}

/**
 * The footer's line on a test system saying what its API runs: the branch, commit, uncommitted files and who deployed
 * it when, as apps/api/scripts/deploy-dev.sh stamped them (GET /api/health/deploy). Production, a local API and any
 * failure show nothing; a test system deployed some other way says that it cannot tell.
 */
export function DeployStampLine() {
  const [info, setInfo] = useState<DeployInfo | null>(null)
  useEffect(() => {
    let cancelled = false
    void loadDeployInfo().then((i) => !cancelled && setInfo(i))
    return () => {
      cancelled = true
    }
  }, [])

  if (!info || info.environment === 'production' || info.environment === 'local') return null
  const s = info.stamp
  if (!s)
    return (
      <p className="ad-footer-deploy">
        <strong>{info.environment}</strong> was not deployed with deploy-dev.sh, so what it runs is
        unknown.
      </p>
    )
  const short = s.commit.slice(0, 7)
  const when = new Date(s.deployedAt).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
  return (
    <p className="ad-footer-deploy">
      <strong>{info.environment}</strong> runs <strong>{s.branch}</strong> at{' '}
      {s.pushed ? (
        <a href={`${REPO_URL}/commit/${s.commit}`} title={s.commit}>
          <code>{short}</code>
        </a>
      ) : (
        <code title={s.commit}>{short}</code>
      )}
      {s.changedFiles > 0 && (
        <span className="ad-footer-deploy-warn">
          {' '}
          + {s.changedFiles} uncommitted {s.changedFiles === 1 ? 'file' : 'files'}
        </span>
      )}
      {!s.pushed && <span className="ad-footer-deploy-warn"> · commit not pushed</span>}
      {' · '}deployed {when} by {s.deployedBy}
    </p>
  )
}
