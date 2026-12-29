import { SettingsLink } from '@/nav/SettingsLink'

const PATH_START = 'Workspace Settings > '
const PATH_END = 'Map Payroll Budget Line Items'
/** The checks whose words end in that path: a payroll line left unclear, and payroll set to Not linked (#144). */
const LINKED = new Set(['payroll-line-unclear', 'payroll-not-linked'])

/**
 * A check's words. A payroll line left unclear names the path to Map Payroll Budget Line Items (owner's wording,
 * 2026-11-28): that path is a link to the card in Workspace Settings.
 */
export function CheckMessage({
  code,
  message,
  link = true,
}: {
  code: string
  message: string
  /** False for a reader who can't open the card (an auditor): the words stay, without the link. */
  link?: boolean
}) {
  // The full path when the words give it; else the card's name alone (the Not linked warning, kept short).
  const to = message.indexOf(PATH_END)
  const start = message.indexOf(PATH_START)
  const from = start >= 0 && start < to ? start : to
  if (!link || !LINKED.has(code) || to < 0) return <>{message}</>
  const end = to + PATH_END.length
  return (
    <>
      {message.slice(0, from)}
      <SettingsLink at="payroll-rollup">{message.slice(from, end)}</SettingsLink>
      {message.slice(end)}
    </>
  )
}
