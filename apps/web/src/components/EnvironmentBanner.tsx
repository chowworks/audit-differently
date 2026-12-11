import { useEffect, useState } from 'react'
import type { DeployInfo } from '@ad/types'
import { API_URL } from '@/services/api'

/**
 * A small tag in the corner when this page's API is not production, so a preview or a test system can never
 * be mistaken for the real one. It asks the API itself (GET /api/health/deploy) which environment it is, and under
 * that says what it runs: the branch, when and by whom, as apps/api/scripts/deploy-dev.sh stamped them. Production,
 * a local API and any failure show nothing.
 */
export function EnvironmentBanner({
  deployUrl = `${API_URL}/api/health/deploy`,
}: {
  deployUrl?: string
}) {
  const [info, setInfo] = useState<DeployInfo | null>(null)

  useEffect(() => {
    let cancelled = false
    fetch(deployUrl)
      .then((r) => (r.ok ? r.json() : null))
      .then((body: DeployInfo | null) => {
        const env = body?.environment
        if (!cancelled && body && env && env !== 'production' && env !== 'local') setInfo(body)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [deployUrl])

  if (!info) return null
  const s = info.stamp
  const when =
    s &&
    new Date(s.deployedAt).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    })
  return (
    <div
      role="status"
      title={`This page is talking to the ${info.environment} API, not production.`}
      className="fixed right-4 bottom-4 z-50 max-w-[calc(100vw-2rem)] rounded-2xl border-2 border-white bg-orange-700 px-4 py-2 text-white shadow-lg pointer-events-none"
    >
      <div className="text-sm font-extrabold uppercase tracking-wider">
        Test system · {info.environment} · not production
      </div>
      <div className="text-xs font-semibold [overflow-wrap:anywhere]">
        {s ? (
          <>
            Branch [{s.branch}] · Deployed: {when} by {s.deployedBy}
          </>
        ) : (
          'Not deployed with deploy-dev.sh: branch unknown'
        )}
      </div>
    </div>
  )
}
