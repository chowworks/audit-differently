import type { ReactNode } from 'react'
import type { SharedReport } from '@ad/types'
import { Icon } from '@/components/icons'
import { localDate } from '@/lib/format'

/** Whose report it is, on a shared link's page (#236), a funder link's and a monitor's (#237). */
export function SharedHead({ r }: { r: SharedReport }) {
  return (
    <div className="sh-head">
      <p className="aud-eyebrow">Shared by {r.workspaceName}</p>
      <h1 className="aud-h1">{r.engagement.name}</h1>
      <p className="text-sm text-soft">
        {[r.engagement.funder, r.engagement.number].filter(Boolean).join(' · ')}
      </p>
    </div>
  )
}

/** How to use the page: its own steps, then how long it opens and that every access is logged. */
export function SharedHow({ r, children }: { r: SharedReport; children: ReactNode }) {
  return (
    <details className="ss-help sh-how">
      <summary>
        <span className="ss-help-i">
          <Icon name="info" size={20} />
        </span>
        How to use this page?
      </summary>
      <ol>
        {children}
        <li>
          {r.expiresAt && <>The link works until {localDate(r.expiresAt)}. </>}Every data access is
          logged for {r.workspaceName}.
        </li>
      </ol>
    </details>
  )
}
