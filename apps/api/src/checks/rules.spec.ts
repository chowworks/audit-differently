import { booksBillsOf, dueDate, runRules, type RuleExpense, type RuleMonth } from './rules'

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

  it('flags a duplicate against this month and earlier months', () => {
    const found = codes(
      month({
        expenses: [expense({ id: 'e1' }), expense({ id: 'e2', itemNumber: 'T-2' })],
        earlierExpenses: [{ id: 'old', vendor: 'vendor a ', totalCost: 100, date: '2026-07-10' }],
      })
    )
    expect(found).toEqual(['duplicate-item', 'duplicate-item'])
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
    expect(found.map((f) => [f.severity, f.expenseId])).toEqual([['info', 'e2']])
    expect(found[0]!.message).toContain('kept as a separate purchase: A second order')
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
    expect(found.map((f) => [f.severity, f.expenseId])).toEqual([
      ['info', 'e2'],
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
