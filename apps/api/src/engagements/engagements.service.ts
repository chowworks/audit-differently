import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import {
  DOCUMENT_KIND_LABELS,
  DOCUMENT_KINDS,
  ENGAGEMENT_CODE_PATTERN,
  ENGAGEMENT_KIND_LABELS,
  ENGAGEMENT_KINDS,
  ENGAGEMENT_TRACK_LABELS,
  ENGAGEMENT_TRACKS,
  RULE_SETS,
  RULE_SET_IDS,
  WRITE_ROLES,
  inUseWords,
  awardWindow,
  cents,
  cleanAwardTerms,
  cleanFunders,
  funderContacts,
  funderNames,
  funderProblemWords,
  fundersOf,
  sameFunders,
  storedFunders,
  retentionError,
  retentionOf,
  retentionWords,
  type EngagementRetention,
  type FundedAward,
  type AwardBudgetDraft,
  type AwardPrefillResult,
  type DocumentKind,
  type EngagementDetail,
  type EngagementInput,
  type EngagementInUse,
  type EngagementKind,
  type EngagementTrack,
  type EngagementStatus,
  type EngagementSummary,
  type LoggedChange,
  type ParticipantDto,
  type PayrollBudgetKind,
  type ReportLine,
  type ReportStatus,
  type ReportSummary,
  type EmailedReadValue,
  type SetupFlag,
  missingCustomFields,
  ruleSetsOf,
} from '@ad/types'
import { Prisma } from '@prisma/client'
import { ChecksService } from '../checks/checks.service'
import { dueDate } from '../checks/rules'
import { AccessLogService } from '../core/access-log.service'
import { citedByKind } from '../core/auditor-documents'
import {
  allow,
  isAuditor,
  seesMonth,
  tenantWhere,
  workspaceRole,
  type Caller,
} from '../core/caller'
import { changesOf, howMany, monthName, type Fields } from '../core/changes'
import { maxFunders, systemValue } from '../core/system-settings.service'
import { documentDto } from '../documents/document.dto'
import { aiBudget } from '../core/ai-budget'
import { PrismaService } from '../prisma/prisma.service'
import { countsOnBudget, participantPaySpend, payrollCovers } from '../reports/report-lines'
import { allTagTypes, cleanTags, tagWords } from '../workspaces/tags'
import {
  cleanCustomValues,
  customFieldsOf,
  customValuesOf,
  lockedCustomFields,
  sameFields,
  staleFields,
} from '../workspaces/custom-fields'
import { cleanEligibilityItems, eligibilityItemsOf } from './eligibility'
import { currentAmount, savedDeltasByLine } from './budget-current'
import { fundersChanges } from './funders'
import {
  aiReadAward,
  aiReadBudget,
  classifyDoc,
  mergeAwardReads,
  MAX_PREFILL_FILES,
  PREFILL_MIME,
  type AwardReadResult,
} from './read-award'
import { looksLike } from '../documents/documents.service'
import { aiConfigured } from '../imports/ai-guess'

const iso = (d: Date) => d.toISOString()
const DAY = /^\d{4}-\d{2}-\d{2}$/

/** How the engagement page words a record that does not exist (RecordModal, and the Details modal's checkboxes). */
const WAIVER_WORDS: Partial<Record<DocumentKind, string>> = {
  proposal: 'proposal',
  'award-letter': 'award letter',
  'budget-narrative': 'budget narrative',
  contract: 'signed contract',
}
const waiverWord = (k: DocumentKind) => WAIVER_WORDS[k] ?? DOCUMENT_KIND_LABELS[k]

const RULE_SET_LABELS: Record<string, string> = Object.fromEntries(
  RULE_SETS.map((s) => [s.id, `${s.number}. ${s.name}`])
)

/** An engagement's status as its chip on the engagement page shows it. */
const STATUS_WORDS: Record<EngagementStatus, string> = {
  proposed: 'proposed',
  awarded: 'awarded',
  active: 'active',
  closed: 'closed',
  lost: 'lost',
}

/**
 * An engagement in the access log, each field under the label the Details modal and the setup flow show for it:
 * amounts, dates, kinds and statuses by value; people's names, contacts, free text, the checklist (its items are
 * the owners' own words) and a waiver's reason by name alone.
 */
const ENGAGEMENT_FIELDS: Fields = {
  kind: { label: 'Kind', show: 'text', labels: ENGAGEMENT_KIND_LABELS },
  name: { label: 'Name', show: 'text' },
  status: { label: 'Status', show: 'text', labels: STATUS_WORDS },
  tracks: { label: 'Records kept', show: 'list', labels: ENGAGEMENT_TRACK_LABELS },
  funder: { label: 'Funding organization', show: 'text' },
  funderContact: { label: 'Funding organization contact' },
  solicitation: { label: 'Proposal name', show: 'text' },
  number: { label: 'Contract number', show: 'text' },
  code: { label: 'Engagement code', show: 'text' },
  requestedAmount: { label: 'Amount requested', show: 'money' },
  awardAmount: { label: 'Award amount', show: 'money' },
  proposalSubmittedOn: { label: 'Submitted on', show: 'date' },
  awardedOn: { label: 'Award letter dated', show: 'date' },
  periodStart: { label: 'Starts', show: 'date' },
  periodEnd: { label: 'Ends', show: 'date' },
  graceBefore: { label: 'Grace days before the start', show: 'text' },
  graceAfter: { label: 'Grace days after the end', show: 'text' },
  reportDueDay: { label: 'Monthly report due on day', show: 'text' },
  // On no screen today; kept for an API caller.
  indirectTerms: { label: 'Indirect terms' },
  reportTo: { label: 'Submitted to' },
  submissionMethod: { label: 'How it is submitted' },
  preparerName: { label: 'Prepared by' },
  preparerOrganization: { label: 'Preparer organization' },
  authorizerName: { label: 'Authorized by' },
  authorizerOrganization: { label: 'Authorizer organization' },
  eligibilityItems: { label: 'Participant files' },
  ruleSets: { label: 'Rule sets', show: 'list', labels: RULE_SET_LABELS },
  ownRuleSets: {
    label: 'Rule sets from',
    show: 'text',
    labels: { true: 'its own list', false: "the workspace's" },
  },
  awardTerms: { label: "Award's own terms" },
  ...Object.fromEntries(
    DOCUMENT_KINDS.map((k) => [`waiver:${k}`, { label: `No ${waiverWord(k)}` }])
  ),
}

/**
 * The fields with the engagement's tags in the workspace's words ("Funding source: Youth Workforce Fund"), and each
 * custom field under its own name. A custom value may be free text, so every one is logged by the field's name alone.
 */
const fieldsFor = (w: { tagTypes?: unknown; customFields?: unknown }): Fields => ({
  ...ENGAGEMENT_FIELDS,
  tags: { label: 'Tags', show: 'list', labels: tagWords(w) },
  ...Object.fromEntries(customFieldsOf(w).map((f) => [`custom:${f.key}`, { label: f.label }])),
})

/**
 * An update's data with what its funders mean for the award's own text (#96). Contacts that say the same keep the text
 * as it was written; and one funder left alone gives the award its number and indirect rate where the award has none.
 */
function withFunderText(
  before: FundedAward,
  data: Prisma.EngagementUncheckedUpdateInput,
  input: Partial<EngagementInput>
): Prisma.EngagementUncheckedUpdateInput {
  const out = { ...data }
  if (
    data.funders !== undefined &&
    funderContacts(cleanFunders(data.funders)) === funderContacts(storedFunders(before))
  )
    delete out.funderContact
  // Read from what was sent: a number typed for a funder that is otherwise the same is no change to the list.
  const only = input.funders?.length === 1 ? input.funders[0] : undefined
  if (!only) return out
  // One funder all along only carries a copy of the award's own, which a person who clears it means to lose.
  const wasSeveral = cleanFunders(storedFunders(before)).length > 1
  for (const [theirs, mine] of [
    ['awardNumber', 'number'],
    ['indirectRate', 'indirectTerms'],
  ] as const) {
    const value = only[theirs]?.trim()
    // What the award will hold after this save: a field cleared by it is empty.
    const kept = out[mine] !== undefined ? out[mine] : before[mine]
    if (value && !kept && (wasSeveral || value !== before[mine])) out[mine] = value
  }
  return out
}

const LIST_KEPT =
  'This award keeps a list of funders. Change them under Edit details, Award and funders'

/** Whether a change to the funder's own text would leave an award's list of funders saying something else (#96). */
const overwritesList = (
  row: { funders?: unknown; funder: string | null; funderContact: string | null },
  data: Prisma.EngagementUncheckedUpdateInput
) =>
  data.funders === undefined &&
  cleanFunders(row.funders).length > 0 &&
  (['funder', 'funderContact'] as const).some((k) => data[k] !== undefined && data[k] !== row[k])

/** Which unique field a duplicate broke: the engagement code, or the contract number. */
function duplicateWords(
  e: Prisma.PrismaClientKnownRequestError,
  input: Partial<EngagementInput>
): string {
  const target = (e.meta as { target?: unknown } | undefined)?.target
  const fields = Array.isArray(target) ? target.map(String) : [String(target ?? '')]
  return fields.some((f) => f.includes('code'))
    ? `Another engagement in this workspace uses the code ${input.code?.trim().toUpperCase()}`
    : `A contract numbered ${input.number} already exists in this workspace`
}

/** A participant is personal: every field by name alone. */
export const PARTICIPANT_FIELDS: Fields = {
  displayName: { label: 'Name' },
  participantId: { label: 'Participant number' },
  enrollmentStatus: { label: 'Enrollment' },
  // A participant's tags are personal data (an age group, a funding stream): by name alone.
  tags: { label: 'Tags' },
}

/**
 * An engagement's values for `changesOf`: a waiver per document kind (every kind when `all`, for an update), and the
 * checklist as the engagement uses it, so a row that holds none compares equal to the defaults it shows.
 */
function loggable(
  values: Record<string, unknown>,
  all: boolean,
  customKeys: string[] = []
): Record<string, unknown> {
  const { waivers, customValues, ...rest } = values
  // Each custom value under its own field (`custom:<key>`, as `fieldsFor` names them); on an update every field of
  // the workspace (`customKeys`), so a value cleared is a change too.
  if (customValues !== undefined) {
    const cv = customValuesOf({ customValues })
    for (const k of new Set([...customKeys, ...Object.keys(cv)]))
      rest[`custom:${k}`] = cv[k] ?? null
  }
  if ('eligibilityItems' in rest && rest.eligibilityItems !== undefined)
    rest.eligibilityItems = eligibilityItemsOf({ eligibilityItems: rest.eligibilityItems })
  if ('awardTerms' in rest && rest.awardTerms !== undefined) {
    const clean = cleanAwardTerms(rest.awardTerms)
    rest.awardTerms = Object.keys(clean).length ? clean : null
  }
  if (waivers === undefined) return rest
  const w = (waivers ?? {}) as Record<string, string>
  for (const k of all ? DOCUMENT_KINDS : Object.keys(w)) rest[`waiver:${k}`] = w[k] ?? null
  return rest
}

/**
 * What a change to an engagement says. A change of one waiver alone is worded as RecordModal words it: no such
 * document, a new reason, or the reason removed; anything else is a change of the details.
 */
function describeUpdate(
  name: string,
  changes: LoggedChange[],
  before: unknown,
  after: unknown
): string {
  const was = (before ?? {}) as Record<string, string>
  const now = (after ?? {}) as Record<string, string>
  // By the waivers themselves, not the change's name: a custom checkbox may be called "No signed contract" too.
  const touched = DOCUMENT_KINDS.filter((k) => (was[k] ?? '') !== (now[k] ?? ''))
  if (changes.length === 1 && touched.length === 1) {
    const k = touched[0]!
    const b = was[k]
    const a = now[k]
    const word = waiverWord(k)
    if (!b) return `Recorded that ${name} has no ${word}`
    if (!a) return `Removed the reason ${name} has no ${word}`
    return `Changed why ${name} has no ${word}`
  }
  return `Changed the details of ${name}`
}

/** The best budget draft among the documents read (#113, A-05): the most lines, then the highest total. */
function bestBudget(drafts: AwardBudgetDraft[]): AwardBudgetDraft | null {
  const total = (d: AwardBudgetDraft) => d.lines.reduce((s, l) => s + l.amount, 0)
  return drafts.reduce<AwardBudgetDraft | null>((best, d) => {
    if (!best) return d
    return d.lines.length > best.lines.length ||
      (d.lines.length === best.lines.length && total(d) > total(best))
      ? d
      : best
  }, null)
}

/**
 * An engagement made from emailed award documents (#156): what to flag for the person reviewing it, and the email's own
 * write, done in the creating transaction.
 */
export interface Emailed {
  flags: SetupFlag[]
  /** What the AI read, value by value, kept on the engagement. */
  read: EmailedReadValue[]
  inTx: (tx: Prisma.TransactionClient, engagementId: string) => Promise<unknown>
}

/** One engagement: a grant, a contract or an agreement a workspace accounts for to a funder. */
/**
 * Mark reviewed (#156): the flags shown ($1, a JSON array) leave the engagement ($2), matched exactly, in one statement;
 * any other stays, and none left is none to review (NULL). Parameterized.
 */
export const MARK_REVIEWED_SQL = `UPDATE "Engagement" SET "setupReview" = (
    SELECT jsonb_agg(v ORDER BY n) FROM jsonb_array_elements("setupReview") WITH ORDINALITY AS t(v, n)
    WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements($1::jsonb) AS s(f) WHERE s.f = v))
  WHERE "id" = $2 AND "setupReview" IS NOT NULL`

/**
 * Flags ($1, a JSON array) added to an engagement ($2) an email made (#156), in one statement; one it has already is
 * not added twice. Parameterized.
 */
export const ADD_SETUP_FLAGS_SQL = `UPDATE "Engagement"
    SET "setupReview" = COALESCE("setupReview", '[]'::jsonb) || COALESCE((
      SELECT jsonb_agg(f ORDER BY n) FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY AS t(f, n)
      WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE("setupReview", '[]'::jsonb)) AS h(v) WHERE h.v = f)
    ), '[]'::jsonb)
  WHERE "id" = $2`

/**
 * Flags ($1) that no longer hold taken off an engagement ($2) still to review (#156): the rest stay, and none left is
 * still to review (an empty list, never "reviewed"). Parameterized.
 */
export const DROP_SETUP_FLAGS_SQL = `UPDATE "Engagement" SET "setupReview" = COALESCE((
    SELECT jsonb_agg(v ORDER BY n) FROM jsonb_array_elements("setupReview") WITH ORDINALITY AS t(v, n)
    WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements($1::jsonb) AS s(f) WHERE s.f = v)), '[]'::jsonb)
  WHERE "id" = $2 AND "setupReview" IS NOT NULL`

@Injectable()
export class EngagementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly checks: ChecksService,
    private readonly log: AccessLogService
  ) {}

  private readonly summaryInclude = {
    workspace: true,
    monthlyReports: {
      include: {
        expenses: {
          select: {
            allocatedAmount: true,
            monthlyReportId: true,
            payrollKey: true,
            payrollKind: true,
            excludedFromGrant: true,
          },
        },
        wexPayments: { select: { grossAmount: true } },
        checks: {
          where: { status: 'open' },
          select: {
            severity: true,
            code: true,
            message: true,
            expenseId: true,
            wexPaymentId: true,
            participantId: true,
          },
        },
        reopenings: {
          select: { reopenedAt: true },
          orderBy: { reopenedAt: 'desc' as const },
          take: 1,
        },
      },
      orderBy: { period: 'asc' as const },
    },
    documents: {
      orderBy: { uploadedAt: 'desc' as const },
      // The budget modifications holding each file: one only a draft holds is work in progress (#185).
      include: { budgetModifications: { select: { status: true } } },
    },
    participants: {
      select: {
        documents: { select: { purpose: true } },
        // Whether a submitted month pays them: the participants an auditor sees and counts (#185).
        wexPayments: {
          where: { monthlyReport: { status: 'submitted' } },
          select: { id: true },
          take: 1,
        },
      },
    },
    // Which line holds the participants' pay, for each month's total.
    budgetLines: { select: { id: true, reportLine: true, payroll: true } },
    // The lines with an amount entered: a line a new engagement ticked starts at $0.
    _count: { select: { budgetLines: { where: { amount: { gt: 0 } } } } },
  }

  /**
   * The engagements of every workspace the caller belongs to (the overview, and a workspace's own page). One line in
   * each workspace's log, with that workspace's own counts: no workspace learns another's size. `again` is the page
   * fetching them after the person's own change, which is not another read.
   */
  async list(caller: Caller, again = false): Promise<EngagementSummary[]> {
    const rows = await this.prisma.engagement.findMany({
      where: tenantWhere(caller),
      include: this.summaryInclude,
      orderBy: [{ workspace: { name: 'asc' } }, { name: 'asc' }],
    })
    const summaries = rows.map((c) => this.summary(caller, c))
    const byWorkspace = new Map<string, EngagementSummary[]>()
    for (const c of summaries)
      byWorkspace.set(c.workspaceId, [...(byWorkspace.get(c.workspaceId) ?? []), c])
    // `again` comes from the browser, so it never skips a line by itself: only where this person's own line is on file.
    const logged = again
      ? await this.log.recentReads(caller, [...byWorkspace.keys()], {
          resource: 'engagement',
          action: 'list',
        })
      : new Set<string>()
    for (const [workspaceId, list] of byWorkspace) {
      if (logged.has(workspaceId)) continue
      const records = list.reduce((t, c) => t + c.documents.length, 0)
      await this.log.log(caller, {
        workspaceId,
        resource: 'engagement',
        action: 'list',
        description: `Viewed the list of engagements: ${howMany(list.length, 'engagement')}, ${howMany(records, 'record')}`,
      })
    }
    return summaries
  }

  /** Opening an engagement's page: one line, with what the page lists. */
  async get(caller: Caller, id: string, again = false): Promise<EngagementDetail> {
    const c = await this.detail(caller, id)
    const read = { resource: 'engagement', subjectId: c.id, action: 'read' } as const
    // `again`: the page fetching it after the person's own change, no second read where their own line is on file.
    if (
      again &&
      (await this.log.recentReads(caller, [c.workspaceId], read, `Viewed ${c.name}: `)).size
    )
      return c
    await this.log.log(caller, {
      workspaceId: c.workspaceId,
      ...read,
      description: `Viewed ${c.name}: ${howMany(c.documents.length, 'record')}, ${howMany(c.participants.length, 'participant')}`,
    })
    return c
  }

  /**
   * The engagement as its page shows it, unlogged: what a change returns to the page that made it (here, and an
   * upload into a participant's file). Only `get`, the person opening the page, writes the read line; never serve
   * this from a GET.
   */
  /**
   * Reads uploaded award/contract/proposal documents to pre-fill a new engagement (#113) in the workspace it
   * will be attached to. Nothing is stored: the files are read in memory and the extracted fields returned for
   * the person to confirm. The reader runs only with `withAi` (the person opted in on the path card) and when
   * ANTHROPIC_API_KEY is set; a file of a type it cannot read comes back with a null kind and no fields. The AI
   * read is written to the workspace's access log.
   */
  async prefillFromDocuments(
    caller: Caller,
    workspaceId: string,
    files: Express.Multer.File[],
    withAi: boolean,
    // The access log's words for the read: the screen's, or an email's (#156).
    purpose = 'to pre-fill a new engagement'
  ): Promise<AwardPrefillResult> {
    allow(
      workspaceRole(caller, workspaceId, WRITE_ROLES),
      'Only an owner or bookkeeper of the workspace reads documents to pre-fill an engagement'
    )
    // Multer hands over an array; anything else (a tampered request) reads as no files.
    const slice = (Array.isArray(files) ? files : []).slice(0, MAX_PREFILL_FILES)
    const gate = aiBudget(this.prisma, workspaceId)
    const documents: AwardPrefillResult['documents'] = []
    // One slot per document, so a field's source names the document by its index (null = not read with AI).
    const results: (AwardReadResult | null)[] = []
    const readable: { i: number; f: Express.Multer.File }[] = []
    // Phase 1: classify each file and read its header fields.
    for (const [i, f] of slice.entries()) {
      const typeOk = PREFILL_MIME.includes(f.mimetype) && looksLike(f.buffer, f.mimetype)
      if (!withAi || !typeOk) {
        documents.push({ fileName: f.originalname, kind: null })
        results.push(null)
        continue
      }
      readable.push({ i, f })
      const noAnswer = () => (documents[i]!.noAnswer = true)
      documents.push({ fileName: f.originalname, kind: null })
      const [kind, header] = await Promise.all([
        classifyDoc(f.buffer, f.mimetype, gate, process.env, noAnswer),
        aiReadAward(f.buffer, f.mimetype, gate, process.env, noAnswer),
      ])
      documents[i]!.kind = kind
      results.push(header)
    }
    // Phase 2 (A-05): the budget, read from the file itself, only from the documents that carry one (else any
    // readable one). Keeps the costly file-block read off documents that plainly have no budget table.
    const bearing = readable.filter(({ i }) => {
      const k = documents[i]!.kind
      return (
        k === 'budget-narrative' || k === 'proposal' || k === 'contract' || k === 'award-letter'
      )
    })
    const forBudget = bearing.length ? bearing : readable
    const budgets = (
      await Promise.all(
        forBudget.map(({ i, f }) =>
          aiReadBudget(
            f.buffer,
            f.mimetype,
            i,
            gate,
            process.env,
            () => (documents[i]!.noAnswer = true)
          )
        )
      )
    ).filter((b): b is AwardBudgetDraft => b != null)
    if (readable.length > 0)
      await this.log.log(caller, {
        workspaceId,
        resource: 'document',
        action: 'read',
        subjectId: null,
        description: `Read ${readable.length} document${readable.length === 1 ? '' : 's'} with AI ${purpose}`,
      })
    const { fields, sources, unsure, rejected, suggestedRuleSets, suggestedAwardTerms } =
      mergeAwardReads(results)
    return {
      documents,
      fields,
      sources,
      unsure,
      budget: bestBudget(budgets),
      rejected,
      ...(suggestedRuleSets.length ? { suggestedRuleSets } : {}),
      ...(Object.keys(suggestedAwardTerms).length ? { suggestedAwardTerms } : {}),
    }
  }

  async detail(caller: Caller, id: string): Promise<EngagementDetail> {
    const c = await this.prisma.engagement.findFirst({
      where: { id, ...tenantWhere(caller) },
      include: {
        ...this.summaryInclude,
        budgetLines: {
          orderBy: { sortOrder: 'asc' },
          include: { _count: { select: { expenses: true } } },
        },
        participants: {
          include: {
            documents: { include: { document: true } },
            // Whether a submitted month pays them: the participants an auditor sees (#185).
            wexPayments: {
              where: { monthlyReport: { status: 'submitted' } },
              select: { id: true },
              take: 1,
            },
          },
          orderBy: { displayName: 'asc' },
        },
      },
    })
    if (!c) throw new NotFoundException()
    const auditor = isAuditor(caller, c.workspaceId)
    // What was charged to each budget line to date, every month together; an auditor's, the submitted months' (#185).
    const shown = auditor ? { status: 'submitted' } : {}
    const [spent, paid] = await Promise.all([
      this.prisma.expense.findMany({
        where: { engagementId: c.id, monthlyReport: shown, ...tenantWhere(caller) },
        select: {
          reportLine: true,
          budgetLineId: true,
          allocatedAmount: true,
          monthlyReportId: true,
          payrollKey: true,
          payrollKind: true,
          excludedFromGrant: true,
          account: true,
          memo: true,
        },
      }),
      this.prisma.wexPayment.groupBy({
        by: ['monthlyReportId'],
        where: { monthlyReport: { engagementId: c.id, ...shown }, ...tenantWhere(caller) },
        _sum: { grossAmount: true },
        _count: { _all: true },
      }),
    ])
    // A books' payroll transaction stops counting once the match covers its kind of payroll on its month; the
    // participants' pay counts on the line that holds it.
    const covers = payrollCovers(
      spent,
      new Map(paid.map((g) => [g.monthlyReportId, g._count._all] as const))
    )
    const spentByLine = new Map<string | null, number>()
    for (const e of [
      ...spent.filter((x) => countsOnBudget(x, covers.get(x.monthlyReportId))),
      ...participantPaySpend(
        c.budgetLines,
        paid.reduce((t, g) => t + Number(g._sum.grossAmount ?? 0), 0)
      ),
    ])
      spentByLine.set(
        e.budgetLineId,
        (spentByLine.get(e.budgetLineId) ?? 0) + Number(e.allocatedAmount)
      )
    // The names budget lines have in this workspace's other engagements, to suggest.
    const used = await this.prisma.budgetLine.findMany({
      where: { engagement: { workspaceId: c.workspaceId }, ...tenantWhere(caller) },
      select: { name: true },
      distinct: ['name'],
    })
    const suggestions = [...new Set(used.map((u) => u.name.trim()))].sort((a, b) =>
      a.localeCompare(b)
    )
    // The net of every saved budget modification per line (#93): the current budget is approved + this.
    const deltas = await savedDeltasByLine(this.prisma, c.id)
    return {
      ...this.summary(caller, c),
      funders: fundersOf(c),
      maxFunders: await maxFunders(this.prisma),
      funderContact: c.funderContact,
      solicitation: c.solicitation,
      proposalSubmittedOn: c.proposalSubmittedOn ? iso(c.proposalSubmittedOn) : null,
      awardedOn: c.awardedOn ? iso(c.awardedOn) : null,
      tags: c.tags,
      reportDueDay: c.reportDueDay,
      indirectTerms: c.indirectTerms,
      reportTo: c.reportTo,
      submissionMethod: c.submissionMethod,
      preparerName: c.preparerName,
      preparerOrganization: c.preparerOrganization,
      authorizerName: c.authorizerName,
      authorizerOrganization: c.authorizerOrganization,
      eligibilityItems: eligibilityItemsOf(c),
      budgetLines: c.budgetLines.map((b) => {
        const modifications = deltas.get(b.id) ?? 0
        return {
          id: b.id,
          name: b.name,
          reportLine: b.reportLine as ReportLine,
          amount: Number(b.amount),
          modifications,
          current: currentAmount(b.amount, modifications),
          narrative: b.narrative,
          payroll: b.payroll as PayrollBudgetKind[],
          hasSpending: b._count.expenses > 0,
          spent: spentByLine.get(b.id) ?? 0,
        }
      }),
      budgetNameSuggestions: suggestions,
      tagTypes: allTagTypes(c.workspace),
      customFields: customFieldsOf(c.workspace),
      participants: (auditor
        ? c.participants.filter((p) => p.wexPayments.length > 0)
        : c.participants
      ).map(participantDto),
      canManage: workspaceRole(caller, c.workspaceId, WRITE_ROLES),
      aiAvailable: aiConfigured(),
      retention: retentionOf(
        {
          retentionOwn: c.retentionOwn,
          retentionYears: c.retentionYears,
          awardedOn: c.awardedOn ? c.awardedOn.toISOString().slice(0, 10) : null,
        },
        c.workspace.retentionYears,
        new Date().toISOString().slice(0, 10)
      ),
      // Owners and bookkeepers only: working records, not part of what an auditor reads.
      setupReview:
        Array.isArray(c.setupReview) && workspaceRole(caller, c.workspaceId, WRITE_ROLES)
          ? (c.setupReview as unknown as SetupFlag[])
          : null,
      emailedRead:
        Array.isArray(c.emailedRead) && workspaceRole(caller, c.workspaceId, WRITE_ROLES)
          ? (c.emailedRead as unknown as EmailedReadValue[])
          : null,
    }
  }

  /**
   * "Mark as lost (not funded)" on a proposal, and its Undo (#89): owners and bookkeepers. Only a proposal is marked
   * lost; Undo puts back the status its facts give. Logged.
   */
  async setLost(caller: Caller, id: string, lost: boolean): Promise<EngagementDetail> {
    const c = await this.prisma.engagement.findFirst({ where: { id, ...tenantWhere(caller) } })
    if (!c) throw new NotFoundException()
    allow(
      workspaceRole(caller, c.workspaceId, WRITE_ROLES),
      'Only an owner or bookkeeper does this'
    )
    if (lost ? c.status === 'lost' : c.status !== 'lost') return this.detail(caller, c.id)
    if (lost && c.status !== 'proposed')
      throw new BadRequestException('Only a proposal not yet awarded can be marked lost')
    const status = lost ? 'lost' : this.statusFor(c)
    await this.log.change(
      caller,
      (tx) => tx.engagement.update({ where: { id: c.id }, data: { status } }),
      () => ({
        workspaceId: c.workspaceId,
        resource: 'engagement',
        subjectId: c.id,
        action: 'update',
        description: lost ? `Marked ${c.name} lost (not funded)` : `Undid lost on ${c.name}`,
        changes: [{ field: 'Status', before: c.status, after: status }],
      })
    )
    return this.detail(caller, c.id)
  }

  /**
   * How long this engagement's documents are kept (#238): the workspace's setting (`own` false), or its own, whole years
   * after its award date or null for indefinitely. Owners only, as they set the workspace's; logged. A reminder only:
   * nothing is deleted when the time is up.
   */
  async setRetention(
    caller: Caller,
    id: string,
    own: boolean,
    given: unknown
  ): Promise<EngagementRetention> {
    const c = await this.prisma.engagement.findFirst({
      where: { id, ...tenantWhere(caller) },
      include: { workspace: { select: { retentionYears: true } } },
    })
    if (!c) throw new NotFoundException()
    allow(
      workspaceRole(caller, c.workspaceId, ['owner']),
      'Only an owner sets how long documents are kept'
    )
    const years = own ? (given as number | null) : null
    const problem = own
      ? retentionError(given, await systemValue(this.prisma, 'max-retention-years'))
      : null
    if (problem) throw new BadRequestException(problem)
    const words = (o: boolean, n: number | null) =>
      o
        ? n == null
          ? 'Indefinitely'
          : `${retentionWords(n)} after the award date`
        : "The workspace's setting"
    const result = () =>
      retentionOf(
        {
          retentionOwn: own,
          retentionYears: years,
          awardedOn: c.awardedOn ? c.awardedOn.toISOString().slice(0, 10) : null,
        },
        c.workspace.retentionYears,
        new Date().toISOString().slice(0, 10)
      )
    if (own === c.retentionOwn && years === c.retentionYears) return result()
    const before = words(c.retentionOwn, c.retentionYears)
    const after = words(own, years)
    await this.log.change(
      caller,
      (tx) =>
        tx.engagement.update({
          where: { id: c.id },
          data: { retentionOwn: own, retentionYears: years },
        }),
      () => ({
        workspaceId: c.workspaceId,
        resource: 'engagement',
        subjectId: c.id,
        action: 'update',
        description: `Set how long the documents of ${c.name} are kept: ${after.toLowerCase()}`,
        changes: [{ field: 'Keep documents', before, after }],
      })
    )
    return result()
  }

  /**
   * "Mark reviewed" on an engagement an email made (#156): the flags the person was shown (`seen`) are cleared, matched
   * exactly, so one added meanwhile (or after someone else cleared the rest) stays to be read; the access log keeps who
   * and when. Refused while a required field of the workspace is still empty. Owners and bookkeepers, as they set it up
   * on screen.
   */
  async markReviewed(caller: Caller, id: string, seen: SetupFlag[]): Promise<EngagementDetail> {
    const c = await this.prisma.engagement.findFirst({
      where: { id, ...tenantWhere(caller) },
      select: {
        id: true,
        workspaceId: true,
        name: true,
        kind: true,
        customValues: true,
        setupReview: true,
      },
    })
    if (!c) throw new NotFoundException()
    allow(
      workspaceRole(caller, c.workspaceId, WRITE_ROLES),
      'Only an owner or bookkeeper marks an engagement reviewed'
    )
    if (c.setupReview !== null) {
      const w = (await this.prisma.workspace.findFirst({ where: { id: c.workspaceId } })) ?? {}
      const missing = missingCustomFields(
        customFieldsOf(w),
        c.kind as EngagementKind,
        customValuesOf(c)
      )
      if (missing.length)
        throw new BadRequestException(
          `Fill ${missing.map((f) => f.label).join(', ')} in Details before marking the setup reviewed`
        )
      await this.log.change(
        caller,
        (tx) => tx.$executeRawUnsafe(MARK_REVIEWED_SQL, JSON.stringify(seen), c.id),
        () => ({
          workspaceId: c.workspaceId,
          resource: 'engagement',
          subjectId: c.id,
          action: 'update',
          description: `Marked the setup of ${c.name} reviewed`,
        })
      )
    }
    return this.detail(caller, c.id)
  }

  /**
   * A flag added to an engagement an email made (#156), after it was made: a document or the budget that could not be
   * saved. Appended in one statement, so two at once both stay. Written with the caller's own change line by the code
   * that gave it up.
   */
  async addSetupFlags(tx: Prisma.TransactionClient, id: string, flags: SetupFlag[]) {
    await tx.$executeRawUnsafe(ADD_SETUP_FLAGS_SQL, JSON.stringify(flags), id)
  }

  /** The columns an input may set, validated. `partial` leaves out what the input does not mention. */
  private data(
    input: Partial<EngagementInput>,
    partial: boolean,
    maxGrace: number,
    saved?: { graceBefore: number; graceAfter: number }
  ) {
    const bad = (m: string) => new BadRequestException(m)
    const out: Prisma.EngagementUncheckedUpdateInput = {}
    const has = (k: keyof EngagementInput) => !partial || k in input
    if (has('kind')) {
      if (!ENGAGEMENT_KINDS.includes(input.kind as EngagementKind))
        throw bad('kind is not one of the kinds')
      out.kind = input.kind
    }
    if (has('name')) {
      const name = input.name?.trim()
      if (!name) throw bad('An engagement needs a name')
      out.name = name
    }
    // A new engagement that does not say keeps every record (the column's default).
    if (has('tracks') && input.tracks !== undefined) {
      if (!Array.isArray(input.tracks) || input.tracks.some((t) => !ENGAGEMENT_TRACKS.includes(t)))
        throw bad('tracks may hold only proposal, award-letter and contract')
      // In the list's own order, once each, so a Save that reorders nothing is no change.
      out.tracks = ENGAGEMENT_TRACKS.filter((t) => input.tracks!.includes(t))
    }
    const text = (
      k:
        | 'funder'
        | 'funderContact'
        | 'solicitation'
        | 'number'
        | 'indirectTerms'
        | 'reportTo'
        | 'submissionMethod'
        | 'preparerName'
        | 'preparerOrganization'
        | 'authorizerName'
        | 'authorizerOrganization'
    ) => {
      if (has(k)) out[k] = input[k]?.trim() || null
    }
    text('funder')
    text('funderContact')
    // The list of funders names them in the engagement's own text too, which every other screen and file reads (#96).
    if (input.funders !== undefined) {
      const funders = cleanFunders(input.funders)
      out.funders = funders as unknown as Prisma.InputJsonValue
      out.funder = funderNames(funders) || null
      out.funderContact = funderContacts(funders) || null
    }
    text('solicitation')
    text('number')
    if (has('code')) {
      const code = input.code?.trim().toUpperCase() || null
      if (code && !ENGAGEMENT_CODE_PATTERN.test(code))
        throw bad('The engagement code is 2 to 20 letters, digits and hyphens')
      out.code = code
    }
    text('indirectTerms')
    text('reportTo')
    text('submissionMethod')
    text('preparerName')
    text('preparerOrganization')
    text('authorizerName')
    text('authorizerOrganization')
    // A new engagement may leave the checklist out: the defaults apply until an owner sets one.
    if (has('eligibilityItems') && (partial || input.eligibilityItems !== undefined)) {
      try {
        out.eligibilityItems = cleanEligibilityItems(
          input.eligibilityItems
        ) as unknown as Prisma.InputJsonValue
      } catch (e) {
        throw bad((e as Error).message)
      }
    }
    const amount = (k: 'requestedAmount' | 'awardAmount') => {
      if (!has(k)) return
      if (input[k] == null || input[k] === ('' as unknown)) {
        out[k] = null
        return
      }
      const n = Number(input[k])
      if (!Number.isFinite(n) || n <= 0) throw bad(`${k} must be a positive amount`)
      if (n >= 1e10) throw bad(`${k} must be under $10,000,000,000`)
      out[k] = n.toFixed(2)
    }
    amount('requestedAmount')
    amount('awardAmount')
    const day = (k: 'proposalSubmittedOn' | 'awardedOn' | 'periodStart' | 'periodEnd') => {
      if (!has(k)) return
      const v = input[k]
      if (!v) {
        out[k] = null
        return
      }
      if (!DAY.test(v)) throw bad(`${k} must be YYYY-MM-DD`)
      out[k] = new Date(`${v}T00:00:00Z`)
    }
    day('proposalSubmittedOn')
    day('awardedOn')
    day('periodStart')
    day('periodEnd')
    // The grace period (#92): whole days, 0 to the system setting each side. A value already saved stays as it is
    // when the setting is lowered later: the limit holds for a new value only, so other edits still save.
    for (const k of ['graceBefore', 'graceAfter'] as const) {
      if (!has(k)) continue
      const n = input[k] == null || input[k] === ('' as unknown) ? 0 : Number(input[k])
      if (!Number.isInteger(n) || n < 0 || (n > maxGrace && n !== saved?.[k]))
        throw bad(`A grace period is a whole number of days from 0 to ${maxGrace}`)
      out[k] = n
    }
    if (has('reportDueDay')) {
      const n = input.reportDueDay == null ? 12 : Number(input.reportDueDay)
      if (!Number.isInteger(n) || n < 1 || n > 28)
        throw bad('reportDueDay must be a day of the month from 1 to 28')
      out.reportDueDay = n
    }
    if (has('waivers')) {
      const clean: Record<string, string> = {}
      for (const [kind, reason] of Object.entries(input.waivers ?? {})) {
        if (!DOCUMENT_KINDS.includes(kind as DocumentKind))
          throw bad(`${kind} is not a document kind`)
        const r = String(reason ?? '').trim()
        if (r.length > 200) throw bad('A reason is at most 200 characters')
        if (r) clean[kind] = r
      }
      out.waivers = clean
    }
    // The body reader refuses an unknown rule set and the award-term values cleanAwardTerms would drop
    // (parseEngagementBody); an emailed award (inbound) sends neither.
    if (has('ruleSets') && input.ruleSets !== undefined) {
      const list = input.ruleSets ?? []
      out.ruleSets = RULE_SET_IDS.filter((id) => list.includes(id))
    }
    // Its own list replaces the workspace's (#116); following the workspace's again keeps no list of its own.
    if (has('ownRuleSets') && input.ownRuleSets !== undefined) {
      out.ownRuleSets = input.ownRuleSets === true
      if (!out.ownRuleSets) out.ruleSets = []
    }
    if (has('awardTerms') && input.awardTerms !== undefined) {
      const rawTerms = input.awardTerms
      out.awardTerms = cleanAwardTerms(rawTerms) as unknown as Prisma.InputJsonValue
    }
    return out
  }

  /** A new engagement. Owners and bookkeepers of the workspace add one; the rest can come later. */
  async create(
    caller: Caller,
    input: EngagementInput,
    emailed?: Emailed
  ): Promise<EngagementDetail> {
    allow(
      workspaceRole(caller, input.workspaceId, WRITE_ROLES),
      'Only an owner or bookkeeper of the workspace adds an engagement'
    )
    const data = this.data(input, false, await systemValue(this.prisma, 'max-grace-days'))
    const w = (await this.prisma.workspace.findFirst({ where: { id: input.workspaceId } })) ?? {}
    if (input.tags !== undefined) data.tags = cleanTags(input.tags, w, 'engagement')
    if (emailed) {
      // Made from an email (#156): nobody is there to fill the workspace's required fields, so they are flagged for the
      // person reviewing it, who fills them in Details (which asks for them, as on screen).
      const missing = missingCustomFields(customFieldsOf(w), data.kind as EngagementKind, {})
      data.customValues = {}
      data.emailedRead = emailed.read as unknown as Prisma.InputJsonValue
      data.setupReview = [
        ...emailed.flags,
        ...missing.map((f) => ({ text: `${f.label} is required here. Fill it in Details.` })),
      ] as unknown as Prisma.InputJsonValue
    }
    // Every required custom field of its kind is asked for now: an engagement can't be saved without them (#95).
    else
      data.customValues = cleanCustomValues(
        input.customValues,
        customFieldsOf(w),
        data.kind as EngagementKind
      ) as unknown as Prisma.InputJsonValue
    if (data.periodStart && data.periodEnd && (data.periodEnd as Date) < (data.periodStart as Date))
      throw new BadRequestException('The end date must be on or after the start date')
    await this.checkFunderCount(this.prisma, data.funders)
    this.checkFunders(data)
    let created: { id: string }
    const values = { ...data, status: this.statusFor(data) }
    try {
      created = await this.log.change(
        caller,
        async (tx) => {
          // Checked against the fields as they stand: an owner removing one meanwhile must not see it written back.
          if (!sameFields(await lockedCustomFields(tx, input.workspaceId), customFieldsOf(w)))
            throw staleFields()
          const made = await tx.engagement.create({
            data: {
              ...(values as Prisma.EngagementUncheckedCreateInput),
              workspaceId: input.workspaceId,
            },
            select: { id: true },
          })
          // The email that made it names it in the same transaction, so a retry never makes a second one.
          if (emailed) await emailed.inTx(tx, made.id)
          return made
        },
        (made) => ({
          workspaceId: input.workspaceId,
          resource: 'engagement',
          subjectId: made.id,
          action: 'create',
          description: `Created the engagement ${values.name as string}${emailed ? ' from emailed award documents' : ''}`,
          changes: [
            ...changesOf(null, loggable(values, false), fieldsFor(w)),
            ...fundersChanges(null, values as FundedAward),
          ],
        })
      )
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        // A contract number in use names the engagement that has it, so the page can open it (#196).
        const inUse = duplicateWords(e, input).startsWith('A contract')
          ? await this.numberInUse(caller, input.workspaceId, input.number ?? '')
          : null
        throw new BadRequestException(
          inUse ? { statusCode: 400, message: inUseWords(inUse), inUse } : duplicateWords(e, input)
        )
      }
      throw e
    }
    return this.detail(caller, created.id)
  }

  /**
   * The engagement of the workspace that already uses this contract number, as saved (trimmed, exactly), or null
   * (#196). Owners and bookkeepers, who add engagements; its name and funder only, no record, so no read line.
   */
  async numberInUse(
    caller: Caller,
    workspaceId: string,
    number: string
  ): Promise<EngagementInUse | null> {
    if (!workspaceRole(caller, workspaceId, WRITE_ROLES)) throw new NotFoundException()
    const n = number.trim()
    if (!n) return null
    return this.prisma.engagement.findFirst({
      where: { ...tenantWhere(caller), workspaceId, number: n },
      select: { id: true, name: true, funder: true },
    })
  }

  /** Changes to an engagement's facts; the workspace cannot change. */
  async update(
    caller: Caller,
    id: string,
    input: Partial<EngagementInput>
  ): Promise<EngagementDetail> {
    const c = await this.prisma.engagement.findFirst({
      where: { id, ...tenantWhere(caller) },
      include: { workspace: true },
    })
    if (!c) throw new NotFoundException()
    allow(workspaceRole(caller, c.workspaceId, WRITE_ROLES), 'Only an owner or bookkeeper edits it')
    const data = this.data(input, true, await systemValue(this.prisma, 'max-grace-days'), c)
    if ('tags' in input) data.tags = cleanTags(input.tags, c.workspace, 'engagement', c.tags)
    // A Save of the details (it sends the kind) or of the custom values checks every required field of the kind it
    // leaves the engagement as; a change of anything else alone (a record kept, a waiver) does not (#95).
    if ('customValues' in input || 'kind' in input)
      data.customValues = cleanCustomValues(
        'customValues' in input ? input.customValues : customValuesOf(c),
        customFieldsOf(c.workspace),
        (data.kind as EngagementKind | undefined) ?? (c.kind as EngagementKind)
      ) as unknown as Prisma.InputJsonValue
    const fields = fieldsFor(c.workspace)
    const start = (data.periodStart as Date | null | undefined) ?? c.periodStart
    const end = (data.periodEnd as Date | null | undefined) ?? c.periodEnd
    if (start && end && end < start)
      throw new BadRequestException('The end date must be on or after the start date')
    // The Details modal sends every field on every Save: only what differs is a change.
    if (
      data.eligibilityItems !== undefined &&
      JSON.stringify(data.eligibilityItems) === JSON.stringify(eligibilityItemsOf(c))
    )
      delete data.eligibilityItems
    if (
      data.ruleSets !== undefined &&
      JSON.stringify(data.ruleSets) ===
        JSON.stringify((c as { ruleSets?: string[] }).ruleSets ?? [])
    )
      delete data.ruleSets
    if (data.ownRuleSets !== undefined && data.ownRuleSets === (c.ownRuleSets ?? false))
      delete data.ownRuleSets
    if (
      data.awardTerms !== undefined &&
      JSON.stringify(data.awardTerms) ===
        JSON.stringify(cleanAwardTerms((c as { awardTerms?: unknown }).awardTerms))
    )
      delete data.awardTerms
    if (data.funders !== undefined) {
      // The same funders: their text stays as it was written, and is not checked again.
      if (sameFunders(data.funders, storedFunders(c))) {
        delete data.funders
        delete data.funder
        delete data.funderContact
      }
    } else if (overwritesList(c, data)) throw new BadRequestException(LIST_KEPT)
    if (this.changeOf(c, withFunderText(c, data, input), fields).changes.length === 0)
      return this.detail(caller, id)
    // The contract number written, which may be the last funder's own: a duplicate's message names it.
    let number = input.number
    try {
      await this.log.change(
        caller,
        async (tx) => {
          // A change of the kind or the custom values holds the custom fields' lock first, then reads the row and checks
          // the values again against both as they stand: another save in between (a new kind, other values, a field
          // removed) is never undone by this one's earlier reading.
          const now =
            data.customValues !== undefined ? await lockedCustomFields(tx, c.workspaceId) : null
          // The fields changed while this waited: the values and the line would read two different lists.
          if (now && !sameFields(now, customFieldsOf(c.workspace))) throw staleFields()
          // Read again inside the transaction, so the line describes the row this update changed; locked first, so a
          // save at the same moment can't change the award's amount under the shares checked against it (#96).
          await tx.$queryRaw`SELECT "id" FROM "Engagement" WHERE "id" = ${id} FOR UPDATE`
          const before = await tx.engagement.findFirst({ where: { id, ...tenantWhere(caller) } })
          if (!before) throw new NotFoundException()
          if (overwritesList(before, data)) throw new BadRequestException(LIST_KEPT)
          const facts = withFunderText(before, data, input)
          number = (facts.number as string | null | undefined) ?? input.number
          const next = now
            ? {
                ...facts,
                customValues: cleanCustomValues(
                  'customValues' in input ? input.customValues : customValuesOf(before),
                  now,
                  (data.kind as EngagementKind | undefined) ?? (before.kind as EngagementKind)
                ) as unknown as Prisma.InputJsonValue,
              }
            : facts
          // Against the row as it stands: the funders' amounts total the award's, whichever of the two changed (#96).
          if (next.funders !== undefined)
            await this.checkFunderCount(tx, next.funders, before.funders)
          if (next.funders !== undefined || next.awardAmount !== undefined)
            this.checkFunders({ ...before, ...next })
          const change = this.changeOf(before, next, fields)
          await tx.engagement.update({ where: { id }, data: change.values })
          return { before, ...change }
        },
        ({ before, values, changes }) => ({
          workspaceId: before.workspaceId,
          resource: 'engagement',
          subjectId: id,
          action: 'update',
          description: describeUpdate(
            (values.name as string | undefined) ?? before.name,
            changes,
            before.waivers,
            values.waivers ?? before.waivers
          ),
          changes,
        })
      )
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw new BadRequestException(duplicateWords(e, { ...input, number }))
      throw e
    }
    // The award's dates decide what is outside them (#92), and its rule sets and award terms decide the cost rule checks
    // (#116): a change to any of them checks every month again, closed and submitted ones included, so no month keeps a
    // flag lifted or misses one added. The cost checks only need attention, so no month is sent back for them, and a
    // decision already made stays on file.
    const dated = ['periodStart', 'periodEnd', 'graceBefore', 'graceAfter'] as const
    const ruled = ['ruleSets', 'ownRuleSets', 'awardTerms'] as const
    if (
      dated.some((k) => data[k] !== undefined && String(data[k]) !== String(c[k])) ||
      // An unchanged rule set or award terms was dropped from data above, so any left is a change.
      ruled.some((k) => data[k] !== undefined)
    ) {
      const months = await this.prisma.monthlyReport.findMany({
        where: { engagementId: id, ...tenantWhere(caller) },
        select: { id: true },
      })
      // Already saved: a month that fails to check keeps its old checks until its next change.
      await this.checks.refreshEach(months.map((m) => m.id))
    }
    return this.detail(caller, id)
  }

  /** What `data` would write over `before` (the status follows the facts unless closed), and the fields it changes. */
  private changeOf(
    before: Record<string, unknown> & { status: string },
    data: Prisma.EngagementUncheckedUpdateInput,
    fields: Fields
  ) {
    const merged = { ...before, ...data }
    const values: Prisma.EngagementUncheckedUpdateInput = {
      ...data,
      // Closed and lost are a person's word, kept whatever the facts say.
      status:
        before.status === 'closed' || before.status === 'lost'
          ? before.status
          : this.statusFor(merged),
    }
    const customKeys = Object.keys(fields)
      .filter((k) => k.startsWith('custom:'))
      .map((k) => k.slice('custom:'.length))
    // Going back to the workspace's rule sets clears the engagement's own list; the log says where they now come
    // from, not "Rule sets: … → none", which reads as no rules at all.
    const logged = { ...values } as Record<string, unknown>
    if (data.ownRuleSets === false) delete logged.ruleSets
    // The funders' lines say whose contact changed, so the engagement's own contact field does not say it again.
    const shown = { ...fields }
    if (data.funders !== undefined) delete shown.funderContact
    const changes = [
      ...changesOf(loggable(before, true, customKeys), loggable(logged, true, customKeys), shown),
      ...(data.funders === undefined
        ? []
        : fundersChanges(before as FundedAward, merged as FundedAward)),
    ]
    return { values, changes }
  }

  /**
   * Refuses more funders than a platform admin allows (#96). An award that had more before the limit was lowered keeps
   * them and may still be changed; it only gets no more.
   */
  private async checkFunderCount(
    db: Pick<Prisma.TransactionClient, 'systemSetting'>,
    next: unknown,
    before?: unknown
  ) {
    const count = cleanFunders(next).length
    if (count < 2 || count <= cleanFunders(before).length) return
    const most = await maxFunders(db)
    if (count > most) throw new BadRequestException(`At most ${most} funders on one award`)
  }

  /** Refuses an award whose funders are incomplete or do not add up to it (#96), with every problem at once. */
  private checkFunders(e: { funders?: unknown; awardAmount?: unknown }) {
    const problems = funderProblemWords(cleanFunders(e.funders), e.awardAmount)
    if (problems.length) throw new BadRequestException(problems.join('. '))
  }

  /** Proposed until an award amount is on file; active once the contract period is set. */
  private statusFor(e: {
    awardAmount?: unknown
    periodStart?: unknown
    periodEnd?: unknown
  }): EngagementStatus {
    if (e.awardAmount != null && e.periodStart && e.periodEnd) return 'active'
    if (e.awardAmount != null) return 'awarded'
    return 'proposed'
  }

  async createReport(caller: Caller, engagementId: string, period: string): Promise<ReportSummary> {
    const c = await this.prisma.engagement.findFirst({
      where: { id: engagementId, ...tenantWhere(caller) },
    })
    if (!c) throw new NotFoundException()
    allow(workspaceRole(caller, c.workspaceId, WRITE_ROLES))
    if (c.status === 'lost')
      throw new BadRequestException(
        'This proposal was marked lost; undo that before starting a month'
      )
    if (!/^\d{4}-\d{2}$/.test(period)) throw new BadRequestException('period must be YYYY-MM')
    const w = awardWindow({
      periodStart: c.periodStart?.toISOString() ?? null,
      periodEnd: c.periodEnd?.toISOString() ?? null,
    })
    if (!w)
      throw new BadRequestException('Set the contract period (step 4) before starting a month')
    // The contract's own months only: a grace period adds none (#92).
    if (period < w.startPeriod || period > w.endPeriod)
      throw new BadRequestException(
        `period must be within the contract (${w.startPeriod} to ${w.endPeriod})`
      )
    const due = dueDate(period, c.reportDueDay)
    const report = await this.log.change(
      caller,
      (tx) => tx.monthlyReport.create({ data: { engagementId, period, dueDate: due } }),
      (made) => ({
        workspaceId: c.workspaceId,
        resource: 'report',
        subjectId: made.id,
        action: 'create',
        description: `Started ${monthName(period)} of ${c.name}`,
        changes: [{ field: 'Due on', after: due.toISOString().slice(0, 10) }],
      })
    )
    // A new month has no expenses; its checks are the findings this first run opens.
    const findings = await this.checks.refresh(report.id)
    return this.reportSummary(
      {
        ...report,
        expenses: [],
        wexPayments: [],
        checks: findings,
      },
      []
    )
  }

  async createParticipant(
    caller: Caller,
    engagementId: string,
    input: { participantId: string; displayName: string; enrollmentStatus?: string; tags?: unknown }
  ): Promise<ParticipantDto> {
    const c = await this.prisma.engagement.findFirst({
      where: { id: engagementId, ...tenantWhere(caller) },
      include: { workspace: true },
    })
    if (!c) throw new NotFoundException()
    allow(workspaceRole(caller, c.workspaceId, WRITE_ROLES))
    if (!input.participantId?.trim() || !input.displayName?.trim())
      throw new BadRequestException('participantId and displayName are required')
    const data = {
      engagementId,
      participantId: input.participantId.trim(),
      displayName: input.displayName.trim(),
      enrollmentStatus: input.enrollmentStatus === 'carryover' ? 'carryover' : 'new',
      tags: cleanTags(input.tags, c.workspace, 'participant'),
    }
    const p = await this.log.change(
      caller,
      (tx) =>
        tx.participant.create({ data, include: { documents: { include: { document: true } } } }),
      (made) => ({
        workspaceId: c.workspaceId,
        resource: 'participant',
        subjectId: made.id,
        action: 'create',
        description: `Added a participant to ${c.name}`,
        changes: changesOf(null, data, PARTICIPANT_FIELDS),
      })
    )
    return participantDto(p)
  }

  /**
   * An engagement as its card and page show it. An auditor's (#185): its submitted months only, their billed totals,
   * no open checks, and of its documents those of no month or of a submitted one.
   */
  private summary(
    caller: Caller,
    c: {
      id: string
      workspaceId: string
      kind: string
      name: string
      funder: string | null
      number: string | null
      code: string | null
      status: string
      tracks: string[]
      periodStart: Date | null
      periodEnd: Date | null
      graceBefore: number
      graceAfter: number
      requestedAmount: unknown
      awardAmount: unknown
      waivers: unknown
      eligibilityItems: unknown
      customValues: unknown
      ruleSets?: string[]
      ownRuleSets?: boolean
      awardTerms?: unknown
      workspace: {
        name: string
        featuredDemo: boolean
        customFields?: unknown
        ruleSets?: string[]
      }
      monthlyReports: Parameters<EngagementsService['reportSummary']>[0][]
      documents: (Parameters<typeof documentDto>[0] & {
        budgetModifications?: { status: string }[]
      })[]
      participants: { documents: { purpose: string }[]; wexPayments: unknown[] }[]
      budgetLines: { id: string; reportLine: string; payroll: string[] }[]
      reportDueDay: number
      _count: { budgetLines: number }
    }
  ): EngagementSummary {
    const auditor = isAuditor(caller, c.workspaceId)
    const months = c.monthlyReports.filter((r) => seesMonth(caller, c.workspaceId, r.status))
    const periods = new Set(months.map((r) => r.period))
    const reports = months.map((r) => this.reportSummary(r, c.budgetLines, !auditor))
    const required = eligibilityItemsOf(c).filter((i) => i.required)
    // An auditor's: the participants a submitted month pays, as their page lists them.
    const participants = auditor
      ? c.participants.filter((p) => p.wexPayments.length > 0)
      : c.participants
    const participantsComplete = participants.filter((p) => {
      const have = new Set(p.documents.map((d) => d.purpose))
      return required.every((i) => have.has(i.key))
    }).length
    return {
      id: c.id,
      workspaceId: c.workspaceId,
      workspaceName: c.workspace.name,
      workspaceFeaturedDemo: c.workspace.featuredDemo,
      kind: c.kind as EngagementKind,
      name: c.name,
      funder: c.funder,
      number: c.number,
      code: c.code,
      status: c.status as EngagementStatus,
      tracks: c.tracks as EngagementTrack[],
      periodStart: c.periodStart ? iso(c.periodStart) : null,
      periodEnd: c.periodEnd ? iso(c.periodEnd) : null,
      graceBefore: c.graceBefore,
      graceAfter: c.graceAfter,
      requestedAmount: c.requestedAmount == null ? null : Number(c.requestedAmount),
      awardAmount: c.awardAmount == null ? null : Number(c.awardAmount),
      cumulativeBilled: cents(reports.reduce((t, r) => t + r.billedThisPeriod, 0)),
      reportDueDay: c.reportDueDay,
      budgetLineCount: c._count.budgetLines,
      reports,
      // An auditor's: the engagement's records and the submitted months' signed copies and payroll files (#185).
      documents: (auditor
        ? c.documents.filter((d) => citedByKind({ ...d, engagementId: c.id }, periods))
        : c.documents
      ).map(documentDto),
      waivers: (c.waivers ?? {}) as EngagementSummary['waivers'],
      participantCount: participants.length,
      participantsComplete,
      customValues: customValuesOf(c),
      customFields: customFieldsOf(c.workspace),
      // The rule sets it follows (#116): its own list, or its workspace's.
      ruleSets: ruleSetsOf(
        { ruleSets: c.ruleSets ?? [], ownRuleSets: c.ownRuleSets ?? false },
        { ruleSets: c.workspace.ruleSets ?? [] }
      ),
      ownRuleSets: c.ownRuleSets ?? false,
      workspaceRuleSets: c.workspace.ruleSets ?? [],
      awardTerms: cleanAwardTerms(c.awardTerms),
    }
  }

  private reportSummary(
    r: {
      id: string
      period: string
      status: string
      dueDate: Date
      submittedAt: Date | null
      expenses: {
        allocatedAmount: unknown
        monthlyReportId: string
        payrollKey: string | null
        payrollKind: string | null
        excludedFromGrant: boolean
      }[]
      wexPayments: { grossAmount: unknown }[]
      checks: OpenCheck[]
      /** The latest reopening first, if any. */
      reopenings?: { reopenedAt: Date }[]
    },
    /** The engagement's budget lines: which one holds the participants' pay. */
    lines: { id: string; reportLine: string; payroll: string[] }[],
    /** Its open checks counted: not for an auditor, who sees none of the work (#185). */
    checks = true
  ): ReportSummary {
    // What the month counts, as its page adds it up: the books' payroll rows the match covers left out, the
    // participants' payments in.
    const cover = payrollCovers(r.expenses, new Map([[r.id, r.wexPayments.length]])).get(r.id)
    const counted = [
      ...r.expenses.filter((e) => countsOnBudget(e, cover)),
      ...participantPaySpend(
        lines,
        r.wexPayments.reduce((t, w) => t + Number(w.grossAmount), 0)
      ),
    ]
    return {
      id: r.id,
      period: r.period,
      status: r.status as ReportStatus,
      dueDate: iso(r.dueDate),
      submittedAt: r.submittedAt ? iso(r.submittedAt) : null,
      lastReopenedAt: r.reopenings?.[0] ? iso(r.reopenings[0].reopenedAt) : null,
      billedThisPeriod: cents(counted.reduce((t, e) => t + Number(e.allocatedAmount), 0)),
      expenseCount: r.expenses.length,
      paymentCount: r.wexPayments.length,
      ...(checks ? toFix(r.checks) : { openBlockers: 0, openAttention: 0 }),
    }
  }
}

interface OpenCheck {
  severity: string
  code: string
  message: string
  expenseId?: string | null
  wexPaymentId?: string | null
  participantId?: string | null
}

/**
 * How many things a month's open checks ask someone to fix, as its page counts them: a charge once, however many of its
 * documents are missing, and to fix before to look at. A finding on the whole month is its own thing (each budget line
 * over its budget is one).
 */
export function toFix(checks: OpenCheck[]): { openBlockers: number; openAttention: number } {
  const of = (severity: string) =>
    checks
      .filter((k) => k.severity === severity)
      .map((k) => k.expenseId ?? k.wexPaymentId ?? k.participantId ?? `${k.code}:${k.message}`)
  const blocked = new Set(of('blocker'))
  return {
    openBlockers: blocked.size,
    openAttention: new Set(of('attention').filter((x) => !blocked.has(x))).size,
  }
}

export function participantDto(p: {
  id: string
  participantId: string
  displayName: string
  enrollmentStatus: string
  currentStatus: string
  tags: string[]
  documents: { purpose: string; document: Parameters<typeof documentDto>[0] }[]
}): ParticipantDto {
  return {
    id: p.id,
    participantId: p.participantId,
    displayName: p.displayName,
    enrollmentStatus: p.enrollmentStatus,
    currentStatus: p.currentStatus,
    tags: p.tags,
    documents: p.documents.map((d) => ({
      purpose: d.purpose,
      document: documentDto(d.document),
    })),
  }
}
