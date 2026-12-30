import { describe, expect, it } from 'vitest'
import { DOCUMENT_SENSITIVITY, type DocumentDto, type DocumentKind } from '@ad/types'
import { engagementFolders } from './EngagementFiles'

const doc = (kind: DocumentKind, period: string | null = null, fileName = `${kind}.pdf`) =>
  ({
    id: `${kind}-${period}-${fileName}`,
    kind,
    period,
    fileName,
    sensitivity: DOCUMENT_SENSITIVITY[kind],
  }) as DocumentDto
const names = (docs: DocumentDto[], tracks: string[] = ['contract'], hide = false) =>
  engagementFolders({ documents: docs, tracks } as never, hide).map(
    (f) => `${f.name}: ${f.docs.map((d) => d.kind).join(', ')}`
  )

describe('engagementFolders', () => {
  it('puts every file in one folder: the award, other records, participants, then the latest month first', () => {
    const docs = [
      doc('contract'),
      doc('contract-modification', null, 'signed change.pdf'),
      doc('mou'),
      doc('eligibility-record'),
      doc('invoice', '2026-07'),
      doc('timesheet', '2026-08'),
      doc('paystub', '2026-08'),
    ]
    expect(names(docs)).toEqual([
      'Budget narrative: ',
      'Contract: contract, contract-modification',
      'Other records: mou',
      'Participant files: eligibility-record',
      'August 2026: paystub, timesheet',
      'July 2026: invoice',
    ])
  })
  it('keeps the folder of a step not kept here only while it holds a file', () => {
    expect(names([doc('proposal')], [])[0]).toBe('Proposal: proposal')
    expect(names([], []).some((n) => n.startsWith('Contract'))).toBe(false)
  })
  it('leaves payroll files out for a bookkeeper whose owner turned payroll off', () => {
    expect(names([doc('paystub', '2026-08'), doc('invoice', '2026-08')], [], true)).toContain(
      'August 2026: invoice'
    )
  })
})
