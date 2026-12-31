import {
  computeBudgetLines,
  countedTwice,
  countsOnBudget,
  participantPaySpend,
  payrollCovers,
  payrollRowKind,
} from './report-lines'

describe("the books' payroll transactions on the budget", () => {
  const wex = {
    payrollRow: true,
    account: '63103 Payroll Expenses:Salaries - Work Experience (WEX)',
  }
  const wexTaxes = {
    payrollRow: true,
    account: '63203 Payroll Expenses:Payroll Taxes:Work Experience (WEX) - Taxes',
  }
  const staff = { payrollRow: true, account: '63102 Payroll Expenses:Salaries - Employees' }
  const staffTaxes = {
    payrollRow: true,
    account: '63202 Payroll Expenses:Payroll Taxes:Employees - Taxes',
  }

  it('tells each kind from its account, as the import stores it', () => {
    expect([wex, wexTaxes, staff, staffTaxes].map(payrollRowKind)).toEqual([
      'participantPay',
      'participantTaxes',
      'staffPay',
      'staffTaxes',
    ])
  })

  it('counts until the match covers that kind on the month, then keeps it for reconciliation', () => {
    const covers = payrollCovers(
      [
        { monthlyReportId: 'r-sep', payrollKey: 'staff:s-1:2026-09-20:pay' },
        { monthlyReportId: 'r-sep', payrollKey: null },
      ],
      new Map([['r-sep', 3]])
    )
    const sep = covers.get('r-sep')
    // The participants' payments and the staff pay are the match's; their taxes are not covered yet.
    const kind = (k: string) => ({ payrollKind: k, excludedFromGrant: false })
    expect(countsOnBudget(kind('participant-pay'), sep)).toBe(false)
    expect(countsOnBudget(kind('staff-pay'), sep)).toBe(false)
    expect(countsOnBudget(kind('staff-taxes'), sep)).toBe(true)
    expect(countsOnBudget(kind('participant-taxes'), sep)).toBe(true)
    // A month the match has not covered: every books' payroll transaction counts.
    expect(countsOnBudget(kind('staff-pay'), covers.get('r-aug'))).toBe(true)
    // An ordinary line always counts.
    expect(countsOnBudget({ payrollKind: null, excludedFromGrant: false }, sep)).toBe(true)
    // An expense excluded from the grant (#116) counts nowhere, payroll or not.
    expect(countsOnBudget({ payrollKind: null, excludedFromGrant: true }, sep)).toBe(false)
  })

  it("hides the books' participant pay on a month with payments, whichever line holds it (#146)", () => {
    const budget = [
      { id: 'b-wex', reportLine: 'participant-wages', payroll: ['participant-taxes'] },
    ]
    const sep = payrollCovers([], new Map([['r-sep', 3]])).get('r-sep')
    // Participant pay set to Not linked: the payments land on no line, and the books' row, already proved by the
    // match, does not count again on the line it was imported to.
    expect(participantPaySpend(budget, 1200)).toEqual([])
    expect(countsOnBudget({ payrollKind: 'participant-pay', excludedFromGrant: false }, sep)).toBe(
      false
    )
    // Once a line holds it, the payments are the pay on that line, and the books' row is still hidden.
    const held = [{ ...budget[0]!, payroll: ['participant-pay', 'participant-taxes'] }]
    expect(participantPaySpend(held, 1200)).toEqual([
      { budgetLineId: 'b-wex', reportLine: 'participant-wages', allocatedAmount: 1200 },
    ])
    expect(countsOnBudget({ payrollKind: 'participant-pay', excludedFromGrant: false }, sep)).toBe(
      false
    )
    // A month with no payments: the books' row counts.
    const oct = payrollCovers([], new Map([['r-oct', 0]])).get('r-oct')
    expect(countsOnBudget({ payrollKind: 'participant-pay', excludedFromGrant: false }, oct)).toBe(
      true
    )
  })

  it('finds a payroll line typed on a month whose pay the match counts there too', () => {
    const cover = {
      staffPay: false,
      staffTaxes: false,
      participantPay: true,
      participantTaxes: false,
    }
    const typed = {
      payrollKey: null,
      payrollKind: null,
      account: '63103 Salaries - WEX',
      memo: 'Work experience wages',
    }
    expect(countedTwice(typed, cover)).toBe(true)
    // Staff pay the match has not written: not counted twice.
    expect(
      countedTwice(
        { ...typed, account: '60100 Salaries - Staff', memo: 'Coordinator wages' },
        cover
      )
    ).toBe(false)
    // Already kept for reconciliation, or the match's own line: never.
    expect(countedTwice({ ...typed, payrollKind: 'participant-pay' }, cover)).toBe(false)
    expect(countedTwice({ ...typed, payrollKey: 'participants:2026-09-20:taxes' }, cover)).toBe(
      false
    )
    expect(countedTwice({ ...typed, account: '60901 Rent Expense', memo: 'Rent' }, cover)).toBe(
      false
    )
  })
})

describe('a budget line spent to the cent', () => {
  it('has nothing left, not a hair over its budget', () => {
    // Fictional: two runs' pay that add up, in floating point, to a hair more than the approved amount.
    const [l] = computeBudgetLines(
      [{ id: 'b-1', name: 'Staff Salaries', reportLine: 'personnel', amount: '0.3' }],
      [{ budgetLineId: 'b-1', allocatedAmount: '0.1' }],
      [{ budgetLineId: 'b-1', allocatedAmount: '0.2' }]
    )
    expect(l!.remaining).toBe(0)
    expect(Object.is(l!.remaining, -0)).toBe(false)
    expect(l!.cumulative).toBe(0.3)
  })
})
