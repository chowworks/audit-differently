import { Prisma } from '@prisma/client'

/**
 * The tables that carry row-level security (the ones with a `tenant_read` policy, see
 * prisma/migrations/20261011000100_tenant_rls). A spec keeps this list equal to the database. A query that
 * cannot reach any of them skips the per-query transaction that sets the tenant context. Today that is every
 * table; the list exists so a table without tenant data (settings, say) can be added without that cost.
 */
export const TENANT_TABLES: ReadonlySet<string> = new Set([
  'Workspace',
  'User',
  'Membership',
  'Engagement',
  'BudgetLine',
  'BudgetFile',
  // Funder-approved budget modifications and their lines (migration 20261202000100, #93): owners and
  // bookkeepers read and write; a saved one is append-only.
  'BudgetModification',
  'BudgetModificationLine',
  // Each budget line's explanation for a counted month (migration 20261221000100, #115): only a closed month's change.
  'BudgetLineExplanation',
  // Each budget line's spend plan (migration 20261231001100, #233): the burn rate page's plan line; owners and bookkeepers.
  'SpendPlan',
  'MonthlyReport',
  'Expense',
  'Document',
  'ExpenseDocument',
  'Participant',
  'ParticipantDocument',
  'WexPayment',
  'WexPaymentDocument',
  'Check',
  // A month's reopenings (migration 20261015001500): append-only, they go only with their month.
  'ReportReopening',
  // A payroll zip staged while its matches are checked (migration 20261016001000).
  'PayrollMatchRun',
  'PayrollMatchFile',
  // One finished match run, for Admin tools → Matching statistics (migration 20261016001500): counts only.
  'MatchRunStat',
  // Shared links (migration 20261222000100, #236): owners make them; the request opening one reads its own.
  'ShareLink',
  'ShareLinkAccess',
  'DataAccessLog',
  'Suggestion',
  'ImportMapping',
  // Emailed receipts (migration 20261015001000). Its rows with no workspace yet are trusted work's alone (app.system),
  // so like every table here a query on it must set the request's context.
  'InboundReceipt',
  'DeletionRecord',
  'TermsAcceptance',
  // No workspace: a person's saved views of the award list, removed 2026-12-29 (migration 20261216000100, #89).
  // No longer read; its policies read app.user_id.
  'SavedAwardView',
  // No workspace: who made or unmade a platform admin. It is here because its policies read the request's context
  // (app.admin, app.user_id), so a query on it must set that context like any other.
  'PlatformRoleChange',
  // No workspace: what a platform admin set to highlight on payroll proof. Its insert policy reads app.admin and app.user_id.
  'HighlightSetting',
  // No workspace data: every receipts address used (migration 20261017000400). Its policies read app.admin and app.system.
  'ReceiptsAddress',
  // The workspace payroll match's person-pays, for its reconciliation (migration 20261017000500).
  'PayrollPayLine',
  // The staff list, its engagement tags and what the payroll match found of each person (migration 20261018000100):
  // owners and auditors read them, owners change them.
  'StaffMember',
  'StaffAssignment',
  'StaffPayProof',
  // Hours an owner typed for a person's month, to split pay that names no program (migration 20261231000500).
  'StaffHours',
  // Owners' decisions dropped because their file changed or left a month's payroll files (migration 20261018000400).
  'PayrollDroppedDecision',
  // No workspace: the payroll matchers' reading words a platform admin set (migration 20261019000400). Its insert
  // policy reads app.admin and app.user_id.
  'PayrollReadingSetting',
  // What AI read from a payroll file, kept by its contents (migration 20261019000500).
  'PayrollFileAiReading',
  // Each engagement's account mapping, for the month's expenses from the books (migration 20261109000100): owners
  // and auditors read it, owners change it.
  'AccountMapping',
  // The QuickBooks names list (migration 20261127000100): owners and bookkeepers read and keep it.
  'LineAlias',
  // An owner's word on a bill of the books: its receipt, its payment, or dropped (migrations 20261112000100, 0200). Read and changed as
  // the account mappings are.
  'BooksBill',
  // No workspace: the day windows a platform admin set for matching the books' bills to their proof (migration
  // 20261112000200). Its insert policy reads app.admin and app.user_id.
  'ExpenseMatchingSetting',
  // No workspace: the numbers a platform admin set for every one (migration 20261231000100). Its insert policy reads
  // app.admin and app.user_id.
  'SystemSetting',
  // No workspace: what a platform admin did that has no history of its own (migration 20261231000200). Its policies
  // read app.admin and app.user_id.
  'AdminAction',
  // No workspace: the official sources the rule sets cite (migration 20261231000800). Its policies read app.admin and
  // app.system.
  'SourceWatch',
])

type Fields = Map<string, string> // relation field name -> the model it points at
const relations = new Map<string, Fields>()
for (const m of Prisma.dmmf.datamodel.models) {
  relations.set(
    m.name,
    new Map(m.fields.filter((f) => f.kind === 'object').map((f) => [f.name, f.type]))
  )
}

const isPlain = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' &&
  v !== null &&
  (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null)

/**
 * Whether a query on `model` with these arguments can read or write a tenant table: the model itself is
 * one, or a relation followed anywhere in its select, include, where or nested writes leads to one. When in
 * doubt (an unknown model) it says yes, which only costs speed.
 */
export function touchesTenantTable(model: string, args: unknown): boolean {
  if (TENANT_TABLES.has(model)) return true
  const fields = relations.get(model)
  if (!fields) return true
  const walk = (node: unknown, current: string): boolean => {
    if (Array.isArray(node)) return node.some((n) => walk(n, current))
    if (!isPlain(node)) return false
    const own = relations.get(current)
    for (const [key, value] of Object.entries(node)) {
      const target = own?.get(key)
      if (target) {
        if (TENANT_TABLES.has(target) || walk(value, target)) return true
      } else if (walk(value, current)) {
        return true
      }
    }
    return false
  }
  return walk(args, model)
}
