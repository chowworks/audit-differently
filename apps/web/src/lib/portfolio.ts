import {
  AWARD_STATE_LABELS,
  ENGAGEMENT_KIND_LABELS,
  awardState,
  type AwardListSettings,
  type AwardState,
  type EngagementSummary,
} from '@ad/types'
import { daysUntil, nextDue, workflow } from '@/lib/workflow'

/**
 * The portfolio (#89, D-01 and D-03): the Overview's tiles and the award list behind each. A tile and its list count
 * with the same function, so the list's row count always equals the tile's.
 */

/** The Overview's filters: one award ('' every one) and an Accountant ('' every one, 'none' unassigned). */
export interface PortfolioFilter {
  award: string
  accountant: string
}

export const TILES = [
  'application',
  'active',
  'expired',
  'lost',
  'budgets',
  'managed',
  'due',
  'missing',
] as const
export type TileKey = (typeof TILES)[number]

export const TILE_LABELS: Record<TileKey, string> = {
  application: 'In application',
  active: 'Active',
  expired: 'Expired',
  lost: 'Lost',
  budgets: 'Budgets in process',
  managed: 'Active awards managed',
  due: 'Award reports due',
  missing: 'Award documents missing',
}

/** Reports due within this many days count on "Award reports due". */
export const DUE_DAYS = 14

const ymd = (d: Date) => d.toISOString().slice(0, 10)

export const stateOf = (c: EngagementSummary, today: Date): AwardState => awardState(c, ymd(today))

/** The records the audit asks for that are not on file yet; 0 for a lost or expired award. */
export function missingOf(c: EngagementSummary, today: Date): number {
  const s = stateOf(c, today)
  if (s === 'lost' || s === 'expired') return 0
  const r = workflow(c, null, today).readiness
  return Math.max(0, r.need - r.have)
}

export function filterPortfolio(list: EngagementSummary[], f: PortfolioFilter) {
  return list.filter(
    (c) =>
      (!f.award || c.id === f.award) &&
      (!f.accountant ||
        (f.accountant === 'none' ? c.accountant == null : c.accountant?.id === f.accountant))
  )
}

/**
 * Whether an award counts on a tile. "Active awards managed" counts the chosen Accountant's active awards; with none
 * chosen, the signed-in person's and the unassigned ones, so a one-person team sees everything (D-01).
 */
export function onTile(
  key: TileKey,
  c: EngagementSummary,
  ctx: { today: Date; me: string; accountant: string }
): boolean {
  const s = stateOf(c, ctx.today)
  switch (key) {
    case 'application':
    case 'active':
    case 'expired':
    case 'lost':
      return s === key
    case 'budgets':
      return (s === 'awarded' || s === 'active') && c.budgetLineCount === 0
    case 'managed':
      return (
        s === 'active' &&
        (ctx.accountant
          ? ctx.accountant === 'none'
            ? c.accountant == null
            : c.accountant?.id === ctx.accountant
          : c.accountant == null || c.accountant.email.toLowerCase() === ctx.me.toLowerCase())
      )
    case 'due': {
      const d = nextDue(c, ctx.today)
      return !!d && daysUntil(d.dueDate, ctx.today) <= DUE_DAYS
    }
    case 'missing':
      return missingOf(c, ctx.today) > 0
  }
}

/** The award list's columns, each with the text it sorts, filters and searches by. */
export const COLUMNS = [
  'id',
  'state',
  'name',
  'kind',
  'funder',
  'accountant',
  'start',
  'end',
  'amount',
] as const
export type ColumnKey = (typeof COLUMNS)[number]

export const COLUMN_LABELS: Record<ColumnKey, string> = {
  id: 'ID',
  state: 'Status',
  name: 'Title',
  kind: 'Class',
  funder: 'Funder',
  accountant: 'Accountant',
  start: 'Start',
  end: 'End',
  amount: 'Amount',
}

/** The award's amount; a proposal's requested amount until it is awarded. */
export const amountOf = (c: EngagementSummary) => c.awardAmount ?? c.requestedAmount

/** A column's value as text: what a column filter lists and the search reads. */
export function cellText(c: EngagementSummary, key: ColumnKey, today: Date): string {
  switch (key) {
    case 'id':
      return c.number ?? ''
    case 'state':
      return AWARD_STATE_LABELS[stateOf(c, today)]
    case 'name':
      return c.name
    case 'kind':
      return ENGAGEMENT_KIND_LABELS[c.kind]
    case 'funder':
      return c.funder ?? ''
    case 'accountant':
      return c.accountant?.email ?? 'Unassigned'
    case 'start':
      return c.periodStart?.slice(0, 10) ?? ''
    case 'end':
      return c.periodEnd?.slice(0, 10) ?? ''
    case 'amount': {
      const a = amountOf(c)
      return a == null ? '' : String(a)
    }
  }
}

/** The list as the settings show it: column filters, then the search, then the sort. */
export function applyList(
  list: EngagementSummary[],
  s: AwardListSettings,
  today: Date
): EngagementSummary[] {
  const q = (s.search ?? '').trim().toLowerCase()
  const filters = Object.entries(s.filters ?? {}).filter(([, v]) => v.length) as [
    ColumnKey,
    string[],
  ][]
  const rows = list.filter(
    (c) =>
      filters.every(([k, v]) => v.includes(cellText(c, k, today))) &&
      (!q ||
        (['id', 'name', 'funder', 'accountant'] as const).some((k) =>
          cellText(c, k, today).toLowerCase().includes(q)
        ))
  )
  const sort = s.sort ?? { key: 'name', desc: false }
  const key = (COLUMNS as readonly string[]).includes(sort.key) ? (sort.key as ColumnKey) : 'name'
  const value = (c: EngagementSummary) =>
    key === 'amount' ? (amountOf(c) ?? -Infinity) : cellText(c, key, today).toLowerCase()
  return [...rows].sort((a, b) => {
    const x = value(a)
    const y = value(b)
    // Empty cells (no ID, no dates) go last whichever way it sorts.
    if (x === '' && y !== '') return 1
    if (y === '' && x !== '') return -1
    const c =
      typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))
    return (sort.desc ? -c : c) || a.name.localeCompare(b.name)
  })
}
