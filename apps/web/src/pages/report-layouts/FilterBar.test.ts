import { describe, expect, it } from 'vitest'
import { draftOf, searchOf, type FieldChoices } from './FilterBar'

const fields: FieldChoices[] = [
  { field: 'kind', word: 'award type', hint: '', options: [{ value: 'grant', label: 'Grant' }] },
  { field: 'k1', word: 'program/county', hint: '', options: [] },
  { field: 'k2', word: 'área: served', hint: '', options: [] },
]

describe('draftOf', () => {
  it('reads a field name with any characters, a colon in it included', () => {
    expect(draftOf('Program/County: mar', fields)).toMatchObject({
      field: { field: 'k1' },
      rest: 'mar',
    })
    expect(draftOf('Área: served: North', fields)).toMatchObject({
      field: { field: 'k2' },
      rest: 'north',
    })
  })

  it('still reads a built-in name typed with other spacing, and plain words as a search', () => {
    expect(draftOf('award  type : gr', fields)).toMatchObject({
      field: { field: 'kind' },
      rest: 'gr',
    })
    expect(draftOf('north campus', fields)).toBeNull()
    expect(searchOf('north campus', fields)).toBe('north campus')
  })

  it('prefers a field named on screen over a built-in key of the same name', () => {
    const withKind = [...fields, { field: 'k3', word: 'kind', hint: '', options: [] }]
    expect(draftOf('kind: no', withKind)).toMatchObject({ field: { field: 'k3' } })
    expect(draftOf('kind : no', withKind)).toMatchObject({ field: { field: 'k3' } })
  })
})
