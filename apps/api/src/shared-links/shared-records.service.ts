import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import {
  finalReportItems,
  opensAsOwnCopy,
  ownCopyFile,
  REPORT_LINES,
  REPORT_LINE_LABELS,
  type FinalReportMonth,
  type ReportItem,
  type SharedFunderReport,
  type SharedReport,
} from '@ad/types'
import { AccessLogService, type LogEntry } from '../core/access-log.service'
import type { Caller } from '../core/caller'
import { DocumentsService } from '../documents/documents.service'
import { ForecastService } from '../engagements/forecast.service'
import { zipEntries, type ZipSource } from '../engagements/zip-stream'
import { PayrollService } from '../payroll/payroll.service'
import { PrismaService } from '../prisma/prisma.service'
import { ReportsService } from '../reports/reports.service'

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const csvCell = (c: string) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)
/** A text cell a spreadsheet would run as a formula starts with ' so it stays text. */
const textCell = (c: string) => csvCell(/^[=+\-@\t\r]/.test(c) ? `'${c}` : c)
/** A name safe in a zip path and a header. */
const safeName = (s: string) =>
  s
    // eslint-disable-next-line no-control-regex -- control characters are what this removes
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || 'file'
/** A file's name in a zip with the extension of the file it turned out to be. */
const asNamed = (name: string, actual: string) =>
  name.replace(/(\.[^.]+)?$/, /\.[^.]+$/.exec(actual)?.[0] ?? '')

/** The most the files of one shared zip may add up to (a plain zip's limit is 4 GB; payroll copies add a little). */
const EXPORT_LIMIT = 3_000_000_000
/** How long a page's scope is reused for its document opens. */
const SCOPE_MS = 60_000

/** What someone outside the team may read of an engagement: a shared link (#236, #237), or a funder's monitor (#237). */
export interface Shared {
  /** Whose page it is, for its scope kept between document opens. */
  key: string
  workspaceId: string
  engagementId: string
  /** The transactions chosen, or the funder's months: those named, or every one submitted. */
  what: { items: { key: string }[] } | { months: string[] | 'all' }
  /** How the access log says it: "Viewed 3 shared transactions of … through a shared link". */
  words: { shared: '' | 'shared '; through: string }
}

/**
 * The chosen transactions that are on a submitted month today, as they are now, newest first. One whose month is
 * reopened is not shared any more (Chow, 2026-12-22), and is left out.
 */
export function scopeItems(snapshots: { key: string }[], today: ReportItem[]): ReportItem[] {
  const chosen = new Set(snapshots.map((s) => s.key))
  return today
    .filter((i) => chosen.has(i.key))
    .sort((a, b) => b.date.localeCompare(a.date) || b.ref.localeCompare(a.ref))
}

/** The months a funder's page covers that are submitted today (#237), oldest first; none for chosen transactions. */
export function scopeMonths(what: Shared['what'], today: FinalReportMonth[]): FinalReportMonth[] {
  if (!('months' in what)) return []
  const { months } = what
  return months === 'all' ? today : today.filter((m) => months.includes(m.period))
}

/**
 * What a shared page reads: the final report's own records, kept to what was shared. Whoever calls it has already
 * decided who is asking and set the request's context (runAsSharedLink, runAsMonitor), and gives a caller that reads
 * as an auditor does. Every open is logged under that caller.
 */
@Injectable()
export class SharedRecords {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reports: ReportsService,
    private readonly documents: DocumentsService,
    private readonly payroll: PayrollService,
    private readonly log: AccessLogService,
    private readonly forecast: ForecastService
  ) {}

  /**
   * Each page's scope, built once a minute and reused by its document opens and its zip: the same final report the page
   * shows (one rule, so the two never disagree), not rebuilt on every file. A month reopened shows within a minute.
   */
  private readonly recent = new Map<
    string,
    { at: number; scope: ReturnType<SharedRecords['build']> }
  >()

  private scoped(s: Shared, caller: Caller, fresh = false) {
    const now = Date.now()
    for (const [id, c] of this.recent) if (now - c.at > SCOPE_MS) this.recent.delete(id)
    const kept = this.recent.get(s.key)
    if (kept && !fresh) return kept.scope
    const scope = this.build(s, caller)
    this.recent.set(s.key, { at: now, scope })
    scope.catch(() => this.recent.delete(s.key))
    return scope
  }

  /** What is shared as it is today, from the engagement's final report. */
  private async build(s: Shared, caller: Caller) {
    const report = await this.reports.finalReport(caller, s.engagementId, {
      quiet: true,
      forms: 'months' in s.what,
    })
    const months = scopeMonths(s.what, report.months)
    const covered = months.flatMap(finalReportItems)
    const items =
      'months' in s.what
        ? scopeItems(covered, covered)
        : scopeItems(s.what.items, report.months.flatMap(finalReportItems))
    const last = report.months[report.months.length - 1]
    return {
      report,
      months,
      items,
      lineLabels: REPORT_LINES.map((line) => ({
        line,
        label: last?.lines.find((x) => x.line === line)?.label ?? REPORT_LINE_LABELS[line],
      })),
    }
  }

  /**
   * The page, but for whose it is and its dates: its transactions and, for a funder, its months and the spending
   * against the budget. One line for it.
   */
  async view(
    s: Shared,
    caller: Caller
  ): Promise<Omit<SharedReport, 'recipientName' | 'from' | 'to' | 'expiresAt'>> {
    const { report, months, items, lineLabels } = await this.scoped(s, caller, true)
    const funder: SharedFunderReport | null =
      'months' in s.what
        ? {
            months: months
              .map((m) => ({ period: m.period, form: m.form!, signedCopy: m.signedCopy }))
              .reverse(),
            burn: await this.forecast.submittedOnly(s.engagementId, s.workspaceId),
          }
        : null
    const { shared, through } = s.words
    await this.log.log(caller, {
      workspaceId: s.workspaceId,
      resource: 'engagement',
      subjectId: s.engagementId,
      action: 'read',
      description: funder
        ? `Viewed ${plural(months.length, `${shared}monthly report`)} of ${report.engagement.name}, ${plural(items.length, 'transaction')}${funder.burn ? ' and the spending against the budget' : ''} ${through}`
        : `Viewed ${plural(items.length, `${shared}transaction`)} of ${report.engagement.name} ${through}`,
    })
    const { workspaceName, name, number, funder: paidBy } = report.engagement
    return {
      workspaceName,
      engagement: { name, number, funder: paidBy },
      lineLabels,
      items,
      funder,
    }
  }

  /**
   * Whether the document is one the page lists for its transactions today (an item's own documents, as the page and the
   * zip show them), or the signed copy of a month it covers: the only documents it opens. `item` narrows it to one
   * transaction (its highlighted payroll copy).
   */
  private async shows(
    s: Shared,
    caller: Caller,
    documentId: string,
    item?: { target: 'expense' | 'wex'; id: string }
  ): Promise<boolean> {
    const { items, months } = await this.scoped(s, caller)
    if (!item && months.some((m) => m.signedCopy?.id === documentId)) return true
    return items.some(
      (i) =>
        (!item || (i.target === item.target && i.id === item.id)) &&
        i.documents.some((d) => d.document.id === documentId)
    )
  }

  /** A document the page shows, as stored. Logged by the documents service, under the person's email. */
  async file(s: Shared, caller: Caller, documentId: string) {
    if (!(await this.shows(s, caller, documentId))) throw new NotFoundException()
    return this.documents.file(caller, documentId)
  }

  /** A payroll proof as one transaction's own highlighted copy. Logged as the payroll service logs it. */
  async proof(
    s: Shared,
    caller: Caller,
    target: 'expense' | 'wex',
    id: string,
    documentId: string
  ) {
    if (!(await this.shows(s, caller, documentId, { target, id }))) throw new NotFoundException()
    return this.payroll.proofCopy(caller, target, id, documentId)
  }

  /**
   * The export (#236's option, Chow 2026-12-22): one zip with the transactions as a CSV, and a folder per transaction
   * holding its documents (a payroll proof as that transaction's own highlighted copy), personal documents included.
   * One line in the access log for the whole download, and one per document. `later` runs a file's read when the zip
   * reaches it: as the same person again, and only while they may still read it.
   */
  async export(
    s: Shared,
    caller: Caller,
    later: <T>(read: () => Promise<T>) => Promise<T>
  ): Promise<{ fileName: string; chunks: AsyncGenerator<Uint8Array> }> {
    const { report, items, lineLabels } = await this.scoped(s, caller, true)
    const { shared, through } = s.words
    // A plain zip holds at most 4 GB: a bigger selection is opened document by document on the page.
    const bytes = items.reduce(
      (t, i) => t + i.documents.reduce((u, d) => u + (d.document.size ?? 0), 0),
      0
    )
    if (bytes > EXPORT_LIMIT)
      throw new BadRequestException(
        'These transactions have too many documents to download as one zip. Open them one by one on this page.'
      )
    const label = new Map(lineLabels.map((x) => [x.line, x.label]))
    const top = safeName(`${report.engagement.name} - ${shared}transactions`)
    const entries: [string, ZipSource][] = []
    // Each folder by the transaction's own number (its item or participant number, the page's No.), its date and
    // payee; "(2)" only when two would share a name.
    const taken = new Set<string>()
    const folders = items.map((i) => {
      const base = safeName([i.ref, i.date, i.payee].filter(Boolean).join(' '))
      let name = base
      for (let k = 2; taken.has(name); k++) name = `${base} (${k})`
      taken.add(name)
      return `${top}/${name}`
    })
    const csv = [
      ['No.', 'Date', 'Paid to', 'Line', 'Month reported', 'Folder', 'Documentation', 'Amount'],
      ...items.map((i, n) => [
        i.ref,
        i.date,
        i.payee,
        label.get(i.line) ?? i.line,
        i.period,
        folders[n].slice(top.length + 1),
        i.documents.map((d) => d.document.fileName).join('; '),
        i.amount.toFixed(2),
      ]),
    ]
      .map((r) => r.map((c, k) => (k === r.length - 1 ? csvCell(c) : textCell(c))).join(','))
      .join('\n')
    entries.push([`${top}/Transactions.csv`, new TextEncoder().encode(csv)])
    const lines: LogEntry[] = []
    items.forEach((i, n) => {
      const used = new Set<string>()
      for (const d of i.documents) {
        const doc = d.document
        // A payroll proof, or a shared cost's receipt or payment, as this transaction's own copy (its type may change:
        // a picture becomes a PDF, a CSV a spreadsheet).
        const own = opensAsOwnCopy(doc.kind, d.purpose, i.allocationType)
        const fileName = own ? ownCopyFile(doc).fileName : doc.fileName
        let name = safeName(fileName)
        for (let k = 2; used.has(name); k++) name = safeName(`${k} ${fileName}`)
        used.add(name)
        entries.push([
          `${folders[n]}/${name}`,
          () =>
            later(async () => {
              if (!own) return (await this.documents.file(caller, doc.id, { quiet: true })).bytes
              const copy = await this.payroll.proofCopy(caller, i.target, i.id, doc.id, {
                quiet: true,
              })
              // A copy that could not be made is the original: named as the original is.
              return copy.fileName === fileName
                ? copy.bytes
                : { bytes: copy.bytes, name: `${folders[n]}/${asNamed(name, copy.fileName)}` }
            }),
        ])
        lines.push({
          workspaceId: s.workspaceId,
          resource: 'document',
          subjectId: doc.id,
          action: 'download',
          description: `Downloaded a document of a ${shared}transaction ${through}`,
        })
      }
    })
    await this.prisma.$transaction(async (tx) => {
      await this.log.also(tx, caller, {
        workspaceId: s.workspaceId,
        resource: 'export',
        subjectId: s.engagementId,
        action: 'download',
        description: `Downloaded ${plural(items.length, `${shared}transaction`)} of ${report.engagement.name} with ${plural(lines.length, 'document')} ${through}`,
      })
      await this.log.alsoMany(tx, caller, lines)
    })
    return { fileName: `${top}.zip`, chunks: zipEntries(entries) }
  }
}
