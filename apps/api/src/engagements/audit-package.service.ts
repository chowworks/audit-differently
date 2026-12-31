import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common'
import { strToU8, zipSync, type Zippable } from 'fflate'
import {
  CUSTOM_FIELD_TYPE_LABELS,
  DOCUMENT_PURPOSE_LABELS,
  ENGAGEMENT_KIND_LABELS,
  ENGAGEMENT_TRACK_LABELS,
  ENGAGEMENT_TRACKS,
  opensAsOwnCopy,
  ownCopyFile,
  PAYROLL_DOCUMENT_KINDS,
  PERSONAL_DOCUMENT_ROLES,
  REPORT_LINE_LABELS,
  RULE_OUTCOME_LABELS,
  cleanAwardTerms,
  customValueText,
  personalRolesFor,
  ruleSetById,
  type CustomField,
  type DocumentPurpose,
  type EngagementKind,
  type FinalReportPackage,
  type FinalReportPackageFile,
  type ReportLine,
  type Role,
  type AllocationType,
  type BooksSplitDto,
  type PayrollSplitDto,
  type StatementMark,
  ruleSetsOf,
} from '@ad/types'
import { AccessLogService } from '../core/access-log.service'
import { keyInWorkspace } from '../documents/documents.service'
import { documentDto } from '../documents/document.dto'
import { eligibilityItemsOf } from './eligibility'
import { currentAmount, savedDeltasByLine } from './budget-current'
import { customFieldsOf, customValuesOf } from '../workspaces/custom-fields'
import { zipEntries, type ZipSource } from './zip-stream'
import { splitParts, streamPart, type ExportObject, type PartLayout } from './export-parts'
import { citedByKind } from '../core/auditor-documents'
import {
  isAuditor,
  seesMonth,
  staffName,
  tenantWhere,
  workspaceRole,
  type Caller,
} from '../core/caller'
import { countsOnBudget, participantPaySpend, payrollCovers } from '../reports/report-lines'
import { howMany } from '../core/changes'
import { booksNote, splitMarks, type NoteText } from '../expenses/books-note'
import { shareNote } from '../expenses/share-note'
import { itemCopy, markPlace, NOT_DRAWN } from '../payroll/mark-pdf'
import { PrismaService } from '../prisma/prisma.service'
import { FUNDER_FIELD_LABELS, fundersOf, graceWords } from '@ad/types'
import { funderLine } from './funders'
import { windowOf, type AwardRow } from './award-window'
import {
  currentSignedCopy,
  earlierSignedName,
  reopenedWords,
  reopeningRows,
  type Reopening,
} from '../reports/reopenings'
import { DOCUMENT_STORAGE, type DocumentStorage } from '../storage/document-storage.interface'

/** The README's grace-period line (#92): the dates activity is allowed in, when the award has a grace period. */
function graceLine(c: AwardRow): string[] {
  const w = windowOf(c)
  if (!w || (!w.graceBefore && !w.graceAfter)) return []
  return [
    `Grace period: ${graceWords(w.graceBefore)} before, ${graceWords(w.graceAfter)} after; transactions dated ${w.allowedStart} to ${w.allowedEnd} count`,
  ]
}

/** Where each engagement-level record kind files, in the order the auditor reads them. */
const STEP_FOLDER: Record<string, string> = {
  proposal: '01 Proposal',
  'award-letter': '02 Award letter',
  'budget-narrative': '03 Budget narrative',
  contract: '04 Contract',
  mou: '04 Contract',
}

/**
 * Records one statement or register covers for the whole month. The funder's own package files them once,
 * in these two folders, instead of a copy behind every expense they back.
 */
const MONTH_SHARED: Record<string, string> = {
  'bank-statement': 'Proof of Purchase - Bank Statements',
  'card-statement': 'Proof of Purchase - Bank Statements',
  'payroll-register': 'Payroll and Timesheet Reports',
  timesheet: 'Payroll and Timesheet Reports',
}

const PAYROLL_KINDS: ReadonlySet<string> = new Set(PAYROLL_DOCUMENT_KINDS)

const purposeLabel = (p: string) => DOCUMENT_PURPOSE_LABELS[p as DocumentPurpose] ?? p
export const safe = (s: string) =>
  s
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
export const ext = (fileName: string) => {
  const i = fileName.lastIndexOf('.')
  return i > 0 ? fileName.slice(i).toLowerCase() : ''
}
export const money = (n: number) =>
  `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
export const day = (d: Date) => d.toISOString().slice(0, 10)
/** MM.DD.YY, the way the funder's package names files. */
const stamp = (d: Date) => {
  const [y, m, dd] = day(d).split('-')
  return `${m}.${dd}.${y!.slice(2)}`
}
const monthName = (period: string) => {
  const [y, m] = period.split('-').map(Number)
  return new Date(Date.UTC(y!, m! - 1, 1)).toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })
}
/**
 * A CSV cell a spreadsheet will not run: text that starts with =, +, -, @, a tab or a carriage return is read as a
 * formula, so it gets a leading apostrophe (vendor and memo text can come from an imported file). A plain signed
 * number (-224.00) is left as it is, so a negative amount stays a number.
 */
const cell = (v: string | number) => {
  const s = String(v ?? '')
  return /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? `'${s}` : s
}
export const csv = (rows: (string | number)[][]) =>
  rows.map((r) => r.map((v) => `"${cell(v).replace(/"/g, '""')}"`).join(',')).join('\r\n')

type Doc = {
  id: string
  storageKey: string
  fileName: string
  kind: string
  uploadedAt: Date
  size: number
  workspaceId: string
  engagementId: string | null
  sensitivity?: string
}

/** The rule sets chosen and every one of the award's own terms (#14), a row each, for the copy taken before a deletion. */
function rulesRows(ruleSets: string[], awardTerms: unknown): string[][] {
  const t = cleanAwardTerms(awardTerms)
  const row = (type: string, what: string, more: Partial<Record<number, string>> = {}) =>
    [type, what, '', '', '', '', '', ''].map((v, i) => more[i] ?? v)
  return [
    ...ruleSets.map((id) => row('Rule set', ruleSetById(id)?.name ?? id)),
    ...(t.adminCapPct != null
      ? [row('Award term', 'Administrative cost cap', { 2: String(t.adminCapPct), 3: '%' })]
      : []),
    ...(t.foreignTravelAllowed === false ? [row('Award term', 'Foreign travel not allowed')] : []),
    ...(t.reportingForms ? [row('Award term', `Reporting forms: ${t.reportingForms}`)] : []),
    ...(t.waivedApprovals ?? []).map((w) =>
      row('Waived prior approval', w.ruleId, { 5: w.citation ?? '', 6: w.note ?? '' })
    ),
    ...(t.dailyCaps ?? []).map((c) =>
      row('Dollar cap', c.label, {
        2: String(c.amount),
        3: c.unit ?? '',
        4: c.outcome ? RULE_OUTCOME_LABELS[c.outcome] : '',
        5: c.citation ?? '',
      })
    ),
    ...(t.customTerms ?? []).map((x) =>
      row('Other award term', x.plain, {
        4: RULE_OUTCOME_LABELS[x.outcome],
        5: x.citation ?? '',
        6: x.covers,
        7: x.overridesRuleId ?? '',
      })
    ),
  ]
}

/**
 * The audit package: every record the engagement holds, as one zip laid out the way the funder's own
 * package is: the engagement's records by step, then each month with its ledger, its program costs and the
 * payroll verification of each participant paid, then each participant's eligibility file. A participant
 * list, a README and an index of every file sit at the root. Personal records go in only for the roles
 * that may open them; the README says so either way.
 */
@Injectable()
export class AuditPackageService {
  private readonly logger = new Logger(AuditPackageService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly log: AccessLogService,
    @Inject(DOCUMENT_STORAGE) private readonly storage: DocumentStorage
  ) {}

  /**
   * Works out every file of the package: the text files are made here, each stored object is a key to fetch when it
   * is written. The only objects read here are the bank statements with marked lines, to know which marks can be
   * drawn. `complete` is the copy taken before an engagement is
   * deleted: it also files whatever the layout does not reach (a document attached to nothing) under Unfiled
   * records, and adds the budget, the months' status and the checks as CSVs, so nothing the owner may see is lost.
   */
  async plan(
    caller: Caller,
    engagementId: string,
    options: {
      complete?: boolean
      /**
       * The final report's download (#187): the auditor's package whoever asks, the submitted months and the records
       * they cite only, so an owner or bookkeeper previewing the report downloads what the auditor would.
       */
      final?: boolean
      /**
       * The final report's list of what the zip holds (#214): every path and the record behind it, without reading any
       * stored file. Never for a download: the highlights it skips checking are what a download draws.
       */
      listOnly?: boolean
    } = {}
  ): Promise<PackagePlan> {
    const found = await this.prisma.engagement.findFirst({
      where: { id: engagementId, ...tenantWhere(caller) },
      include: {
        workspace: true,
        documents: {
          orderBy: { uploadedAt: 'asc' },
          // The budget modifications holding each file: one only a draft holds is not an auditor's (#185).
          include: { budgetModifications: { select: { status: true } } },
        },
        budgetLines: { orderBy: { sortOrder: 'asc' } },
        monthlyReports: {
          orderBy: { period: 'asc' },
          include: {
            checks: true,
            reopenings: { orderBy: { reopenedAt: 'asc' } },
            // The budget line explanations (#115): the complete export keeps them before a delete.
            explanations: { include: { budgetLine: { select: { name: true, sortOrder: true } } } },
            expenses: {
              orderBy: [{ date: 'asc' }, { itemNumber: 'asc' }],
              include: { documents: { include: { document: true } } },
            },
            wexPayments: {
              orderBy: { payPeriodStart: 'asc' },
              include: { participant: true, documents: { include: { document: true } } },
            },
          },
        },
        participants: {
          orderBy: { displayName: 'asc' },
          include: { documents: { include: { document: true } } },
        },
      },
    })
    if (!found) throw new NotFoundException()
    // An auditor's package holds the submitted months only (#185): the rest is work in progress. Everyone else's, and
    // the deletion export, every month.
    const auditor = options.final || isAuditor(caller, found.workspaceId)
    const monthlyReports = found.monthlyReports
      .filter((r) =>
        options.final ? r.status === 'submitted' : seesMonth(caller, found.workspaceId, r.status)
      )
      // An expense excluded from the grant (#116) is the organization's own: in no package but the owner's export
      // before a delete, which keeps everything the owner may see, marked as excluded.
      .map((r) =>
        options.complete ? r : { ...r, expenses: r.expenses.filter((e) => !e.excludedFromGrant) }
      )
    // Their participants, those the submitted months pay: the rest are not in the final report.
    const paid = new Set(monthlyReports.flatMap((r) => r.wexPayments.map((w) => w.participantId)))
    const c = {
      ...found,
      monthlyReports,
      participants: auditor ? found.participants.filter((p) => paid.has(p.id)) : found.participants,
    }
    // An auditor's engagement records: its own records and saved budget modifications' approvals, as they open them
    // in the app (core/auditor-documents.ts); no other file kept with no month.
    const savedApprovals = auditor
      ? new Set(
          (
            await this.prisma.budgetModification.findMany({
              where: { engagementId: c.id, status: 'saved', documentId: { not: null } },
              select: { documentId: true },
            })
          ).map((m) => m.documentId)
        )
      : null
    const personal = workspaceRole(caller, c.workspaceId, [...PERSONAL_DOCUMENT_ROLES] as Role[])
    const root = safe(`${c.name}${c.number ? ` (${c.number})` : ''}`)
    const lineNames = new Map(c.budgetLines.map((b) => [b.id, b.name]))
    const files: Record<string, Uint8Array> = {}
    const objects: ExportObject[] = []
    const placedDocs = new Set<string>()
    const personalPaths = new Set<string>()
    const index: (string | number)[][] = [
      [
        'Step',
        'Month',
        'Item',
        'Vendor or participant',
        'Purpose',
        'Amount',
        'Document type',
        'File',
        'Uploaded',
      ],
    ]
    const seen = new Set<string>()
    // The highlights each item's own copy of a payroll proof carries, by its path in the package.
    const marks = new Map<string, StatementMark[]>()
    // A split staff line's own copy of its pay stub opens with the note of its split, by its path.
    const notes = new Map<string, PayrollSplitDto>()
    // A shared cost's own copy of its proof opens with the note of its share, by its path: the accounting export of a
    // books line (how the books charge it), and a shared cost's receipt or payment (owner's decision, 2026-12-29).
    const shares = new Map<string, NoteText>()
    // An own copy's path named for its converted type (a picture's PDF), with the extension of the file as stored.
    const originals = new Map<string, string>()
    // The record behind each stored file, and the item whose own copy it is, by its path (#214).
    const sources = new Map<string, PackageSource>()
    const reopened: string[] = []
    /** Whether the caller may open this record: a pay stub opens to every member, other personal records to fewer. */
    const mayOpen = (d: Doc) =>
      d.sensitivity !== 'personal' ||
      workspaceRole(caller, c.workspaceId, [...personalRolesFor(d.kind)] as Role[])
    /** A link's highlights: its exact-word marks, or the one line marked before they were kept. */
    const marksOf = (link: { mark?: unknown; marks?: unknown }): StatementMark[] =>
      Array.isArray(link.marks) && link.marks.length
        ? (link.marks as StatementMark[])
        : link.mark
          ? [link.mark as StatementMark]
          : []
    let count = 0
    /** Writes the file once and returns its path inside the package. */
    const add = async (
      relPath: string,
      doc: Doc,
      meta: {
        step: string
        month?: string
        item?: string
        who?: string
        purpose?: string
        amount?: number
        /** The item this file is the own copy of: the final report opens it as that copy (#214). */
        copyOf?: { target: 'expense' | 'wex'; id: string }
      },
      /** This item's highlights: the file goes in as its own copy, drawn with them alone. */
      itemMarks?: StatementMark[],
      /** A split staff line's pay stub: its copy opens with the note of the split. */
      note?: PayrollSplitDto | null,
      /** A shared cost's proof: its copy opens with the note of its share. */
      shared?: NoteText | null
    ) => {
      let path = `${root}/${relPath}`
      let n = 2
      while (seen.has(path)) path = `${root}/${relPath.replace(/(\.[^.]+)?$/, ` (${n++})$1`)}`
      seen.add(path)
      if (!keyInWorkspace(doc)) throw new NotFoundException()
      objects.push([path, doc.storageKey, doc.size ?? 0])
      sources.set(path, { doc, copyOf: meta.copyOf ?? null })
      if (itemMarks?.length) marks.set(path, itemMarks)
      if (note) notes.set(path, note)
      if (shared) shares.set(path, shared)
      if ((itemMarks?.length || note || shared) && ext(path) !== ext(doc.fileName))
        originals.set(path, ext(doc.fileName))
      placedDocs.add(doc.id)
      if (doc.sensitivity === 'personal') personalPaths.add(path)
      count++
      index.push([
        meta.step,
        meta.month ?? '',
        meta.item ?? '',
        meta.who ?? '',
        meta.purpose ?? '',
        meta.amount == null ? '' : meta.amount.toFixed(2),
        doc.kind,
        path.slice(root.length + 1),
        day(doc.uploadedAt),
      ])
      return path.slice(root.length + 1)
    }

    // The engagement's own records, by step; anything else the team kept goes under Other records.
    const waivers = (c.waivers ?? {}) as Record<string, string>
    const items = eligibilityItemsOf(c)
    const labels = new Map(items.map((i) => [i.key, i.label]))
    for (const d of c.documents) {
      if (d.period) continue
      if (d.sensitivity === 'personal') continue
      if (savedApprovals && !citedByKind(d, new Set()) && !savedApprovals.has(d.id)) continue
      if (d.kind === 'audit-letter') {
        await add(`Letter to the auditors - ${safe(d.fileName)}`, d, {
          step: '08 Letter to the auditors',
        })
        continue
      }
      const folder = STEP_FOLDER[d.kind]
      if (folder)
        await add(`Engagement records/${folder} - ${safe(d.fileName)}`, d, { step: folder })
      else await add(`Other records/${safe(d.fileName)}`, d, { step: 'Other records' })
    }

    // Each month: the signed report, the ledger, each program cost's proof, and the payroll verification of
    // each participant paid. A statement or register is filed once per month and named from every line it backs.
    for (const r of c.monthlyReports) {
      const billed = r.expenses
        .filter((e) => !e.excludedFromGrant)
        .reduce((t, e) => t + Number(e.allocatedAmount), 0)
      const month = monthName(r.period)
      const folder = `Months/${month} - ${money(billed)}`
      const placed = new Map<string, string>()
      const file = async (
        d: Doc,
        own: string,
        meta: Parameters<typeof add>[2]
      ): Promise<string> => {
        const shared = MONTH_SHARED[d.kind]
        if (!shared) return add(own, d, meta)
        const had = placed.get(d.id)
        if (had) return had
        const path = await add(`${folder}/${shared}/${safe(d.fileName)}`, d, meta)
        placed.set(d.id, path)
        return path
      }
      const signed = currentSignedCopy(
        c.documents,
        r.period,
        r.reopenings[r.reopenings.length - 1]?.reopenedAt
      )
      if (signed)
        await add(`${folder}/Signed report - ${safe(signed.fileName)}`, signed, {
          step: '07 Signed report',
          month,
        })
      // Each signed copy submitted before the month was reopened, and the reopenings themselves.
      if (r.reopenings.length) {
        const paths = new Map<Reopening, string>()
        for (const o of r.reopenings) {
          const d = c.documents.find((x) => x.id === o.signedDocumentId)
          if (!d) continue
          paths.set(
            o,
            await add(
              `${folder}/Earlier submissions/${earlierSignedName(o.submittedAt, ext(d.fileName))}`,
              d,
              { step: '07 Signed report (earlier submission)', month }
            )
          )
        }
        files[`${root}/${folder}/Reopenings.csv`] = strToU8(
          csv(reopeningRows(r.reopenings, (o) => paths.get(o) ?? 'not on file'))
        )
        reopened.push(`  ${month}: ${reopenedWords(r.reopenings.length)}`)
      }
      const ledger: (string | number)[][] = [
        [
          'Item #',
          'Date',
          'Vendor',
          'Memo',
          'Account',
          'Total cost',
          'Allocated',
          'Allocation type',
          'Allocation note',
          'Budget line',
          'Report line',
          'Files',
        ],
      ]
      for (const e of r.expenses) {
        const allocated = Number(e.allocatedAmount)
        const paths: string[] = []
        for (const ed of e.documents) {
          const d = ed.document
          const own = `${folder}/Program Costs/${safe(`${e.itemNumber} - ${e.vendor} - ${money(allocated)} - ${stamp(e.date)} - ${purposeLabel(ed.purpose)}`)}${ext(d.fileName)}`
          if (!mayOpen(d)) continue
          const meta = {
            step: '06 Monthly ledger and proof',
            month,
            item: e.itemNumber,
            who: e.vendor,
            purpose: purposeLabel(ed.purpose),
            amount: allocated,
          }
          paths.push(await file(d, own, meta))
          // A payroll proof highlighted for this line: its own copy too, with only this line's highlights.
          let mine = marksOf(ed)
          const note =
            d.kind === 'paystub' ? ((e.payrollSplit ?? null) as PayrollSplitDto | null) : null
          const split =
            // By the stored split, as the viewer reads it: an imported shared cost has one but no books key.
            d.kind === 'payroll-details' ? ((e.booksSplit ?? null) as BooksSplitDto | null) : null
          // Its rows are the export's the split was read from (a books line's own): an imported line's file is not kept.
          if (split && e.booksKey) mine = splitMarks(split)
          // A shared cost's receipt or payment: its own copy opens with the note of its share (2026-12-29).
          const shared = split
            ? booksNote(split)
            : ed.purpose === 'invoice' || ed.purpose === 'payment'
              ? shareNote(e, d.kind)
              : null
          if (
            (mine.length || note || shared) &&
            opensAsOwnCopy(d.kind, ed.purpose, e.allocationType as AllocationType)
          )
            paths.push(
              await add(
                `${folder}/${e.booksKey ? 'Books' : shared ? 'Shared costs' : 'Payroll'}/${safe(`${e.itemNumber} - ${e.vendor}`)}/${purposeLabel(ed.purpose)} - ${safe(ownCopyFile(d).fileName)}`,
                d,
                { ...meta, copyOf: { target: 'expense', id: e.id } },
                mine,
                note,
                shared
              )
            )
        }
        ledger.push([
          e.itemNumber,
          day(e.date),
          e.vendor,
          e.memo ?? '',
          e.account ?? '',
          Number(e.totalCost).toFixed(2),
          allocated.toFixed(2),
          e.allocationType,
          e.excludedFromGrant
            ? `Excluded from the grant: paid by the organization. ${e.allocationNote ?? ''}`.trim()
            : (e.allocationNote ?? ''),
          (e.budgetLineId && lineNames.get(e.budgetLineId)) ?? 'Needs a budget line',
          e.reportLine,
          paths.join('; '),
        ])
      }
      files[`${root}/${folder}/Ledger.csv`] = strToU8(csv(ledger))

      if (r.wexPayments.length > 0) {
        const payroll: (string | number)[][] = [
          [
            'Participant',
            'Participant id',
            'Pay period start',
            'Pay period end',
            'Hours',
            'Gross',
            'Files',
          ],
        ]
        for (const w of r.wexPayments) {
          const who = `${w.participant.displayName} (${w.participant.participantId})`
          const paths: string[] = []
          for (const wd of w.documents) {
            const d = wd.document
            if (!mayOpen(d)) continue
            const at = `${folder}/WEX Documentation/${safe(who)}/Payroll Verification/${purposeLabel(wd.purpose)} - `
            const own = `${at}${safe(d.fileName)}`
            const meta = {
              step: '06 Payroll verification',
              month,
              who,
              purpose: purposeLabel(wd.purpose),
              amount: Number(w.grossAmount),
            }
            // Highlighted for this participant: their own copy, with only their highlights; a shared register or
            // statement is also filed once, as stored, in its month folder.
            const mine = marksOf(wd)
            if (mine.length && PAYROLL_KINDS.has(d.kind)) {
              if (MONTH_SHARED[d.kind]) await file(d, own, meta)
              // Its own copy is named as it is served: a CSV's copy is a workbook (`ownCopyFile`).
              paths.push(
                await add(
                  `${at}${safe(ownCopyFile(d).fileName)}`,
                  d,
                  { ...meta, copyOf: { target: 'wex', id: w.id } },
                  mine
                )
              )
            } else paths.push(await file(d, own, meta))
          }
          payroll.push([
            w.participant.displayName,
            w.participant.participantId,
            day(w.payPeriodStart),
            day(w.payPeriodEnd),
            w.hours == null ? '' : Number(w.hours).toFixed(2),
            Number(w.grossAmount).toFixed(2),
            paths.join('; '),
          ])
        }
        files[`${root}/${folder}/Payroll.csv`] = strToU8(csv(payroll))
      }
    }

    // Every participant, as the funder's master list; each one's eligibility file for the roles that may open it.
    const required = items.filter((i) => i.required)
    const list: (string | number)[][] = [
      [
        'Participant id',
        'Name',
        'Beginning enrollment status',
        'Current status',
        'Eligibility file',
      ],
    ]
    for (const p of c.participants) {
      const have = new Set(p.documents.map((d) => d.purpose))
      const missing = required.filter((i) => !have.has(i.key))
      list.push([
        p.participantId,
        p.displayName,
        p.enrollmentStatus,
        p.currentStatus,
        missing.length === 0 ? 'complete' : `missing: ${missing.map((i) => i.label).join('; ')}`,
      ])
      if (!personal) continue
      const folder = `Participant Eligibility and Enrollment Forms/${safe(`${p.displayName} - ${p.participantId}${p.currentStatus === 'offboarded' ? ' - offboarded' : ''}`)}`
      for (const pd of p.documents)
        await add(
          `${folder}/${labels.get(pd.purpose) ?? pd.purpose} - ${safe(pd.document.fileName)}`,
          pd.document,
          {
            step: '05 Participant eligibility',
            who: `${p.displayName} (${p.participantId})`,
            purpose: labels.get(pd.purpose) ?? pd.purpose,
          }
        )
    }
    files[`${root}/Participants.csv`] = strToU8(csv(list))

    // What the auditor compares first: the approved budget, line by line, against what was spent on each.
    const spent = new Map<string | null, number>()
    // A books' payroll transaction stops counting once the match covers its kind of payroll on its month.
    const covers = payrollCovers(
      c.monthlyReports.flatMap((r) => r.expenses.map((e) => ({ ...e, monthlyReportId: r.id }))),
      new Map(c.monthlyReports.map((r) => [r.id, r.wexPayments.length] as const))
    )
    for (const r of c.monthlyReports)
      for (const e of [
        ...r.expenses.filter((e) => countsOnBudget(e, covers.get(r.id))),
        // The participants' pay counts on the line that holds it.
        ...participantPaySpend(
          c.budgetLines,
          r.wexPayments.reduce((t, w) => t + Number(w.grossAmount), 0)
        ),
      ])
        spent.set(e.budgetLineId, (spent.get(e.budgetLineId) ?? 0) + Number(e.allocatedAmount))
    // The current budget is the approved amount plus any saved funder-approved modifications (#93).
    const deltas = await savedDeltasByLine(this.prisma, c.id)
    files[`${root}/Budget vs actual.csv`] = strToU8(
      csv([
        ['Budget line', 'Rolls up to', 'Approved', 'Modifications', 'Current', 'Spent', 'Left'],
        ...c.budgetLines.map((b) => {
          const used = spent.get(b.id) ?? 0
          const mods = deltas.get(b.id) ?? 0
          const current = currentAmount(b.amount, mods)
          return [
            b.name,
            REPORT_LINE_LABELS[b.reportLine as ReportLine] ?? b.reportLine,
            Number(b.amount).toFixed(2),
            mods.toFixed(2),
            current.toFixed(2),
            used.toFixed(2),
            (current - used).toFixed(2),
          ]
        }),
        ...(spent.get(null)
          ? [['Needs a budget line', '', '', '', '', spent.get(null)!.toFixed(2), '']]
          : []),
      ])
    )

    if (options.complete) {
      // Anything the layout above did not reach, so a deletion loses no stored file the owner may see.
      for (const d of c.documents) {
        if (placedDocs.has(d.id) || (d.sensitivity === 'personal' && !personal)) continue
        await add(`Unfiled records/${safe(d.fileName)}`, d, {
          step: 'Unfiled records',
          month: d.period ? monthName(d.period) : '',
        })
      }
      files[`${root}/Budget.csv`] = strToU8(
        csv([
          ['Budget line', 'Report line', 'Approved', 'Modifications', 'Current', 'Note'],
          ...c.budgetLines.map((b) => {
            const mods = deltas.get(b.id) ?? 0
            return [
              b.name,
              b.reportLine,
              Number(b.amount).toFixed(2),
              mods.toFixed(2),
              currentAmount(b.amount, mods).toFixed(2),
              b.narrative ?? '',
            ]
          }),
        ])
      )
      // Every fact of every funder (#96): the README names their shares alone.
      const funders = fundersOf(c)
      if (funders.length)
        files[`${root}/Funders.csv`] = strToU8(
          csv([
            Object.values(FUNDER_FIELD_LABELS),
            ...funders.map((f) =>
              (Object.keys(FUNDER_FIELD_LABELS) as (keyof typeof FUNDER_FIELD_LABELS)[]).map((k) =>
                k === 'amount' ? (f.amount?.toFixed(2) ?? '') : String(f[k] ?? '')
              )
            ),
          ])
        )
      files[`${root}/Months.csv`] = strToU8(
        csv([
          [
            'Month',
            'Status',
            'Due',
            'Submitted',
            'Prepared by',
            'Month-end closing approved by',
            'Month-end closing approved',
            'Closing note',
            'Last sent back because',
            'Comments',
            'Final',
          ],
          ...c.monthlyReports.map((r) => [
            r.period,
            r.status,
            day(r.dueDate),
            r.submittedAt ? day(r.submittedAt) : '',
            r.preparedByName ?? '',
            r.authorizedByName ?? '',
            r.authorizedAt ? day(r.authorizedAt) : '',
            r.closingNote ?? '',
            r.sentBackReason ?? '',
            r.comments ?? '',
            r.isFinal ? 'yes' : 'no',
          ]),
        ])
      )
      // Each month's budget line explanations (#115), confirmed or waiting to be confirmed again after a reopening,
      // so a delete never loses what printed in Section III of a month's form.
      const explained = c.monthlyReports.flatMap((r) =>
        [...r.explanations]
          .sort((a, b) => a.budgetLine.sortOrder - b.budgetLine.sortOrder)
          .map((x) => [
            r.period,
            x.budgetLine.name,
            x.text,
            x.confirmedAt ? day(x.confirmedAt) : '',
            x.confirmedByEmail ?? '',
          ])
      )
      if (explained.length)
        files[`${root}/Budget line explanations.csv`] = strToU8(
          csv([['Month', 'Budget line', 'Explanation', 'Confirmed', 'Confirmed by'], ...explained])
        )
      // The workspace's own facts on it (#95), each with its field, so the copy reads without the workspace.
      const values = customValuesOf(c)
      // An unticked checkbox of this kind is an answer, "No", as the page shows it.
      const unticked = (f: CustomField) =>
        f.type === 'checkbox' && f.kinds.includes(c.kind as EngagementKind)
      const text = (f: CustomField) =>
        customValueText(f, values[f.key]) || (unticked(f) ? 'No' : '')
      const custom = customFieldsOf(c.workspace).filter((f) => text(f))
      if (custom.length)
        files[`${root}/Custom workspace fields.csv`] = strToU8(
          csv([
            ['Field', 'Type', 'Applies to', 'Value'],
            ...custom.map((f) => [
              f.label,
              CUSTOM_FIELD_TYPE_LABELS[f.type],
              f.kinds.map((k) => ENGAGEMENT_KIND_LABELS[k]).join(', '),
              text(f),
            ]),
          ])
        )
      // The rule sets it follows (#116): its own list, or its workspace's.
      const rules = rulesRows(ruleSetsOf(c, c.workspace), c.awardTerms)
      if (rules.length)
        files[`${root}/Rule sets and award terms.csv`] = strToU8(
          csv([
            ['Type', 'What', 'Amount', 'Unit', 'Outcome', 'Clause', 'Note', 'Overrides'],
            ...rules,
          ])
        )
      files[`${root}/Checks.csv`] = strToU8(
        csv([
          ['Month', 'Code', 'Severity', 'Source', 'Message', 'Status', 'Resolution', 'Resolved'],
          ...c.monthlyReports.flatMap((r) =>
            r.checks.map((k) => [
              r.period,
              k.code,
              k.severity,
              k.source,
              k.message,
              k.status,
              k.resolution ?? '',
              k.resolvedAt ? day(k.resolvedAt) : '',
            ])
          ),
        ])
      )
    }

    // Which highlights each item's copy will carry, worked out now so the README says only what is drawn: each file
    // with highlights is read once here, and again when its copies are written. The deletion export keeps the
    // originals, so it reads none here.
    const notDrawn = new Map<string, StatementMark[]>()
    if (!options.complete && !options.listOnly) {
      const keyOf = new Map(objects.map((o) => [o[0], o[1]]))
      const byKey = new Map<string, [string, StatementMark[]][]>()
      for (const [path, ms] of marks) {
        const key = keyOf.get(path)!
        byKey.set(key, [...(byKey.get(key) ?? []), [path, ms]])
      }
      for (const [key, copies] of byKey) {
        const bytes = new Uint8Array(await this.storage.read(key))
        for (const [path, ms] of copies) {
          const marked = await itemCopy(bytes, ms)
          if (marked.notDrawn.length) notDrawn.set(path, marked.notDrawn)
        }
      }
    }

    const readme = [
      `AUDIT PACKAGE: ${c.name}${c.number ? ` (${c.number})` : ''}`,
      `Workspace: ${c.workspace.name}`,
      `Funder: ${c.funder ?? 'not named'}`,
      // Several funders (#96): each one's share, under the line that names them.
      ...(fundersOf(c).length > 1 ? fundersOf(c).map((f) => `  ${funderLine(f)}`) : []),
      `Period: ${c.periodStart ? day(c.periodStart) : '?'} to ${c.periodEnd ? day(c.periodEnd) : '?'}`,
      ...graceLine(c),
      `Award: ${c.awardAmount == null ? 'not received' : money(Number(c.awardAmount))}`,
      `Prepared by: ${c.preparerName ?? '?'}${c.preparerOrganization ? `, ${c.preparerOrganization}` : ''}`,
      `Authorized by: ${c.authorizerName ?? '?'}${c.authorizerOrganization ? `, ${c.authorizerOrganization}` : ''}`,
      `Generated ${new Date().toISOString()} by ${staffName(caller)} from Audit Differently.`,
      '',
      'WHAT IS INSIDE',
      '  Letter to the auditors   the cover letter for this audit, if one was added',
      '  Engagement records/      the proposal, award letter, budget narrative and contract, numbered by step',
      '  Months/                  one folder per month of the contract, named with the amount billed:',
      '                             Signed report: the monthly financial report as submitted;',
      '                             Earlier submissions and Reopenings.csv, for a month reopened to correct it:',
      '                             each signed copy submitted before, and when, by whom and why it was reopened;',
      '                             Ledger.csv: every line billed that month, with the files behind it;',
      '                             Program Costs: one file per line and proof, named item, vendor, amount, date;',
      '                             Proof of Purchase - Bank Statements: each statement once, as stored, for the lines it backs;',
      '                             Payroll and Timesheet Reports: each register and timesheet once, as stored;',
      '                             Payroll: per staff payroll line, its own copy of each proof, with only that line',
      notDrawn.size
        ? '                             highlighted where it could be drawn (see MARKED LINES NOT DRAWN; the stored files are unchanged);'
        : '                             highlighted (the stored files are unchanged);',
      '                             WEX Documentation: per participant paid that month, Payroll Verification: their',
      '                             own copy of each proof, with only their highlights,',
      '                             (the pay stub or other evidence of payment) and Payroll.csv with the figures',
      '  Participants.csv         every participant: id, name, enrollment status, current status, file status',
      personal
        ? '  Participant Eligibility and Enrollment Forms/  one folder per participant with each item of this'
        : '  Participant eligibility files are personal records and are not in this copy; an owner or auditor',
      personal
        ? "                           program's checklist, read beside the payroll verification above"
        : '                           of the workspace can produce a package that holds them.',
      '  Other records/           anything else the team kept with this engagement',
      '  Index.csv                every file in this package with its step, month, item, purpose and amount',
      ...(options.complete
        ? [
            '  Unfiled records/         records kept with this engagement that no step above reaches',
            "  Budget.csv, Months.csv, Checks.csv  the approved budget, each month's status and month-end closing,",
            '                           and every check finding with how it was resolved',
            '  Funders.csv              each funder of the award: its share, award number, indirect rate, place and contact',
            "  Rule sets and award terms.csv  the rule sets chosen and the award's own terms, when any were set",
            "  Budget line explanations.csv  each month's explanation of each budget line, when any were written,",
            '                                 with who confirmed it and when (blank: to confirm again after a reopening)',
            '',
            'This is the full copy taken before the engagement was deleted.',
          ]
        : []),
      '',
      ...(ENGAGEMENT_TRACKS.some((t) => !c.tracks.includes(t))
        ? [
            'NOT KEPT IN AUDIT DIFFERENTLY FOR THIS ENGAGEMENT',
            ...ENGAGEMENT_TRACKS.filter((t) => !c.tracks.includes(t)).map(
              (t) => `  ${ENGAGEMENT_TRACK_LABELS[t]}`
            ),
            '',
          ]
        : []),
      ...(notDrawn.size
        ? [
            'MARKED LINES NOT DRAWN',
            ...[...notDrawn].flatMap(([path, ms]) => [
              `  ${path.slice(root.length + 1)}`,
              `    ${NOT_DRAWN}`,
              ...ms.map((m) => `      ${markPlace(m)}`),
            ]),
            '',
          ]
        : []),
      ...(reopened.length ? ['MONTHS REOPENED AFTER THEY WERE SUBMITTED', ...reopened, ''] : []),
      'RECORDS THAT DO NOT EXIST FOR THIS ENGAGEMENT',
      ...(Object.keys(waivers).length
        ? Object.entries(waivers).map(([k, v]) => `  ${k}: ${v}`)
        : ['  none declared']),
      '',
      ...(originals.size
        ? [
            'A FILE WITH A NOTE PAGE',
            '  A picture or Word file whose note page is added goes in as a PDF, under the name the index gives it. One',
            "  that can't be opened to add it goes in as uploaded instead, under its own extension (.png, .jpg, .docx).",
            '',
          ]
        : []),
    ].join('\n')
    files[`${root}/README.txt`] = strToU8(readme)
    files[`${root}/Index.csv`] = strToU8(csv(index))

    return {
      name: `${root} - audit package.zip`,
      root,
      sources,
      subject: c.name,
      workspaceId: c.workspaceId,
      engagementId: c.id,
      text: files,
      objects,
      files: count,
      personal,
      personalPaths,
      marks,
      notes,
      shares,
      originals,
      notDrawn,
    }
  }

  /**
   * A stored object for the package: an item's own copy of a payroll proof, drawn with only its highlights, else the
   * file as stored. A copy the plan found it cannot draw on (encrypted, damaged) goes in as stored, and the README says
   * so. Should a copy carry fewer highlights than the README was written for, the download fails rather than claim them.
   */
  private async object(
    plan: PackagePlan,
    key: string,
    path: string
  ): Promise<Uint8Array | { bytes: Uint8Array; name: string }> {
    const bytes = new Uint8Array(await this.storage.read(key))
    const marks = plan.marks?.get(path) ?? []
    const note = plan.notes?.get(path)
    const shared = plan.shares?.get(path)
    // The stored file in place of a copy that could not be made: named as the stored file is.
    const original = plan.originals?.get(path)
    const asStored = () => (original ? { bytes, name: path.replace(/\.[^.]+$/, original) } : bytes)
    if (!marks.length && !note && !shared) return bytes
    if (plan.notDrawn?.has(path)) return asStored()
    const marked = await itemCopy(bytes, marks, note, shared)
    if (marked.asStored) {
      if (marks.length) {
        this.logger.error('A statement could not be marked as its plan said it would be')
        throw new Error('A marked statement changed while the package was made')
      }
      return asStored()
    }
    if (marked.notDrawn.length) {
      this.logger.error('A statement could not be marked as its plan said it would be')
      throw new Error('A marked statement changed while the package was made')
    }
    return marked.bytes
  }

  /** The package as bytes in memory (the download button): fine for a small engagement. */
  async build(
    caller: Caller,
    engagementId: string
  ): Promise<{ name: string; bytes: Buffer; files: number; personal: boolean }> {
    const p = await this.plan(caller, engagementId)
    const files: Zippable = { ...p.text }
    for (const [path, key] of p.objects) {
      const got = await this.object(p, key, path)
      if (got instanceof Uint8Array) files[path] = got
      else files[got.name] = got.bytes
    }
    const bytes = zipSync(files, { level: 6 })
    await this.log.log(caller, {
      workspaceId: p.workspaceId,
      resource: 'export',
      subjectId: p.engagementId,
      action: 'export',
      description: exportWords(p.subject, p.files, p.personalPaths.size > 0),
    })
    return { name: p.name, bytes: Buffer.from(bytes), files: p.files, personal: p.personal }
  }

  /** The planned package as zip chunks, one stored object in memory at a time. */
  stream(plan: PackagePlan): AsyncGenerator<Uint8Array> {
    const entries: [string, ZipSource][] = [
      ...Object.entries(plan.text),
      ...plan.objects.map(([path, key]): [string, ZipSource] => [
        path,
        () => this.object(plan, key, path),
      ]),
    ]
    return zipEntries(entries)
  }

  /** How the plan splits into parts (one part unless it holds more than about 1.5 GB of files). */
  parts(plan: PackagePlan): PartLayout[] {
    return splitParts(plan)
  }

  /** Part `n` of the layout as zip chunks, one stored object in memory at a time. */
  streamPart(plan: PackagePlan, layouts: PartLayout[], n: number): AsyncGenerator<Uint8Array> {
    return streamPart(plan, layouts, n, (key, path) => this.object(plan, key, path))
  }

  /**
   * The audit package download is logged as an export, once per part. A part's line counts that part's own files,
   * and says "personal records included" only when that part holds one.
   */
  async logExport(
    caller: Caller,
    plan: PackagePlan,
    part?: { layout: PartLayout; total: number }
  ): Promise<void> {
    const paths = part ? part.layout.paths : plan.objects.map(([path]) => path)
    await this.log.log(caller, {
      workspaceId: plan.workspaceId,
      resource: 'export',
      subjectId: plan.engagementId,
      action: 'export',
      description: exportWords(
        plan.subject,
        paths.length,
        paths.some((p) => plan.personalPaths.has(p)),
        part && `part ${part.layout.n} of ${part.total}`
      ),
    })
  }
}

/** The export's line: whose package, which part, how many files, and whether a personal record is among them. */
const exportWords = (subject: string, files: number, personal: boolean, part?: string) =>
  `Downloaded the audit package of ${subject}${part ? ` (${part})` : ''}: ${howMany(files, 'file')}${personal ? ', personal records included' : ''}`

/** What `plan` works out: the text files made, and the stored objects to fetch, each at its path in the zip. */
/** The record behind one stored file of the package, and the item whose own copy it is. */
export interface PackageSource {
  doc: Doc
  copyOf: { target: 'expense' | 'wex'; id: string } | null
}

/**
 * What the zip holds, path by path inside its top folder, each stored file with its record (#214): the final report
 * shows it as a tree, every file opening as the zip has it.
 */
export function packageListing(plan: PackagePlan): FinalReportPackage {
  const inside = (path: string) => path.slice(plan.root!.length + 1)
  const files: FinalReportPackageFile[] = [
    ...Object.keys(plan.text).map((path) => ({
      path: inside(path),
      document: null,
      proofOf: null,
    })),
    ...plan.objects.map(([path]) => {
      const s = plan.sources!.get(path)!
      // Every file the package files is a document's whole row; `Doc` names only what the package reads.
      const doc = s.doc as unknown as Parameters<typeof documentDto>[0]
      return { path: inside(path), document: documentDto(doc), proofOf: s.copyOf }
    }),
  ]
  return { fileName: plan.name, files: files.sort((a, b) => a.path.localeCompare(b.path)) }
}

export interface PackagePlan {
  name: string
  /** The zip's top folder, which every path starts with. */
  root?: string
  /** The record behind each stored file, by path (#214). */
  sources?: Map<string, PackageSource>
  subject: string
  workspaceId: string
  engagementId: string
  text: Record<string, Uint8Array>
  objects: ExportObject[]
  files: number
  /** Whether the caller's role may see personal records (the README says which copy this is). */
  personal: boolean
  /** The paths of the personal records the package actually holds. */
  personalPaths: Set<string>
  /**
   * The highlights of each item's own copy of a payroll proof, by its path in the package: the audit package draws
   * them on that copy alone. The deletion export reads the stored objects itself, so it keeps the originals.
   */
  marks?: Map<string, StatementMark[]>
  /**
   * The highlights that cannot be drawn on an item's copy (encrypted, damaged or too large to open), by path; that
   * copy is as stored.
   */
  notDrawn?: Map<string, StatementMark[]>
  /** A split staff line's own copy of its pay stub, by path: the note of the split goes first. */
  notes?: Map<string, PayrollSplitDto>
  /** A shared cost's own copy of its proof (receipt, payment, books export), by path: the note of its share goes first. */
  shares?: Map<string, NoteText>
  /** An own copy's path whose file, should the copy not be made, goes in under the stored file's extension. */
  originals?: Map<string, string>
}
