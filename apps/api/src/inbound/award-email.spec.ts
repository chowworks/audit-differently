import type { AwardPrefillResult } from '@ad/types'
import {
  engagementFromRead,
  filedKind,
  hasAwardDocument,
  nameFromSubject,
  readRecord,
  sameNumber,
  setupFlags,
  sharedNames,
  skippedFlags,
} from './award-email'

/** Issue #156: an engagement made from emailed award documents, always made, with what to check flagged. */
const read = (over: Partial<AwardPrefillResult> = {}): AwardPrefillResult => ({
  documents: [{ fileName: 'award-letter.pdf', kind: 'award-letter' }],
  fields: {
    name: 'Youth Workforce Pathways',
    funder: 'Harbor County Workforce Board',
    funderContact: null,
    kind: 'grant',
    solicitation: null,
    requestedAmount: null,
    proposalSubmittedOn: null,
    awardedOn: '2026-11-20',
    awardAmount: 150000,
    number: 'HC-2027-014',
    periodStart: '2027-01-01',
    periodEnd: '2027-12-31',
    reportDueDay: 12,
    indirectTerms: null,
    reportTo: null,
    preparerName: null,
    authorizerName: null,
  },
  sources: {},
  unsure: [],
  budget: {
    lines: [
      {
        name: 'Instructor wages',
        reportLine: 'staff-salaries',
        amount: 90000,
        narrative: null,
        cite: null,
      },
    ],
    unplaceable: [],
  },
  ...over,
})

describe('engagementFromRead', () => {
  it('keeps every value the reader found', () => {
    const { input, dropped } = engagementFromRead(read(), 'ws-1', 'Award')
    expect(input).toMatchObject({
      workspaceId: 'ws-1',
      kind: 'grant',
      name: 'Youth Workforce Pathways',
      awardAmount: 150000,
      number: 'HC-2027-014',
      periodStart: '2027-01-01',
      periodEnd: '2027-12-31',
      reportDueDay: 12,
    })
    expect(dropped).toEqual([])
  })

  it('drops what the screen would refuse, so the engagement is always made, and says which', () => {
    const r = read()
    Object.assign(r.fields, {
      awardAmount: -5,
      periodStart: '2027-12-31',
      periodEnd: '2027-01-01',
      awardedOn: 'Nov 20',
      reportDueDay: 31,
    })
    const { input, dropped } = engagementFromRead(r, 'ws-1', 'Award')
    expect(input).toMatchObject({
      awardAmount: null,
      periodStart: null,
      periodEnd: null,
      awardedOn: null,
    })
    expect(input).not.toHaveProperty('reportDueDay')
    expect(dropped.sort()).toEqual(
      ['awardAmount', 'awardedOn', 'periodEnd', 'periodStart', 'reportDueDay'].sort()
    )
  })

  it('names it from the subject when the documents state no name, and a kind of grant', () => {
    const r = read()
    Object.assign(r.fields, { name: null, kind: null })
    expect(
      engagementFromRead(r, 'ws-1', 'Fwd: Award - Lakeshore digital skills').input
    ).toMatchObject({ name: 'Lakeshore digital skills', kind: 'grant' })
  })
})

describe('a value the reader gave but could not use', () => {
  const r = () => {
    const x = read({
      documents: [{ fileName: 'contract.pdf', kind: 'contract' }],
      rejected: { reportDueDay: { value: '31', doc: 0, page: 4, quote: 'due on the 31st' } },
    })
    x.fields.reportDueDay = null
    return x
  }

  it('is dropped, flagged as not usable, and shown as written with its source', () => {
    const { input, dropped } = engagementFromRead(r(), 'ws-1', 'Award')
    expect(input).not.toHaveProperty('reportDueDay')
    expect(dropped).toEqual(['reportDueDay'])
    expect(setupFlags(r(), dropped).map((f) => f.text)).toEqual([
      'Read but not usable: Monthly report due day. Enter them in Details.',
    ])
    expect(readRecord(r(), dropped).find((v) => v.field === 'reportDueDay')).toEqual({
      field: 'reportDueDay',
      value: '31',
      fileName: 'contract.pdf',
      page: 4,
      quote: 'due on the 31st',
      unsure: false,
      dropped: true,
    })
  })

  it('is "not usable", never "not found", for a fact a person needs', () => {
    const x = r()
    x.fields.awardAmount = null
    x.rejected = { awardAmount: { value: 'TBD', doc: 0, page: 1, quote: 'Amount: TBD' } }
    const { dropped } = engagementFromRead(x, 'ws-1', 'Award')
    expect(setupFlags(x, dropped).map((f) => f.text)).toEqual([
      'Read but not usable: Award amount. Enter them in Details.',
    ])
  })
})

describe('nameFromSubject', () => {
  it('takes out the routing words and any Re: or Fwd:', () => {
    expect(nameFromSubject('Award: Harbor County youth contract')).toBe(
      'Harbor County youth contract'
    )
    expect(nameFromSubject('RE: FW: New engagement - award - Bright Path')).toBe('Bright Path')
    expect(nameFromSubject('Award')).toBe('New engagement from email')
    expect(nameFromSubject(null)).toBe('New engagement from email')
  })
})

describe('setupFlags', () => {
  it('flags nothing when everything was read', () => {
    expect(setupFlags(read(), [])).toEqual([])
  })

  it('says what was not found, unsure or not usable, which files could not be read, and the budget', () => {
    const r = read({
      documents: [
        { fileName: 'scan-03.jpg', kind: null },
        { fileName: 'cover-email.pdf', kind: 'other' },
      ],
      unsure: ['funder', 'awardAmount'],
      budget: null,
    })
    Object.assign(r.fields, { number: null, periodEnd: null })
    expect(setupFlags(r, ['awardAmount']).map((f) => f.text)).toEqual([
      'Not found in the documents: Contract or award number, End date. Add them in Details.',
      'Read but not certain: Funder. Check them in Details.',
      'Read but not usable: Award amount. Enter them in Details.',
      'scan-03.jpg could not be read. It is filed as Other; upload a clearer copy (a PDF or Word file from the funder works best).',
      'cover-email.pdf does not look like an award, contract, proposal or budget. It is filed as Other.',
      'No budget was found in the documents. Set it up on the Budget step.',
    ])
  })

  it('says when the type was not found and Grant was used, and when the AI gave no answer for a file', () => {
    const r = read({
      documents: [
        { fileName: 'award-letter.pdf', kind: 'award-letter' },
        { fileName: 'contract.pdf', kind: null, noAnswer: true },
      ],
      budget: null,
    })
    r.fields.kind = null
    // The AI did not answer for a file: the type was never looked for there, so Grant is not blamed on the documents.
    expect(setupFlags(r, []).map((f) => f.text)).toEqual([
      'contract.pdf could not be read by the AI just now. It is filed as Other; check it and change its type if needed.',
      'The budget could not be read from the documents just now. Set it up on the Budget step.',
    ])
    const all = read()
    all.fields.kind = null
    expect(setupFlags(all, [])[0]!.text).toBe(
      'The engagement type was not found in the documents, so it is set to Grant. Change it in Details if needed.'
    )
  })

  it('says the reading failed, not that nothing was found, when no detail was read at all', () => {
    const r = read()
    for (const k of Object.keys(r.fields))
      (r.fields as unknown as Record<string, unknown>)[k] = null
    expect(setupFlags(r, [])[0]!.text).toBe(
      'The AI could not read the award details from the documents. Enter them in Details.'
    )
  })

  it('counts the budget rows it could not place', () => {
    const r = read()
    r.budget!.unplaceable = [
      { text: 'Total', amount: 1, cite: null },
      { text: 'x', amount: 2, cite: null },
    ]
    expect(setupFlags(r, []).map((f) => f.text)).toEqual([
      '2 budget rows could not be placed on a report line. Add them on the Budget step.',
    ])
  })
})

describe('the helpers', () => {
  it('files an award document as its kind and anything else as Other', () => {
    expect(filedKind('contract')).toBe('contract')
    expect(filedKind('budget-narrative')).toBe('budget-narrative')
    expect(filedKind('receipt')).toBe('other')
    expect(filedKind(null)).toBe('other')
  })

  it('knows an email with no award document', () => {
    expect(hasAwardDocument(read())).toBe(true)
    expect(hasAwardDocument(read({ documents: [{ fileName: 'menu.pdf', kind: 'other' }] }))).toBe(
      false
    )
  })

  it('compares numbers case and spacing aside', () => {
    expect(sameNumber('HC-2027-014', 'hc-2027- 014')).toBe(true)
    expect(sameNumber('HC-2027-014', 'HC-2027-015')).toBe(false)
  })
})

describe('skippedFlags and sharedNames', () => {
  it('flags each file the email could not read, with why, to upload on the page', () => {
    expect(
      skippedFlags([
        'contract (signed).pdf (over 25 MB)',
        'notes.txt (not a PDF, PNG, JPG or Word file)',
      ])
    ).toEqual([
      {
        text: "contract (signed).pdf was not read (over 25 MB). Upload it on this engagement's page.",
        fileName: 'contract (signed).pdf',
      },
      {
        text: "notes.txt was not read (not a PDF, PNG, JPG or Word file). Upload it on this engagement's page.",
        fileName: 'notes.txt',
      },
    ])
  })

  it('finds the names two files share, case aside', () => {
    expect(sharedNames(['scan.pdf', 'letter.pdf', 'SCAN.pdf'])).toEqual(['scan.pdf', 'SCAN.pdf'])
    expect(sharedNames(['a.pdf', 'b.pdf'])).toEqual([])
  })
})

describe('readRecord', () => {
  it('keeps each value read with its file, page and words, and marks the unsure and the unused', () => {
    const r = read({
      documents: [
        { fileName: 'award-letter.pdf', kind: 'award-letter' },
        { fileName: 'contract.docx', kind: 'contract' },
      ],
      sources: {
        awardAmount: { doc: 1, page: 2, quote: 'a total amount not to exceed $150,000' },
        funder: { doc: 0, page: 1, quote: 'Harbor County Workforce Board' },
      },
      unsure: ['funder'],
    })
    Object.assign(r.fields, { awardAmount: -5 })
    const rec = readRecord(r, ['awardAmount'])
    expect(rec.find((v) => v.field === 'awardAmount')).toEqual({
      field: 'awardAmount',
      value: -5,
      fileName: 'contract.docx',
      page: 2,
      quote: 'a total amount not to exceed $150,000',
      unsure: false,
      dropped: true,
    })
    expect(rec.find((v) => v.field === 'funder')).toMatchObject({
      fileName: 'award-letter.pdf',
      unsure: true,
      dropped: false,
    })
    // A value with no source is kept without one; a value not read is not listed.
    expect(rec.find((v) => v.field === 'name')).toMatchObject({ fileName: null, quote: null })
    expect(rec.some((v) => v.field === 'funderContact')).toBe(false)
  })

  it('names the attachment each value came from, so its link opens the document filed from it', () => {
    const r = read({
      documents: [
        { fileName: 'scan.pdf', kind: 'award-letter' },
        { fileName: 'scan.pdf', kind: 'contract' },
      ],
      sources: { awardAmount: { doc: 1, page: 2, quote: '$150,000' } },
    })
    const rec = readRecord(r, [], ['att-1', 'att-2'])
    expect(rec.find((v) => v.field === 'awardAmount')).toMatchObject({ attachmentId: 'att-2' })
    expect(rec.find((v) => v.field === 'name')).not.toHaveProperty('attachmentId')
  })
})

describe('rule sets from an emailed award (#14 review)', () => {
  it('does not file suggested rule sets or award terms, and lists what was suggested', () => {
    const r = read({
      suggestedRuleSets: ['wioa-admin'],
      suggestedAwardTerms: { adminCapPct: 10 },
    } as Partial<AwardPrefillResult>)
    const { input } = engagementFromRead(r, 'ws-1', 'Award')
    expect(input).not.toHaveProperty('ruleSets')
    expect(input).not.toHaveProperty('awardTerms')
    expect(setupFlags(r, []).map((f) => f.text)).toContain(
      "The documents suggest rule sets: WIOA: administrative cost limits and what counts as administration, and award terms: Admin cap 10%. Not applied: check them against the award and set them under Rule sets & award's own terms in Details."
    )
  })

  it('names only what was suggested', () => {
    const onlySets = setupFlags(
      read({ suggestedRuleSets: ['far-31'] } as Partial<AwardPrefillResult>),
      []
    )
      .map((f) => f.text)
      .find((t) => t.startsWith('The documents suggest'))
    expect(onlySets).toMatch(/^The documents suggest rule sets: FAR Part 31/)
    expect(onlySets).not.toMatch(/award terms/)
  })
})
