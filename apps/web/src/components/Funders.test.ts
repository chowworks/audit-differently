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
  type AwardFunder,
} from '@ad/types'
import { funderFieldNames, withAmount, withPercent, withShare } from './Funders'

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
    expect(funderFieldNames([{ ...blankFunder('a'), city: 'Dover' }], 100)).toEqual([
      'Funding organization',
    ])
  })
})

describe('an award of several funders', () => {
  it('accepts shares that total the award, and names them together', () => {
    expect(funderProblemWords(two, 100000)).toEqual([])
    expect(funderNames([...two, funder('c')])).toBe('Harbor Board, City Fund and Funder c')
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
    expect(funderProblems(swapped, 100000).rows[0]!.percent).toBe('$40,000.00 is 40% of the award')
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
})
