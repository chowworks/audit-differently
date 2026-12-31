import type { ReactNode } from 'react'

/** A page's last box, red all round: what can't be undone, each on its own row with its button at the end. */
export function DangerZone({ children }: { children: ReactNode }) {
  return (
    <section
      id="danger-zone"
      className="aud-card aud-danger-zone"
      aria-labelledby="danger-zone-title"
    >
      <h2 id="danger-zone-title">
        <span aria-hidden="true">
          <svg viewBox="0 0 24 24" width="18" height="18">
            <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01" />
          </svg>
        </span>
        Danger zone
      </h2>
      {children}
    </section>
  )
}

/** One thing to do: its name, one line on what it does, and its button. */
export function ActionRow({
  title,
  action,
  children,
}: {
  title: string
  action: ReactNode
  children: ReactNode
}) {
  return (
    <div className="aud-action-row">
      <div className="min-w-0">
        <b>{title}</b>
        <div>{children}</div>
      </div>
      {action}
    </div>
  )
}
