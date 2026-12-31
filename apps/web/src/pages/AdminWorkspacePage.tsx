import { useParams } from 'react-router-dom'
import type { AdminWorkspaceDetail } from '@ad/types'
import { useLoad } from '@/hooks/useApi'
import { shortDate } from '@/lib/format'
import { Placeholder } from '@/components/Placeholder'
import { Card, Chip, Empty, ErrorNote } from '@/components/ui'
import { People, Rename, Tags } from '@/pages/WorkspacePage'
import { ReceiptsAddress } from '@/components/ReceiptsInbox'

const BASE = '/admin/workspaces'

/**
 * One workspace as the platform admin sees it: its people and its lists, through the admin routes. Workspace level
 * only, on purpose: it fetches no engagement and no access log, and has no delete.
 */
export function AdminWorkspacePage() {
  const { id } = useParams()
  const { data, error, status, reload } = useLoad<AdminWorkspaceDetail>(id ? `${BASE}/${id}` : null)
  if (error)
    return (
      <ErrorNote
        message={
          // The role is checked with Clerk on every request; it may have been taken away since the page loaded.
          status === 403 ? 'You are no longer a platform admin. Reload the page.' : error
        }
      />
    )
  if (!data) return <Placeholder />
  const w = { ...data, canManage: true }
  return (
    <>
      <div className="aud-head">
        <div>
          <p className="aud-eyebrow">Workspace</p>
          <h1 className="aud-h1">{w.name}</h1>
          <p className="aud-sub">
            Created {shortDate(w.createdAt)} ·{' '}
            {w.termsAcceptedAt
              ? `Terms accepted by its first owner ${shortDate(w.termsAcceptedAt)}`
              : 'Terms not yet accepted by an owner'}
          </p>
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-4">
        <div className="grid content-start gap-4 lg:col-span-3">
          <People w={w} onChange={reload} base={BASE} findPeople />
          <Rename w={w} onChange={reload} base={BASE} />
          <Card title="Documents">
            <ReceiptsAddress w={{ ...w, canManage: false }} onChange={reload} />
          </Card>
          <Tags w={w} onChange={reload} base={BASE} />
          <Card title="Suggestions">
            {w.suggestions.length === 0 && <Empty>No suggestions yet.</Empty>}
            {w.suggestions.length > 0 && (
              <ul className="aud-rows">
                {w.suggestions.map((s) => (
                  <li key={s.id} className="aud-row">
                    <span className="aud-row-main">
                      <span>
                        {s.kind === 'rule-set' && (
                          <>
                            <Chip tone="info">Rule set</Chip>{' '}
                          </>
                        )}
                        <b>{s.text}</b>
                      </span>
                      <span>
                        {s.by} · {shortDate(s.createdAt)}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </>
  )
}
