import {
  booksBillsOf,
  dueDate,
  runRules,
  type RuleExpense,
  type RuleMonth,
  type RuleOther,
} from './rules'
import { sharePercent } from '@ad/types'

const expense = (overrides: Partial<RuleExpense> = {}): RuleExpense => ({
  id: 'e1',
  itemNumber: 'T-1',
  date: '2026-07-10',
  vendor: 'Vendor A',
  totalCost: 100,
  allocatedAmount: 100,
  allocationType: 'direct',
  reportLine: 'program-costs',
  budgetLineId: 'bl-supplies',
  documents: ['invoice', 'payment'],
  ...overrides,
})

const month = (overrides: Partial<RuleMonth> = {}): RuleMonth => ({
  period: '2026-07',
  contractStart: '2026-07-01',
  contractEnd: '2027-06-30',
  dueDay: 12,
  budget: { 'program-costs': 1000, wex: 500, indirect: 0 },
  previouslyBilled: {},
  budgetLines: [{ id: 'bl-supplies', name: 'Supplies', amount: 1000, previouslyBilled: 0 }],
  expenses: [expense()],
  ...overrides,
})

const codes = (m: RuleMonth) => runRules(m).map((f) => f.code)

describe('runRules', () => {
  it('passes a complete direct expense', () => {
    expect(runRules(month())).toEqual([])
  })

  it('blocks a non-payroll expense without an invoice or proof of payment', () => {
    expect(codes(month({ expenses: [expense({ documents: [] })] }))).toEqual([
      'missing-invoice',
      'missing-proof-of-payment',
    ])
  })

  it("names a books line's bills that have no receipt, without blocking the line (owner's decision, 2026-11-12)", () => {
    const bills = booksBillsOf([
      {
        transactionId: 'T1',
        date: '2026-07-02',
        vendor: 'PayPeople',
        amount: 200,
        documentId: 'd1',
        dropped: false,
      },
      {
        transactionId: 'T2',
        date: '2026-07-09',
        vendor: 'PayPeople',
        amount: 46.81,
        documentId: null,
        dropped: false,
      },
      {
        transactionId: 'T3',
        date: '2026-07-16',
        vendor: 'PayPeople',
        amount: 10,
        documentId: null,
        dropped: true,
      },
    ])
    expect(bills).toEqual({
      bills: 2,
      billsWithoutReceipt: [{ transactionId: 'T2', vendor: 'PayPeople', amount: 46.81 }],
      // Saved before payments were kept: none said missing.
      billsWithoutPayment: [],
    })
    const found = runRules(month({ expenses: [expense({ fromBooks: true, ...bills })] }))
    expect(found.map((f) => [f.code, f.severity])).toEqual([['bills-without-receipt', 'attention']])
    expect(found[0]!.message).toBe(
      "T-1 (Vendor A, $100.00): 1 of 2 bills have a receipt. No receipt for T2 (PayPeople, $46.81): find it, or drop the bill on the month's expenses."
    )
    // With no receipt at all, the line wants its invoice as any line does.
    expect(
      codes(month({ expenses: [expense({ fromBooks: true, ...bills, documents: ['payment'] })] }))
    ).toEqual(['missing-invoice'])
    // A line saved before bills were kept reads as it did.
    expect(booksBillsOf(null)).toEqual({})
  })

  it("holds a books line whose bills have no payment found, naming them (owner's decision, 2026-11-12)", () => {
    const paid = { documentId: 'bank', page: 1, text: '07/02 ACH PAYPEOPLE 100.00' }
    const bills = booksBillsOf([
      {
        transactionId: 'T1',
        date: '2026-07-02',
        vendor: 'PayPeople',
        amount: 100,
        documentId: 'r1',
        payment: paid,
        dropped: false,
      },
      {
        transactionId: 'T2',
        date: '2026-07-09',
        vendor: 'PayPeople',
        amount: 46.81,
        documentId: 'r2',
        payment: null,
        dropped: false,
      },
      {
        transactionId: 'T3',
        date: '2026-07-16',
        vendor: 'PayPeople',
        amount: 10,
        documentId: null,
        payment: null,
        dropped: true,
      },
    ])
    expect(bills.billsWithoutPayment).toEqual([
      { transactionId: 'T2', vendor: 'PayPeople', amount: 46.81 },
    ])
    const found = runRules(
      month({
        expenses: [expense({ fromBooks: true, ...bills, documents: ['invoice', 'payment'] })],
      })
    )
    expect(found.map((f) => [f.code, f.severity])).toEqual([['bills-without-payment', 'blocker']])
    expect(found[0]!.message).toBe(
      "T-1 (Vendor A, $100.00): 1 of 2 bills have a payment found. No payment for T2 (PayPeople, $46.81): find its statement line, or drop the bill on the month's expenses."
    )
    // With no payment at all, the line wants its proof of payment as any line does.
    expect(
      codes(month({ expenses: [expense({ fromBooks: true, ...bills, documents: ['invoice'] })] }))
    ).toEqual(['missing-proof-of-payment'])
  })

  it('wants a timesheet and a register on payroll lines, not an invoice', () => {
    const found = codes(
      month({ expenses: [expense({ reportLine: 'wex', documents: ['payment'] })] })
    )
    expect(found).toEqual(['missing-timesheet', 'missing-register'])
  })

  it('says when a payroll line typed on the month is pay the match counts too', () => {
    const [f] = runRules(
      month({ expenses: [expense({ countedTwice: 'participant pay' })] })
    ).filter((x) => x.code === 'payroll-counted-twice')
    expect(f).toMatchObject({ severity: 'attention', expenseId: 'e1' })
    expect(f!.message).toContain('already counts this participant pay on the month')
  })

  it('checks a line the payroll match wrote as payroll, whatever budget line it is on', () => {
    // Staff pay on Program Costs, as a contract that budgets staff there: a timesheet and a register, never an invoice.
    const found = codes(
      month({
        expenses: [expense({ fromPayroll: true, documents: ['payment'] })],
      })
    )
    expect(found).toEqual(['missing-timesheet', 'missing-register'])
  })

  it('wants the calculation on an allocated expense and refuses a share above the total', () => {
    const found = codes(
      month({
        expenses: [expense({ allocationType: 'payroll', totalCost: 100, allocatedAmount: 120 })],
      })
    )
    expect(found).toEqual(['missing-allocation', 'allocation-exceeds-total'])
  })

  it('flags dates outside the contract, and far from the month as attention', () => {
    expect(codes(month({ expenses: [expense({ date: '2026-06-30' })] }))).toEqual([
      'date-outside-contract',
    ])
    expect(
      codes(
        month({
          period: '2026-10',
          expenses: [expense({ date: '2026-07-10' })],
        })
      )
    ).toEqual(['date-far-from-period'])
  })

  it('names the extended dates when the award has a grace period (#92)', () => {
    const [f] = runRules(
      month({
        contractStart: '2026-06-01',
        grace: true,
        expenses: [expense({ date: '2026-05-31' })],
      })
    )
    expect(f!.code).toBe('date-outside-contract')
    expect(f!.message).toContain(
      "outside the award's dates with its grace period, 2026-06-01 to 2027-06-30"
    )
    expect(
      codes(
        month({
          contractStart: '2026-06-01',
          grace: true,
          expenses: [expense({ date: '2026-06-30' })],
        })
      )
    ).not.toContain('date-outside-contract')
  })

  it('does not call a grace-dated expense far from the first month, only from another month (#92)', () => {
    const graced = {
      contractStart: '2026-05-02',
      grace: true,
      awardStart: '2026-07-01',
      awardEnd: '2027-06-30',
      expenses: [expense({ date: '2026-05-02' })],
    }
    expect(codes(month({ ...graced, period: '2026-07' }))).toEqual([])
    expect(codes(month({ ...graced, period: '2026-10' }))).toEqual(['date-far-from-period'])
  })

  it('notices an overhead line on program costs when indirect is not budgeted', () => {
    const found = runRules(month({ expenses: [expense({ memo: '10% General & Administrative' })] }))
    expect(found.map((f) => f.code)).toEqual(['indirect-as-direct'])
    expect(found[0].severity).toBe('attention')
  })

  it('reports a budget overrun once per budget line, as the contract approved it', () => {
    const found = runRules(
      month({
        budgetLines: [{ id: 'bl-supplies', name: 'Supplies', amount: 1000, previouslyBilled: 950 }],
        expenses: [
          expense({ allocatedAmount: 30, totalCost: 30 }),
          expense({
            id: 'e2',
            itemNumber: 'T-2',
            allocatedAmount: 30,
            totalCost: 30,
            date: '2026-07-11',
          }),
        ],
      })
    )
    expect(found).toEqual([
      expect.objectContaining({
        code: 'budget-overrun',
        message: 'Supplies: spent $1010.00 to date, over the budget $1000.00 by $10.00.',
      }),
    ])
  })

  it('blocks an expense spent against no budget line', () => {
    const found = runRules(month({ expenses: [expense({ budgetLineId: null })] }))
    expect(found).toEqual([
      expect.objectContaining({
        code: 'no-budget-line',
        severity: 'blocker',
        expenseId: 'e1',
        message: expect.stringContaining('choose the budget line it is spent against'),
      }),
    ])
  })

  it('blocks a month whose payroll has no clear budget line', () => {
    const found = runRules(
      month({
        payrollUnclear: [
          {
            label: 'Staff pay',
            choices: ['Staff Salaries', 'Personnel'],
            engagement: 'Youth Jobs',
            workspace: 'Riverbend',
          },
          {
            label: 'Participant taxes',
            choices: [],
            engagement: 'Youth Jobs',
            workspace: 'Riverbend',
          },
        ],
      })
    )
    expect(found).toEqual([
      expect.objectContaining({
        code: 'payroll-line-unclear',
        severity: 'blocker',
        message:
          'Workspace configuration issue: Staff pay maps to both "Staff Salaries" and "Personnel" on Youth Jobs. Fix it in Workspace Settings > Configuration Data > Map Payroll Budget Line Items: press Choose beside Youth Jobs and pick one.',
      }),
      expect.objectContaining({
        message:
          'Workspace configuration issue: Participant taxes maps to no budget line on Youth Jobs. Fix it in Workspace Settings > Configuration Data > Map Payroll Budget Line Items: press Choose beside Youth Jobs and pick one.',
      }),
    ])
  })

  it('warns, without blocking, of payroll set to Not linked to a Budget Line Item (#144)', () => {
    const found = runRules(
      month({
        payrollNotLinked: [
          {
            label: 'Participant pay',
            line: 'WEX',
            amount: 1250,
            engagement: 'Adult IT',
            workspace: 'Riverbend',
          },
          {
            label: 'Staff taxes and benefits',
            line: 'Staff Salaries',
            amount: null,
            engagement: 'Adult IT',
            workspace: 'Riverbend',
          },
        ],
      })
    )
    expect(found).toEqual([
      expect.objectContaining({
        code: 'payroll-not-linked',
        severity: 'attention',
        message:
          'Payroll Category: "Participant pay" is set in the workspace configuration as "Not linked" to a Budget Line Item. That leaves the $1250.00 charge for this month excluded from the budget. Change this in "Map Payroll Budget Line Items" workspace setting.',
      }),
      expect.objectContaining({
        message:
          'Payroll Category: "Staff taxes and benefits" is set in the workspace configuration as "Not linked" to a Budget Line Item. That leaves the charge for this month excluded from the budget. Change this in "Map Payroll Budget Line Items" workspace setting.',
      }),
    ])
  })

  it('blocks a month whose payroll match is out of date (#146)', () => {
    expect(runRules(month({ payrollRematch: true }))).toEqual([
      expect.objectContaining({
        code: 'payroll-rematch',
        severity: 'blocker',
        message:
          "Re-match needed: the budget line items for this month's payroll changed after the match. Use Re-match with same files on Month End Close.",
      }),
    ])
  })

  it('blocks a later month while an earlier one waits to be matched again (review of #152)', () => {
    expect(runRules(month({ payrollRematchEarlier: '2026-09' }))).toEqual([
      expect.objectContaining({
        code: 'payroll-rematch',
        severity: 'blocker',
        message:
          "Re-match needed first: September 2026 must be matched again before this month can be closed, since its payroll counts toward this month's totals.",
      }),
    ])
  })

  describe('records checked against each other (#204)', () => {
    const other = (
      o: Partial<RuleOther['record']> = {},
      extra: Partial<RuleOther> = {}
    ): RuleOther => ({
      record: {
        id: 'x1',
        itemNumber: 'R-7',
        vendor: 'Vendor A',
        date: '2026-07-10',
        totalCost: 100,
        allocatedAmount: 100,
        allocationType: 'direct',
        engagementId: 'eng-2',
        engagementName: 'Adult Reentry Workforce',
        reportId: 'rep-2',
        period: '2026-06',
        ...o,
      },
      payroll: false,
      files: [],
      ...extra,
    })
    const here = { engagementId: 'eng-1', engagementName: 'Coding Pathway', reportId: 'rep-1' }
    const file = (id: string, amount: number | null, sha = `sha-${id}`) => ({
      id,
      sha256: sha,
      fileName: `${id}.pdf`,
      amount,
      readBy: 'text',
    })

    it('flags both expenses of the same vendor, amount and date this month', () => {
      const found = codes(
        month({ here, expenses: [expense({ id: 'e1' }), expense({ id: 'e2', itemNumber: 'T-2' })] })
      )
      expect(found).toEqual(['duplicate-item', 'duplicate-item'])
    })

    it('flags the same invoice charged in full on another engagement, naming it and the file', () => {
      const [f] = runRules(
        month({
          here,
          expenses: [expense({ files: [file('d1', null, 'abc')] })],
          others: [
            other(
              { vendor: 'Other', totalCost: 480 },
              { files: [{ id: 'd9', sha256: 'abc', fileName: 'inv.pdf' }] }
            ),
          ],
        })
      )
      expect(f).toEqual(
        expect.objectContaining({
          code: 'duplicate-item',
          severity: 'attention',
          subject: 'dup:e1,x1|100.00/100.00,480.00/100.00|abc',
          message:
            'T-1: charged twice. The same file, d1.pdf, is the proof on R-7 (Adult Reentry Workforce, June 2026).',
        })
      )
      expect(f!.records!.expenses.map((x) => x.id)).toEqual(['e1', 'x1'])
      expect(f!.records!.how).toBe('file')
    })

    it('takes no copy excluded from the grant as a charge: it is paid with other money (#204)', () => {
      const found = codes(
        month({
          here,
          expenses: [expense({ vendor: 'Vendor A' })],
          others: [other({}, { excluded: true })],
        })
      )
      expect(found).not.toContain('duplicate-item')
    })

    it('shows the reason a copy on another month was kept with, there and here (#204)', () => {
      const [f] = runRules(
        month({
          here,
          expenses: [expense({ vendor: 'Vendor A' })],
          others: [other({}, { duplicateReason: 'Two printings, two invoices' })],
        })
      )
      expect(f).toMatchObject({ code: 'duplicate-item', severity: 'info' })
      expect(f!.message).toContain('kept as a separate purchase: Two printings, two invoices')
    })

    it('leaves a bill shared in parts to the shares check, not charged twice', () => {
      const bill = { key: 'same:vendor a|100.00|2026-07-10', total: 100, share: 60 }
      const found = codes(
        month({
          here,
          expenses: [
            expense({
              allocationType: 'usage',
              allocatedAmount: 60,
              documents: ['invoice', 'payment', 'allocation'],
              bill,
            }),
          ],
          others: [
            other(
              { allocationType: 'usage', allocatedAmount: 40 },
              { bill: { ...bill, share: 40 } }
            ),
          ],
        })
      )
      expect(found).toEqual([])
    })

    it("doesn't compare payroll across engagements: a person's pay is split across programs", () => {
      const found = codes(
        month({
          here,
          expenses: [
            expense({ fromPayroll: true, documents: ['timesheet', 'register', 'payment'] }),
          ],
          others: [other({}, { payroll: true })],
        })
      )
      expect(found).not.toContain('duplicate-item')
    })

    it("flags a bill whose shares don't add up to the whole, on every engagement", () => {
      const bill = { key: 'tx:T9|6100 Rent', total: 3000, share: 1200 }
      const f = runRules(
        month({
          here,
          expenses: [
            expense({
              allocationType: 'books',
              totalCost: 3000,
              allocatedAmount: 1200,
              vendor: 'Harbor',
              documents: ['invoice', 'payment', 'allocation'],
              bill,
            }),
          ],
          others: [
            other(
              { id: 'x2', allocationType: 'books', period: '2026-07' },
              { bill: { ...bill, share: 1050 } }
            ),
            other(
              { id: 'x3', allocationType: 'books', engagementId: 'eng-3', period: '2026-07' },
              { bill: { ...bill, share: 600 } }
            ),
          ],
        })
      ).find((x) => x.code === 'shares-not-whole')
      expect(f).toEqual(
        expect.objectContaining({
          code: 'shares-not-whole',
          subject: 'bill:tx:T9|6100 Rent|3000.00|e1=1200.00,x2=1050.00,x3=600.00',
          message:
            'T-1: the shares of this $3000.00 bill add up to 95% ($2850.00), on 3 engagements. $150.00 is on no engagement here.',
        })
      )
      expect(f!.records).toEqual(expect.objectContaining({ total: 3000, shares: 2850 }))
    })

    it('still counts a share excluded from the grant toward the whole bill (#204)', () => {
      const bill = { key: 'k', total: 100, share: 60 }
      const found = codes(
        month({
          here,
          expenses: [
            expense({
              allocationType: 'usage',
              allocatedAmount: 60,
              documents: ['invoice', 'payment', 'allocation'],
              bill,
            }),
          ],
          others: [
            other(
              { id: 'x2', allocationType: 'usage', allocatedAmount: 40 },
              { bill: { ...bill, share: 40 }, excluded: true }
            ),
          ],
        })
      )
      expect(found).not.toContain('shares-not-whole')
    })

    it('flags shares over the whole too', () => {
      const bill = { key: 'k', total: 100, share: 70 }
      const [f] = runRules(
        month({
          here,
          expenses: [
            expense({
              allocationType: 'usage',
              allocatedAmount: 70,
              documents: ['invoice', 'payment', 'allocation'],
              bill,
            }),
          ],
          others: [
            other({ allocationType: 'usage', vendor: 'Else' }, { bill: { ...bill, share: 40 } }),
          ],
        })
      )
      expect(f!.message).toBe(
        'T-1: the shares of this $100.00 bill add up to 110% ($110.00), on 2 engagements. $10.00 more than the bill is charged.'
      )
    })

    it('ties one decision to the whole group, the same on every month, and a third copy asks again', () => {
      const subjectOf = (m: RuleMonth) =>
        runRules(m).find((f) => f.code === 'duplicate-item')?.subject
      // A matches B by vendor, amount and date, and C by file: one group, one subject, whichever month asks.
      const a = expense({ id: 'a', files: [file('fa', null, 'shared')] })
      const fromA = subjectOf(
        month({
          here,
          expenses: [a],
          others: [
            other({ id: 'b' }),
            other(
              { id: 'c', vendor: 'Else', totalCost: 9 },
              { files: [{ id: 'fc', sha256: 'shared', fileName: 'c.pdf' }] }
            ),
          ],
        })
      )
      const fromB = subjectOf(
        month({
          here: { ...here, reportId: 'rep-2' },
          expenses: [expense({ id: 'b' })],
          others: [
            other({ id: 'a' }, { files: [{ id: 'fa', sha256: 'shared', fileName: 'a.pdf' }] }),
            other(
              { id: 'c', vendor: 'Else', totalCost: 9 },
              { files: [{ id: 'fc', sha256: 'shared', fileName: 'c.pdf' }] }
            ),
          ],
        })
      )
      expect(fromA).toMatch(/^dup:a,b,c\|/)
      expect(fromB).toBe(fromA)
      const withD = subjectOf(
        month({ here, expenses: [a], others: [other({ id: 'b' }), other({ id: 'd' })] })
      )
      expect(withD).toMatch(/^dup:a,b,d\|/)
      // What makes them one bill is part of it too: a changed amount asks again.
      const cheaper = subjectOf(
        month({
          here,
          expenses: [a],
          others: [other({ id: 'b', allocatedAmount: 60 }), other({ id: 'd' })],
        })
      )
      expect(cheaper).not.toBe(withD)
    })

    it('never pairs two lines of one books transaction: one bill spread over accounts', () => {
      const found = codes(
        month({
          here,
          expenses: [
            expense({
              id: 'e1',
              totalCost: 40,
              allocatedAmount: 40,
              files: [file('d1', null, 'staples')],
              transactions: ['T7'],
            }),
          ],
          others: [
            other(
              { id: 'x1', totalCost: 60, allocatedAmount: 60, engagementId: 'eng-1' },
              {
                files: [{ id: 'd1', sha256: 'staples', fileName: 'staples.pdf' }],
                transactions: ['T7'],
              }
            ),
          ],
        })
      )
      expect(found).not.toContain('duplicate-item')
    })

    it('asks again about shares once any share changes, even when they add up to the same', () => {
      const bill = { key: 'k', total: 100, share: 50 }
      const subject = (share: number) =>
        runRules(
          month({
            here,
            expenses: [
              expense({
                allocationType: 'usage',
                allocatedAmount: 50,
                documents: ['invoice', 'payment', 'allocation'],
                bill,
              }),
            ],
            others: [
              other({ allocationType: 'usage', vendor: 'Else' }, { bill: { ...bill, share } }),
            ],
          })
        ).find((f) => f.code === 'shares-not-whole')?.subject
      expect(subject(0)).toBe('bill:k|100.00|e1=50.00,x1=0.00')
      expect(subject(100)).toBe('bill:k|100.00|e1=50.00,x1=100.00')
      expect(subject(0)).not.toBe(subject(100))
    })

    it('never says 100% of shares that are not the whole', () => {
      expect(sharePercent(99.99, 100)).toBe('99.99%')
      expect(sharePercent(95, 100)).toBe('95%')
      expect(sharePercent(99.5, 100)).toBe('99.5%')
    })

    it("flags a receipt whose read amount isn't the ledger's", () => {
      const [f] = runRules(
        month({
          here,
          expenses: [
            expense({ totalCost: 168.4, allocatedAmount: 168.4, files: [file('d1', 186.4)] }),
          ],
        })
      )
      expect(f).toEqual(
        expect.objectContaining({
          code: 'receipt-amount',
          severity: 'attention',
          message: 'T-1: the receipt says $186.40, the ledger $168.40. Check which is right.',
        })
      )
      expect(f!.records!.documents).toEqual([
        expect.objectContaining({ id: 'd1', amount: 186.4, ledger: 168.4 }),
      ])
    })

    it('compares the total of a books line saved before its bills were kept (#204)', () => {
      const found = (extra: object) =>
        runRules(
          month({
            here,
            expenses: [
              expense({
                fromBooks: true,
                totalCost: 168.4,
                allocatedAmount: 168.4,
                files: [file('d1', 186.4)],
                ...extra,
              }),
            ],
          })
        ).some((f) => f.code === 'receipt-amount')
      expect(found({})).toBe(true)
      // Its bills kept, each is compared with its own receipt, never the total.
      expect(
        found({ billReceipts: [{ transactionId: 'T1', amount: 186.4, documentId: 'd1' }] })
      ).toBe(false)
    })

    it('asks again when either side of a kept receipt comparison changes (#204)', () => {
      const subject = (ledger: number) =>
        runRules(
          month({
            here,
            expenses: [
              expense({ totalCost: ledger, allocatedAmount: ledger, files: [file('d1', 100)] }),
            ],
          })
        ).find((f) => f.code === 'receipt-amount')?.subject
      expect(subject(90)).toBe('receipt:d1=100.00/90.00')
      expect(subject(10)).toBe('receipt:d1=100.00/10.00')
    })

    it('passes receipts that add up to the total, and skips ones not read', () => {
      expect(
        codes(month({ expenses: [expense({ files: [file('a', 60), file('b', 40)] })] }))
      ).toEqual([])
      expect(codes(month({ expenses: [expense({ files: [file('a', null)] })] }))).toEqual([])
    })

    it("compares each books bill's receipt with that bill", () => {
      const found = runRules(
        month({
          expenses: [
            expense({
              fromBooks: true,
              files: [file('a', 200), file('b', 47.81)],
              billReceipts: [
                { transactionId: 'T1', amount: 200, documentId: 'a' },
                { transactionId: 'T2', amount: 46.81, documentId: 'b' },
              ],
            }),
          ],
        })
      )
      expect(found.map((f) => f.message)).toEqual([
        'T-1: the receipt says $47.81, the ledger $46.81. Check which is right.',
      ])
    })
  })

  it('shows a duplicate imported anyway as explained, with its reason, not asked about', () => {
    const found = runRules(
      month({
        expenses: [
          expense({ id: 'e1' }),
          expense({ id: 'e2', itemNumber: 'T-2', duplicateReason: 'A second order' }),
        ],
      })
    ).filter((f) => f.code === 'duplicate-item')
    // Each copy says so (#204), and the reason explains the pair from either side.
    expect(found.map((f) => [f.severity, f.expenseId])).toEqual([
      ['info', 'e1'],
      ['info', 'e2'],
    ])
    for (const f of found)
      expect(f.message).toContain('kept as a separate purchase: A second order')
  })

  it('shows a reason kept beside a line of the same day and amount, though the payee is written another way', () => {
    const found = runRules(
      month({
        expenses: [
          expense({ id: 'e1', vendor: 'ACME SUPPLY INC' }),
          expense({
            id: 'e2',
            itemNumber: 'T-2',
            vendor: 'Acme Supply',
            duplicateReason: 'Two orders',
          }),
        ],
      })
    ).filter((f) => f.code === 'duplicate-item')
    expect(found.map((f) => [f.severity, f.expenseId])).toEqual([['info', 'e2']])
    expect(found[0]!.message).toContain('ACME SUPPLY INC')
  })

  it('lets a reason explain one pair only, never a third copy alike', () => {
    const found = runRules(
      month({
        expenses: [
          expense({ id: 'e1', duplicateReason: 'A second order' }),
          expense({ id: 'e2', itemNumber: 'T-2' }),
          expense({ id: 'e3', itemNumber: 'T-3' }),
        ],
      })
    ).filter((f) => f.code === 'duplicate-item')
    // Only the line that carries the reason is explained; the other copies are still asked about.
    expect(found.map((f) => [f.severity, f.expenseId])).toEqual([
      ['info', 'e1'],
      ['attention', 'e2'],
      ['attention', 'e3'],
    ])
  })

  describe("a participant's pay", () => {
    // Fictional: the sample's September pay for Jordan Sample.
    const proof = (purpose: string, kind: string, words: string[] = []) =>
      ({ purpose, kind, words }) as never
    const pay = (proofs: never[]) => ({
      id: 'w1',
      label: 'Jordan Sample, 2026-09-07 to 2026-09-20',
      grossAmount: 280,
      start: '2026-09-07',
      end: '2026-09-20',
      proofs,
    })
    const highlights = {
      paystub: ['name', 'payPeriod', 'amount'],
      timesheet: ['row', 'name', 'payPeriod'],
      'payroll-register': ['payPeriod', 'payDate', 'amount'],
    } as never

    it('needs a timesheet, a register and a pay stub, like a staff payroll line', () => {
      const found = runRules(month({ wexPayments: [pay([])] }))
      expect(found.map((f) => [f.code, f.severity, f.wexPaymentId])).toEqual([
        ['missing-timesheet', 'blocker', 'w1'],
        ['missing-register', 'blocker', 'w1'],
        ['missing-proof-of-payment', 'blocker', 'w1'],
      ])
      expect(found[2]!.message).toBe(
        'Jordan Sample, 2026-09-07 to 2026-09-20 ($280.00): no pay stub or deposit advice attached.'
      )
    })

    it('passes proofs whose highlighted words show its pay and pay period', () => {
      const all = [
        proof('timesheet', 'timesheet', ['Jordan Sample | 09/07/2026 | 09/20/2026 | $280.00']),
        proof('register', 'payroll-register', ['09/07/2026', '09/20/2026']),
        proof('payment', 'paystub', ['Jordan', 'Sample', '09/07/2026', '09/20/2026', '$280.00']),
      ]
      expect(codes(month({ wexPayments: [pay(all)], highlights }))).toEqual([])
    })

    it('says when a highlighted proof does not show the pay or the pay period', () => {
      const found = runRules(
        month({
          wexPayments: [
            pay([
              proof('timesheet', 'timesheet', ['Jordan Sample | 09/07/2026 | 09/20/2026']),
              proof('register', 'payroll-register', ['09/21/2026']),
              proof('payment', 'paystub', [
                'Jordan',
                'Sample',
                '09/07/2026',
                '09/20/2026',
                '$300.00',
              ]),
            ]),
          ],
          highlights,
        })
      )
      expect(found.map((f) => [f.code, f.severity])).toEqual([
        ['proof-mismatch', 'attention'],
        ['proof-mismatch', 'attention'],
      ])
      expect(found.map((f) => f.message)).toEqual([
        "Jordan Sample, 2026-09-07 to 2026-09-20 ($280.00): the pay period was not found on its payroll register. Check the proof is this payment's.",
        "Jordan Sample, 2026-09-07 to 2026-09-20 ($280.00): $280.00 was not found on its pay stub. Check the proof is this payment's.",
      ])
    })

    it('reads only what the platform highlights, and nothing on a proof attached without highlights', () => {
      const bare = [
        proof('timesheet', 'timesheet'),
        proof('register', 'payroll-register'),
        proof('payment', 'paystub'),
      ]
      expect(codes(month({ wexPayments: [pay(bare)], highlights }))).toEqual([])
      const stub = [
        proof('timesheet', 'timesheet'),
        proof('register', 'payroll-register'),
        proof('payment', 'paystub', ['Jordan']),
      ]
      expect(
        codes(month({ wexPayments: [pay(stub)], highlights: { paystub: ['name'] } as never }))
      ).toEqual([])
    })
  })

  it("says when a staff line's bank line does not show its amount", () => {
    const line = expense({
      reportLine: 'staff-salaries',
      totalCost: 724.02,
      allocatedAmount: 724.02,
      documents: ['timesheet', 'register', 'payment'],
      proofs: [{ purpose: 'payment', kind: 'bank-statement', words: ['09/22', '712.00'] }],
    })
    expect(
      codes(month({ expenses: [line], highlights: { 'bank-statement': ['date', 'amount'] } }))
    ).toContain('proof-mismatch')
  })

  it("passes a staff line's bank line only when it shows its amount or is the debit of the run that paid it", () => {
    const line = (proof: { words: string[]; payRun?: boolean }) =>
      expense({
        reportLine: 'staff-salaries',
        totalCost: 2100,
        allocatedAmount: 2100,
        documents: ['timesheet', 'register', 'payment'],
        proofs: [{ purpose: 'payment', kind: 'bank-statement', ...proof }],
      })
    const found = (proof: { words: string[]; payRun?: boolean }) =>
      codes(
        month({ expenses: [line(proof)], highlights: { 'bank-statement': ['date', 'amount'] } })
      )
    // The pay run's one debit, matched to the run that paid it: its total is not the line's, and that is right.
    expect(found({ words: ['09/24', '$6,339.17'], payRun: true })).not.toContain('proof-mismatch')
    // The same larger amount, not matched as the run's debit, is no proof of this line's.
    expect(found({ words: ['09/24', '$6,339.17'] })).toContain('proof-mismatch')
    expect(found({ words: ['09/24', '$2,100.00'] })).not.toContain('proof-mismatch')
  })

  it("does not look for a match line's share on the pay stub, which shows the person's whole pay", () => {
    const found = (shareOfRun: boolean) =>
      codes(
        month({
          expenses: [
            expense({
              reportLine: 'staff-salaries',
              totalCost: 193.5,
              allocatedAmount: 193.5,
              documents: ['timesheet', 'register', 'payment'],
              fromPayroll: true,
              shareOfRun,
              proofs: [
                {
                  purpose: 'payment',
                  kind: 'paystub',
                  words: ['Gross Pay $1,250.00 Net Pay $980.12'],
                },
              ],
            }),
          ],
          highlights: { paystub: ['amount'] },
        })
      )
    expect(found(true)).not.toContain('proof-mismatch')
    // A line entered by hand with the stub attached: its amount is the pay, so the stub must show it.
    expect(found(false)).toContain('proof-mismatch')
  })

  it('computes the due date and notes a late submission', () => {
    expect(dueDate('2026-07', 12).toISOString()).toBe('2026-08-12T23:59:59.000Z')
    expect(codes(month({ submittedAt: '2026-08-13T09:00:00Z' }))).toEqual(['late-submission'])
    expect(codes(month({ submittedAt: '2026-08-12T09:00:00Z' }))).toEqual([])
  })

  it('warns, never blocks, while a budget line has no confirmed explanation (#115)', () => {
    const f = runRules(month({ unexplained: ['Supplies', 'Staff wages'] }))
    expect(f).toEqual([
      expect.objectContaining({
        code: 'line-not-explained',
        severity: 'attention',
        message: expect.stringContaining('Supplies, Staff wages'),
      }),
    ])
    expect(codes(month({ unexplained: [] }))).toEqual([])
  })
})
