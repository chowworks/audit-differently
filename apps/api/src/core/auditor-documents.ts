import { PAYROLL_DOCUMENT_KINDS } from '@ad/types'
import type { Prisma, PrismaClient } from '@prisma/client'

/**
 * What an auditor may open (#185): the final report and the records it cites, never the work before it. A document
 * counts when one of these cites it:
 * - an expense or payroll item, or a participant payment, of a submitted month;
 * - a submitted month itself: its signed copies (earlier ones of its reopenings included) and its payroll files;
 * - a participant a submitted month pays (their eligibility records);
 * - the engagement: its own records (proposal, award letter, contract and the like) and its saved budget modifications.
 * Anything else is not there for an auditor (404).
 */

/** The engagement's own records, kept with no month. */
export const ENGAGEMENT_RECORD_KINDS = [
  'proposal',
  'award-letter',
  'budget-narrative',
  'budget-approval',
  'contract-modification',
  'contract',
  'mou',
  'audit-letter',
] as const

/** Kinds a submitted month cites by its engagement and month alone (the month page lists them). */
export const MONTH_FILE_KINDS = ['signed-report', ...PAYROLL_DOCUMENT_KINDS] as const

const submitted = { monthlyReport: { status: 'submitted' } }

/** The documents a link from a submitted month's records, or a saved budget modification, cites. */
export const citedByLink: Prisma.DocumentWhereInput = {
  OR: [
    // An expense excluded from the grant (#116) is the organization's own: its receipt is not the auditor's.
    { expenses: { some: { expense: { ...submitted, excludedFromGrant: false } } } },
    { wexPayments: { some: { wexPayment: submitted } } },
    { participants: { some: { participant: { wexPayments: { some: submitted } } } } },
    { budgetModifications: { some: { status: 'saved' } } },
  ],
}

/**
 * Whether the auditor may see this document of an engagement by its kind and month alone: an engagement record with
 * no month, or a month file of a month that is submitted (`submittedPeriods`, that engagement's).
 */
export function citedByKind(
  doc: {
    engagementId: string | null
    period: string | null
    kind: string
    /** The budget modifications holding the file: one only drafts hold is work in progress, never an auditor's. */
    budgetModifications?: { status: string }[]
  },
  submittedPeriods: ReadonlySet<string>
): boolean {
  if (!doc.engagementId) return false
  const mods = doc.budgetModifications ?? []
  if (mods.length && mods.every((m) => m.status !== 'saved')) return false
  if (!doc.period) return (ENGAGEMENT_RECORD_KINDS as readonly string[]).includes(doc.kind)
  return (
    submittedPeriods.has(doc.period) && (MONTH_FILE_KINDS as readonly string[]).includes(doc.kind)
  )
}

/** Whether an auditor may open this document: cited by its kind and month, or by a link (#185). */
export async function citedForAuditor(
  prisma: Pick<PrismaClient, 'monthlyReport' | 'document' | 'budgetModification'>,
  doc: { id: string; engagementId: string | null; period: string | null; kind: string }
): Promise<boolean> {
  const budgetModifications = await prisma.budgetModification.findMany({
    where: { documentId: doc.id },
    select: { status: true },
  })
  const submittedPeriods = new Set<string>()
  if (doc.engagementId && doc.period) {
    const month = await prisma.monthlyReport.findFirst({
      where: { engagementId: doc.engagementId, period: doc.period, status: 'submitted' },
      select: { id: true },
    })
    if (month) submittedPeriods.add(doc.period)
  }
  if (citedByKind({ ...doc, budgetModifications }, submittedPeriods)) return true
  return (await prisma.document.count({ where: { id: doc.id, ...citedByLink } })) > 0
}
