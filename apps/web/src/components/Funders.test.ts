import { describe, expect, it } from 'vitest'
import {
  amountsFromPercents,
  blankFunder,
  cleanFunders,
  funderContacts,
  funderNames,
  funderProblems,
  funderProblemWords,
  fundersOf,
  sameFunders,
  settlePercents,
  submittedTo,
  type AwardFunder,
} from '@ad/types'
import {
  fixLine,
  funderFieldNames,
  loneFunderNotes,
  totalsLine,
  withAmount,
  withPercent,
  withShare,
} from './Funders'

const funder = (id: string, f: Partial<AwardFunder> = {}): AwardFunder => ({
  ...blankFunder(id),
  name: `Funder ${id}`,
  ...f,
})
const two = [
  funder('a', { name: 'Harbor Board', percent: 60, amount: 60000 }),
  funder('b', { name: 'City Fund', percent: 40, amount: 40000 }),
]

describe('an award of one funder', () => {
  it("reads the engagement's own text, with the award's number, amount and terms", () => {
    expect(
      fundersOf({
        funders: [],
        funder: 'Harbor Board',
        funderContact: 'Dana Reyes <dana@example.org>',
        number: 'DEMO-1',
        awardAmount: '125000.00',
        indirectTerms: 'none',
      })
    ).toEqual([
      {
        ...blankFunder('funder-1'),
        name: 'Harbor Board',
        contactName: 'Dana Reyes',
        contactEmail: 'dana@example.org',
        awardNumber: 'DEMO-1',
        amount: 125000,
        percent: 100,
        indirectRate: 'none',
      },
    ])
    expect(fundersOf({ funder: null, awardAmount: 5 })).toEqual([])
  })

  it('reads the name and email however the contact was written', () => {
    const read = (funderContact: string) => {
      const f = fundersOf({ funder: 'Harbor Board', funderContact })[0]!
      return [f.contactName, f.contactEmail]
    }
    expect(read('dana@example.org')).toEqual([null, 'dana@example.org'])
    expect(read('Reyes, Dana (dana@mail.example.org)')).toEqual([
      'Reyes, Dana',
      'dana@mail.example.org',
    ])
    expect(read('Write to dana@example.org.')).toEqual(['Write to', 'dana@example.org'])
    expect(read('Dana Reyes Jr.')).toEqual(['Dana Reyes Jr.', null])
  })

  it('takes the email out of the middle of a contact without leaving its brackets behind', () => {
    const read = (funderContact: string) => {
      const f = fundersOf({ funder: 'Harbor Board', funderContact })[0]!
      return [f.contactName, f.contactEmail]
    }
    expect(read('Dana Reyes (dana@example.org), Program Officer')).toEqual([
      'Dana Reyes, Program Officer',
      'dana@example.org',
    ])
    expect(read('Dana Reyes <dana@example.org> or the front desk')).toEqual([
      'Dana Reyes or the front desk',
      'dana@example.org',
    ])
  })

  it("is not refused for the length of the award's own number and terms", () => {
    const long = { funder: 'Harbor Board', number: 'n'.repeat(250), indirectTerms: 'x'.repeat(250) }
    expect(funderProblemWords(fundersOf(long), 100)).toEqual([])
    expect(
      funderProblems([{ ...two[0]!, indirectRate: 'x'.repeat(250) }, two[1]!], 100000).rows[0]
    ).toEqual({ indirectRate: 'At most 200 characters' })
  })

  it('is unchanged until one of its own facts is', () => {
    const old = fundersOf({ funder: 'Harbor Board', funderContact: 'c'.repeat(300), number: 'N-1' })
    expect(sameFunders(old, [{ ...old[0]! }])).toBe(true)
    expect(sameFunders(old, [{ ...old[0]!, city: 'Dover' }])).toBe(false)
  })

  it('says what becomes of its own award number and rate once it is the only one', () => {
    const left = { ...two[1]!, awardNumber: 'CF-1', indirectRate: '5%' }
    expect(loneFunderNotes(left, { number: '', indirectTerms: '5%' })).toEqual([
      "CF-1 will become the award's contract number.",
    ])
    expect(loneFunderNotes(left, { number: 'EX-9', indirectTerms: 'none' })).toEqual([
      "City Fund's award number, CF-1, will not be kept: the award's contract number is EX-9.",
      "City Fund's indirect rate, 5%, will not be kept: the award's indirect terms are none.",
    ])
    expect(loneFunderNotes(two[1]!, { number: 'EX-9', indirectTerms: '' })).toEqual([])
  })

  it('stays quick on a very long contact built to stall a pattern', () => {
    const started = performance.now()
    for (const text of [
      '!.'.repeat(20000),
      `!@${'!.'.repeat(20000)}@`,
      `a${'\t'.repeat(40000)}a`,
    ]) {
      fundersOf({ funder: 'Harbor Board', funderContact: text })
      funderProblems([{ ...two[0]!, contactEmail: text }], 100000)
    }
    expect(performance.now() - started).toBeLessThan(500)
  })

  it('keeps no share of its own, and is asked for none', () => {
    expect(cleanFunders([two[0]])).toEqual([{ ...two[0], percent: null, amount: null }])
    expect(cleanFunders([blankFunder('a')])).toEqual([])
    expect(funderFieldNames([blankFunder('a')], 100)).toEqual([])
    // Cleared: what is left on the row is the award's own.
    const [shown] = fundersOf({ funder: 'Harbor Board', number: 'N-1', awardAmount: 100 })
    expect(funderFieldNames([{ ...shown!, name: '' }], 100)).toEqual([])
    expect(funderFieldNames([{ ...blankFunder('a'), city: 'Dover' }], 100)).toEqual([
      'Funding organization',
    ])
  })
})

describe('an award of several funders', () => {
  it('gives the rounding to the largest share, so a very small one can be saved', () => {
    let list = [funder('a'), funder('b'), funder('c')]
    ;[50005, 49985, 10].forEach((amount, i) => {
      list = withShare(list, i, withAmount(list[i]!, amount, 100000), 100000, null).funders
    })
    expect(list.map((f) => f.percent)).toEqual([50, 49.99, 0.01])
    expect(funderProblemWords(list, 100000)).toEqual([])
    const ten = Array.from({ length: 10 }, (_, i) =>
      funder(`t${i}`, { percent: i < 9 ? 11.11 : 0.01 })
    )
    const split = amountsFromPercents(ten, 300.1)
    expect(split.at(-1)!.amount).toBe(0.03)
    expect(funderProblemWords(split, 300.1)).toEqual([])
  })

  it('refuses an amount well off its percentage, however large the award', () => {
    const off = [
      { ...two[0]!, percent: 50, amount: 499500 },
      { ...two[1]!, percent: 50, amount: 500500 },
    ]
    expect(funderProblems(off, 1000000).rows[0]!.percent).toBe(
      '$499,500.00 is 49.95% of the award, not 50%'
    )
  })

  it('reads an award of $0, or a blank figure, as not entered yet', () => {
    expect(funderProblems(two, 0).rows[0]).toEqual({
      amount: 'Enter the award amount first, or clear this',
    })
    expect(cleanFunders([{ ...two[0], amount: '  ' }, two[1]])[0]!.amount).toBeNull()
  })

  it('accepts shares that total the award, and names them together', () => {
    expect(funderProblemWords(two, 100000)).toEqual([])
    expect(funderNames([...two, funder('c')])).toBe('Harbor Board, City Fund and Funder c')
    expect(submittedTo(['Harbor Board', 'City Fund'])).toBe('Harbor Board & City Fund')
    expect(submittedTo(['Harbor Board', 'City Fund', 'Elm Trust'])).toBe(
      'Harbor Board, City Fund & Elm Trust'
    )
    expect(
      funderContacts([{ ...two[0]!, contactName: 'Dana', contactEmail: 'd@example.org' }])
    ).toBe('Dana, d@example.org')
  })

  it('refuses percentages that miss 100%, amounts that miss the award, and a share that contradicts its amount', () => {
    const off = [two[0]!, { ...two[1]!, percent: 30, amount: 30000 }]
    expect(funderProblems(off, 100000)).toMatchObject({
      percentTotal: 'The percentages total 90%; they must total 100%',
      amountTotal: 'The amounts total $90,000.00; the award is $100,000.00',
    })
    const swapped = [
      { ...two[0]!, amount: 40000 },
      { ...two[1]!, amount: 60000 },
    ]
    expect(funderProblems(swapped, 100000).rows[0]!.percent).toBe(
      '$40,000.00 is 40% of the award, not 60%'
    )
  })

  it('takes percentages alone until the award amount is known', () => {
    const early = two.map((f) => ({ ...f, amount: null }))
    expect(funderProblemWords(early, null)).toEqual([])
    expect(funderFieldNames(early, 100000)).toEqual([
      'Amount committed (Harbor Board)',
      'Amount committed (City Fund)',
    ])
    expect(funderProblems(two, null).rows[0]!.amount).toMatch(/award amount first/)
  })

  it('refuses a missing or doubled name and a contact email that is not one', () => {
    const rows = funderProblems(
      [
        { ...two[0]!, contactEmail: 'dana' },
        { ...two[1]!, name: 'harbor board' },
      ],
      100000
    ).rows
    expect(rows[0]!.contactEmail).toMatch(/email address/)
    expect(rows[1]!.name).toMatch(/already on the list/)
  })

  it('gives the second of two funders what is left, following each keystroke', () => {
    const blank = [funder('a'), funder('b')]
    const six = withShare(blank, 0, withPercent(blank[0]!, 6, 100000), 100000, null)
    expect(six.funders[1]).toMatchObject({ percent: 94, amount: 94000 })
    const sixty = withShare(
      six.funders,
      0,
      withPercent(six.funders[0]!, 60, 100000),
      100000,
      six.auto
    )
    expect(sixty.funders[1]).toMatchObject({ percent: 40, amount: 40000 })
    const byAmount = withShare(blank, 0, withAmount(blank[0]!, 200000, 300000), 300000, null)
    expect(byAmount.funders[1]).toMatchObject({ percent: 33.33, amount: 100000 })
  })

  it('never overwrites a share that was typed, and takes a filled one back when nothing is left', () => {
    const typed = [funder('a'), funder('b', { percent: 30, amount: 30000 })]
    const kept = withShare(typed, 0, withPercent(typed[0]!, 60, 100000), 100000, null)
    expect(kept.funders[1]).toMatchObject({ percent: 30, amount: 30000 })
    const filled = withShare(two, 0, withPercent(two[0]!, 60, 100000), 100000, 'b')
    const own = withShare(
      filled.funders,
      1,
      withPercent(filled.funders[1]!, 25, 100000),
      100000,
      filled.auto
    )
    expect(own.funders[0]).toMatchObject({ percent: 60 })
    expect(own.auto).toBeNull()
    const cleared = withShare(two, 0, withPercent(two[0]!, null, 100000), 100000, 'b')
    expect(cleared.funders[1]).toMatchObject({ percent: null, amount: null })
    const three = [funder('a'), funder('b'), funder('c')]
    const more = withShare(three, 0, withPercent(three[0]!, 50, 100000), 100000, null)
    expect(more.funders[1]!.percent).toBeNull()
  })

  it('fills the percentage from the amount and back, and splits thirds to the cent', () => {
    expect(withPercent(funder('a'), 25, 80000).amount).toBe(20000)
    expect(withAmount(funder('a'), 20000, 80000).percent).toBe(25)
    expect(withPercent(funder('a'), 25, null).amount).toBeNull()
    const thirds = [33.34, 33.33, 33.33].map((percent, i) => funder(`t${i}`, { percent }))
    const split = amountsFromPercents(thirds, 100000.01)
    expect(funderProblemWords(split, 100000.01)).toEqual([])
    const ten = Array.from({ length: 7 }, (_, i) =>
      funder(`s${i}`, { percent: i < 6 ? 14.29 : 14.26 })
    )
    expect(funderProblemWords(amountsFromPercents(ten, 100000), 100000)).toEqual([])
  })

  it('accepts equal thirds entered as amounts, the last taking the leftover hundredth', () => {
    let list = [funder('a'), funder('b'), funder('c')]
    ;[33333.33, 33333.33, 33333.34].forEach((amount, i) => {
      list = withShare(list, i, withAmount(list[i]!, amount, 100000), 100000, null).funders
    })
    expect(list.map((f) => f.percent)).toEqual([33.33, 33.33, 33.34])
    expect(list.map((f) => f.amount)).toEqual([33333.33, 33333.33, 33333.34])
    expect(funderProblemWords(list, 100000)).toEqual([])
    // A share that is really missing is never filled in.
    const short = [
      funder('a', { percent: 60, amount: 60 }),
      funder('b', { percent: 30, amount: 40 }),
    ]
    expect(settlePercents(short, 100)).toEqual(short)
  })

  it('rounds a typed amount to cents, so the screen checks what will be saved', () => {
    let list = [funder('a'), funder('b'), funder('c')]
    ;[33.334, 33.334, 33.332].forEach((amount, i) => {
      list = withShare(list, i, withAmount(list[i]!, amount, 100), 100, null).funders
    })
    expect(list.map((f) => f.amount)).toEqual([33.33, 33.33, 33.33])
    expect(funderProblemWords(list, 100)).toContain(
      'The amounts total $99.99; the award is $100.00'
    )
  })

  it('accepts what "Work out the amounts" gives on a small award', () => {
    const ten = Array.from({ length: 10 }, (_, i) => funder(`t${i}`, { percent: 10 }))
    expect(funderProblemWords(amountsFromPercents(ten, 10.01), 10.01)).toEqual([])
  })

  it('says what the totals miss once, and names the fields to fix in one line', () => {
    const off = [two[0]!, { ...two[1]!, percent: 30, amount: 30000 }]
    expect(totalsLine(off, 100000)).toBe(
      'Total 90% · $90,000.00 of $100,000.00 · 10% still to assign'
    )
    expect(totalsLine([two[0]!, { ...two[1]!, amount: 39990 }], 100000)).toBe(
      'Total 100% · $99,990.00 of $100,000.00 · $10.00 still to assign'
    )
    expect(totalsLine(two, 100000)).toBe('Total 100% · $100,000.00 of $100,000.00 ✓')
    expect(fixLine(funderFieldNames(off, 100000))).toBe(
      "Fill in or fix the funders' total before saving"
    )
    expect(fixLine(['Name', 'Ends', 'City'])).toBe(
      'Fill in or fix Name, Ends and City before saving'
    )
  })
})
