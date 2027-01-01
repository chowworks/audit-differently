import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common'
import { createHash } from 'node:crypto'
import { Prisma, type InboundReceipt } from '@prisma/client'
import { windowOf, type AwardRow } from '../engagements/award-window'
import { filingPeriod } from '@ad/types'
import {
  ALLOWED_UPLOAD_TYPES,
  DISMISS_REASONS,
  DISMISS_REASON_LABELS,
  EMAILED_KINDS,
  RECEIPT_KINDS,
  RECEIPTS_FOLDER,
  WRITE_ROLES,
  emailedFolder,
  type AwardBudgetLine,
  type AwardPrefillResult,
  type DismissReason,
  type DocumentKind,
  type EmailedKind,
  type FileInboundReceiptRequest,
  type InboundReceiptDto,
  type InboundReceiptStatus,
  type ReceiptsInboxDto,
  type SetupFlag,
} from '@ad/types'
import { ClerkService } from '../auth/clerk.service'
import { AccessLogService } from '../core/access-log.service'
import {
  CallerService,
  allow,
  staffName,
  tenantWhere,
  workspaceRole,
  type Caller,
} from '../core/caller'
import { changesOf, monthName, type Fields } from '../core/changes'
import { MatchStatsService } from '../core/match-stats.service'
import { systemValue } from '../core/system-settings.service'
import { identifyCaller, runAsSystem, withTenantContext } from '../core/tenant-context'
import {
  DocumentsService,
  MAX_UPLOAD_BYTES,
  looksLike,
  type Uploaded,
} from '../documents/documents.service'
import { describe } from '../documents/staged-file'
import { BudgetService } from '../engagements/budget.service'
import { DROP_SETUP_FLAGS_SQL, EngagementsService } from '../engagements/engagements.service'
import { aiBudget } from '../core/ai-budget'
import { PrismaService } from '../prisma/prisma.service'
import { readReceipt, type ReceiptRead } from '../receipts/read-receipt'
import {
  MAX_RECEIPT_BYTES,
  RECEIPT_FIELDS,
  RECEIPT_TYPES,
  ReceiptsService,
  readWithAi,
} from '../receipts/receipts.service'
import { inboundConfig, receiptsDomain } from './config'
import { MAX_RAW_BYTES, ProviderError, ResendInbound, type ReceivedAttachment } from './resend'
import {
  InboundConfirmation,
  isOwnConfirmation,
  isOwnConfirmationId,
  type AwardFacts,
  type Outcome,
} from './confirmation'
import { SenderCheck } from './sender-check'
import { monthIn, namesAward, readSubject } from './subject'
import {
  engagementFromRead,
  filedKind,
  hasAwardDocument,
  readRecord,
  sameNumber,
  setupFlags,
  sharedNames,
  skippedFlags,
} from './award-email'

/** Why an emailed receipt was refused, in the inbox's words. */
export const REJECT = {
  noAddress: 'no such address',
  /** An address a workspace used before (ReceiptsAddress, migration 20261017000400). */
  retired: 'this address is no longer in use',
  unverified: 'sender could not be verified',
  notMember: 'not a member',
  noFiles: 'no PDF, PNG or JPG attached',
  /** A payroll file's email (issue #82): nothing its folder takes. */
  noPayrollFiles: 'no file of a type this folder takes attached',
  /** An automatic reply (Auto-Submitted), or one of our own confirmations come back: never filed or answered. */
  automatic: 'an automatic reply, not a person sending documents',
  /** Award documents (#156) while the owners' "Read emailed documents with AI" is off. */
  awardOff: 'award documents, but reading emailed documents is off',
  /** Award documents (#156) from a member who may not start an engagement (an auditor). */
  awardNotAllowed: 'award documents, but only an owner or bookkeeper starts an engagement',
  /** Award documents (#156) with no file the reader takes, or none that reads as an award document. */
  noAwardDocuments: 'no award letter, contract, proposal or budget attached',
  /** Award documents (#156) naming the number of an engagement the workspace has already. */
  duplicate: 'an engagement with the same contract or award number exists',
  /** Award documents (#156) with two files of one name: which one a detail came from could not be told apart. */
  sameNames: 'two attached files have the same name',
  /** Award documents (#156) whose engagement was deleted before they were all filed: never made again, not answered. */
  engagementDeleted: 'its engagement was deleted',
} as const

/** The reply each refusal gets, once the sender is verified; a refusal not listed gets none. */
const REJECT_REPLY: Partial<Record<string, Outcome>> = {
  [REJECT.noFiles]: 'nothing',
  [REJECT.noPayrollFiles]: 'nothing',
  [REJECT.awardOff]: 'award-off',
  [REJECT.awardNotAllowed]: 'award-not-allowed',
  [REJECT.noAwardDocuments]: 'award-none',
  [REJECT.duplicate]: 'award-duplicate',
  [REJECT.sameNames]: 'award-same-names',
}

/** Tries at saving one emailed award document (or the budget read from them) before it is left out and flagged (#156). */
export const AWARD_SAVE_TRIES = 3
/**
 * What the AI read from an emailed attachment ($1) opens the document filed from it ($2), on its engagement ($3)
 * (#156): the attachment's id is replaced by the document's, in one statement. Parameterized.
 */
export const LINK_READ_SQL = `UPDATE "Engagement" SET "emailedRead" = (
    SELECT jsonb_agg(CASE WHEN v->>'attachmentId' = $1
      THEN (v - 'attachmentId') || jsonb_build_object('documentId', $2::text) ELSE v END ORDER BY n)
    FROM jsonb_array_elements("emailedRead") WITH ORDINALITY AS t(v, n))
  WHERE "id" = $3 AND jsonb_typeof("emailedRead") = 'array' AND jsonb_array_length("emailedRead") > 0`

/** The key the drafted budget's failed saves are counted under, beside the attachments' ids. */
const BUDGET_KEY = 'budget'
/** The flag an award email's engagement gets when the email is given up for good before everything was filed (#156). */
const AWARD_STOPPED: SetupFlag = {
  text: 'Filing the emailed documents stopped before the end, so documents or the budget may be missing. Run it again from Emailed documents, or add them here.',
}
/** A row given up, as EXPIRE_SQL returns it (and as process has it). */
type Expired = Pick<
  InboundReceipt,
  'id' | 'status' | 'intendedKind' | 'engagementId' | 'senderUserId' | 'workspaceId'
>

/** At most this many attachments of one email are downloaded and looked at; the rest are listed as skipped. */
export const MAX_ATTACHMENTS = 10
/** An image smaller than this is a logo or a signature picture, not a receipt: passed over without a word. */
export const MIN_IMAGE_BYTES = 10 * 1024
/** Minutes to wait after the 1st, 2nd, 3rd and 4th failed attempt; the 5th failure is final. */
export const BACKOFF_MINUTES = [1, 5, 15, 60]
export const MAX_ATTEMPTS = BACKOFF_MINUTES.length + 1
// A row nobody's (no workspace), or refused or failed for good, is removed after the days a platform admin set on
// Email administration ('unfiled-email-days', SYSTEM_SETTINGS; at least 7, so a mistyped number can't empty the list).
/** How long a claim (or a hand filing) holds a row; renewed before each attachment. */
const LEASE_MS = 15 * 60_000
/** Why a row was given up when its last lease ran out with nobody finishing it, in the inbox's words. */
export const STOPPED = 'Filing it stopped part way too many times; run it again'

/**
 * Claims the emailed receipts due now, at most $1, for one worker: a row waiting whose time has come, or one left
 * "processing" by a worker that stopped (its lease, nextAttemptAt, ran out), while it has had fewer than $2 attempts.
 * SKIP LOCKED lets several API processes claim at once without taking the same row; the claim counts the attempt and
 * leases the row for 15 minutes. A row a person is filing by hand ("filing") is never claimed. Only a row sent to
 * this process's own receipts domain ($3) is claimed, so an API set up for another domain (a second developer's
 * laptop on the shared dev database) never takes this one's mail. Parameterized; timestamps are UTC, as Prisma
 * writes them.
 */
export const CLAIM_SQL = `UPDATE "InboundReceipt"
   SET "status" = 'processing', "attempts" = "attempts" + 1,
       "nextAttemptAt" = (now() AT TIME ZONE 'UTC') + interval '15 minutes',
       "updatedAt" = (now() AT TIME ZONE 'UTC')
 WHERE "id" IN (
   SELECT "id" FROM "InboundReceipt"
    WHERE "status" IN ('received', 'processing') AND "nextAttemptAt" <= (now() AT TIME ZONE 'UTC')
      AND "attempts" < $2
      AND right(lower("toAddress"), length($3) + 1) = '@' || $3
    ORDER BY "nextAttemptAt"
    LIMIT $1
    FOR UPDATE SKIP LOCKED)
RETURNING *`

/** Why a row queued with no receipts address was given up, in the inbox's words. */
export const NO_ADDRESS = 'It was not sent to a documents address'

/**
 * Gives up what a stopped process left behind, once its lease ran out: a row still "processing" after its last attempt
 * ($1) fails for good with the reason $2 (otherwise one whose filing crashes the process would be claimed forever),
 * and a hand filing that stopped part way goes back to "unmatched" for the person to file again. A row queued with no
 * receipts address (before the webhook kept only mail to its own domain) is never claimed: after a day it fails with
 * the reason $3, so it ends and is removed with the others. A row for another domain is left to that domain's API.
 */
export const EXPIRE_SQL = `UPDATE "InboundReceipt"
   SET "status" = CASE WHEN "status" = 'filing' THEN 'unmatched' ELSE 'failed' END,
       "error" = CASE WHEN "status" = 'filing' THEN "error" WHEN "status" = 'received' THEN $3 ELSE $2 END,
       "updatedAt" = (now() AT TIME ZONE 'UTC')
 WHERE ("nextAttemptAt" <= (now() AT TIME ZONE 'UTC')
     AND ("status" = 'filing' OR ("status" = 'processing' AND "attempts" >= $1)))
    OR ("status" = 'received' AND "toAddress" IS NULL
     AND "createdAt" <= (now() AT TIME ZONE 'UTC') - interval '1 day')
RETURNING "id", "status", "intendedKind", "engagementId", "senderUserId", "workspaceId"`

/**
 * The clean-up's delete (purgeOld): rows received before $1 with no workspace, or refused, failed or dismissed for
 * good; never an email refused at a previously used address (no workspace, no sender, reason $2) while that address
 * is held and not released. Every term is true or false, never null, so NOT keeps every other row in the delete.
 * Parameterized.
 */
export const PURGE_SQL = `DELETE FROM "InboundReceipt" r
 WHERE r."receivedAt" < $1
   AND (r."workspaceId" IS NULL OR r."status" IN ('rejected', 'failed', 'dismissed'))
   AND NOT (r."workspaceId" IS NULL AND r."status" = 'rejected' AND r."fromAddress" IS NULL
        AND COALESCE(r."rejectReason", '') = $2
        AND EXISTS (SELECT 1 FROM "ReceiptsAddress" a
                     WHERE a."address" = split_part(r."toAddress", '@', 1)
                       AND a."removedAt" IS NOT NULL AND a."releasedAt" IS NULL))`

/**
 * The row's filed attachments and documents, read and locked inside a filing transaction: a second worker waits, then
 * sees them.
 */
const LOCK_SQL = `SELECT "filedAttachments", "documentIds" FROM "InboundReceipt" WHERE "id" = $1 FOR UPDATE`
type Held = { filedAttachments: string[]; documentIds: string[] }

/**
 * The month's lock, the one Month End Close's payroll Save and the books' Save take: a file emailed into the month and an
 * owner's Save never cross.
 */
const lockMonth = (tx: Prisma.TransactionClient, workspaceId: string, period: string) =>
  tx.$queryRaw`SELECT 1 AS "locked" FROM pg_advisory_xact_lock(hashtext(${`payroll-set:${workspaceId}:${period}`}))`

/** The row, locked; AlreadyFiled when this attachment is on it already (another worker's lease overlapped). */
async function claimAttachment(tx: Prisma.TransactionClient, rowId: string, attachmentId: string) {
  const [held] = await tx.$queryRawUnsafe<Held[]>(LOCK_SQL, rowId)
  if (!held || held.filedAttachments.includes(attachmentId)) throw new AlreadyFiled()
  return held
}

/** The books' exports: a QuickBooks transactions file read as the books is a sheet (ExpensesService.booksOf). */
const SHEET_TYPES = Object.keys(ALLOWED_UPLOAD_TYPES).filter((t) =>
  ['xlsx', 'csv'].includes(ALLOWED_UPLOAD_TYPES[t]!)
)

/**
 * Claims the row's confirmation (issue #82): sets confirmationSentAt where it is still empty and the row names its
 * workspace and verified sender, and returns that sender, so a retry or a second worker never sends it twice. The one
 * statement the confirmation runs as trusted work. Parameterized; UTC, as Prisma writes it.
 */
export const CONFIRM_CLAIM_SQL = `UPDATE "InboundReceipt"
   SET "confirmationSentAt" = (now() AT TIME ZONE 'UTC'), "updatedAt" = (now() AT TIME ZONE 'UTC')
 WHERE "id" = $1 AND "confirmationSentAt" IS NULL
   AND "senderUserId" IS NOT NULL AND "workspaceId" IS NOT NULL
RETURNING "senderUserId"`

/** An emailed award's failed saves so far, by attachment id (and BUDGET_KEY), as the row keeps them (#156). */
function failuresOf(row: InboundReceipt): Record<string, number> {
  const f = row.attachmentFailures
  if (!f || typeof f !== 'object' || Array.isArray(f)) return {}
  return Object.fromEntries(
    Object.entries(f).filter((x): x is [string, number] => typeof x[1] === 'number')
  )
}

/**
 * The first reading of an emailed award, kept on its row with the engagement it made (#156): each attachment's kind by
 * the provider's id, and the budget's lines. A retry files from it and never reads again.
 */
interface AwardRead {
  kinds: Record<string, DocumentKind | null>
  budget: AwardBudgetLine[]
}

function awardReadOf(row: InboundReceipt): AwardRead | null {
  const r = row.awardRead
  if (!r || typeof r !== 'object' || Array.isArray(r)) return null
  const o = r as Record<string, unknown>
  const kinds = o.kinds && typeof o.kinds === 'object' && !Array.isArray(o.kinds) ? o.kinds : {}
  return {
    kinds: kinds as AwardRead['kinds'],
    budget: Array.isArray(o.budget) ? (o.budget as AwardBudgetLine[]) : [],
  }
}

/** Refused for good: written on the row, never tried again by itself. */
class Rejected extends Error {}
/** Award documents naming the number of an engagement the workspace has (#156): the reply names that one. */
class Duplicate extends Rejected {
  /** `read`: the number as the emailed documents write it, which the reply quotes beside the one on file. */
  constructor(
    readonly engagementId: string,
    readonly read: string
  ) {
    super(REJECT.duplicate)
  }
}
/** Award documents with two files of one name (#156): the reply names them, to be renamed and sent again. */
class SameNames extends Rejected {
  constructor(readonly names: string[]) {
    super(REJECT.sameNames)
  }
}
/** The email named an engagement while this worker read its documents: the worker that made it finishes it. */
class AlreadyMade extends ConflictException {
  constructor() {
    super('Made already')
  }
}
/**
 * Filed already, by another worker that held the row a moment ago: this one files nothing. A 409, so a stored object
 * this undoes is not counted as an upload failure (StagedFile counts only a 5xx or a non-HTTP error).
 */
class AlreadyFiled extends ConflictException {
  constructor() {
    super('Filed already')
  }
}
/** The month's folder got the same contents while this file was stored: the email points at that one instead. */
class OnFileAlready extends ConflictException {
  constructor(readonly documentId: string) {
    super('On file already')
  }
}
/** Verified, but where it goes is not clear: kept for a person to file. */
class Unmatched extends Error {
  constructor(
    message: string,
    readonly engagementId: string | null = null
  ) {
    super(message)
  }
}

const STATUS_FIELDS: Fields = { status: { label: 'Status', show: 'text' } }

/** The bare address of `Name <a@b.org>` or `a@b.org`, lowercased; null when there is none. */
export function addressOf(value: unknown): string | null {
  // A header longer than any real one is not read at all, so no pattern runs on attacker-sized input.
  if (typeof value !== 'string' || value.length > 1000) return null
  const inAngles = /<([^<>\s@]+@[^<>\s]+)>/.exec(value)
  const bare = (inAngles?.[1] ?? value).trim().toLowerCase()
  return /^[^\s@<>]+@[^\s@<>]+$/.test(bare) && bare.length <= 254 ? bare : null
}

/** Whether the subject names `code` as a whole word (letters, digits and hyphens make a word), in any case. */
export function namesCode(subject: string | null, code: string): boolean {
  if (!subject) return false
  const escaped = code.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')
  return new RegExp(`(^|[^A-Za-z0-9-])${escaped}($|[^A-Za-z0-9-])`, 'i').test(subject)
}

/** The type the bytes say a receipt is: PDF, PNG or JPG; null for anything else. */
const sniff = (buffer: Buffer) => RECEIPT_TYPES.find((t) => looksLike(buffer, t)) ?? null
const EXT: Record<string, string> = ALLOWED_UPLOAD_TYPES
/** What emailed award documents may be (#156): what New engagement reads. */
const AWARD_EXTENSIONS = ['pdf', 'png', 'jpg', 'jpeg', 'docx'] as const

/**
 * The type a payroll folder's file is (issue #82), among the types that folder takes (ZIP_FOLDER_LIST's extensions):
 * a PDF, PNG or JPG by its bytes; a spreadsheet or Word file by its bytes (a zip) and its name (which of the two);
 * a CSV only when its name says so and its bytes are UTF-8 text, so a calendar invite or a signature's text file is
 * never taken. Null for anything else.
 */
export function sniffFor(
  buffer: Buffer,
  name: string,
  extensions: readonly string[]
): string | null {
  const takes = (ext: string) =>
    extensions.includes(ext) || (ext === 'jpg' && extensions.includes('jpeg'))
  for (const t of RECEIPT_TYPES) if (takes(EXT[t]!) && looksLike(buffer, t)) return t
  const ext = /\.(\w{1,5})$/.exec(name)?.[1]?.toLowerCase()
  const office = Object.keys(EXT).find((t) => EXT[t] === ext && (ext === 'xlsx' || ext === 'docx'))
  if (office && takes(ext!) && looksLike(buffer, office)) return office
  if (ext === 'csv' && takes('csv') && looksLike(buffer, 'text/csv')) return 'text/csv'
  return null
}

/** The types a folder takes, in the inbox's words: "PDF, PNG, JPG, XLSX, DOCX or CSV". */
const typesWords = (extensions: readonly string[]) => {
  const names = [...new Set(extensions.map((e) => (e === 'jpeg' ? 'jpg' : e).toUpperCase()))]
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}` : names[0]!
}

const isEmailedKind = (k: unknown): k is EmailedKind =>
  typeof k === 'string' && (EMAILED_KINDS as readonly string[]).includes(k)

/**
 * The webhook's event, checked: Resend's `email.received` carries the email's id, sender, recipients and subject, and
 * no body or file (resend.com/docs/webhooks/emails/received). The receipts address is the recipient on our domain;
 * an email to none of our addresses has none (null), and is not kept.
 */
export function parseReceived(payload: unknown, domain: string) {
  const p = (payload ?? {}) as { type?: unknown; data?: Record<string, unknown> }
  if (p.type !== 'email.received' || !p.data || typeof p.data !== 'object')
    throw new BadRequestException('Not an email.received event')
  const d = p.data
  const emailId = typeof d.email_id === 'string' ? d.email_id.trim() : ''
  if (!emailId || emailId.length > 200) throw new BadRequestException('No email id')
  const to = (Array.isArray(d.to) ? d.to : [d.to]).map(addressOf).filter((a): a is string => !!a)
  const ours = to.find((a) => a.endsWith(`@${domain}`)) ?? null
  const at = typeof d.created_at === 'string' ? new Date(d.created_at) : new Date()
  return {
    emailId,
    fromAddress: addressOf(d.from),
    toAddress: ours,
    subject: typeof d.subject === 'string' ? d.subject.slice(0, 300) : null,
    receivedAt: Number.isNaN(at.getTime()) ? new Date() : at,
  }
}

/** Where a person files an email by hand: what it is, the month, and a receipt's engagement. */
type Target = { kind: EmailedKind; engagementId: string | null; period: string }
type Words = (
  made: { kind: string; sensitivity: string; period: string | null },
  engagement: string
) => string

/**
 * Emailed receipts: the queue the webhook fills, the worker that files each one in the name of the member who sent
 * it, and the receipts inbox where owners and bookkeepers see what became of each and file the ones left unmatched.
 *
 * Trusted work (runAsSystem) is kept to the queue itself, before anyone is known: writing the row, claiming it,
 * finding the workspace from the address, finding the member from the verified sender, and writing what became of
 * it. Everything filed is filed as the member, with no system mark: their roles and row-level security apply as if
 * they had uploaded it. The one email sent is the confirmation to a verified sender (confirmation.ts): where it went, never a file or its name.
 */
@Injectable()
export class InboundService {
  private readonly logger = new Logger(InboundService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly log: AccessLogService,
    private readonly callers: CallerService,
    private readonly clerk: ClerkService,
    private readonly receipts: ReceiptsService,
    private readonly engagements: EngagementsService,
    private readonly resend: ResendInbound,
    private readonly senders: SenderCheck,
    private readonly stats: MatchStatsService,
    private readonly documents: DocumentsService,
    private readonly confirmations: InboundConfirmation,
    private readonly budget: BudgetService
  ) {}

  // ── The queue ─────────────────────────────────────────────────────────────

  /**
   * The webhook's one job: the email in the queue, once per provider id. A repeated call adds nothing. Any other event
   * type is ignored (false), so the provider counts it delivered and never retries it.
   */
  async enqueue(payload: unknown): Promise<boolean> {
    const cfg = inboundConfig()
    if (!cfg) throw new NotFoundException()
    if ((payload as { type?: unknown } | null)?.type !== 'email.received') return false
    const row = parseReceived(payload, cfg.domain)
    // Mail to another receipts domain (the other environment's, when one email account serves both) is not ours: it is
    // ignored, never kept, so no sender or subject of it is stored here.
    if (!row.toAddress) return false
    // Trusted work: nobody is known yet, and a row with no workspace is app.system's alone (migration 20261015001000).
    await runAsSystem(async () => {
      const retired = await this.retiredAddress(row.toAddress, cfg.domain)
      if (!retired) {
        await this.prisma.inboundReceipt.createMany({ data: [row], skipDuplicates: true })
        return
      }
      // Sent to an address a workspace used before: refused now. Kept with no sender and no subject (nothing of the
      // email but its id, the address and when), once per provider id, so Admin tools → Email administration →
      // Receipts addresses counts it (never a stored count), until the address is released (purgeOld keeps it).
      await this.prisma.inboundReceipt.createMany({
        data: [
          {
            emailId: row.emailId,
            toAddress: row.toAddress,
            receivedAt: row.receivedAt,
            status: 'rejected',
            rejectReason: REJECT.retired,
          },
        ],
        skipDuplicates: true,
      })
    })
    return true
  }

  /**
   * The history row of an address on our domain that a workspace used before and no longer does, not released (at
   * most one: an address is held by one row not released); null otherwise.
   */
  private async retiredAddress(to: string | null, domain: string) {
    const local = to?.endsWith(`@${domain}`) ? to.slice(0, -(domain.length + 1)) : null
    if (!local) return null
    return this.prisma.receiptsAddress.findFirst({
      where: { address: local, removedAt: { not: null }, releasedAt: null },
      select: { id: true },
    })
  }

  /** Claims the rows due now and processes each; the number claimed (0: nothing was due). */
  async runDue(limit = 5): Promise<number> {
    const cfg = inboundConfig()
    if (!cfg) return 0
    // Trusted work: the claim reads and leases rows of every workspace, and rows of none.
    const { expired, rows } = await runAsSystem(async () => ({
      expired: await this.prisma.$queryRawUnsafe<Expired[]>(
        EXPIRE_SQL,
        MAX_ATTEMPTS,
        STOPPED,
        NO_ADDRESS
      ),
      rows: await this.prisma.$queryRawUnsafe<InboundReceipt[]>(
        CLAIM_SQL,
        limit,
        MAX_ATTEMPTS,
        cfg.domain
      ),
    }))
    for (const r of expired) if (r.status === 'failed') await this.awardGivenUp(r)
    for (const row of rows) await this.process(row)
    return rows.length
  }

  /**
   * Removes, after the days set on Email administration, the rows nobody needs: those that never named a workspace (an unknown address, a
   * sender not verified, someone not a member) and those refused or failed for good. Except an email refused at a
   * previously used address (kept by enqueue with no sender): kept while that address is held and not released, so
   * Admin tools counts it; releasing the address removes it (trigger ReceiptsAddress_4_release).
   */
  async purgeOld(now = new Date()): Promise<void> {
    const days = await systemValue(this.prisma, 'unfiled-email-days')
    const before = new Date(now.getTime() - days * 86_400_000)
    // Trusted work: only it sees a row with no workspace, and only it removes a row (migration 20261015001200).
    await runAsSystem(() => this.prisma.$executeRawUnsafe(PURGE_SQL, before, REJECT.retired))
  }

  /** One claimed row, start to end. A failure that may pass is tried again later; after five it is final. */
  async process(row: InboundReceipt): Promise<void> {
    try {
      await this.handle(row)
      return this.confirm(row.id, 'filed')
    } catch (e) {
      // Another worker made this email's engagement while this one read it: that one finishes the row.
      if (e instanceof AlreadyMade) return
      if (e instanceof Rejected) {
        await this.settle(row.id, { status: 'rejected', rejectReason: e.message, error: null })
        // Told only once the sender was verified: "nothing could be filed", or why no engagement was made (never an
        // unknown or forged sender: confirm answers only a row that names its verified sender).
        const reply = REJECT_REPLY[e.message]
        if (reply)
          await this.confirm(row.id, reply, {
            duplicateOf: e instanceof Duplicate ? e.engagementId : null,
            readNumber: e instanceof Duplicate ? e.read : null,
            sameNames: e instanceof SameNames ? e.names : [],
          })
        return
      }
      if (e instanceof Unmatched) {
        await this.settle(row.id, {
          status: 'unmatched',
          rejectReason: e.message,
          error: null,
          ...(e.engagementId && { engagementId: e.engagementId }),
        })
        return this.confirm(row.id, 'unmatched')
      }
      // Never the sender, the subject or a file name: the row's id and what kind of failure it was.
      this.logger.warn(
        `Emailed receipt ${row.id}: attempt ${row.attempts} failed (${(e as Error).name})`
      )
      const error = failureWords(e)
      if (row.attempts >= MAX_ATTEMPTS) {
        await this.settle(row.id, { status: 'failed', error })
        return this.awardGivenUp(row)
      }
      const wait = BACKOFF_MINUTES[Math.max(0, row.attempts - 1)]!
      return this.settle(row.id, {
        status: 'received',
        error,
        nextAttemptAt: new Date(Date.now() + wait * 60_000),
      })
    }
  }

  /**
   * An award email given up for good after its engagement was made (#156): the engagement is flagged, with its line in
   * the access log, so its page never says nothing was flagged while documents or the budget are missing, and the
   * sender is answered as for an engagement made, with that flag. As the sending member. Never fails the worker.
   */
  private async awardGivenUp(r: Expired): Promise<void> {
    if (r.intendedKind !== 'award' || !r.senderUserId || !r.workspaceId) return
    const { senderUserId, workspaceId } = r
    try {
      const flagged = await withTenantContext(async () => {
        identifyCaller({ userId: senderUserId })
        const caller = await this.callers.load(senderUserId)
        // Read again: an engagement made on this same last try is not on the row as it was claimed.
        const now = await this.prisma.inboundReceipt.findFirst({
          where: { id: r.id, ...tenantWhere(caller) },
          select: { engagementId: true },
        })
        const e = now?.engagementId
          ? await this.prisma.engagement.findFirst({
              where: { id: now.engagementId, ...tenantWhere(caller) },
              select: { id: true, name: true },
            })
          : null
        if (!e) return false
        await this.log.change(
          caller,
          (tx) => this.engagements.addSetupFlags(tx, e.id, [AWARD_STOPPED]),
          () => ({
            workspaceId,
            resource: 'engagement',
            subjectId: e.id,
            action: 'update',
            description: `Flagged ${e.name} for review: filing its emailed documents stopped before the end`,
          })
        )
        return true
      })
      if (flagged) await this.confirm(r.id, 'filed')
    } catch (err) {
      this.logger.warn(
        `Emailed award ${r.id}: flagging its engagement failed (${(err as Error).name})`
      )
    }
  }

  /**
   * The confirmation to the row's verified sender, once per filing (issue #82): the row is claimed first (its
   * confirmationSentAt set where it is still empty), so a retry or a second worker never sends it twice; a crash between
   * the claim and the send loses one email, never doubles it. Only a row whose sender was verified as a member is ever
   * answered. Only the claim is trusted work; what the email says is read as that member, as handle() files it. A send
   * that fails is logged by the row's id and never fails the filing.
   */
  private async confirm(
    id: string,
    outcome: Outcome,
    refusal: { duplicateOf: string | null; readNumber: string | null; sameNames: string[] } = {
      duplicateOf: null,
      readNumber: null,
      sameNames: [],
    }
  ): Promise<void> {
    if (!this.confirmations.enabled()) return
    try {
      // Trusted work: the queue's own bookkeeping, as settle is.
      const [claimed] = await runAsSystem(() =>
        this.prisma.$queryRawUnsafe<{ senderUserId: string }[]>(CONFIRM_CLAIM_SQL, id)
      )
      if (!claimed) return
      const senderId = claimed.senderUserId
      const facts = await withTenantContext(async () => {
        identifyCaller({ userId: senderId })
        const caller = await this.callers.load(senderId)
        const r = await this.prisma.inboundReceipt.findFirst({
          where: { id, ...tenantWhere(caller) },
        })
        if (!r?.workspaceId || r.senderUserId !== senderId || !r.fromAddress) return null
        // An award email that made its engagement is answered as one (#156).
        if (outcome === 'filed' && r.intendedKind === 'award') outcome = 'award-created'
        // A refusal at most once in ten minutes per sender: a mail rule that sends our answer straight back stops after
        // one round, whatever its headers say.
        if (
          outcome !== 'filed' &&
          outcome !== 'unmatched' &&
          outcome !== 'award-created' &&
          (await this.prisma.inboundReceipt.findFirst({
            where: {
              id: { not: id },
              senderUserId: senderId,
              // Only refusals count: a filed email's answer a moment before never silences this one.
              status: 'rejected',
              confirmationSentAt: { gte: new Date(Date.now() - 10 * 60_000) },
              ...tenantWhere(caller),
            },
            select: { id: true },
          }))
        )
          return null
        const [engagement, docs] = await Promise.all([
          r.engagementId
            ? this.prisma.engagement.findFirst({
                where: { id: r.engagementId, ...tenantWhere(caller) },
                select: { name: true },
              })
            : null,
          this.prisma.document.findMany({
            where: { id: { in: r.documentIds }, ...tenantWhere(caller) },
            select: { period: true, uploadedById: true, uploadedAt: true },
          }),
        ])
        // Kept by this email: uploaded by its sender once it was queued. Anything else it points at was on file already.
        const kept = docs.filter((d) => d.uploadedById === senderId && d.uploadedAt >= r.createdAt)
        const periods = [...new Set(docs.map((m) => m.period).filter((p): p is string => !!p))]
        // A receipt filed in one month links to that month's page.
        const report =
          r.engagementId && periods.length === 1
            ? await this.prisma.monthlyReport.findFirst({
                where: {
                  engagementId: r.engagementId,
                  period: periods[0]!,
                  ...tenantWhere(caller),
                },
                select: { id: true },
              })
            : null
        const award = outcome.startsWith('award-')
          ? await this.awardFacts(caller, r, refusal)
          : undefined
        // Its engagement was deleted while its documents were filed: the person who deleted it knows; nothing is said.
        if (outcome === 'award-created' && !award?.made) return null
        return {
          r,
          outcome,
          award,
          owner: workspaceRole(caller, r.workspaceId, ['owner']),
          engagement: engagement?.name ?? null,
          filed: kept.length,
          alreadyOnFile: docs.length - kept.length,
          periods: periods.sort(),
          reportId: report?.id ?? null,
        }
      })
      if (!facts) return
      const { r } = facts
      await this.confirmations.send({
        id: r.id,
        to: r.fromAddress!,
        inReplyTo: r.messageId,
        subject: r.subject,
        outcome: facts.outcome,
        receivedAt: r.receivedAt,
        workspaceId: r.workspaceId!,
        owner: facts.owner,
        kind: isEmailedKind(r.intendedKind) ? r.intendedKind : 'receipt',
        period: r.period,
        // A receipt filed to no engagement went to the workspace's Receipts in Month End Close: no name, no month page.
        engagementName: r.engagementId ? (facts.engagement ?? 'your engagement') : null,
        filed: facts.filed,
        alreadyOnFile: facts.alreadyOnFile,
        periods: facts.periods,
        reportId: facts.reportId,
        skipped: r.error?.startsWith('Skipped: ') ? r.error.split('; ').length : 0,
        reason: outcome === 'filed' ? null : r.rejectReason,
        ...(facts.award && { award: facts.award }),
      })
    } catch (e) {
      this.logger.warn(
        `Emailed receipt ${id}: the confirmation was not sent (${(e as Error).name})`
      )
    }
  }

  /** What an award reply says (#156), read as the sender: the engagement made, the duplicate, or the codes a receipt takes. */
  private async awardFacts(
    caller: Caller,
    r: InboundReceipt,
    {
      duplicateOf,
      readNumber,
      sameNames,
    }: { duplicateOf: string | null; readNumber: string | null; sameNames: string[] }
  ): Promise<AwardFacts> {
    const workspaceId = r.workspaceId!
    const made = r.engagementId
      ? await this.prisma.engagement.findFirst({
          where: { id: r.engagementId, ...tenantWhere(caller) },
          select: {
            id: true,
            name: true,
            setupReview: true,
            _count: { select: { budgetLines: true } },
          },
        })
      : null
    const duplicate = duplicateOf
      ? await this.prisma.engagement.findFirst({
          where: { id: duplicateOf, ...tenantWhere(caller) },
          select: { id: true, name: true, funder: true, number: true },
        })
      : null
    const coded = await this.prisma.engagement.findMany({
      where: { AND: [{ workspaceId, code: { not: null } }, tenantWhere(caller)] },
      select: { code: true, name: true, funder: true },
      orderBy: { code: 'asc' },
    })
    const flags = Array.isArray(made?.setupReview)
      ? (made.setupReview as { text?: unknown }[])
          .map((f) => (typeof f?.text === 'string' ? f.text : ''))
          .filter(Boolean)
      : []
    return {
      made: made
        ? {
            id: made.id,
            name: made.name,
            flags,
            documents: r.documentIds.length,
            budget: made._count.budgetLines > 0,
          }
        : null,
      duplicate:
        duplicate?.number != null
          ? {
              id: duplicate.id,
              name: duplicate.name,
              funder: duplicate.funder,
              number: duplicate.number,
              read: readNumber ?? duplicate.number,
            }
          : null,
      codes: coded.map((e) => ({ code: e.code!, name: e.name, funder: e.funder })),
      address: r.toAddress,
      sameNames,
    }
  }

  /** What became of a row, written by the worker: the queue's own bookkeeping, as trusted work. */
  private async settle(id: string, data: Prisma.InboundReceiptUncheckedUpdateInput) {
    await runAsSystem(() => this.prisma.inboundReceipt.update({ where: { id }, data }))
  }

  private async handle(row: InboundReceipt): Promise<void> {
    const cfg = inboundConfig()
    if (!cfg) throw new ProviderError('The email provider is not set up')
    // One of our own confirmations come back (an auto-reply or a forward of it): refused before anything is looked up,
    // so it stays nobody's, is never answered, and the two never loop.
    if (isOwnConfirmation(row.subject)) throw new Rejected(REJECT.automatic)

    // a. Whose address it is. Only looked up here: the row names its workspace once the sender is verified (d), so
    // junk stays nobody's and is purged.
    let workspaceId = row.workspaceId
    if (!workspaceId) {
      const local = row.toAddress?.endsWith(`@${cfg.domain}`)
        ? row.toAddress.slice(0, -(cfg.domain.length + 1))
        : null
      // Trusted work: the address names a workspace nobody here belongs to yet.
      const ws = local
        ? await runAsSystem(() =>
            this.prisma.workspace.findFirst({
              where: { receiptsAddress: local },
              select: { id: true },
            })
          )
        : null
      if (!ws) {
        // Queued while the address was still a workspace's, processed after it changed (or run again): refused as
        // no longer in use. Counted only when it arrives (enqueue), so a retry or a rerun never counts it twice.
        const retired = await runAsSystem(() => this.retiredAddress(row.toAddress, cfg.domain))
        throw new Rejected(retired ? REJECT.retired : REJECT.noAddress)
      }
      // Arrived before this workspace took the address: it was sent to whoever held it then (released since, and
      // chosen again by this one), never to this workspace. Refused as no longer in use.
      const held = await runAsSystem(() =>
        this.prisma.receiptsAddress.findFirst({
          where: { workspaceId: ws.id, address: local!, removedAt: null },
          select: { firstUsedAt: true },
        })
      )
      if (held && held.firstUsedAt > row.receivedAt) throw new Rejected(REJECT.retired)
      workspaceId = ws.id
    }

    // b. That the From line names someone who files receipts here (an owner or bookkeeper, by a verified email),
    // before anything is fetched from the provider. A member of another role sending award documents (#156) is
    // verified too, so the reply can say they may not start an engagement; anything else of theirs stays unanswered.
    if (!row.fromAddress) throw new Rejected(REJECT.unverified)
    const award = row.intendedKind === 'award' || (!row.intendedKind && namesAward(row.subject))
    const member = await this.memberFor(workspaceId, row.fromAddress, award)
    const senderId = member?.id ?? null
    if (!senderId || (row.senderUserId && row.senderUserId !== senderId))
      throw new Rejected(REJECT.notMember)

    // c. That the sender is who the From line says: the provider's DMARC result, and our own over the raw message. It
    // has one To and one Subject (a second is how a signed message is replayed under new ones), and the receipts
    // address is in a To or Cc header the sender's own aligned signature covers.
    const email = await this.resend.email(row.emailId)
    if (email.authentication?.dmarc !== 'pass' || !email.raw?.download_url)
      throw new Rejected(REJECT.unverified)
    const raw = await this.resend.download(email.raw.download_url, MAX_RAW_BYTES)
    if (!raw) throw new Rejected(REJECT.unverified)
    const verdict = await this.senders.verify(raw, cfg.domain)
    if (
      !verdict.dmarcPass ||
      verdict.headerFrom.length !== 1 ||
      verdict.headerFrom[0] !== row.fromAddress ||
      verdict.toHeaders > 1 ||
      verdict.subjectHeaders > 1 ||
      !row.toAddress ||
      !verdict.signedRecipients.includes(row.toAddress)
    )
      throw new Rejected(REJECT.unverified)
    // An automatic reply (an out-of-office, a mail system's notice): any Auto-Submitted but "no" (RFC 3834), read from
    // the raw message itself. Refused quietly: never filed, never answered.
    if (verdict.autoSubmitted.some((v) => v.split(';')[0]!.trim() !== 'no'))
      throw new Rejected(REJECT.automatic)
    // An answer to one of our confirmations (a reply or a forward that names it): quietly refused, never answered.
    if (verdict.references.some(isOwnConfirmationId)) throw new Rejected(REJECT.automatic)
    // Its Message-ID, so the confirmation threads under it.
    if (verdict.messageId && verdict.messageId !== row.messageId)
      await this.settle(row.id, { messageId: verdict.messageId })

    // d. Whose it is, said once: the workspace together with its verified sender.
    if (!row.workspaceId) await this.settle(row.id, { workspaceId, senderUserId: senderId })
    else if (!row.senderUserId) await this.settle(row.id, { senderUserId: senderId })

    // d. From here on, as that member: a context of their own, set the way a signed-in request's guard sets it.
    await withTenantContext(async () => {
      identifyCaller({ userId: senderId })
      const caller = await this.callers.load(senderId)
      if (!workspaceRole(caller, workspaceId, WRITE_ROLES)) {
        // Only award documents bring a member who files nothing this far: told so if the subject still reads as award
        // documents once the workspace's codes are taken out, else refused unanswered as before.
        const codes = await this.prisma.engagement.findMany({
          where: { AND: [{ workspaceId, code: { not: null } }, tenantWhere(caller)] },
          select: { code: true },
        })
        if (
          namesAward(
            row.subject,
            codes.map((c) => c.code!)
          )
        ) {
          await this.prisma.inboundReceipt.update({
            where: { id: row.id },
            data: { intendedKind: 'award', period: null },
          })
          throw new Rejected(REJECT.awardNotAllowed)
        }
        throw new Rejected(REJECT.notMember)
      }
      await this.file(
        caller,
        { ...row, workspaceId },
        null,
        (made, name) => `Emailed in ${describe(made)} of ${name}`
      )
    })
  }

  /**
   * The member of `workspaceId` who may file receipts (owner or bookkeeper) and whose verified email `from` is: the
   * address on their User row (taken from Clerk's verified address at sign-in, never an invitation's placeholder), and
   * still one of their verified addresses at Clerk now. Null when there is not exactly one.
   */
  private async memberFor(
    workspaceId: string,
    from: string,
    anyRole = false
  ): Promise<{ id: string } | null> {
    // Trusted work: the sender is not anyone's caller yet; this reads people and memberships to find out who.
    const users = await runAsSystem(() =>
      this.prisma.user.findMany({
        where: {
          email: { equals: from, mode: 'insensitive' },
          NOT: { id: { startsWith: 'pending-' } },
          memberships: {
            some: { workspaceId, ...(!anyRole && { role: { in: [...WRITE_ROLES] } }) },
          },
        },
        select: { id: true },
      })
    )
    if (users.length !== 1) return null
    const verified = await this.clerk.verifiedEmails(users[0]!.id)
    return verified.includes(from) ? { id: users[0]!.id } : null
  }

  /**
   * Files an emailed receipt's attachments as `caller`: into the engagement its subject names by code (or `target`'s;
   * with no code, the workspace's Receipts for the month when it works from its books, else its only active engagement), each into the draft month of the date read from it (or the date
   * the email arrived), started if it is not yet, matched automatically where it can be. Each file is one transaction
   * with its line and its place on the queue row, which it reads locked first, so neither a retry nor a second worker
   * whose lease overlapped ever files one twice. The lease is renewed before each file.
   */
  private async file(caller: Caller, row: InboundReceipt, target: Target | null, words: Words) {
    const startedAt = new Date()
    const workspaceId = row.workspaceId!
    allow(
      workspaceRole(caller, workspaceId, WRITE_ROLES),
      'Only an owner or bookkeeper files receipts'
    )
    const engagements = await this.prisma.engagement.findMany({
      where: { AND: [{ workspaceId }, tenantWhere(caller)] },
      select: {
        id: true,
        name: true,
        code: true,
        status: true,
        periodStart: true,
        periodEnd: true,
        graceBefore: true,
        graceAfter: true,
      },
    })
    // Award documents (#156): a new engagement, made from them. A person filing by hand files receipts or payroll files.
    if (
      !target &&
      (row.intendedKind === 'award' ||
        (!row.intendedKind &&
          namesAward(
            row.subject,
            engagements.map((x) => x.code).filter((c): c is string => !!c)
          )))
    )
      return this.fileAward(caller, row)
    // What it is and its month (issue #82): the person's choice, else what the subject said, worked out once.
    const intent = target
      ? { kind: target.kind, period: target.period }
      : await this.intentOf(row, engagements)
    if (intent.kind !== 'receipt')
      return this.filePayroll(
        caller,
        row,
        intent.kind,
        intent.period ?? monthIn(row.receivedAt),
        !!target
      )

    // A receipt naming no engagement code goes to the workspace's Receipts for the month when the workspace works from
    // its books (owner's decision, 2026-11-17); a person filing by hand chose that by choosing no engagement.
    const named = target ? null : namedEngagement(engagements, row.subject)
    const toWorkspace = target
      ? !target.engagementId
      : !named && (await this.hasBooks(caller, workspaceId))
    if (toWorkspace) return this.fileWorkspaceReceipts(caller, row, intent.period, !!target)
    const e = target
      ? engagements.find((x) => x.id === target.engagementId)
      : (named ?? onlyActive(engagements))
    if (!e) throw new NotFoundException('No such engagement in this workspace')

    const metas = await this.resend.attachments(row.emailId)
    const { accepted, skipped } = await this.pick(metas, row.filedAttachments, 'receipt')
    if (!accepted.length && !row.documentIds.length) throw new Rejected(REJECT.noFiles)

    // Matching statistics: one row per attempt that files (done) or fails, as this member, written once it ends.
    const counts = { filed: 0, matched: 0, unread: 0, readMs: null as number | null }
    const stat = (outcome: 'done' | 'failed') =>
      this.stats.record({
        workspaceId,
        feature: 'emailed-receipts',
        startedById: caller.userId,
        startedByEmail: staffName(caller),
        startedAt,
        outcome,
        fileCount: accepted.length,
        totalBytes: accepted.reduce((n, a) => n + a.file.size, 0),
        readMs: counts.readMs,
        items: counts.filed,
        matched: counts.matched,
        missing: counts.filed - counts.matched,
        failed: counts.unread,
      })
    try {
      await this.fileAccepted(caller, row, intent.period, words, e, accepted, skipped, counts)
    } catch (err) {
      // Refused or left for a person: what became of the email, not a failed run.
      if (!(err instanceof Rejected) && !(err instanceof Unmatched)) await stat('failed')
      throw err
    }
    await stat('done')
  }

  /**
   * What an email is filed as and the month, from its subject (issue #82): kept on the row the first time, so running it
   * again files it the same way. A subject that names two kinds or two months, or payroll files but no folder, is left for
   * a person. A receipt's month is kept only when the subject names the word and a month ("receipts October"; each
   * receipt's own date decides otherwise, else the month it arrived); a payroll file's is the month named, else the
   * month it arrived.
   */
  private async intentOf(
    row: InboundReceipt,
    engagements: { code: string | null }[]
  ): Promise<{ kind: EmailedKind; period: string | null }> {
    if (isEmailedKind(row.intendedKind)) return { kind: row.intendedKind, period: row.period }
    const read = readSubject(
      row.subject,
      engagements.map((x) => x.code).filter((c): c is string => !!c),
      row.receivedAt
    )
    if (read.problem) throw new Unmatched(read.problem)
    const period = read.kind === 'receipt' ? read.period : (read.period ?? monthIn(row.receivedAt))
    await this.prisma.inboundReceipt.update({
      where: { id: row.id },
      data: { intendedKind: read.kind, period },
    })
    return { kind: read.kind, period }
  }

  /**
   * An email of payroll files (issue #82): each attachment its folder takes goes into the month's workspace payroll
   * files (Month End Close's File Management), as the sender, whether an owner or a bookkeeper (owner's decision,
   * 2026-11-16), marked as added since the month was last matched: it counts once an owner matches the month again. No
   * engagement, no month started, nothing read or matched now. A file the month's folder has already (the same
   * contents) is not kept twice: the email points at the one on file, checked again under the month's lock. Each file
   * is one transaction with its line and its place on the queue row, under the same lock as the month's Save, so an
   * owner's Save and an emailed file never cross.
   */
  private async filePayroll(
    caller: Caller,
    row: InboundReceipt,
    kind: Exclude<EmailedKind, 'receipt'>,
    period: string,
    byHand: boolean
  ) {
    const workspaceId = row.workspaceId!
    const folder = emailedFolder(kind).name
    const metas = await this.resend.attachments(row.emailId)
    const { accepted, skipped } = await this.pick(metas, row.filedAttachments, kind)
    if (!accepted.length && !row.documentIds.length) throw new Rejected(REJECT.noPayrollFiles)
    // Left for a person against an engagement, now filed as payroll files: it names none. Cleared before anything is
    // listed, since clearing it clears the row's documents (trigger inbound_receipt_engagement); kept when receipts were
    // filed into it already.
    if (row.engagementId && !row.documentIds.length)
      await this.prisma.inboundReceipt.update({
        where: { id: row.id },
        data: { engagementId: null },
      })
    const claim = (tx: Prisma.TransactionClient, attachmentId: string) =>
      claimAttachment(tx, row.id, attachmentId)
    const pointAt = (attachmentId: string, documentId: string) =>
      this.pointAt(row.id, attachmentId, documentId)
    for (const att of accepted) {
      await this.renewLease(row.id)
      const sha = createHash('sha256').update(att.file.buffer).digest('hex')
      const sameIn = (tx: Prisma.TransactionClient | PrismaService) =>
        tx.document.findFirst({
          where: { workspaceId, engagementId: null, period, kind, sha256: sha },
          select: { id: true },
        })
      try {
        // Filed already by a worker whose lease overlapped: a short locked read, before anything is stored.
        await this.prisma.$transaction((tx) => claim(tx, att.id))
        const same = await sameIn(this.prisma)
        if (same) {
          await pointAt(att.id, same.id)
          continue
        }
        const s = await this.documents.stage(caller, att.file, { workspaceId, period, kind })
        s.data.addedSinceMatch = true
        await s.commit(() =>
          this.log.change(
            caller,
            async (tx) => {
              await lockMonth(tx, workspaceId, period)
              await claim(tx, att.id)
              // Kept a moment ago by someone else (an upload, another email): the stored object goes again.
              const sameNow = await sameIn(tx)
              if (sameNow) throw new OnFileAlready(sameNow.id)
              const made = await s.create(tx)
              await tx.inboundReceipt.update({
                where: { id: row.id },
                data: { documentIds: { push: made.id }, filedAttachments: { push: att.id } },
              })
              return made
            },
            (made) => ({
              workspaceId,
              resource: 'document',
              subjectId: made.id,
              action: 'create',
              description: `${byHand ? 'Filed' : 'Emailed in'} ${describe(made)} to ${folder} in File Management${byHand ? ' from the emailed documents inbox' : ''}`,
            })
          )
        )
      } catch (err) {
        if (err instanceof OnFileAlready) {
          await pointAt(att.id, err.documentId).catch((e: unknown) => {
            if (!(e instanceof AlreadyFiled)) throw e
          })
          continue
        }
        if (!(err instanceof AlreadyFiled)) throw err
      }
    }
    await this.prisma.inboundReceipt.update({
      where: { id: row.id },
      data: {
        status: 'filed',
        intendedKind: kind,
        period,
        rejectReason: null,
        error: skipped.length ? `Skipped: ${skipped.join('; ')}`.slice(0, 2000) : null,
      },
    })
  }

  /**
   * Award documents (#156), filed as `caller` (an owner or bookkeeper): read with AI when the owners turned on "Read
   * emailed documents with AI", then a new engagement made from them straight away, its documents filed on it and the
   * budget read from them saved, marked for review with what to check. Refused, with the reason the reply gives, when
   * reading is off, when no file reads as an award document, or when the workspace has an engagement with the same
   * number. The engagement names its email, and the email keeps what was read, in the transaction that makes it, so a
   * retry finishes the same one from the same reading: it files the documents not filed yet and saves the budget if
   * none was. Each try attempts every document and the budget; one that fails is tried again with the email,
   * AWARD_SAVE_TRIES times in all (once, when it was refused; whatever still fails at the email's last try), then left
   * out and flagged on the engagement, and the rest carries on.
   */
  private async fileAward(caller: Caller, row: InboundReceipt) {
    const workspaceId = row.workspaceId!
    if (row.intendedKind !== 'award')
      await this.prisma.inboundReceipt.update({
        where: { id: row.id },
        data: { intendedKind: 'award', period: null },
      })
    // It made an engagement that someone has since deleted (the link is cleared with it): nothing is made again.
    if (!row.engagementId && (row.awardRead != null || row.filedAttachments.length))
      throw new Rejected(REJECT.engagementDeleted)
    // Once the engagement is made, its first reading decides: only the files still to file are downloaded.
    const kept = row.engagementId ? awardReadOf(row) : null
    // Nobody is present to say yes, so the documents are read with AI only when the workspace's owners turned it on.
    // A retry that keeps its first reading reads nothing, so it finishes what it started whatever the setting is now.
    if (!kept) {
      const ws = await this.prisma.workspace.findFirst({
        where: { id: workspaceId },
        select: { readEmailedReceiptsWithAi: true },
      })
      if (ws?.readEmailedReceiptsWithAi !== true) throw new Rejected(REJECT.awardOff)
    }

    const failures = failuresOf(row)
    const givenUp = Object.keys(failures).filter((k) => failures[k]! >= AWARD_SAVE_TRIES)
    // The email's last try: whatever still fails is left out and flagged, never lost with the email.
    const last = row.attempts >= MAX_ATTEMPTS
    const metas = await this.resend.attachments(row.emailId)
    const { accepted, skipped } = await this.pick(
      metas,
      kept ? [...row.filedAttachments, ...givenUp] : [],
      'award'
    )
    if (!accepted.length && !row.engagementId) throw new Rejected(REJECT.noAwardDocuments)
    // Two files of one name: every detail's source would open the first of them. Asked to rename, before any reading.
    const shared = sharedNames(accepted.map((a) => a.file.originalname))
    if (shared.length && !row.engagementId) throw new SameNames(shared)

    let found: AwardRead
    let read: AwardPrefillResult | null = null
    if (kept) found = kept
    else {
      // The reading takes a while: the row stays this worker's meanwhile.
      await this.renewLease(row.id)
      read = await this.engagements.prefillFromDocuments(
        caller,
        workspaceId,
        accepted.map((a) => ({ ...a.file, fieldname: 'files' }) as Express.Multer.File),
        true,
        'emailed in to make a new engagement'
      )
      const r = read
      found = {
        kinds: Object.fromEntries(accepted.map((a, i) => [a.id, r.documents[i]?.kind ?? null])),
        budget: r.budget?.lines ?? [],
      }
    }

    let engagementId = row.engagementId
    if (!engagementId) {
      const r = read!
      // The AI gave no answer for some file (down, or timed out): read again later, so a file is never kept as
      // unreadable, or its details and budget lost, for a moment's outage. At the last try, made from what was read.
      if (r.documents.some((d) => d.noAnswer) && !last)
        throw new ServiceUnavailableException(
          'The documents could not be read just now; they will be read again'
        )
      if (!hasAwardDocument(r)) throw new Rejected(REJECT.noAwardDocuments)
      const { input, dropped } = engagementFromRead(r, workspaceId, row.subject)
      const same = async () =>
        input.number ? await this.sameNumbered(caller, workspaceId, input.number) : null
      // The same number on file: a duplicate, unless it is this email's own engagement, made a moment ago by another
      // worker whose lease overlapped (that one finishes it).
      const refuse = async (other: string): Promise<never> => {
        const now = await this.prisma.inboundReceipt.findFirst({
          where: { id: row.id, ...tenantWhere(caller) },
          select: { engagementId: true },
        })
        if (now?.engagementId) throw new AlreadyMade()
        throw new Duplicate(other, input.number!)
      }
      const before = await same()
      if (before) await refuse(before)
      try {
        const made = await this.engagements.create(caller, input, {
          flags: [...setupFlags(r, dropped), ...skippedFlags(skipped)],
          read: readRecord(
            r,
            dropped,
            accepted.map((a) => a.id)
          ),
          inTx: async (tx, id) => {
            // Named only if no other worker's engagement is named already; else this one is undone. First, so a second
            // worker on this email waits here for the first and stops, never taking its engagement for a duplicate.
            const linked = await tx.inboundReceipt.updateMany({
              where: { id: row.id, engagementId: null },
              data: { engagementId: id, awardRead: found as unknown as Prisma.InputJsonValue },
            })
            if (!linked.count) throw new AlreadyMade()
            if (input.number) {
              // One award number per workspace, case and spacing aside: two emails at once wait for each other here,
              // and the second sees the first's engagement (the database's own index compares the exact words).
              await tx.$queryRaw`SELECT 1 AS "locked" FROM pg_advisory_xact_lock(hashtext(${`award-number:${workspaceId}`}))`
              const numbered = await tx.engagement.findMany({
                where: {
                  AND: [
                    { workspaceId, number: { not: null }, id: { not: id } },
                    tenantWhere(caller),
                  ],
                },
                select: { id: true, number: true },
              })
              const other = numbered.find((x) => sameNumber(x.number!, input.number!))
              if (other) throw new Duplicate(other.id, input.number!)
            }
          },
        })
        engagementId = made.id
      } catch (e) {
        // Made a moment ago by someone else with the same number: the same reply as above.
        const now = e instanceof BadRequestException ? await same() : null
        if (now) await refuse(now)
        throw e
      }
    }
    const e = await this.prisma.engagement.findFirst({
      where: { id: engagementId, ...tenantWhere(caller) },
      select: {
        id: true,
        name: true,
        setupReview: true,
        _count: { select: { budgetLines: true } },
      },
    })
    if (!e) throw new NotFoundException('No such engagement in this workspace')

    // Every document and the budget are attempted on each try; what failed is tried again together afterwards.
    const again: unknown[] = []
    for (const att of accepted) {
      if (row.filedAttachments.includes(att.id) || givenUp.includes(att.id)) continue
      await this.renewLease(row.id)
      try {
        // Filed already by a worker whose lease overlapped: a short locked read, before anything is stored.
        await this.prisma.$transaction((tx) => claimAttachment(tx, row.id, att.id))
        const s = await this.documents.stage(caller, att.file, {
          workspaceId,
          engagementId: e.id,
          kind: filedKind(found.kinds[att.id] ?? null),
        })
        await s.commit(() =>
          this.log.change(
            caller,
            async (tx) => {
              await claimAttachment(tx, row.id, att.id)
              const made = await s.create(tx)
              await tx.inboundReceipt.update({
                where: { id: row.id },
                data: { documentIds: { push: made.id }, filedAttachments: { push: att.id } },
              })
              // What the AI read from this file now opens this document, even beside another of the same name.
              await tx.$executeRawUnsafe(LINK_READ_SQL, att.id, made.id, e.id)
              return made
            },
            (made) => ({
              workspaceId,
              resource: 'document',
              subjectId: made.id,
              action: 'create',
              description: `Emailed in ${describe(made)} of ${e.name}`,
            })
          )
        )
      } catch (err) {
        if (err instanceof AlreadyFiled) continue
        const retry = await this.awardSaveFailed(caller, row, failures, att.id, e, err, last, {
          text: `${att.file.originalname} could not be saved. Upload it on this engagement's page.`,
          fileName: att.file.originalname,
        })
        if (retry) again.push(err)
      }
    }

    // The budget read from the documents, saved as New engagement saves it, only while the engagement has none: checked
    // again inside the budget's own lock, so a budget someone saved meanwhile is never replaced.
    if (found.budget.length && !e._count.budgetLines && !givenUp.includes(BUDGET_KEY)) {
      await this.renewLease(row.id)
      try {
        await this.budget.saveDraft(
          caller,
          e.id,
          found.budget.map((l) => ({
            name: l.name.trim(),
            reportLine: l.reportLine,
            amount: l.amount,
            narrative: l.narrative,
          })),
          true
        )
      } catch (err) {
        const retry = await this.awardSaveFailed(caller, row, failures, BUDGET_KEY, e, err, last, {
          text: 'The budget read from the documents could not be saved. Set it up on the Budget step.',
        })
        if (retry) again.push(err)
      }
    }
    if (again.length) throw again[0]

    // Run again after it was given up, and everything is filed now: the flag that said it stopped no longer holds.
    if (
      Array.isArray(e.setupReview) &&
      e.setupReview.some((f) => (f as { text?: unknown } | null)?.text === AWARD_STOPPED.text)
    )
      await this.log.change(
        caller,
        (tx) => tx.$executeRawUnsafe(DROP_SETUP_FLAGS_SQL, JSON.stringify([AWARD_STOPPED]), e.id),
        () => ({
          workspaceId,
          resource: 'engagement',
          subjectId: e.id,
          action: 'update',
          description: `Cleared a flag on ${e.name}: its emailed documents are all filed now`,
        })
      )

    await this.prisma.inboundReceipt.update({
      where: { id: row.id },
      data: {
        status: 'filed',
        intendedKind: 'award',
        rejectReason: null,
        // As the other emails keep it: the inbox shows what was left out (and the engagement flags it).
        error: skipped.length ? `Skipped: ${skipped.join('; ')}`.slice(0, 2000) : null,
      },
    })
  }

  /** The engagement of the workspace with this contract or award number, case and spacing aside (#156); null if none. */
  private async sameNumbered(caller: Caller, workspaceId: string, number: string) {
    const numbered = await this.prisma.engagement.findMany({
      where: { AND: [{ workspaceId, number: { not: null } }, tenantWhere(caller)] },
      select: { id: true, number: true },
    })
    return numbered.find((x) => sameNumber(x.number!, number))?.id ?? null
  }

  /**
   * One failed save of an emailed award document or of its budget (#156), counted on the email's row. Under
   * AWARD_SAVE_TRIES it answers true, so the email is tried again later; at the last try (or at once, when the save was
   * refused, which no retry changes, or at the email's own last try) it is left out and `flag` is added to the
   * engagement for its reviewer, with its line in the access log, and it answers false.
   */
  private async awardSaveFailed(
    caller: Caller,
    row: InboundReceipt,
    failures: Record<string, number>,
    key: string,
    e: { id: string; name: string },
    err: unknown,
    last: boolean,
    flag: SetupFlag
  ): Promise<boolean> {
    const refused = err instanceof HttpException && err.getStatus() < 500
    failures[key] = refused ? AWARD_SAVE_TRIES : (failures[key] ?? 0) + 1
    const counted = { attachmentFailures: failures }
    if (failures[key]! < AWARD_SAVE_TRIES && !last) {
      await this.prisma.inboundReceipt.update({ where: { id: row.id }, data: counted })
      return true
    }
    this.logger.warn(
      `Emailed award ${row.id}: ${key === BUDGET_KEY ? 'the budget' : 'a document'} was left out after ${failures[key]} ${failures[key] === 1 ? 'try' : 'tries'} (${(err as Error).name})`
    )
    // Given up, flagged and logged together: a crash in between never leaves it skipped with no flag.
    await this.log.change(
      caller,
      async (tx) => {
        await tx.inboundReceipt.update({ where: { id: row.id }, data: counted })
        await this.engagements.addSetupFlags(tx, e.id, [flag])
      },
      () => ({
        workspaceId: row.workspaceId!,
        resource: 'engagement',
        subjectId: e.id,
        action: 'update',
        // Never the file's name, which may carry a person's: the flag on the engagement keeps it.
        description: `Flagged ${e.name} for review: ${key === BUDGET_KEY ? 'the budget read from the emailed documents' : 'an emailed document'} could not be saved`,
      })
    )
    return false
  }

  /** The lease renewed before each attachment, so no other worker claims the row while this one files it. */
  private renewLease(rowId: string) {
    return this.prisma.inboundReceipt.update({
      where: { id: rowId },
      data: { nextAttemptAt: new Date(Date.now() + LEASE_MS) },
    })
  }

  /** The email points at a file on file already: nothing new is stored or logged, and no id is listed twice. */
  private pointAt(rowId: string, attachmentId: string, documentId: string) {
    return this.prisma.$transaction(async (tx) => {
      const held = await claimAttachment(tx, rowId, attachmentId)
      await tx.inboundReceipt.update({
        where: { id: rowId },
        data: {
          filedAttachments: { push: attachmentId },
          ...(!held.documentIds.includes(documentId) && { documentIds: { push: documentId } }),
        },
      })
    })
  }

  /**
   * Whether the workspace works from its books (owner's decision, 2026-11-17), so an emailed receipt naming no
   * engagement goes to its Receipts in Month End Close, where the books' bills are matched to it. Decided by what lasts,
   * never by this month: the books' export usually arrives at month end, after the month's receipts, so "this month has
   * a books file" would send the first receipts of every month the old way. Either is enough: a QuickBooks transactions
   * export filed to the workspace in any month (the folder's kind, `payroll-details`, as a sheet: a PDF in that folder
   * is a pay register, payroll's, not the books, as ExpensesService.booksOf reads them), or any expense saved from the
   * books (`booksKey`), which stays when the export is removed. Read as the sender.
   */
  private async hasBooks(caller: Caller, workspaceId: string): Promise<boolean> {
    const [file, line] = await Promise.all([
      this.prisma.document.findFirst({
        where: {
          AND: [
            {
              workspaceId,
              engagementId: null,
              kind: 'payroll-details',
              contentType: { in: SHEET_TYPES },
            },
            tenantWhere(caller),
          ],
        },
        select: { id: true },
      }),
      this.prisma.expense.findFirst({
        where: { AND: [{ workspaceId, booksKey: { not: null } }, tenantWhere(caller)] },
        select: { id: true },
      }),
    ])
    return !!(file || line)
  }

  /**
   * An emailed receipt naming no engagement, in a workspace that works from its books (owner's decision, 2026-11-17):
   * each one a receipt of the workspace's month, filed to no engagement, as an owner's "Add files → Receipts" on Month End
   * Close keeps it (ExpensesService.addReceipts), whether the sender is an owner or a bookkeeper. Read for its amount, date
   * and vendor as any emailed receipt is (AI only when the owners turned it on); its month is the one the person chose or
   * the subject named, else its own date's, else the month it arrived. Nothing is matched now: the books' bills are
   * matched to it when an owner opens Expense matching. A receipt the month has already (the same contents) is not kept
   * twice: the email points at the one on file, checked again under the month's lock. Each file is one transaction with
   * its line and its place on the queue row.
   */
  private async fileWorkspaceReceipts(
    caller: Caller,
    row: InboundReceipt,
    forcedPeriod: string | null,
    byHand: boolean
  ) {
    const workspaceId = row.workspaceId!
    const metas = await this.resend.attachments(row.emailId)
    const { accepted, skipped } = await this.pick(metas, row.filedAttachments, 'receipt')
    if (!accepted.length && !row.documentIds.length) throw new Rejected(REJECT.noFiles)
    // Left for a person against an engagement, now filed to the workspace: it names none (as filePayroll).
    if (row.engagementId && !row.documentIds.length)
      await this.prisma.inboundReceipt.update({
        where: { id: row.id },
        data: { engagementId: null },
      })
    // Nobody is present to say yes, so AI reads them only when the workspace's owners turned it on (as fileAccepted).
    const ws = await this.prisma.workspace.findFirst({
      where: { id: workspaceId },
      select: { readEmailedReceiptsWithAi: true },
    })
    const withAi = ws?.readEmailedReceiptsWithAi === true && aiBudget(this.prisma, workspaceId)
    for (const att of accepted) {
      await this.renewLease(row.id)
      try {
        // Filed already by a worker whose lease overlapped: a short locked read, before anything is read or stored.
        await this.prisma.$transaction((tx) => claimAttachment(tx, row.id, att.id))
        const read = await readReceipt(
          { buffer: att.file.buffer, contentType: att.file.mimetype, sensitivity: 'financial' },
          withAi
        )
        const period = forcedPeriod ?? read.date?.slice(0, 7) ?? monthIn(row.receivedAt)
        const sha = createHash('sha256').update(att.file.buffer).digest('hex')
        const sameIn = (tx: Prisma.TransactionClient | PrismaService) =>
          tx.document.findFirst({
            where: {
              workspaceId,
              engagementId: null,
              period,
              kind: { in: [...RECEIPT_KINDS] },
              sha256: sha,
            },
            select: { id: true },
          })
        const same = await sameIn(this.prisma)
        if (same) {
          await this.pointAt(row.id, att.id, same.id)
          continue
        }
        const s = await this.documents.stage(caller, att.file, {
          workspaceId,
          period,
          kind: 'receipt',
        })
        Object.assign(s.data, {
          receiptAmount: read.amount == null ? null : read.amount.toFixed(2),
          receiptDate: read.date ? new Date(`${read.date}T00:00:00Z`) : null,
          receiptVendor: read.vendor,
          receiptReadBy: read.readBy,
        })
        await s.commit(() =>
          this.log.change(
            caller,
            async (tx) => {
              await lockMonth(tx, workspaceId, period)
              await claimAttachment(tx, row.id, att.id)
              // Kept a moment ago by someone else (an upload, another email): the stored object goes again.
              const sameNow = await sameIn(tx)
              if (sameNow) throw new OnFileAlready(sameNow.id)
              const made = await s.create(tx)
              await tx.inboundReceipt.update({
                where: { id: row.id },
                data: { documentIds: { push: made.id }, filedAttachments: { push: att.id } },
              })
              return made
            },
            (made) => ({
              workspaceId,
              resource: 'document',
              subjectId: made.id,
              action: 'create',
              description: `${byHand ? 'Filed' : 'Emailed in'} ${describe(made)} to ${RECEIPTS_FOLDER} in Month End Close${byHand ? ' from the emailed documents inbox' : ''}${readWithAi(read)}`,
              changes: changesOf(null, made, RECEIPT_FIELDS),
            })
          )
        )
      } catch (err) {
        if (err instanceof OnFileAlready) {
          await this.pointAt(row.id, att.id, err.documentId).catch((e: unknown) => {
            if (!(e instanceof AlreadyFiled)) throw e
          })
          continue
        }
        if (!(err instanceof AlreadyFiled)) throw err
      }
    }
    await this.prisma.inboundReceipt.update({
      where: { id: row.id },
      data: {
        status: 'filed',
        intendedKind: 'receipt',
        ...(forcedPeriod && { period: forcedPeriod }),
        rejectReason: null,
        error: skipped.length ? `Skipped: ${skipped.join('; ')}`.slice(0, 2000) : null,
      },
    })
  }

  /** The rest of `file`: read each accepted attachment, then file each into its draft month and match it. */
  private async fileAccepted(
    caller: Caller,
    row: InboundReceipt,
    forcedPeriod: string | null,
    words: Words,
    e: { id: string; name: string } & AwardRow,
    accepted: Awaited<ReturnType<InboundService['pick']>>['accepted'],
    skipped: string[],
    counts: { filed: number; matched: number; unread: number; readMs: number | null }
  ) {
    const workspaceId = row.workspaceId!

    // Nobody is present to say yes, so AI reads them only when the workspace's owners turned it on.
    const ws = await this.prisma.workspace.findFirst({
      where: { id: workspaceId },
      select: { readEmailedReceiptsWithAi: true },
    })
    const withAi = ws?.readEmailedReceiptsWithAi === true && aiBudget(this.prisma, workspaceId)
    const reads: { att: (typeof accepted)[number]; read: ReceiptRead; period: string }[] = []
    const readFrom = Date.now()
    for (const att of accepted) {
      const read = await readReceipt(
        { buffer: att.file.buffer, contentType: att.file.mimetype, sensitivity: 'financial' },
        withAi
      )
      // The month the person chose or the subject named, else the receipt's own date (a date in the grace period goes in
      // the contract's first or last month, #92), else the month it arrived.
      const w = windowOf(e)
      const period =
        forcedPeriod ??
        (read.date ? ((w && filingPeriod(w, read.date)) ?? read.date.slice(0, 7)) : null) ??
        monthIn(row.receivedAt)
      reads.push({ att, read, period })
    }
    counts.readMs = Date.now() - readFrom
    counts.unread = reads.filter((r) => r.read.amount == null).length
    const months = await this.draftMonths(caller, e, [...new Set(reads.map((r) => r.period))])

    for (const { att, read, period } of reads) {
      await this.prisma.inboundReceipt.update({
        where: { id: row.id },
        data: { nextAttemptAt: new Date(Date.now() + LEASE_MS) },
      })
      try {
        const filed = await this.receipts.fileOne(
          caller,
          months.get(period)!,
          att.file,
          read,
          (made) => `${words(made, e.name)}${readWithAi(read)}`,
          async (tx, documentId) => {
            const [held] = await tx.$queryRawUnsafe<Held[]>(LOCK_SQL, row.id)
            if (!held || held.filedAttachments.includes(att.id)) throw new AlreadyFiled()
            return tx.inboundReceipt.update({
              where: { id: row.id },
              data: {
                engagementId: e.id,
                documentIds: { push: documentId },
                filedAttachments: { push: att.id },
              },
            })
          }
        )
        counts.filed++
        if (filed.matched) counts.matched++
      } catch (err) {
        if (!(err instanceof AlreadyFiled)) throw err
      }
    }
    await this.prisma.inboundReceipt.update({
      where: { id: row.id },
      data: {
        status: 'filed',
        engagementId: e.id,
        intendedKind: 'receipt',
        ...(forcedPeriod && { period: forcedPeriod }),
        rejectReason: null,
        error: skipped.length ? `Skipped: ${skipped.join('; ')}`.slice(0, 2000) : null,
      },
    })
  }

  /**
   * The draft month for each period, started when missing ("Start month", logged as the caller), all within the
   * contract period. A month that is closed or submitted, or outside the contract, leaves the receipt unmatched.
   */
  private async draftMonths(
    caller: Caller,
    e: { id: string; name: string } & AwardRow,
    periods: string[]
  ): Promise<Map<string, string>> {
    const w = windowOf(e)
    if (!w) throw new Unmatched(`${e.name} has no contract period yet`, e.id)
    // The contract's own months: a grace period adds none (#92).
    const outside = periods.find((p) => p < w.startPeriod || p > w.endPeriod)
    if (outside)
      throw new Unmatched(`${monthName(outside)} is outside the contract period of ${e.name}`, e.id)
    const find = () =>
      this.prisma.monthlyReport.findMany({
        where: { engagementId: e.id, period: { in: periods }, ...tenantWhere(caller) },
        select: { id: true, period: true, status: true },
      })
    let rows = await find()
    const locked = rows.find((m) => m.status !== 'draft')
    if (locked)
      throw new Unmatched(
        `${monthName(locked.period)} of ${e.name} is ${locked.status === 'closed' ? 'closed' : 'submitted'}`,
        e.id
      )
    for (const p of periods.filter((p) => !rows.some((m) => m.period === p))) {
      try {
        await this.engagements.createReport(caller, e.id, p)
      } catch (err) {
        // Started a moment ago by someone else: use theirs.
        if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002'))
          throw err
      }
    }
    rows = await find()
    return new Map(rows.map((m) => [m.period, m.id]))
  }

  /**
   * The attachments that may be receipts: PDF, PNG or JPG by their bytes (never the name or the type the email gives),
   * at most 10 MB each, and at most 10 per email downloaded at all (those filed on an earlier attempt count). The rest
   * are listed by name, as skipped, for the inbox. Pictures in the email's body (inline) and images under 10 KB (a
   * logo, a signature picture) are passed over without a word.
   */
  private async pick(metas: ReceivedAttachment[], filed: string[], kind: EmailedKind | 'award') {
    // A receipt: PDF, PNG or JPG up to 10 MB, as before. A payroll file: the types its folder takes, up to 25 MB. Award
    // documents (#156): what New engagement reads, PDF, PNG, JPG or Word, up to 25 MB.
    const receipt = kind === 'receipt'
    const extensions = kind === 'award' ? AWARD_EXTENSIONS : emailedFolder(kind).extensions
    const maxBytes = receipt ? MAX_RECEIPT_BYTES : MAX_UPLOAD_BYTES
    const tooBig = `over ${maxBytes / 1024 / 1024} MB`
    const accepted: { id: string; file: Uploaded }[] = []
    const skipped: string[] = []
    let tried = 0
    for (const a of metas) {
      if (filed.includes(a.id) || a.content_disposition?.toLowerCase() === 'inline') continue
      const image = (a.content_type ?? '').toLowerCase().startsWith('image/')
      if (image && a.size != null && a.size < MIN_IMAGE_BYTES) continue
      const name = (a.filename || 'attachment').replace(/[^\w.() -]+/g, '_').slice(0, 120)
      if (tried + filed.length >= MAX_ATTACHMENTS) {
        skipped.push(`${name} (more than ${MAX_ATTACHMENTS} attachments)`)
        continue
      }
      if ((a.size ?? 0) > maxBytes) {
        skipped.push(`${name} (${tooBig})`)
        continue
      }
      tried++
      const buffer = await this.resend.download(a.download_url, maxBytes)
      if (!buffer) {
        skipped.push(`${name} (${tooBig})`)
        continue
      }
      const type = receipt ? sniff(buffer) : sniffFor(buffer, name, extensions)
      if (!type) {
        skipped.push(`${name} (not a ${receipt ? 'PDF, PNG or JPG' : typesWords(extensions)})`)
        continue
      }
      if (type.startsWith('image/') && buffer.length < MIN_IMAGE_BYTES) continue
      const originalname = /\.\w{1,5}$/.test(name) ? name : `${name}.${EXT[type]}`
      accepted.push({
        id: a.id,
        file: { originalname, mimetype: type, size: buffer.length, buffer },
      })
    }
    return { accepted, skipped }
  }

  // ── The receipts inbox ────────────────────────────────────────────────────

  /** The workspace's address and its emailed receipts, newest first. Owners and bookkeepers read it, never an auditor (#185). */
  async inbox(caller: Caller, workspaceId: string): Promise<ReceiptsInboxDto> {
    // Owners and bookkeepers: an auditor sees the final report, never the documents still being sorted (#185).
    if (!workspaceRole(caller, workspaceId, WRITE_ROLES)) throw new NotFoundException()
    const w = await this.prisma.workspace.findFirst({
      where: { id: workspaceId },
      select: { receiptsAddress: true },
    })
    if (!w) throw new NotFoundException()
    const rows = await this.prisma.inboundReceipt.findMany({
      // A dismissed receipt has been dealt with: it leaves the inbox and goes with the 30-day clean-up.
      where: { AND: [{ workspaceId }, { status: { not: 'dismissed' } }, tenantWhere(caller)] },
      orderBy: { receivedAt: 'desc' },
      take: 100,
    })
    const ids = [...new Set(rows.map((r) => r.engagementId).filter((x): x is string => !!x))]
    const names = new Map(
      (
        await this.prisma.engagement.findMany({
          where: { id: { in: ids }, ...tenantWhere(caller) },
          select: { id: true, name: true },
        })
      ).map((e) => [e.id, e.name])
    )
    // A receipt filed to the workspace's Receipts by its own date keeps no month on the row (a run again would force it
    // on the rest): the inbox shows its documents' month, when they share one.
    const toWorkspace = rows.filter(
      (r) =>
        r.status === 'filed' &&
        !r.engagementId &&
        !r.period &&
        (r.intendedKind ?? 'receipt') === 'receipt' &&
        r.documentIds.length
    )
    const periodOf = new Map(
      toWorkspace.length
        ? (
            await this.prisma.document.findMany({
              where: {
                id: { in: toWorkspace.flatMap((r) => r.documentIds) },
                ...tenantWhere(caller),
              },
              select: { id: true, period: true },
            })
          ).map((d) => [d.id, d.period])
        : []
    )
    const months = new Map(
      toWorkspace.map((r) => {
        const p = [...new Set(r.documentIds.map((id) => periodOf.get(id) ?? null))]
        return [r.id, p.length === 1 ? p[0]! : null]
      })
    )
    const domain = receiptsDomain()
    return {
      address: w.receiptsAddress && domain ? `${w.receiptsAddress}@${domain}` : null,
      configured: !!inboundConfig(),
      items: rows.map((r) => ({
        ...inboundDto(r, names),
        ...(months.get(r.id) && { period: months.get(r.id)! }),
      })),
      canManage: workspaceRole(caller, workspaceId, WRITE_ROLES),
    }
  }

  /** "Run again": a failed or unmatched receipt goes back in the queue, due now, with its attempts counted afresh. */
  async runAgain(caller: Caller, id: string): Promise<ReceiptsInboxDto> {
    const row = await this.changeable(caller, id)
    if (row.status !== 'failed' && row.status !== 'unmatched')
      throw new ConflictException('Only a failed receipt or one that needs filing runs again')
    const data = {
      status: 'received',
      attempts: 0,
      nextAttemptAt: new Date(),
      error: null,
      rejectReason: null,
      // Its own confirmation once it is filed or left again.
      confirmationSentAt: null,
    }
    await this.log.change(caller, (tx) => tx.inboundReceipt.update({ where: { id }, data }), {
      workspaceId: row.workspaceId!,
      resource: 'document',
      subjectId: id,
      action: 'update',
      description: 'Ran an emailed document again from the emailed documents inbox',
      changes: changesOf(row, data, STATUS_FIELDS),
    })
    return this.inbox(caller, row.workspaceId!)
  }

  /**
   * "Dismiss": a receipt that needs filing but should never be filed (personal, a duplicate, not a receipt), or one
   * that failed and the person does not want run again, is put aside with its reason, from a fixed list. It leaves the
   * inbox; the database lets only those two become dismissed, and nothing changes one after (migrations
   * 20261017000100 and 20261018000500).
   */
  async dismiss(caller: Caller, id: string, reason: unknown): Promise<ReceiptsInboxDto> {
    if (!DISMISS_REASONS.includes(reason as DismissReason))
      throw new BadRequestException('Say why it is dismissed')
    const row = await this.changeable(caller, id)
    if (row.status !== 'unmatched' && row.status !== 'failed')
      throw new ConflictException('Only a receipt that needs filing or failed is dismissed')
    const label = DISMISS_REASON_LABELS[reason as DismissReason]
    const data = { status: 'dismissed', rejectReason: label.toLowerCase() }
    await this.log.change(caller, (tx) => tx.inboundReceipt.update({ where: { id }, data }), {
      workspaceId: row.workspaceId!,
      resource: 'document',
      subjectId: id,
      action: 'update',
      description: `Dismissed an emailed document from the emailed documents inbox: ${label.toLowerCase()}`,
      changes: changesOf(row, data, STATUS_FIELDS),
    })
    return this.inbox(caller, row.workspaceId!)
  }

  /**
   * Files an unmatched receipt where the person says: the engagement and the month they choose (a draft month, started
   * if needed), or, with no engagement chosen in a workspace that works from its books, the workspace's Receipts for the
   * month. As the person clicking, now, with a line for each file in their name.
   */
  async fileByHand(
    caller: Caller,
    id: string,
    body: Partial<FileInboundReceiptRequest>
  ): Promise<ReceiptsInboxDto> {
    const row = await this.changeable(caller, id)
    if (row.status !== 'unmatched')
      throw new ConflictException('Only a document that needs filing is filed by hand')
    const kind = body?.kind ?? 'receipt'
    // Every problem at once, in one message (docs/ui-design-rules.md, "Something wrong in a form").
    const problems: string[] = []
    if (!isEmailedKind(kind))
      problems.push('Choose what it is: a receipt or one of the payroll folders')
    const receipt = kind === 'receipt'
    // A receipt goes to the engagement chosen; with none chosen, to the workspace's Receipts for the month, but only in
    // a workspace that works from its books (owner's decision, 2026-11-17): elsewhere nothing would ever match it there.
    const engagementId =
      typeof body?.engagementId === 'string' && body.engagementId ? body.engagementId : null
    if (
      receipt &&
      !engagementId &&
      ((body?.engagementId != null && body.engagementId !== '') ||
        !(await this.hasBooks(caller, row.workspaceId!)))
    )
      problems.push('Choose the engagement')
    if (typeof body?.period !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(body.period))
      problems.push('Choose the month, YYYY-MM')
    if (problems.length) throw new BadRequestException(problems.join('. '))
    // Taken while it is filed ("filing", which the worker never claims), so two people filing it at once, or a
    // person and the worker, cannot both file it.
    const claimed = await this.prisma.inboundReceipt.updateMany({
      where: { id, status: 'unmatched', ...tenantWhere(caller) },
      data: { status: 'filing', nextAttemptAt: new Date(Date.now() + LEASE_MS) },
    })
    if (!claimed.count) throw new ConflictException('Someone filed it a moment ago; reload')
    try {
      await this.file(
        caller,
        row,
        {
          kind: kind as EmailedKind,
          engagementId: receipt ? engagementId : null,
          period: body.period as string,
        },
        (made, name) => `Filed ${describe(made)} of ${name} from the emailed documents inbox`
      )
    } catch (e) {
      await this.prisma.inboundReceipt.update({ where: { id }, data: { status: 'unmatched' } })
      if (e instanceof Unmatched || e instanceof Rejected) throw new ConflictException(e.message)
      if (e instanceof ProviderError)
        throw new ServiceUnavailableException('The email provider is not answering; try again')
      throw e
    }
    return this.inbox(caller, row.workspaceId!)
  }

  /** A row of the caller's workspace, for a change by an owner or bookkeeper; another workspace's is a 404. */
  private async changeable(caller: Caller, id: string) {
    const row = await this.prisma.inboundReceipt.findFirst({
      where: { id, ...tenantWhere(caller) },
    })
    if (!row?.workspaceId) throw new NotFoundException()
    allow(
      workspaceRole(caller, row.workspaceId, WRITE_ROLES),
      'Only an owner or bookkeeper files emailed documents'
    )
    return row
  }
}

/** The engagement the subject names by code; null when it names none; unmatched when it names two or more. */
function namedEngagement<E extends { code: string | null }>(
  engagements: E[],
  subject: string | null
): E | null {
  const named = engagements.filter((x) => x.code && namesCode(subject, x.code))
  if (named.length > 1) throw new Unmatched('The subject names more than one engagement code')
  return named[0] ?? null
}

/**
 * With no code in the subject, in a workspace that has never brought in its books: the only active engagement, else
 * none (unmatched, with the reason).
 */
function onlyActive<E extends { status: string }>(engagements: E[]): E {
  const active = engagements.filter((x) => x.status === 'active')
  if (active.length === 1) return active[0]!
  throw new Unmatched(
    active.length
      ? `No engagement code in the subject, and ${active.length} engagements are active`
      : 'No engagement code in the subject, and no engagement is active'
  )
}

/** A failure in words that hold nothing personal: our own messages, else what kind of failure it was. */
function failureWords(e: unknown): string {
  if (e instanceof ProviderError || e instanceof HttpException) return e.message.slice(0, 500)
  return 'Something went wrong filing it; it will be tried again'
}

function inboundDto(r: InboundReceipt, names: Map<string, string>): InboundReceiptDto {
  return {
    id: r.id,
    // A hand filing in progress shows as "Working on it".
    status: (r.status === 'filing' ? 'processing' : r.status) as InboundReceiptStatus,
    receivedAt: r.receivedAt.toISOString(),
    fromAddress: r.fromAddress,
    subject: r.subject,
    engagementId: r.engagementId,
    engagementName: r.engagementId ? (names.get(r.engagementId) ?? null) : null,
    documentCount: r.documentIds.length,
    kind: isEmailedKind(r.intendedKind) ? r.intendedKind : null,
    award: r.intendedKind === 'award',
    period: r.period,
    reason: r.rejectReason,
    error: r.error,
    attempts: r.attempts,
  }
}
