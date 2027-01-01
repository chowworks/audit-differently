/**
 * The numbers a platform admin sets for every workspace (Admin tools → System settings; owner's decisions, 2026-12-29),
 * one entry each. A key with no saved row uses its `initial`. The database holds each key to the same range (migration
 * 20261231001400). A new setting is one entry here, its range in that constraint, and its readers.
 */
export const SYSTEM_SETTINGS = {
  'max-funders': {
    group: 'Awards',
    label: 'Funders on one award',
    hint: 'The most funders an award can have. Lowering it removes no funder.',
    unit: 'funders',
    initial: 10,
    min: 2,
    max: 50,
  },
  'max-grace-days': {
    group: 'Awards',
    label: 'Longest grace period',
    hint: 'The most days before an award starts, or after it ends, a transaction may still be dated.',
    unit: 'days',
    initial: 90,
    min: 0,
    max: 365,
  },
  'max-retention-years': {
    group: 'Awards',
    label: 'Longest document retention',
    hint: 'The longest an owner can set documents to be kept, counted from the award date.',
    unit: 'years',
    initial: 50,
    min: 1,
    max: 100,
  },
  'shared-link-days': {
    group: 'Shared links',
    label: 'A new link lasts',
    hint: 'How long a shared link works when it is made or sent again, unless the owner picks another day.',
    unit: 'days',
    initial: 7,
    min: 1,
    max: 90,
  },
  'shared-link-max-days': {
    group: 'Shared links',
    label: 'Longest a link can last',
    hint: 'How far ahead an owner can set a link to end, from today.',
    unit: 'days',
    initial: 30,
    min: 1,
    max: 90,
  },
  'shared-session-minutes': {
    group: 'Shared links',
    label: 'A code opens the page for',
    hint: 'Then the page asks for a new code.',
    unit: 'minutes',
    initial: 60,
    min: 10,
    max: 480,
  },
  'shared-code-minutes': {
    group: 'Shared links',
    label: 'An emailed code works for',
    hint: 'How long after it is sent a code can be entered.',
    unit: 'minutes',
    initial: 10,
    min: 5,
    max: 60,
  },
  'shared-code-tries': {
    group: 'Shared links',
    label: 'Tries for each code',
    hint: 'Wrong codes allowed before a new one must be asked for.',
    unit: 'tries',
    initial: 5,
    min: 3,
    max: 10,
  },
  'max-program-names': {
    group: 'Payroll',
    label: 'Names for one program',
    hint: "The most names a program can have across the books and the payroll company's files.",
    unit: 'names',
    initial: 20,
    min: 1,
    max: 100,
  },
  'max-platform-admins': {
    group: 'Platform admins',
    label: 'Platform admins',
    hint: 'The most platform admins at once. Lowering it removes nobody.',
    unit: 'admins',
    initial: 20,
    min: 2,
    max: 100,
  },
  'unfiled-email-days': {
    group: 'Unfiled emails',
    label: 'Unfiled emails are kept for',
    hint: 'Emails that reached no workspace, or were refused or failed, are removed this long after they arrive.',
    unit: 'days',
    initial: 30,
    min: 7,
    max: 365,
  },
  'person-limit-times': {
    group: 'Request limits',
    label: "Each signed-in person's limit",
    hint: 'A person may make this many times the requests a minute that one network address may. Only recorded for now: passing it stops nothing.',
    unit: 'times',
    initial: 2,
    min: 1,
    max: 10,
  },
  'ai-reads-workspace-day': {
    group: 'AI reading',
    label: 'AI reads a day for one workspace',
    hint: 'Only recorded for now: passing it stops nothing. The day starts at midnight Eastern time.',
    unit: 'reads',
    initial: 1000,
    min: 1,
    max: 100_000,
  },
  'ai-reads-app-day': {
    group: 'AI reading',
    label: 'AI reads a day for the whole app',
    hint: 'All workspaces together. Only recorded for now: passing it stops nothing.',
    unit: 'reads',
    initial: 5000,
    min: 1,
    max: 100_000,
  },
} as const

export type SystemSettingKey = keyof typeof SYSTEM_SETTINGS
export type SystemValues = Record<SystemSettingKey, number>
export const SYSTEM_SETTING_KEYS = Object.keys(SYSTEM_SETTINGS) as SystemSettingKey[]

/** Every setting as the app ships it. */
export const INITIAL_SYSTEM_VALUES = Object.fromEntries(
  SYSTEM_SETTING_KEYS.map((k) => [k, SYSTEM_SETTINGS[k].initial])
) as SystemValues

/** The settings Email administration keeps on its own page; System settings shows the rest. */
export const EMAIL_PAGE_SETTINGS: SystemSettingKey[] = ['unfiled-email-days']

/** Why `value` can't be saved for `key` beside the other values, or null. */
export function systemSettingProblem(
  key: SystemSettingKey,
  value: unknown,
  values: SystemValues
): string | null {
  const s = SYSTEM_SETTINGS[key]
  if (typeof value !== 'number' || !Number.isInteger(value) || value < s.min || value > s.max)
    return `Enter a whole number of ${s.unit}, ${s.min} to ${s.max}`
  if (key === 'shared-link-days' && value > values['shared-link-max-days'])
    return `At most the longest a link can last (${values['shared-link-max-days']} days)`
  if (key === 'shared-link-max-days' && value < values['shared-link-days'])
    return `At least what a new link lasts (${values['shared-link-days']} days)`
  return null
}

/** "an hour", "90 minutes": how a page and an email say a number of minutes. */
export function minutesInWords(n: number): string {
  if (n === 60) return 'an hour'
  if (n % 60 === 0) return `${n / 60} hours`
  return `${n} minutes`
}

/** Admin tools → System settings: every value in force, and who last changed each one (none: as the app ships it). */
export interface SystemSettingsDto {
  values: SystemValues
  lastChange: Partial<
    Record<SystemSettingKey, { changedAt: string; changedByEmail: string | null }>
  >
}

/** Where an admin change was made, as the Admin change history's filter names it. */
export const ADMIN_HISTORY_AREAS = {
  admins: 'Manage admins',
  matching: 'File Matching',
  settings: 'System settings',
  email: 'Email administration',
  rules: 'Rule sets',
} as const
export type AdminHistoryArea = keyof typeof ADMIN_HISTORY_AREAS

/**
 * One change a platform admin made (Admin tools → Admin change history): admin roles, File Matching's configuration,
 * system settings, an email run again, a documents address released, a source marked reviewed. Never a change inside a workspace: those stay in
 * that workspace's own access log (owner's decision, 2026-12-29).
 */
export interface AdminHistoryEntry {
  at: string
  byEmail: string | null
  area: AdminHistoryArea
  /** What was changed, in the words of its page: "Funders on one award", "Payroll reading", "pat@example.org". */
  subject: string
  /** What changed, one line each: "10 → 15". */
  changes: string[]
  /** An attempt that did not take (Clerk refused a role change). */
  failed?: boolean
}
