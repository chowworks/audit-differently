import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common'
import type { AttachedDocument, ReportItem, SharedItemSnapshot } from '@ad/types'
import { codeHash, emailHint, newCode, newToken, sameHash, sha256, wellFormed } from './secrets'
import {
  parseCodeBody,
  parseExtendBody,
  parseFunderLinkBody,
  parseSharedLinkBody,
} from './shared-link-body'
import { formOf } from '../reports/reports.service'
import { codeEmail, linkEmail } from './shared-link-mail'
import { SharedLinksService, personalDocumentsOf, snapshotOf } from './shared-links.service'
import { scopeItems } from './shared-records.service'
import { linkCaller } from './shared-view.service'

const doc = (id: string, sensitivity: 'financial' | 'personal') =>
  ({
    purpose: 'proof',
    document: { id, sensitivity, kind: 'paystub', fileName: `${id}.pdf` },
  }) as unknown as AttachedDocument

const item = (key: string, date: string, documents: AttachedDocument[] = []): ReportItem => ({
  key,
  target: key.startsWith('wex') ? 'wex' : 'expense',
  id: key.split(':')[1],
  period: date.slice(0, 7),
  line: 'program-costs',
  date,
  payee: 'Northwind Supply',
  ref: '1',
  what: 'Supplies',
  amount: 12.5,
  documents,
  noteFirst: false,
  allocationType: null,
})

describe('shared link secrets', () => {
  it('makes tokens the API accepts, and turns away anything else before a lookup', () => {
    const t = newToken()
    expect(wellFormed(t)).toBe(true)
    expect(wellFormed(`${t}x`)).toBe(false)
    expect(wellFormed("' OR 1=1 --")).toBe(false)
    expect(wellFormed(null)).toBe(false)
  })

  it('makes six-digit codes, hashed with their own row so two rows never share a hash', () => {
    for (let n = 0; n < 50; n++) expect(newCode()).toMatch(/^\d{6}$/)
    expect(codeHash('a', '123456')).not.toEqual(codeHash('b', '123456'))
    expect(sameHash(codeHash('a', '123456'), codeHash('a', '123456'))).toBe(true)
    expect(sameHash(codeHash('a', '123456'), codeHash('a', '123457'))).toBe(false)
    expect(sameHash(sha256('x'), '')).toBe(false)
  })

  it('hints at the inbox without showing the address', () => {
    expect(emailHint('jordan@example.org')).toBe('jor•••@example.org')
    expect(emailHint('jo@example.org')).toBe('j•••@example.org')
  })
})

describe('a new link', () => {
  const ok = {
    recipientName: ' Pat Rivera ',
    recipientEmail: 'Pat@Example.org',
    from: '2026-07-01',
    to: '2026-07-31',
    items: ['expense:X1', 'wex:W1'],
  }
  it('reads the person, the dates and the transactions, ending in 7 days unless the owner chose a day', () => {
    const now = Date.parse('2026-12-22T12:00:00Z')
    expect(parseSharedLinkBody(ok, now)).toEqual({
      recipientName: 'Pat Rivera',
      recipientEmail: 'pat@example.org',
      from: '2026-07-01',
      to: '2026-07-31',
      items: ['expense:X1', 'wex:W1'],
      confirmPersonal: false,
      until: new Date(now + 7 * 86_400_000),
    })
    const until = '2026-12-31T04:59:59.000Z'
    expect(parseSharedLinkBody({ ...ok, until }, now).until.toISOString()).toBe(until)
    expect(() => parseSharedLinkBody({ ...ok, until: '2027-03-01T00:00:00Z' }, now)).toThrow(
      BadRequestException
    )
  })
  it('refuses a day that is not on the calendar', () => {
    expect(() => parseSharedLinkBody({ ...ok, from: '2026-13-01' })).toThrow(BadRequestException)
    expect(() => parseSharedLinkBody({ ...ok, to: '2026-02-30' })).toThrow(BadRequestException)
  })
  it('names every problem at once', () => {
    try {
      parseSharedLinkBody({
        recipientEmail: 'nope',
        from: '2026-08-01',
        to: '2026-07-01',
        items: [],
      })
      throw new Error('accepted')
    } catch (e) {
      expect(e).toBeInstanceOf(BadRequestException)
      const fields = JSON.stringify((e as BadRequestException).getResponse())
      for (const f of ['recipientName', 'recipientEmail', 'to', 'items'])
        expect(fields).toContain(f)
    }
  })
  it('takes only transaction keys the report uses', () => {
    expect(() => parseSharedLinkBody({ ...ok, items: ['document:D1'] })).toThrow(
      BadRequestException
    )
    expect(() => parseSharedLinkBody({ ...ok, items: ['expense:X1', 'expense:X1'] })).toThrow(
      BadRequestException
    )
  })
  it('reads a six-digit code, spaces aside', () => {
    expect(parseCodeBody({ code: '123 456' })).toBe('123456')
    expect(() => parseCodeBody({ code: '12345' })).toThrow(BadRequestException)
  })
  it('counts each personal document once, however many transactions hold it', () => {
    const items = [
      item('expense:X1', '2026-07-02', [doc('P1', 'personal'), doc('F1', 'financial')]),
      item('expense:X2', '2026-07-03', [doc('P1', 'personal'), doc('P2', 'personal')]),
    ]
    expect(personalDocumentsOf(items)).toBe(2)
    expect(snapshotOf(items[0])).toEqual({
      key: 'expense:X1',
      period: '2026-07',
      date: '2026-07-02',
      payee: 'Northwind Supply',
      ref: '1',
      amount: 12.5,
    })
  })
})

describe('the shared page', () => {
  it("shows only the chosen transactions that are on the report today, newest first; a reopened month's drop off", () => {
    const snaps = [
      { key: 'expense:X1' },
      { key: 'expense:X2' },
      { key: 'wex:W1' },
    ] as SharedItemSnapshot[]
    const today = [
      item('expense:X1', '2026-07-02'),
      item('expense:X3', '2026-07-09'),
      item('wex:W1', '2026-07-15'),
    ]
    expect(scopeItems(snaps, today).map((i) => i.key)).toEqual(['wex:W1', 'expense:X1'])
  })

  it("reads as an auditor of the link's workspace alone, named by the person's email", () => {
    const c = linkCaller(
      {
        id: 'L1',
        workspaceId: 'W1',
        recipientEmail: 'pat@example.org',
        recipientName: 'Pat',
      } as never,
      'Harbor Tech'
    )
    expect(c.workspaceIds).toEqual(['W1'])
    expect(c.memberships).toEqual([
      { workspaceId: 'W1', workspaceName: 'Harbor Tech', role: 'auditor' },
    ])
    expect(c.email).toBe('pat@example.org (shared link)')
  })

  it('emails the link and the code, never a record', () => {
    const m = linkEmail({
      to: 'pat@example.org',
      recipientName: 'Pat',
      sharedBy: 'owner@example.org',
      workspaceName: 'Harbor Tech',
      engagementName: 'Youth Jobs 2026',
      transactions: 3,
      url: 'https://app.example.org/shared/abc',
      expiresAt: new Date('2026-12-29T12:00:00Z'),
    })
    expect(m.subject).toBe('Harbor Tech shared 3 transactions with you')
    expect(m.text).toContain('https://app.example.org/shared/abc')
    expect(m.text).toContain('December 29, 2026')
    expect(codeEmail('012345', 'Harbor Tech').text).toContain('012345')
  })
})

describe('extending a link', () => {
  const now = Date.parse('2026-12-22T12:00:00Z')
  const day = 86_400_000

  it('takes the end the owner chose, up to 30 days ahead', () => {
    const until = new Date(now + 20 * day).toISOString()
    expect(parseExtendBody({ until }, now).toISOString()).toBe(until)
  })

  it('refuses a day that has passed, one too far ahead, or none', () => {
    for (const until of [
      new Date(now - day).toISOString(),
      new Date(now + 40 * day).toISOString(),
      'soon',
    ])
      expect(() => parseExtendBody({ until }, now)).toThrow(BadRequestException)
    expect(() => parseExtendBody({}, now)).toThrow(BadRequestException)
  })
})

describe('a new funder link', () => {
  const who = { recipientName: 'Dana Lee', recipientEmail: 'dana@example.org' }
  it('reads the months, oldest first', () => {
    expect(parseFunderLinkBody({ ...who, months: ['2026-08', '2026-07'] }).months).toEqual([
      '2026-07',
      '2026-08',
    ])
  })
  it('refuses no month, one twice or one that is not a month', () => {
    for (const months of [[], ['2026-07', '2026-07'], ['2026-13']])
      expect(() => parseFunderLinkBody({ ...who, months })).toThrow(BadRequestException)
  })
  it("lasts the system settings' days, and no longer than their most", () => {
    const now = Date.parse('2026-12-22T12:00:00Z')
    const day = 86_400_000
    const limits = { 'shared-link-days': 3, 'shared-link-max-days': 10 }
    const body = { ...who, months: ['2026-07'] }
    expect(parseFunderLinkBody(body, now, limits).until.getTime()).toBe(now + 3 * day)
    const late = new Date(now + 20 * day).toISOString()
    expect(() => parseFunderLinkBody({ ...body, until: late }, now, limits)).toThrow(
      BadRequestException
    )
  })
  it('emails the monthly reports by number', () => {
    const m = linkEmail({
      to: who.recipientEmail,
      recipientName: who.recipientName,
      sharedBy: 'owner@example.org',
      workspaceName: 'Harbor Tech',
      engagementName: 'Youth Jobs 2026',
      transactions: 0,
      months: 2,
      url: 'https://app.example.org/shared/abc',
      expiresAt: new Date('2026-12-29T12:00:00Z'),
    })
    expect(m.subject).toBe('Harbor Tech shared 2 monthly reports with you')
    expect(m.text).not.toContain('0 transactions')
  })
})

describe('sharing months with the funder', () => {
  const caller = (role: string) =>
    ({
      userId: 'u-1',
      displayName: 'Dana Okafor',
      email: 'dana@example.org',
      memberships: [{ workspaceId: 'W1', workspaceName: 'Harbor Tech', role }],
      workspaceIds: ['W1'],
    }) as never
  const input = {
    recipientName: 'Pat Rivera',
    recipientEmail: 'pat@example.org',
    confirmPersonal: false,
    until: new Date('2026-12-29T12:00:00Z'),
    months: ['2026-12'],
  }
  const setup = (sensitivity = 'financial', found = true) => {
    const create = jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({
      id: 'L1',
      workspaceId: 'W1',
      createdAt: new Date('2026-12-22T12:00:00Z'),
      turnedOffAt: null,
      ...data,
    }))
    const said: string[] = []
    const engagement = found
      ? { id: 'e-1', name: 'Youth Jobs', workspaceId: 'W1', workspace: { name: 'Harbor Tech' } }
      : null
    const send = jest.fn<Promise<boolean>, [string, { subject: string }]>(async () => true)
    const service = new SharedLinksService(
      {
        engagement: { findFirst: async () => engagement },
        user: { findMany: async () => [] },
      } as never,
      {
        finalReport: async () => ({
          months: ['2026-11', '2026-12'].map((period) => ({
            period,
            wexPayments: [],
            expenses: [
              {
                id: period,
                reportLine: 'program-costs',
                date: `${period}-10`,
                vendor: 'Northwind Supply',
                itemNumber: '1',
                allocatedAmount: 10,
                documents: [{ document: { id: `d-${period}`, sensitivity } }],
              },
            ],
          })),
        }),
      } as never,
      {
        change: async (
          _c: unknown,
          write: (tx: unknown) => Promise<unknown>,
          line: (l: unknown) => { description: string }
        ) => {
          const l = await write({ shareLink: { create } })
          said.push(line(l).description)
          return l
        },
      } as never,
      {
        app: () => 'https://app.example.org',
        appUrl: () => 'https://app.example.org',
        send,
      } as never
    )
    return { service, create, said, send }
  }

  it('keeps the months alone, to the last day of the last one, and emails the person', async () => {
    const { service, create, said, send } = setup()
    const r = await service.createForFunder(caller('owner'), 'e-1', input)
    expect(r.link).toMatchObject({
      kind: 'funder',
      months: ['2026-12'],
      from: '2026-12-01',
      to: '2026-12-31',
      items: [],
    })
    expect(create).toHaveBeenCalledTimes(1)
    expect(said[0]).toContain('monthly report of')
    expect(send.mock.calls[0][0]).toBe('pat@example.org')
    expect(send.mock.calls[0][1].subject).toContain('1 monthly report')
  })
  it('is for owners of the workspace alone', async () => {
    for (const role of ['bookkeeper', 'auditor']) {
      const { service, create } = setup()
      await expect(service.createForFunder(caller(role), 'e-1', input)).rejects.toBeInstanceOf(
        ForbiddenException
      )
      expect(create).not.toHaveBeenCalled()
    }
    await expect(
      setup('financial', false).service.createForFunder(caller('owner'), 'e-1', input)
    ).rejects.toBeInstanceOf(NotFoundException)
  })
  it('refuses a month that is not submitted', async () => {
    const { service, create } = setup()
    await expect(
      service.createForFunder(caller('owner'), 'e-1', { ...input, months: ['2026-10', '2026-12'] })
    ).rejects.toThrow('1 month you chose is not submitted now')
    expect(create).not.toHaveBeenCalled()
  })
  it('asks for the confirm tick before personal documents are shared', async () => {
    const { service, create } = setup('personal')
    await expect(service.createForFunder(caller('owner'), 'e-1', input)).rejects.toThrow(
      '1 personal document'
    )
    expect(create).not.toHaveBeenCalled()
    await service.createForFunder(caller('owner'), 'e-1', { ...input, confirmPersonal: true })
    expect(create.mock.calls[0][0].data.personalDocuments).toBe(1)
  })
  it('logs the calendar day the owner picked, not the next day in UTC', async () => {
    const now = Date.parse('2026-12-30T20:00:00Z')
    for (const raw of ['2027-01-06T23:59:59-05:00', '2027-01-06T23:59:59-08:00']) {
      const parsed = parseFunderLinkBody(
        {
          recipientName: 'Pat Rivera',
          recipientEmail: 'pat@example.org',
          months: ['2026-12'],
          until: raw,
        },
        now
      )
      const { service, said } = setup()
      await service.createForFunder(caller('owner'), 'e-1', parsed)
      expect(said[0]).toContain('until 2027-01-06')
    }
  })
})

describe("a month's form, as a funder sees it", () => {
  it('leaves out what the team keeps to itself', () => {
    const form = formOf(
      {
        period: '2026-07',
        tagTypes: [
          { key: 'source', appliesTo: ['engagement'] },
          { key: 'team', appliesTo: ['expense'] },
        ],
        lines: [],
        closingNote: 'team only',
        sentBackReason: 'team only',
        checks: ['team only'],
        engagement: {
          name: 'Youth Jobs',
          notes: 'team only',
          tags: ['source:state', 'team:internal'],
          workspace: { name: 'Harbor Tech', receiptsAddress: 'team only' },
        },
      } as never,
      'On the form',
      [{ line: 'Supplies', text: 'Bought early' }]
    )
    expect(JSON.stringify(form)).not.toContain('team only')
    expect(form.comments).toBe('On the form')
    expect(form.explanations).toEqual([{ line: 'Supplies', text: 'Bought early' }])
    expect(form.engagement.tags).toEqual(['source:state'])
  })
})
