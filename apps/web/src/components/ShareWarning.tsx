import { HandCard } from './HandCard'

/** The one general warning before anyone outside the team is given records (Chow, 2026-12-22): a link, or a monitor. */
export function ShareWarning({
  how,
  children,
}: {
  /** How they get in, ending the sentence: "via a secure link". */
  how: string
  /** The steps, as list items. */
  children: React.ReactNode
}) {
  return (
    <HandCard
      title="Before you share"
      icon="⚠️"
      lead={`This report contains information that may be sensitive and personally identifiable, and will be shared with the named party ${how}.`}
    >
      <ol className="aud-hand-steps">{children}</ol>
    </HandCard>
  )
}
