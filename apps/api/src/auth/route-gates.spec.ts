import 'reflect-metadata'
import { RequestMethod } from '@nestjs/common'
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants'
import { AppModule } from '../app.module'
import { AdminGuard } from './admin.guard'
import { AuthenticatedGuard } from './authenticated.guard'
import { SKIP_TERMS_GATE } from './skip-terms-gate.decorator'

/**
 * Every HTTP route of the API, read from the controllers' decorators, and whether AuthenticatedGuard applies
 * to it. This data holds payroll and eligibility records: a route without the guard is a public one, and the
 * list of those is four long and written down here. Adding a route means adding it to the list below.
 */
type Ctor = { new (...args: never[]): unknown; prototype: Record<string, unknown> }

/** The controllers reachable from AppModule through its imports. */
function controllersOf(mod: Ctor, seen = new Set<Ctor>()): Ctor[] {
  if (seen.has(mod)) return []
  seen.add(mod)
  const own = (Reflect.getMetadata('controllers', mod) ?? []) as Ctor[]
  const imports = (Reflect.getMetadata('imports', mod) ?? []) as Ctor[]
  return [...own, ...imports.flatMap((m) => controllersOf(m, seen))]
}

const join = (...parts: (string | undefined)[]) =>
  '/' +
  parts
    .map((p) => (p ?? '').replace(/^\/+|\/+$/g, ''))
    .filter(Boolean)
    .join('/')

/** Each route as "GET /api/path", with whether the guard runs for it (on the class or the handler). */
function routes(): { route: string; gated: boolean; admin: boolean; skipsTerms: boolean }[] {
  const out: { route: string; gated: boolean; admin: boolean; skipsTerms: boolean }[] = []
  for (const ctrl of controllersOf(AppModule as unknown as Ctor)) {
    const base = Reflect.getMetadata(PATH_METADATA, ctrl) as string | undefined
    const classGuards = (Reflect.getMetadata(GUARDS_METADATA, ctrl) ?? []) as unknown[]
    for (const name of Object.getOwnPropertyNames(ctrl.prototype)) {
      const handler = ctrl.prototype[name]
      if (typeof handler !== 'function' || name === 'constructor') continue
      const method = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined
      if (method === undefined) continue
      const path = Reflect.getMetadata(PATH_METADATA, handler) as string | undefined
      const guards = [
        ...classGuards,
        ...((Reflect.getMetadata(GUARDS_METADATA, handler) ?? []) as unknown[]),
      ]
      out.push({
        route: `${RequestMethod[method]} ${join('api', base, path)}`,
        gated: guards.includes(AuthenticatedGuard),
        // AdminGuard reads the caller AuthenticatedGuard verified, so it must come after it.
        admin:
          guards.includes(AdminGuard) &&
          guards.indexOf(AuthenticatedGuard) < guards.indexOf(AdminGuard),
        skipsTerms: !!(
          Reflect.getMetadata(SKIP_TERMS_GATE, handler) ??
          Reflect.getMetadata(SKIP_TERMS_GATE, ctrl)
        ),
      })
    }
  }
  return out
}

/** The routes that answer without a signed-in caller, and why each may. */
const PUBLIC = [
  // Which system this is; the answer holds no configuration (health.controller.spec).
  'GET /api/health',
  // How many proof uploads failed and how many requests answered 5xx in the last 15 minutes, for the uptime
  // monitors: status, count and window only, 503 when any, each result reused for a minute (health.controller.spec).
  'GET /api/health/upload-failures',
  'GET /api/health/server-errors',
  // What deploy-dev.sh deployed: branch, commit, changed files, time, deployer's git name; null in production.
  'GET /api/health/deploy',
  // The file behind a signed, expiring token that the gated (and logged) /documents/:id/url issued; local disk
  // only, 404 when R2 is configured. The signature is the credential, as with an R2 signed URL.
  'GET /api/documents/local/:token',
  // The contact form a visitor fills in before having an account: validated, throttled to 5 per 10 minutes, honeypot.
  'POST /api/contact',
  // The email provider's webhook for emailed receipts (Resend inbound): its credential is the provider's Svix signature
  // over the raw body, checked in constant time with a five-minute window; it only queues the email (once per provider
  // id) and answers at once, nothing is read back; throttled to 60 a minute; 404 while the feature is not set up.
  'POST /api/inbound/resend',
  // A shared link's page (#236), for one named person with no account. The link's token (only its hash is kept) finds
  // the link; turned off or past its end, nothing. Before a code: the person's name, a hint of their email, the
  // workspace's name. A code goes only to the link's own email (5 an hour). Everything else needs the session a code
  // opened (60 minutes in all), reads only the link's transactions and their documents, and is logged; the
  // database refuses the request's writes but its own codes and log lines (migration 20261222000100). All throttled.
  'GET /api/shared/:token',
  'POST /api/shared/:token/code',
  'POST /api/shared/:token/session',
  'GET /api/shared/:token/report',
  'GET /api/shared/:token/documents/:documentId/file',
  'GET /api/shared/:token/proof/:target/:id/:documentId',
  'GET /api/shared/:token/export',
]

/** The gated routes a person who has not accepted the current Terms may still call: the Terms screen's own. */
const OPEN_BEFORE_TERMS = ['GET /api/me', 'POST /api/me/terms']

/**
 * The platform admin's routes: AdminGuard after AuthenticatedGuard, which checks the Clerk role and sets the admin's
 * database flag. Workspace level only: people, name, lists, suggestions, creating a workspace, who is an admin, and the emailed
 * receipts that went nowhere or were refused or failed. No
 * route below the workspace (engagements, months, documents, participants, the access log, deletion) is here, so
 * the flag is never set there and an admin is only what their memberships make them (404 elsewhere).
 */
const ADMIN = [
  'POST /api/workspaces',
  'GET /api/admin/workspaces',
  'GET /api/admin/workspaces/:id',
  'PATCH /api/admin/workspaces/:id',
  'PATCH /api/admin/workspaces/:id/lists',
  'POST /api/admin/workspaces/:id/members',
  'PATCH /api/admin/workspaces/:id/members/:userId',
  'DELETE /api/admin/workspaces/:id/members/:userId',
  'GET /api/admin/users',
  'GET /api/admin/admins',
  'PUT /api/admin/users/:id/role',
  // Email administration: emailed receipts that reached no workspace, or were refused or failed. Metadata only.
  'GET /api/admin/inbound',
  'POST /api/admin/inbound/:id/run-again',
  // Highlights: what is highlighted on each payroll proof type, for the whole system.
  'GET /api/admin/highlights',
  'PUT /api/admin/highlights/:kind',
  'GET /api/admin/payroll-reading',
  'PUT /api/admin/payroll-reading',
  'GET /api/admin/expense-matching',
  'PUT /api/admin/expense-matching',
  // System settings: the numbers that hold for every workspace.
  'GET /api/admin/settings',
  'PUT /api/admin/settings',
  // Matching statistics: counts, sizes and durations of finished match runs, across workspaces.
  'GET /api/admin/match-stats',
  // Email administration → Receipts addresses: every address used, and releasing a previously used one (never a
  // current one).
  'GET /api/admin/receipts-addresses',
  'POST /api/admin/receipts-addresses/:id/release',
  // Admin change history: every change a platform admin made (roles, File Matching, system settings, email).
  'GET /api/admin/history',
  // Rule sets, for an admin in any role or none (owners and bookkeepers read GET /api/rule-sets).
  'GET /api/admin/rule-sets',
  'GET /api/admin/source-watch',
  'POST /api/admin/source-watch/reviewed',
]

/** Every other route. A member of another workspace gets 404 from each; the role checks are in the specs beside each service. */
const GATED = [
  ...ADMIN,
  'GET /api/me',
  'POST /api/me/terms',
  'GET /api/rule-sets',
  // The system settings in force, the same for every workspace: no records, nothing logged.
  'GET /api/settings',
  'GET /api/workspaces',
  'GET /api/workspaces/:id',
  'PATCH /api/workspaces/:id',
  'PATCH /api/workspaces/:id/lists',
  'GET /api/workspaces/:id/activity',
  'POST /api/workspaces/:id/suggestions',
  'POST /api/workspaces/:id/members',
  'PATCH /api/workspaces/:id/members/:userId',
  'DELETE /api/workspaces/:id/members/:userId',
  'GET /api/workspaces/:id/deletion-summary',
  'POST /api/workspaces/:id/deletion',
  'GET /api/workspaces/:id/deletion/:deletionId/parts/:n',
  'DELETE /api/workspaces/:id',
  'GET /api/engagements',
  'POST /api/engagements',
  'POST /api/engagements/prefill',
  'GET /api/engagements/number-in-use',
  'GET /api/engagements/:id',
  'PATCH /api/engagements/:id',
  'POST /api/engagements/:id/reviewed',
  'GET /api/engagements/:id/audit-package',
  'GET /api/engagements/:id/deletion-summary',
  'POST /api/engagements/:id/deletion',
  'GET /api/engagements/:id/deletion/:deletionId/parts/:n',
  'DELETE /api/engagements/:id',
  'POST /api/engagements/:id/reports',
  'POST /api/engagements/:id/participants',
  'GET /api/engagements/:id/budget-lines/file',
  'POST /api/engagements/:id/budget-lines/file',
  'POST /api/engagements/:id/budget-lines/upload',
  'POST /api/engagements/:id/budget-lines/draft',
  'POST /api/engagements/:id/budget-lines/draft-save',
  'GET /api/engagements/:id/budget-lines/files',
  'GET /api/engagements/:id/budget-lines/files/:fileId',
  'GET /api/engagements/:id/forecast',
  'PUT /api/engagements/:id/explanations/:lineId',
  'GET /api/forecasts',
  'GET /api/workspaces/:id/funds',
  'POST /api/engagements/:id/lost',
  'PATCH /api/engagements/:id/retention',
  'GET /api/engagements/:id/budget-modifications',
  'POST /api/engagements/:id/budget-modifications',
  'POST /api/engagements/:id/budget-modifications/read',
  'PUT /api/engagements/:id/budget-modifications/:modId',
  'POST /api/engagements/:id/budget-modifications/:modId/save',
  'DELETE /api/engagements/:id/budget-modifications/:modId',
  'POST /api/engagements/:id/imports/read',
  'POST /api/engagements/:id/imports/suggest',
  'POST /api/engagements/:id/imports/preview',
  'POST /api/engagements/:id/imports',
  'GET /api/engagements/:id/final-report',
  // Shared links (#236): owners make, list, extend and turn off links to chosen transactions.
  // A funder's monitor (#237): their home and the funder page of the engagements an owner confirmed, never another's.
  'GET /api/monitor/engagements',
  'GET /api/monitor/engagements/:id/report',
  'GET /api/monitor/engagements/:id/documents/:documentId/file',
  'GET /api/monitor/engagements/:id/proof/:target/:itemId/:documentId',
  'GET /api/monitor/engagements/:id/export',
  // Owners: what a monitor may be given, and what they have.
  'GET /api/workspaces/:id/monitor-choices',
  'PUT /api/workspaces/:id/members/:userId/engagements',
  'POST /api/engagements/:id/shared-links',
  'POST /api/engagements/:id/funder-links',
  'GET /api/engagements/:id/shared-links',
  'POST /api/shared-links/:id/extend',
  'POST /api/shared-links/:id/resend',
  'POST /api/shared-links/:id/turn-off',
  'GET /api/reports/:id',
  'GET /api/reports/:id/bundle',
  'POST /api/reports/:id/expenses',
  'PATCH /api/expenses/:id',
  'DELETE /api/expenses/:id',
  'POST /api/expenses/:id/documents',
  'DELETE /api/expenses/:id/documents/:documentId',
  'POST /api/reports/:id/wex',
  'PATCH /api/wex/:id',
  'DELETE /api/wex/:id',
  'POST /api/wex/:id/documents',
  'POST /api/reports/:id/closing',
  'POST /api/reports/:id/send-back',
  'POST /api/reports/:id/request-edits',
  'DELETE /api/reports/:id',
  'POST /api/reports/:id/reopen',
  'POST /api/reports/:id/recheck',
  'POST /api/reports/:id/checks/:checkId/decision',
  'POST /api/reports/:id/submit',
  'POST /api/reports/:id/receipts',
  'PATCH /api/receipts/:id',
  'POST /api/receipts/:id/match',
  'DELETE /api/receipts/:id/match/:expenseId',
  'POST /api/receipts/:id/dismiss',
  'GET /api/workspaces/:id/receipts-inbox',
  'POST /api/inbound-receipts/:id/run-again',
  'POST /api/inbound-receipts/:id/dismiss',
  'POST /api/inbound-receipts/:id/file',
  'POST /api/reports/:id/payroll-documents',
  'POST /api/reports/:id/payroll-documents/replace',
  'GET /api/payroll/:target/:id/lines',
  'GET /api/payroll/statements/:documentId/file',
  'PUT /api/payroll/:target/:id/statement',
  'GET /api/payroll/:target/:id/proof/:documentId',
  'GET /api/payroll-match/:runId/files/:fileId/copy',
  'POST /api/reports/:id/payroll-match',
  'GET /api/reports/:id/payroll-match',
  'GET /api/payroll-match/:runId/progress',
  'POST /api/payroll-match/:runId/files',
  'GET /api/payroll-match/:runId',
  'POST /api/payroll-match/:runId/ai-read',
  'GET /api/payroll-ai',
  'GET /api/payroll-match/:runId/files/:fileId',
  'POST /api/payroll-match/:runId/save',
  'DELETE /api/payroll-match/:runId',
  'POST /api/documents',
  'GET /api/documents/of-workspace/:workspaceId',
  'DELETE /api/documents/:id',
  'GET /api/documents/:id/url',
  'GET /api/documents/:id/file',
  'PATCH /api/participants/:id',
  'DELETE /api/participants/:id',
  'PATCH /api/participants/:id/tags',
  'POST /api/participants/:id/documents',
  'DELETE /api/participants/:id/documents/:documentId',
  // The workspace payroll match and its reconciliation (GitHub issue #22): owners only (owner's decision, 2026-11-14:
  // Month End Close is their working page); the program names too (an auditor's no more, #185).
  'GET /api/workspaces/:id/payroll',
  'PATCH /api/workspaces/:id/payroll',
  'GET /api/workspaces/:id/program-names',
  'POST /api/workspaces/:id/program-names',
  'PUT /api/workspaces/:id/program-names',
  'GET /api/workspaces/:id/payroll/:period/reconciliation',
  'GET /api/workspaces/:id/payroll/:period/months',
  'POST /api/workspaces/:id/payroll/:period/match',
  'GET /api/workspaces/:id/payroll/:period/match',
  'POST /api/workspaces/:id/payroll/lines/:lineId/link',
  'POST /api/workspaces/:id/payroll/lines/:lineId/not-funded',
  'DELETE /api/workspaces/:id/payroll/lines/:lineId/not-funded',
  'POST /api/workspace-payroll-match/:runId/files',
  'GET /api/workspace-payroll-match/:runId/progress',
  'GET /api/workspace-payroll-match/:runId',
  'POST /api/workspace-payroll-match/:runId/staff',
  'POST /api/workspace-payroll-match/:runId/ai-read',
  'POST /api/workspace-payroll-match/:runId/participants',
  'GET /api/workspace-payroll-match/:runId/files/:fileId',
  'GET /api/workspace-payroll-match/:runId/files/:fileId/copy',
  'POST /api/workspace-payroll-match/:runId/save',
  'DELETE /api/workspace-payroll-match/:runId',
  // The match by the staff list and the participant lists (GitHub issue #22): its engagement cards, the register's
  // suggestions for the staff list, and matching a month again. Owners only.
  'GET /api/workspaces/:id/payroll/:period/engagements',
  'GET /api/workspaces/:id/payroll/:period/staff-suggestions',
  'POST /api/workspaces/:id/payroll/:period/match-again',
  'GET /api/workspaces/:id/payroll/:period/files',
  'GET /api/workspaces/:id/payroll/:period/files.zip',
  'GET /api/workspaces/:id/payroll/:period/files/:documentId/file',
  'POST /api/workspaces/:id/payroll/:period/files/:documentId/remove',
  // The staff list and engagement staffing: owners change it, owners and auditors read it.
  'GET /api/workspaces/:id/staff',
  'POST /api/workspaces/:id/staff',
  'PUT /api/staff/:staffId/hours/:period',
  'PATCH /api/staff/:staffId',
  'DELETE /api/staff/:staffId',
  'PUT /api/staff/:staffId/engagements/:engagementId',
  'DELETE /api/staff/:staffId/engagements/:engagementId',
  // Find anything's records (#258): owners and bookkeepers, only what their role opens; the words in the body.
  'POST /api/workspaces/:id/find',
  // The QuickBooks names list and the payroll rollup: owners and bookkeepers keep them. The month's expenses from the
  // books: owners only. An auditor reads none of it.
  'GET /api/workspaces/:id/line-aliases',
  'POST /api/workspaces/:id/line-aliases',
  'POST /api/workspaces/:id/line-aliases/choose',
  'POST /api/workspaces/:id/line-aliases/file',
  'POST /api/workspaces/:id/line-aliases/group',
  'PATCH /api/workspaces/:id/line-aliases/:aliasId',
  'DELETE /api/workspaces/:id/line-aliases/:aliasId',
  'GET /api/workspaces/:id/spending-kinds',
  'POST /api/workspaces/:id/spending-kinds/preview',
  'PUT /api/workspaces/:id/spending-kinds',
  'GET /api/workspaces/:id/rule-sets',
  'POST /api/workspaces/:id/rule-sets/preview',
  'PUT /api/workspaces/:id/rule-sets',
  'GET /api/workspaces/:id/payroll-rollup',
  'POST /api/workspaces/:id/payroll-rollup/:kind/preview',
  'PUT /api/workspaces/:id/payroll-rollup/:kind',
  'GET /api/workspaces/:id/expenses/:period',
  'POST /api/workspaces/:id/expenses/:period/save',
  // The receipts of the books' bills, and an owner's word on a bill (owner's decision, 2026-11-12).
  'POST /api/workspaces/:id/expenses/:period/receipts',
  'GET /api/workspaces/:id/expenses/:period/receipts/:documentId/file',
  'DELETE /api/workspaces/:id/expenses/:period/receipts/:documentId',
  'POST /api/workspaces/:id/payroll/:period/files/:documentId/move',
  'POST /api/workspaces/:id/payroll/:period/files/:documentId/rename',
  // The emailed documents inbox's Move to… (owner's decision, 2026-11-17).
  'GET /api/workspaces/:id/emailed/:inboundId/files',
  'POST /api/workspaces/:id/emailed/:inboundId/files/:documentId/move',
  'PUT /api/workspaces/:id/expenses/bills',
  'PUT /api/workspaces/:id/expenses/duplicates',
  'PUT /api/workspaces/:id/expenses/payments',
]

describe('route gates', () => {
  const all = routes()

  it('finds every route', () => {
    expect(all).toHaveLength(PUBLIC.length + GATED.length)
    expect(new Set(all.map((r) => r.route))).toEqual(new Set([...PUBLIC, ...GATED]))
  })

  it('puts AuthenticatedGuard on every route but the public ones', () => {
    expect(
      all
        .filter((r) => !r.gated)
        .map((r) => r.route)
        .sort()
    ).toEqual([...PUBLIC].sort())
  })

  it('guards each listed route', () => {
    const gated = new Set(all.filter((r) => r.gated).map((r) => r.route))
    for (const route of GATED) expect([route, gated.has(route)]).toEqual([route, true])
  })

  it('puts AdminGuard, after AuthenticatedGuard, on exactly the admin routes', () => {
    expect(
      all
        .filter((r) => r.admin)
        .map((r) => r.route)
        .sort()
    ).toEqual([...ADMIN].sort())
  })

  it('asks for accepted Terms on every gated route but the two the Terms screen needs', () => {
    expect(
      all
        .filter((r) => r.gated && r.skipsTerms)
        .map((r) => r.route)
        .sort()
    ).toEqual([...OPEN_BEFORE_TERMS].sort())
  })
})
