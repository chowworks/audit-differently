import { describe, expect, it } from 'vitest'
import type { BudgetModificationDto } from '@ad/types'
import type { BudgetModificationRead } from '@ad/types'
import {
  addedChange,
  beforeAfter,
  emptyForm,
  movedOnto,
  filledBy,
  READ_DESCRIPTION,
  rowKeysAfterWrite,
  withoutRead,
  fieldsToFix,
  formFromRead,
  formOf,
  formProblems,
  inputOf,
  matchesModification,
  modificationNote,
  modificationsOfLine,
  parseChange,
  signedMoney,
  wizardStart,
} from './budget-modification'

const lines = [
  { id: 'b-1', name: 'Supplies' },
  { id: 'b-2', name: 'Rent' },
]

describe('a budget modification as typed (#93)', () => {
  it('reads a change as people type it, up or down', () => {
    expect(parseChange('')).toBeNull()
    expect(parseChange('  ')).toBeNull()
    expect(parseChange('+500')).toBe(500)
    expect(parseChange('-1,200.50')).toBe(-1200.5)
    expect(parseChange('$75')).toBe(75)
    expect(parseChange('.5')).toBe(0.5)
    expect(parseChange('12a')).toBeNaN()
    expect(parseChange('--3')).toBeNaN()
  })

  it('lets a draft go with only a date and description, and asks for the approval and a change to save', () => {
    const f = { ...emptyForm('2027-01-15'), description: 'Supplies increase' }
    expect(formProblems(f, lines, { saving: false, hasDocument: false })).toEqual({})
    const p = formProblems(f, lines, { saving: true, hasDocument: false })
    expect(p).toEqual({
      document: 'Attach the funder’s approval to save',
      lines: 'Change at least one line, or add one',
    })
    expect(fieldsToFix(p)).toEqual(['the funder’s approval', 'the changes'])
  })

  it('names every problem at once, beside its field', () => {
    const p = formProblems(
      {
        effectiveDate: '',
        description: ' ',
        changes: { 'b-1': 'abc' },
        added: [
          { key: 'n1', name: 'supplies ', reportLine: '', amount: '-5' },
          { key: 'n2', name: 'Printing', reportLine: 'program-costs', amount: '200' },
          { key: 'n3', name: 'printing', reportLine: 'program-costs', amount: '' },
        ],
      },
      lines,
      { saving: true, hasDocument: true }
    )
    expect(p).toEqual({
      effectiveDate: 'Enter the date the funder approved it',
      description: 'Say what the funder approved',
      'change:b-1': 'Enter an amount, like +500 or -1,200',
      'name:n1': 'The budget already has this line: change it above',
      'reportLine:n1': 'Choose its monthly report line',
      'amount:n1': 'Enter the amount the funder approved for it',
      'name:n3': 'This line is added twice',
      'amount:n3': 'Enter the amount the funder approved for it',
    })
    expect(fieldsToFix(p)).toEqual(['the date', 'the description', 'the changes', 'the new lines'])
  })

  it('sends only the lines with a change, and reads a draft back the way it was typed', () => {
    const f = {
      effectiveDate: '2027-01-15',
      description: ' Supplies increase ',
      changes: { 'b-1': '+500', 'b-2': '', 'b-3': '0' },
      added: [
        { key: 'n1', name: ' Printing ', reportLine: 'program-costs' as const, amount: '200' },
      ],
    }
    expect(inputOf(f, 'doc-1')).toEqual({
      effectiveDate: '2027-01-15',
      description: 'Supplies increase',
      documentId: 'doc-1',
      lines: [{ budgetLineId: 'b-1', delta: 500 }],
      newLines: [{ name: 'Printing', reportLine: 'program-costs', delta: 200 }],
    })
    const draft = {
      effectiveDate: '2027-01-15',
      description: 'Supplies increase',
      lines: [
        { budgetLineId: 'b-1', lineName: 'Supplies', newReportLine: null, delta: -250 },
        { budgetLineId: null, lineName: 'Printing', newReportLine: 'program-costs', delta: 200 },
      ],
    } as BudgetModificationDto
    expect(formOf(draft)).toEqual({
      effectiveDate: '2027-01-15',
      description: 'Supplies increase',
      changes: { 'b-1': '-250' },
      added: [{ key: 'saved-1', name: 'Printing', reportLine: 'program-costs', amount: '200' }],
    })
  })

  it('shows a change with its sign', () => {
    expect(signedMoney(500)).toBe('+$500.00')
    expect(signedMoney(-1200.5)).toBe('−$1,200.50')
  })

  it('fills the form from a contract modification read with AI, keeping what the person typed', () => {
    const typed = {
      ...emptyForm('2027-01-01'),
      description: 'Laptops for the spring cohort',
      changes: { 'b-2': '-100' },
    }
    let n = 0
    const { form, sources } = formFromRead(
      typed,
      {
        effectiveDate: '2027-03-15',
        description: 'Adds $20,000 for laptops',
        changes: [{ budgetLineId: 'b-1', delta: 20000, cite: { doc: 0, page: 1, quote: 'q1' } }],
        newLines: [{ name: 'Field trips', reportLine: null, delta: 3000, cite: null }],
        unplaceable: [],
        otherChanges: [],
      },
      () => `ai-${++n}`
    )
    expect(form).toEqual({
      effectiveDate: '2027-03-15',
      description: 'Laptops for the spring cohort',
      changes: { 'b-1': '+20000', 'b-2': '-100' },
      added: [{ key: 'ai-1', name: 'Field trips', reportLine: '', amount: '3000' }],
    })
    expect(sources).toEqual({ 'b-1': { doc: 0, page: 1, quote: 'q1' }, 'ai-1': null })
    // A new line the reader could not place still needs its report line before it saves.
    expect(formProblems(form, lines, { saving: true, hasDocument: true })).toEqual({
      'reportLine:ai-1': 'Choose its monthly report line',
    })
  })
})

describe('reading a modification again (#93, PR #175 review)', () => {
  const laptops: BudgetModificationRead = {
    effectiveDate: '2027-03-15',
    description: 'Adds $2,000 for laptops',
    changes: [],
    newLines: [{ name: 'Laptops', reportLine: 'program-costs', delta: 2000, cite: null }],
    unplaceable: [],
    otherChanges: [],
  }

  it('takes back the last reading first, so a change moved onto a line is not counted twice', () => {
    let n = 0
    const key = () => `ai-${++n}`
    // First reading: a new Laptops line.
    const start = emptyForm('2027-03-01')
    const first = formFromRead(start, laptops, key)
    let filled = filledBy(start, first.form, first.sources)
    // The person presses "Add to Supplies instead".
    const row = first.form.added[0]!.key
    const m = movedOnto(first.form, filled, row, 'b-1')
    const moved = m.form
    filled = m.filled
    expect(moved.changes).toEqual({ 'b-1': '+2000' })
    // Reading the same file again: Supplies' +2000 is taken back before Laptops is added again.
    const again = withoutRead(moved, filled)
    const second = formFromRead(again, laptops, key)
    expect(second.form.changes).toEqual({})
    expect(second.form.added.map((r) => [r.name, r.amount])).toEqual([['Laptops', '2000']])
  })

  it('keeps what the person typed, under and beside what was read', () => {
    const typed = { ...emptyForm('2027-03-01'), changes: { 'b-1': '+100', 'b-2': '-50' } }
    const read = formFromRead(
      typed,
      {
        ...laptops,
        changes: [{ budgetLineId: 'b-1', delta: 500, cite: null }],
        newLines: [],
      },
      () => 'x'
    )
    const filled = filledBy(typed, read.form, read.sources)
    expect(filled).toEqual({ 'b-1': '+100', [READ_DESCRIPTION]: '' })
    const back = withoutRead(read.form, filled)
    expect(back.changes).toEqual({ 'b-1': '+100', 'b-2': '-50' })
    expect(back.description).toBe('')
  })

  it('adds two changes as the form writes one', () => {
    expect(addedChange('+100', '2000')).toBe('+2100')
    expect(addedChange(null, '-250.5')).toBe('-250.5')
    expect(addedChange('0.1', '0.2')).toBe('+0.3')
  })

  it("follows a draft's new lines to the keys the server gives them, by name", () => {
    const before = {
      ...emptyForm('2027-03-01'),
      added: [
        { key: 'ai-1', name: 'Laptops', reportLine: 'program-costs' as const, amount: '2000' },
      ],
    }
    const after = { ...before, added: [{ ...before.added[0]!, key: 'saved-0', name: ' laptops ' }] }
    expect(rowKeysAfterWrite(before, after)).toEqual({ 'ai-1': 'saved-0' })
  })
})

describe('moving a new line onto an existing one (#93)', () => {
  it("keeps the person's own part of the line apart from what was read", () => {
    const f = {
      ...emptyForm('2027-03-01'),
      changes: { 'b-1': '+100' },
      added: [
        { key: 'ai-1', name: 'Laptops', reportLine: 'program-costs' as const, amount: '2000' },
      ],
    }
    const { form, filled } = movedOnto(f, { 'ai-1': null }, 'ai-1', 'b-1')
    expect(form.changes).toEqual({ 'b-1': '+2100' })
    expect(form.added).toEqual([])
    expect(filled).toEqual({ 'b-1': '+100' })
    expect(withoutRead(form, filled).changes).toEqual({ 'b-1': '+100' })
  })

  it("counts a line the person typed, moved onto a read line, as the person's", () => {
    const f = {
      ...emptyForm('2027-03-01'),
      changes: { 'b-1': '+500' },
      added: [{ key: 'own', name: 'Chairs', reportLine: 'program-costs' as const, amount: '300' }],
    }
    const { form, filled } = movedOnto(f, { 'b-1': null }, 'own', 'b-1')
    expect(form.changes).toEqual({ 'b-1': '+800' })
    expect(withoutRead(form, filled).changes).toEqual({ 'b-1': '+300' })
  })
})

describe('modifications in Manage Budget (#193)', () => {
  const mod = (over: Partial<BudgetModificationDto>): BudgetModificationDto => ({
    id: 'm-1',
    effectiveDate: '2026-03-04',
    description: 'Moves funds into Supplies for the spring cohort',
    status: 'saved',
    savedAt: '2026-03-05T10:00:00.000Z',
    createdByEmail: 'bookkeeper@example.com',
    document: { id: 'd-1', fileName: 'modification-2.pdf' },
    lines: [{ budgetLineId: 'b-1', lineName: 'Supplies', newReportLine: null, delta: 20000 }],
    total: 20000,
    ...over,
  })

  it('says the change with its date, or how many changed the line', () => {
    const one = mod({})
    const two = mod({ id: 'm-2', effectiveDate: '2026-06-01' })
    expect(modificationNote(20000, [one])).toBe('(+$20,000.00 Mar 4, 2026)')
    expect(modificationNote(15000, [one, two])).toBe('(+$15,000.00, 2 modifications)')
    expect(modificationNote(-500, [])).toBe('(−$500.00)')
    expect(modificationNote(0, [])).toBe('')
  })

  it('counts only saved modifications that change the line', () => {
    const mods = [
      mod({}),
      mod({ id: 'm-2', status: 'draft' }),
      mod({
        id: 'm-3',
        lines: [{ budgetLineId: 'b-2', lineName: 'Rent', newReportLine: null, delta: -100 }],
      }),
    ]
    expect(modificationsOfLine(mods, 'b-1').map((m) => m.id)).toEqual(['m-1'])
    expect(modificationsOfLine(mods, 'b-2').map((m) => m.id)).toEqual(['m-3'])
  })

  it('opens a new one at the start, a draft at its check, or at the upload without a file', () => {
    expect(wizardStart(null)).toBe(0)
    expect(wizardStart({ document: null })).toBe(1)
    expect(wizardStart({ document: { id: 'd-1', fileName: 'a.pdf' } })).toBe(2)
  })

  it('searches the date, words, amounts, file and lines, with budget line and status chips', () => {
    const m = mod({})
    expect(matchesModification(m, [], '')).toBe(true)
    expect(matchesModification(m, [], 'spring supplies')).toBe(true)
    expect(matchesModification(m, [], 'mar 4')).toBe(true)
    expect(matchesModification(m, [], '2026-03')).toBe(true)
    expect(matchesModification(m, [], '$20,000')).toBe(true)
    // A change as the screen shows it, its sign kept: an increase, and a decrease with − or -.
    expect(matchesModification(m, [], '+$20,000.00')).toBe(true)
    expect(matchesModification(m, [], '-$20,000.00')).toBe(false)
    const cut = mod({
      id: 'm-4',
      lines: [{ budgetLineId: 'b-2', lineName: 'Rent', newReportLine: null, delta: -500 }],
    })
    for (const typed of ['−$500.00', '-500', '-$500', '500'])
      expect(matchesModification(cut, [], typed)).toBe(true)
    expect(matchesModification(cut, [], '+500')).toBe(false)
    expect(matchesModification(m, [], 'modification-2')).toBe(true)
    expect(matchesModification(m, [], 'rent')).toBe(false)
    expect(matchesModification(m, [{ field: 'line', value: 'b-1' }], '')).toBe(true)
    expect(matchesModification(m, [{ field: 'line', value: 'b-2' }], '')).toBe(false)
    expect(matchesModification(m, [{ field: 'status', value: 'draft' }], '')).toBe(false)
  })

  it('shows a line before and after each modification, in the order the funder approved them', () => {
    const lines = [{ id: 'b-1', amount: 10000, current: 13000 }]
    const first = mod({
      lines: [{ budgetLineId: 'b-1', lineName: 'Supplies', newReportLine: null, delta: 1000 }],
    })
    const second = mod({
      id: 'm-2',
      effectiveDate: '2026-06-01',
      lines: [{ budgetLineId: 'b-1', lineName: 'Supplies', newReportLine: null, delta: 2000 }],
    })
    const draft = mod({
      id: 'm-3',
      status: 'draft',
      savedAt: null,
      lines: [
        { budgetLineId: 'b-1', lineName: 'Supplies', newReportLine: null, delta: -500 },
        { budgetLineId: null, lineName: 'Printing', newReportLine: 'program-costs', delta: 300 },
      ],
    })
    const all = [second, first, draft]
    expect(beforeAfter(all, first, first.lines[0]!, lines)).toEqual({ before: 10000, after: 11000 })
    expect(beforeAfter(all, second, second.lines[0]!, lines)).toEqual({
      before: 11000,
      after: 13000,
    })
    expect(beforeAfter(all, draft, draft.lines[0]!, lines)).toEqual({ before: 13000, after: 12500 })
    expect(beforeAfter(all, draft, draft.lines[1]!, lines)).toEqual({ before: 0, after: 300 })
  })
})
