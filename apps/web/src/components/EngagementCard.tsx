import { Link } from 'react-router-dom'
import type { EngagementSummary } from '@ad/types'
import { lastSubmitted } from '@/lib/auditor'
import { money, periodLabel, shortDate } from '@/lib/format'
import { awardDatesWords } from '@/components/AwardWindowNote'
import { workflow } from '@/lib/workflow'
import { FullDemoChip, Chip } from '@/components/ui'
import { CustomFieldPills } from '@/components/CustomFields'

/** One engagement on the overview and in a workspace: where it is in the eight steps and what is next. */
export function EngagementCard({
  c,
  showWorkspace,
  audit = false,
}: {
  c: EngagementSummary
  showWorkspace: boolean
  /** The person audits its workspace: no blockers, workflow or next step, which are the team's work (#186). */
  audit?: boolean
}) {
  const w = workflow(c, null)
  const blockers = c.reports.reduce((t, r) => t + r.openBlockers, 0)
  const meta = [
    c.funder ? `Funded by ${c.funder}` : 'Funder not named yet',
    c.periodStart && c.periodEnd
      ? awardDatesWords(c)
      : c.status === 'lost'
        ? 'lost: not funded'
        : c.status === 'proposed'
          ? 'proposal stage'
          : 'dates not set',
    c.awardAmount != null
      ? money(c.awardAmount)
      : c.requestedAmount != null
        ? `${money(c.requestedAmount)} requested`
        : null,
  ].filter(Boolean)
  return (
    <section className={`ad-card ${audit ? 'ad-card-link' : ''}`}>
      <div className="ad-card-body ad-grant-card">
        <div className="ad-head !mb-0">
          <div>
            {(showWorkspace || c.number || c.workspaceFeaturedDemo) && (
              <p className="ad-eyebrow flex flex-wrap items-center gap-2">
                {showWorkspace && <span>{c.workspaceName}</span>}
                {c.workspaceFeaturedDemo && <FullDemoChip />}
                {showWorkspace && c.number && <span>·</span>}
                {c.number && (
                  <span className="ad-mono normal-case tracking-normal">{c.number}</span>
                )}
              </p>
            )}
            <h2 className="ad-card-title">
              {/* An auditor's whole card opens the final report (#214): no page in between. */}
              <Link
                to={audit ? `/engagements/${c.id}/report` : `/engagements/${c.id}`}
                className={`text-navy no-underline hover:underline ${audit ? 'ad-card-link-target' : ''}`}
              >
                {c.name}
              </Link>
            </h2>
            <p className="mt-1 text-sm text-soft">{meta.join(' · ')}</p>
            {/* Only the fields an owner ticked for the cards (#112); a blank one is not shown. */}
            <CustomFieldPills
              fields={(c.customFields ?? []).filter((f) => f.onOverview)}
              kind={c.kind}
              values={c.customValues}
            />
          </div>
          {!audit && (
            <div className="ad-actions">
              {blockers > 0 ? (
                <Chip tone="danger" fill>
                  {blockers} blocking
                </Chip>
              ) : (
                <Chip tone="ok">on track</Chip>
              )}
            </div>
          )}
        </div>
        {!audit && (
          <div>
            <div className="mb-1 flex justify-between text-sm">
              <span className="text-soft">Workflow progress</span>
              <b>
                {w.doneCount} of {w.total} steps
              </b>
            </div>
            <div className="ad-progress">
              <i style={{ width: `${(w.doneCount / w.total) * 100}%` }} />
            </div>
          </div>
        )}
        <div className="ad-grant-foot">
          {audit ? (
            <LastSubmitted c={c} />
          ) : (
            <span>
              <span className="ad-eyebrow mr-2 inline">Next up</span>
              {w.nextUp ? (
                <Link to={w.nextUp.href} className="font-semibold">
                  {w.nextUp.label}
                </Link>
              ) : (
                'Nothing waiting'
              )}
            </span>
          )}
          {!audit && (
            <Link to={`/engagements/${c.id}`} className="font-bold">
              Open engagement →
            </Link>
          )}
        </div>
      </div>
    </section>
  )
}

/** An auditor's card foot: the latest month the team submitted, which is what is new to read (#186). */
function LastSubmitted({ c }: { c: EngagementSummary }) {
  const r = lastSubmitted(c.reports)
  return r ? (
    <span>
      <span className="ad-eyebrow mr-2 inline">Last submitted</span>
      <span className="font-semibold">{periodLabel(r.period)}</span>
      <span className="text-soft"> · {shortDate(r.submittedAt)}</span>
    </span>
  ) : (
    <span className="text-soft">No month submitted yet</span>
  )
}
