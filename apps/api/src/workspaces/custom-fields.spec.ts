import {
  ENGAGEMENT_KINDS,
  SUGGESTED_CUSTOM_FIELDS,
  customValueText,
  missingCustomFields,
  unusedSuggestions,
  type CustomField,
} from '@ad/types'
import {
  cleanCustomFields,
  cleanCustomValues,
  removedCustomValues,
  sameFields,
} from './custom-fields'

const officer: CustomField = {
  key: 'officer-a1b2',
  label: 'Program officer',
  type: 'text',
  kinds: ['grant'],
  required: true,
  options: [],
}
const region: CustomField = {
  key: 'region-c3d4',
  label: 'Region',
  type: 'list',
  kinds: ['grant', 'contract', 'other'],
  required: false,
  options: [
    { key: 'north-0001', label: 'North' },
    { key: 'south-0002', label: 'South' },
  ],
}
const fields = [officer, region]

describe('cleanCustomFields', () => {
  it('keeps the key and type of a saved field and gives a new one a key', () => {
    const out = cleanCustomFields(
      [
        { ...officer, label: 'Grant officer' },
        { label: 'Insured', type: 'checkbox', kinds: ['contract'], required: true },
      ],
      fields
    )
    expect(out[0]).toMatchObject({ key: officer.key, label: 'Grant officer', type: 'text' })
    expect(out[1]!.key).toMatch(/^insured-[0-9a-f]{4}$/)
    // A checkbox is never required: unticked is an answer.
    expect(out[1]!.required).toBe(false)
  })

  it('refuses a changed type, no kinds, an unknown key, a list with no values and a name twice', () => {
    expect(() => cleanCustomFields([{ ...officer, type: 'number' }], fields)).toThrow(/new field/)
    expect(() => cleanCustomFields([{ ...officer, kinds: [] }], fields)).toThrow(/kinds/)
    expect(() => cleanCustomFields([{ ...officer, key: 'nope' }], fields)).toThrow(/not a field/)
    expect(() =>
      cleanCustomFields([{ label: 'Tier', type: 'list', kinds: ['grant'], options: [] }], [])
    ).toThrow(/at least one value/)
    expect(() => cleanCustomFields([officer, { ...officer, key: undefined }], fields)).toThrow(
      /twice/
    )
    // A saved key twice under two names would share one value on every engagement.
    expect(() =>
      cleanCustomFields([officer, { ...officer, label: 'Grant officer' }], fields)
    ).toThrow(/each field once/)
    expect(() =>
      cleanCustomFields(
        [{ ...region, options: [region.options[0], { ...region.options[0]!, label: 'East' }] }],
        fields
      )
    ).toThrow(/each value once/)
    // The engagements search's own filter: a field of that name could never be picked there.
    expect(() =>
      cleanCustomFields([{ label: 'Award type', type: 'list', kinds: ['grant'] }], [])
    ).toThrow(/search uses already/)
  })

  it('names what a save takes off engagements: a removed field, a removed list value', () => {
    const next = cleanCustomFields([{ ...region, options: [region.options[0]] }], fields)
    expect(removedCustomValues(fields, next)).toEqual([
      { field: officer, option: null },
      { field: region, option: region.options[1] },
    ])
  })
})

describe('cleanCustomValues', () => {
  it('keeps each value of its type, drops empty ones, and keeps another kind’s value', () => {
    expect(
      cleanCustomValues(
        { [officer.key]: '  Dana Reyes ', [region.key]: 'south-0002' },
        fields,
        'grant'
      )
    ).toEqual({ [officer.key]: 'Dana Reyes', [region.key]: 'south-0002' })
    // A contract doesn't show the officer, so it isn't required there, and its value is kept.
    expect(
      cleanCustomValues({ [officer.key]: 'Kept', [region.key]: '' }, fields, 'contract')
    ).toEqual({ [officer.key]: 'Kept' })
  })

  it('refuses a missing required field, naming it, and a value of the wrong type', () => {
    expect(() => cleanCustomValues({}, fields, 'grant')).toThrow(
      'Fill in the required field Program officer'
    )
    expect(() =>
      cleanCustomValues({ [officer.key]: 'x', [region.key]: 'east' }, fields, 'grant')
    ).toThrow(/Region must be one of its values/)
    expect(() => cleanCustomValues({ unknown: 'x' }, fields, 'contract')).toThrow(/not a custom/)
    // Every problem in one answer: a wrong value and an empty required field together.
    expect(() => cleanCustomValues({ [region.key]: 'east' }, fields, 'grant')).toThrow(
      'Region must be one of its values. Fill in the required field Program officer'
    )
    // A required field whose value is wrong is named once, for its value.
    expect(() => cleanCustomValues({ [officer.key]: 7 }, fields, 'grant')).toThrow(
      /^Program officer must be text$/
    )
  })

  it('reads numbers, dates and checkboxes', () => {
    const typed: CustomField[] = [
      { ...officer, key: 'n', label: 'Seats', type: 'number', required: false },
      { ...officer, key: 'd', label: 'Site visit', type: 'date', required: false },
      { ...officer, key: 'c', label: 'Insured', type: 'checkbox', required: false },
    ]
    expect(cleanCustomValues({ n: '12', d: '2026-10-01', c: false }, typed, 'grant')).toEqual({
      n: 12,
      d: '2026-10-01',
    })
    expect(() => cleanCustomValues({ d: '10/01/2026' }, typed, 'grant')).toThrow(/YYYY-MM-DD/)
    // A day that does not exist, which Date.parse would roll into March.
    expect(() => cleanCustomValues({ d: '2026-02-30' }, typed, 'grant')).toThrow(/YYYY-MM-DD/)
    expect(() => cleanCustomValues({ n: 'twelve' }, typed, 'grant')).toThrow(/number/)
    // Spaces alone are no value, not a zero: a required number stays unfilled.
    expect(cleanCustomValues({ n: '  ' }, typed, 'grant')).toEqual({})
  })

  it("keeps a pick-several field's values once each, in the list's order", () => {
    const counties: CustomField = { ...region, key: 'm', label: 'Counties', type: 'multi' }
    const keys = ['south-0002', 'north-0001', 'south-0002']
    expect(cleanCustomValues({ m: keys }, [counties], 'grant')).toEqual({
      m: ['north-0001', 'south-0002'],
    })
    expect(cleanCustomValues({ m: [] }, [counties], 'grant')).toEqual({})
    expect(() => cleanCustomValues({ m: ['east'] }, [counties], 'grant')).toThrow(/own values/)
  })
})

describe('sameFields', () => {
  it('compares property by property, whatever order the stored JSON gives them', () => {
    const reordered = JSON.parse(
      `{"options":${JSON.stringify(region.options)},"required":false,"kinds":["grant","contract","other"],"type":"list","label":"Region","key":"region-c3d4"}`
    ) as CustomField
    expect(sameFields([officer, region], [officer, reordered])).toBe(true)
    expect(sameFields([officer, region], [region, officer])).toBe(false)
    expect(sameFields([region], [{ ...region, options: [region.options[0]!] }])).toBe(false)
    // A list a page sent back may hold anything: read, never thrown on.
    expect(sameFields([region], [null as never])).toBe(false)
  })
})

describe('customValueText', () => {
  it('keeps every decimal a number was saved with', () => {
    const n: CustomField = { ...officer, type: 'number', required: false }
    expect(customValueText(n, 1.23456)).toBe('1.23456')
    expect(customValueText(n, 12000)).toBe('12,000')
    expect(customValueText(n, 1e-21)).toBe('0.000000000000000000001')
  })
})

describe('missingCustomFields', () => {
  it('counts a text of spaces alone as empty, as the server does', () => {
    expect(missingCustomFields(fields, 'grant', { [officer.key]: '   ' })).toEqual([officer])
  })
})

describe('suggested fields (#112)', () => {
  it('each saves as a new field of the workspace, as the dialog sends it', () => {
    for (const s of SUGGESTED_CUSTOM_FIELDS) {
      const draft = {
        label: s.label,
        type: s.type,
        kinds: [...ENGAGEMENT_KINDS],
        required: false,
        options: s.options.map((label) => ({ label })),
      }
      const [saved] = cleanCustomFields([draft], [])
      expect(saved.label).toBe(s.label)
      expect(saved.options.map((o) => o.label)).toEqual(s.options)
    }
  })

  it('is offered until the workspace has a field of that name, whatever its case', () => {
    expect(unusedSuggestions(fields).map((s) => s.label)).toContain('Payment method')
    const added: CustomField = { ...region, key: 'pay-0001', label: ' payment METHOD ' }
    expect(unusedSuggestions([...fields, added]).map((s) => s.label)).not.toContain(
      'Payment method'
    )
  })
})

describe('shown on the overview cards (#112)', () => {
  it('is kept when ticked, off when left out, and refused when not true or false', () => {
    const [ticked, plain] = cleanCustomFields(
      [
        { ...officer, onOverview: true },
        { ...region, onOverview: undefined },
      ],
      fields
    )
    expect(ticked!.onOverview).toBe(true)
    expect(plain!.onOverview).toBe(false)
    expect(() => cleanCustomFields([{ ...officer, onOverview: 'yes' }], fields)).toThrow(
      /overview cards/
    )
  })

  it('counts as a change, and a field saved before it existed reads as off', () => {
    expect(sameFields([officer], [{ ...officer, onOverview: false }])).toBe(true)
    expect(sameFields([officer], [{ ...officer, onOverview: true }])).toBe(false)
  })
})
