import { useState } from 'react'
import type { SourceFlag, SourceWatchDto } from '@ad/types'
import { useApi, useLoad } from '@/hooks/useApi'
import { localDate } from '@/lib/format'
import { Button, Card, ErrorNote, Notice } from '@/components/ui'

const NEW_ISSUE = 'https://github.com/chowworks/audit-differently/issues/new'

/** GitHub's own new-issue form, filled in. A person reads it and files it; the app sends GitHub nothing itself. */
function issueLink(f: SourceFlag): string {
  const changed = f.status === 'changed'
  const title = `[Checks] ${changed ? 'Source text changed' : 'Could not check'}: ${f.citation}`
  const body = [
    `**Source:** ${f.citation}`,
    f.url,
    '',
    changed
      ? `The weekly check of ${localDate(f.checkedAt)} found the text differs from the saved copy. Read the source and decide whether a rule needs a new version. Then mark it reviewed in Admin tools → Rule sets.`
      : `The weekly check of ${localDate(f.checkedAt)} could not read this source (${f.reason}). Check that the link still works.`,
  ].join('\n')
  return `${NEW_ISSUE}?${new URLSearchParams({ title, body })}`
}

/** Admin tools → Rule sets: the official sources the weekly check flagged (#228). */
export function SourceWatchCard() {
  const api = useApi()
  const { data, error, setData } = useLoad<SourceWatchDto>('/admin/source-watch')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  const markReviewed = async (f: SourceFlag) => {
    setBusy(true)
    setFailed(null)
    setDone(null)
    try {
      setData(
        await api.post<SourceWatchDto>('/admin/source-watch/reviewed', {
          citation: f.citation,
          hash: f.hash,
        })
      )
      setDone(`${f.citation} marked reviewed.`)
    } catch (e) {
      setFailed((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card eyebrow="Checked weekly" title="Changes at the official sources">
      {done && (
        <Notice tone="ok" fade>
          {done}
        </Notice>
      )}
      <ErrorNote message={failed ?? error} />
      {data && (
        <>
          <p className="text-sm text-soft">
            {data.checkedAt
              ? `${data.sources} sources watched, last checked ${localDate(data.checkedAt)}. ${
                  data.flags.length ? '' : 'No changes to review.'
                }`
              : `${data.sources} sources watched. Not checked yet.`}
          </p>
          {data.flags.length > 0 && (
            <ul className="aud-rows">
              {data.flags.map((f) => (
                <li key={f.citation} className="aud-row">
                  <span className="aud-row-main">
                    <b>
                      <a
                        href={f.url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-navy underline hover:opacity-80"
                      >
                        {f.citation}
                      </a>
                    </b>
                    <span>
                      Found {localDate(f.checkedAt)}
                      {f.reason ? ` · ${f.reason}` : ''}
                    </span>
                  </span>
                  {/* The app's warning chip (as Cost Rule Warning), here only to read, so no pointer or hover. */}
                  <span className="aud-chip aud-chip-missing aud-chip-caution cursor-default hover:bg-[var(--yellow-soft)]">
                    ⚠ {f.status === 'changed' ? 'Changed' : 'Could not check'}
                  </span>
                  <a
                    href={issueLink(f)}
                    target="_blank"
                    rel="noreferrer"
                    className="aud-btn aud-btn-navy aud-btn-sm"
                  >
                    Create issue
                  </a>
                  {f.status === 'changed' && (
                    <Button kind="navy" size="sm" disabled={busy} onClick={() => markReviewed(f)}>
                      Mark reviewed
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Card>
  )
}
