import {
  InboundConfirmation,
  confirmationConfig,
  confirmationEmail,
  isOwnConfirmation,
  isOwnConfirmationId,
  type AwardFacts,
  type Confirmation,
} from './confirmation'

/** Issue #82: the confirmation says where the files went and links to fix it, and carries nothing of the files. */
const APP = 'https://app.example.org'
const base: Confirmation = {
  id: 'ir-1',
  inReplyTo: null,
  subject: null,
  to: 'bookkeeper@bright-path.example.org',
  outcome: 'filed',
  receivedAt: new Date('2026-11-17T01:40:00Z'),
  workspaceId: 'ws-1',
  owner: true,
  kind: 'timesheet',
  period: '2026-10',
  engagementName: null,
  filed: 2,
  alreadyOnFile: 0,
  periods: [],
  reportId: null,
  skipped: 0,
  reason: null,
}

describe('confirmationEmail', () => {
  it("names the folder and month, in the East Coast's time, and links an owner to Month End Close", () => {
    const { subject, text } = confirmationEmail(base, APP)
    expect(subject).toBe('Filed: 2 timesheets for October 2026')
    expect(text).toContain('your email of November 16, 2026 at 8:40 PM')
    expect(text).toContain("Where: Timesheets, October 2026, in Month End Close's File Management.")
    expect(text).toContain(`${APP}/workspaces/ws-1/payroll?period=2026-10`)
    expect(text).toContain('timesheets, registers, paystubs, statements, quickbooks')
  })

  it('links anyone else to the inbox they can read', () => {
    const { text } = confirmationEmail({ ...base, owner: false }, APP)
    expect(text).toContain(`${APP}/workspaces/ws-1#receipts`)
    expect(text).not.toContain('/payroll')
  })

  it("links a receipt to its month's page, with the engagement", () => {
    const { subject, text } = confirmationEmail(
      {
        ...base,
        kind: 'receipt',
        period: null,
        engagementName: 'Coding Pathway',
        filed: 1,
        periods: ['2026-09'],
        reportId: 'r-1',
      },
      APP
    )
    expect(subject).toBe('Filed: 1 receipt in Coding Pathway')
    expect(text).toContain('Where: Coding Pathway, September 2026')
    expect(text).toContain(`${APP}/reports/r-1`)
  })

  it("puts a receipt filed to no engagement in Month End Close's Receipts, and links an owner there", () => {
    const receipt = {
      ...base,
      kind: 'receipt' as const,
      period: null,
      engagementName: null,
      filed: 1,
      periods: ['2026-10'],
      reportId: null,
    }
    const { subject, text } = confirmationEmail(receipt, APP)
    expect(subject).toBe('Filed: 1 receipt for October 2026')
    expect(isOwnConfirmation(subject)).toBe(true)
    expect(text).toContain(
      "Where: Receipts, October 2026, in Month End Close. An owner matches it to the books' bills."
    )
    expect(text).toContain(`${APP}/workspaces/ws-1/payroll?period=2026-10`)
    expect(text).not.toContain('/reports/')
    // Anyone else: the inbox they can read.
    const other = confirmationEmail({ ...receipt, owner: false }, APP).text
    expect(other).toContain(`${APP}/workspaces/ws-1#receipts`)
    expect(other).not.toContain('/payroll')
    // Two receipts, one on file already; then every one on file.
    expect(confirmationEmail({ ...receipt, filed: 1, alreadyOnFile: 1 }, APP).text).toContain(
      "An owner matches them to the books' bills.\n1 receipt was already on file in Receipts."
    )
    const none = confirmationEmail({ ...receipt, filed: 0, alreadyOnFile: 2 }, APP)
    expect(none.subject).toBe('Already on file: 2 receipts for October 2026')
    expect(isOwnConfirmation(none.subject)).toBe(true)
  })

  it('says why it waits, and what could not be filed', () => {
    expect(
      confirmationEmail(
        { ...base, outcome: 'unmatched', reason: 'The subject names more than one month' },
        APP
      ).text
    ).toContain('go: The subject names more than one month.')
    expect(confirmationEmail({ ...base, outcome: 'nothing', reason: 'x' }, APP).text).toContain(
      'Timesheets takes PDF, PNG, JPG, XLSX, DOCX, CSV files.'
    )
  })
})

describe('files already on file', () => {
  it('counts only the files kept new, and says which were on file already', () => {
    const { subject, text } = confirmationEmail(
      { ...base, kind: 'payroll-register', filed: 2, alreadyOnFile: 1 },
      APP
    )
    expect(subject).toBe('Filed: 2 payroll registers for October 2026')
    expect(text).toContain('We filed 2 files from your email')
    expect(text).toContain('1 file was already on file in Payroll registers.')
  })

  it('says so when every file was on file already, and claims nothing filed', () => {
    const { subject, text } = confirmationEmail({ ...base, filed: 0, alreadyOnFile: 2 }, APP)
    expect(subject).toBe('Already on file: 2 timesheets for October 2026')
    expect(text).toContain('was already on file, so nothing new was kept')
    expect(text).not.toContain('We filed')
    expect(text).not.toContain('Re-match')
  })
})

describe('isOwnConfirmation', () => {
  it('knows each of our subjects, also under a reply or forward', () => {
    for (const c of [
      base,
      { ...base, filed: 0, alreadyOnFile: 1 },
      { ...base, kind: 'receipt' as const, engagementName: 'Coding Pathway', periods: ['2026-09'] },
      { ...base, outcome: 'unmatched' as const },
      { ...base, outcome: 'nothing' as const },
    ]) {
      const { subject } = confirmationEmail(c, APP)
      expect([subject, isOwnConfirmation(subject)]).toEqual([subject, true])
      expect(isOwnConfirmation(`Automatic reply: ${subject}`)).toBe(true)
      expect(isOwnConfirmation(`RE: ${subject}`)).toBe(true)
    }
  })

  it("leaves a person's own subjects alone", () => {
    for (const s of ['Timesheets October', 'Receipt CP26', 'Filed taxes receipt', null])
      expect(isOwnConfirmation(s)).toBe(false)
  })
})

describe('InboundConfirmation.send', () => {
  const env = { ...process.env }
  afterEach(() => {
    process.env = { ...env }
    jest.restoreAllMocks()
  })

  it('marks the email Auto-Submitted, so no automatic reply comes back', async () => {
    process.env.RESEND_API_KEY = 're_test_fictional'
    process.env.RECEIPTS_REPLY_FROM = 'Audit <no-reply@x.example.org>'
    process.env.FRONTEND_URL = APP
    const fetch = jest.spyOn(global, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }))
    await new InboundConfirmation().send(base)
    const body = JSON.parse(String(fetch.mock.calls[0]![1]!.body)) as Record<string, unknown>
    expect(body).toMatchObject({
      to: [base.to],
      headers: { 'Auto-Submitted': 'auto-generated' },
    })
    expect(body).not.toHaveProperty('attachments')
  })

  it('answers as a reply: Re: their subject, threaded under their email, with what happened first', async () => {
    process.env.RESEND_API_KEY = 're_test_fictional'
    process.env.RECEIPTS_REPLY_FROM = 'Audit <no-reply@mail.example.org>'
    process.env.FRONTEND_URL = APP
    const fetch = jest.spyOn(global, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }))
    await new InboundConfirmation().send({
      ...base,
      inReplyTo: '<abc123@bright-path.example.org>',
      subject: 'timesheets October 2026',
    })
    const body = JSON.parse(String(fetch.mock.calls[0]![1]!.body)) as {
      subject: string
      text: string
      headers: Record<string, string>
    }
    expect(body.subject).toBe('Re: timesheets October 2026')
    expect(body.text.split('\n')[0]).toBe('Filed: 2 timesheets for October 2026.')
    expect(body.headers).toEqual({
      'Auto-Submitted': 'auto-generated',
      'Message-ID': '<ad-confirmation.ir-1@mail.example.org>',
      'In-Reply-To': '<abc123@bright-path.example.org>',
      References: '<abc123@bright-path.example.org>',
    })
    expect(isOwnConfirmationId(body.headers['Message-ID']!)).toBe(true)
    expect(isOwnConfirmationId('<abc123@bright-path.example.org>')).toBe(false)
  })

  it('keeps "Re:" once, and with no subject sends the status line as the subject, unthreaded', async () => {
    process.env.RESEND_API_KEY = 're_test_fictional'
    process.env.RECEIPTS_REPLY_FROM = 'no-reply@mail.example.org'
    process.env.FRONTEND_URL = APP
    const fetch = jest.spyOn(global, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }))
    await new InboundConfirmation().send({ ...base, subject: 'RE: paystubs' })
    await new InboundConfirmation().send(base)
    const [a, b] = fetch.mock.calls.map(
      (c) => JSON.parse(String(c[1]!.body)) as { subject: string; headers: Record<string, string> }
    )
    expect(a!.subject).toBe('RE: paystubs')
    expect(b!.subject).toBe('Filed: 2 timesheets for October 2026')
    expect(b!.headers).not.toHaveProperty('In-Reply-To')
  })
})

describe('confirmationConfig', () => {
  it('is off unless the key, the from address and an exact app address are all set', () => {
    const env = { RESEND_API_KEY: 'k', RECEIPTS_REPLY_FROM: 'Audit <no-reply@x.example.org>' }
    expect(confirmationConfig(env)).toBeNull()
    expect(
      confirmationConfig({
        ...env,
        FRONTEND_URL: 'https://*.preview.example.org,https://app.example.org/',
      })
    ).toEqual({ key: 'k', from: 'Audit <no-reply@x.example.org>', app: 'https://app.example.org' })
    expect(confirmationConfig({ FRONTEND_URL: 'https://app.example.org' })).toBeNull()
  })

  it('takes the first https address over a laptop one, else the first exact one', () => {
    const env = { RESEND_API_KEY: 'k', RECEIPTS_REPLY_FROM: 'no-reply@x.example.org' }
    expect(
      confirmationConfig({
        ...env,
        FRONTEND_URL: 'http://localhost:5273,https://app.example.org,https://two.example.org',
      })?.app
    ).toBe('https://app.example.org')
    expect(confirmationConfig({ ...env, FRONTEND_URL: 'http://localhost:5273' })?.app).toBe(
      'http://localhost:5273'
    )
  })
})

/** Issue #156: the replies to award documents, with a link and never a document. */
describe('the award replies', () => {
  const award: AwardFacts = {
    made: null,
    duplicate: null,
    codes: [
      {
        code: 'HC-YOUTH',
        name: 'Youth Workforce Pathways',
        funder: 'Harbor County Workforce Board',
      },
      {
        code: 'LCF-DIGITAL',
        name: 'Digital Skills for Adults',
        funder: 'Lakeshore Community Foundation',
      },
    ],
    address: 'riverbend@receipts.example.org',
    sameNames: [],
  }
  const reply = (outcome: Confirmation['outcome'], over: Partial<AwardFacts> = {}, owner = true) =>
    confirmationEmail(
      {
        ...base,
        kind: 'receipt',
        period: null,
        filed: 0,
        outcome,
        owner,
        receivedAt: new Date('2026-12-07T19:14:00Z'),
        award: { ...award, ...over },
      },
      APP
    )

  it('links the engagement made and lists what to check', () => {
    const { subject, text } = reply('award-created', {
      made: {
        id: 'e-9',
        name: 'Youth Workforce Pathways',
        flags: ['Not found in the documents: End date. Add them in Details.'],
        documents: 2,
        budget: true,
      },
    })
    expect(subject).toBe('New engagement created: Youth Workforce Pathways')
    expect(text).toContain(
      'We made the engagement Youth Workforce Pathways from your email of December 7, 2026 at 2:14 PM: its details, 2 documents and its budget.'
    )
    expect(text).toContain('- Not found in the documents: End date. Add them in Details.')
    expect(text).toContain('Then press Mark reviewed.')
    expect(text).toContain(`${APP}/engagements/e-9`)
    expect(isOwnConfirmation(`Re: ${subject}`)).toBe(true)
  })

  it('says where an owner turns reading on, and tells anyone else to ask one', () => {
    const own = reply('award-off')
    expect(own.subject).toBe('No engagement was made from your email')
    expect(own.text).toContain('Turn on "Read emailed documents with AI" on your workspace page')
    expect(own.text).toContain(`${APP}/workspaces/ws-1`)
    expect(reply('award-off', {}, false).text).toContain('Ask an owner of your workspace')
    // An email that was a receipt, with "award" in its subject by mistake, is told the subject a receipt takes.
    expect(own.text).toContain('If this was a receipt, send it again')
    expect(isOwnConfirmation(own.subject)).toBe(true)
  })

  it('tells an auditor who may start one', () => {
    expect(reply('award-not-allowed').text).toContain(
      'Only an owner or a bookkeeper of the workspace can start an engagement'
    )
  })

  it('names the engagement with the same number', () => {
    const { text } = reply('award-duplicate', {
      duplicate: {
        id: 'e-2',
        name: 'Youth Workforce Pathways',
        funder: 'Harbor County Workforce Board',
        number: 'HC-2027-014',
        read: 'HC-2027-014',
      },
    })
    expect(text).toContain(
      'No engagement was made from your email of December 7, 2026 at 2:14 PM, because it would be a duplicate.'
    )
    expect(text).toContain('- Youth Workforce Pathways (Harbor County Workforce Board)')
    expect(text).toContain('- Number: HC-2027-014')
    expect(text).toContain(`- ${APP}/engagements/e-2`)
    expect(text).toContain(
      'Its documents name the contract or award number HC-2027-014, and your workspace already has an engagement with that number:'
    )
  })

  it('quotes the number as the documents write it, and as it is saved when that differs', () => {
    const { text } = reply('award-duplicate', {
      duplicate: {
        id: 'e-2',
        name: 'Youth Workforce Pathways',
        funder: null,
        number: 'HC-2027-014',
        read: 'hc 2027-014',
      },
    })
    expect(text).toContain(
      'Its documents name the contract or award number hc 2027-014, and your workspace already has an engagement with that number (saved as HC-2027-014):'
    )
    expect(text).toContain('- Number: HC-2027-014')
  })

  it('gives the exact subject a receipt takes, with each engagement code', () => {
    const { text } = reply('award-none')
    expect(text).toContain(
      'If this was a receipt, send it again to riverbend@receipts.example.org with this subject: Receipt HC-YOUTH. Use the code of the engagement it belongs to:'
    )
    expect(text).toContain(
      '- LCF-DIGITAL: Digital Skills for Adults (Lakeshore Community Foundation)'
    )
    expect(text).toContain('If this was an award, check that the award letter')
    expect(reply('award-none', { codes: [] }).text).toContain(
      'If this was a receipt, send it again to riverbend@receipts.example.org with the subject: Receipt'
    )
  })

  it('names the files that share a name and asks to rename them', () => {
    const { subject, text } = reply('award-same-names', { sameNames: ['scan.pdf'] })
    expect(subject).toBe('No engagement was made from your email')
    expect(text).toContain('more than one file with the same name')
    expect(text).toContain('- scan.pdf')
    expect(text).toContain(
      'Rename them so each file has its own name (for example scan-2.pdf), then send it again to riverbend@receipts.example.org with "award" in the subject.'
    )
  })

  it('tells every other reply how to start an engagement by email', () => {
    expect(confirmationEmail(base, APP).text).toContain('with "award" in the subject')
  })
})
