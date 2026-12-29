import { describe, expect, it } from 'vitest'
import type { FindResult } from '@ad/types'
import { recordsOf, search, type Found } from './find'

const place = (title: string): Found => ({ title, sub: '', to: '/', group: 'Go to', icon: '' })

describe('Find anything', () => {
  it('says how many more places matched than it shows', () => {
    const all = Array.from({ length: 11 }, (_, i) => place(`Budget ${i}`))
    const shown = search(all, 'budget')
    expect(shown).toHaveLength(8)
    expect(shown[7]!.more).toBe(3)
    expect(shown.slice(0, 7).every((f) => f.more === undefined)).toBe(true)
    expect(search(all.slice(0, 3), 'budget').some((f) => f.more)).toBe(false)
  })

  it('groups the records found, opens each where it lives, and counts the rest', () => {
    const none = {
      transaction: 0,
      participant: 0,
      staff: 0,
      document: 0,
      'budget-line': 0,
      finding: 0,
    }
    const result: FindResult = {
      hits: [
        {
          kind: 'transaction',
          id: 'X1',
          title: 'Northwind Supplies',
          detail: '$1,200.00 · 2026-09-14',
          engagementId: 'E1',
          engagementName: 'Coding Pathway',
          reportId: 'R1',
          period: '2026-09',
        },
        {
          kind: 'document',
          id: 'D1',
          title: 'northwind-invoice.pdf',
          detail: 'invoice',
          engagementId: null,
          engagementName: null,
          reportId: null,
          period: null,
        },
        {
          kind: 'participant',
          id: 'P1',
          title: 'Avery Stone',
          detail: 'Participant ISY-12',
          engagementId: 'E1',
          engagementName: 'Coding Pathway',
          reportId: null,
          period: null,
        },
      ],
      total: { ...none, transaction: 12, document: 1, participant: 1 },
    }
    const found = recordsOf(result, 'W1')
    expect(found.map((f) => [f.group, f.to, f.more])).toEqual([
      ['Transactions', '/reports/R1', 11],
      ['Participants', '/engagements/E1/participants', undefined],
      ['Documents', '/workspaces/W1/files', undefined],
    ])
    expect(found[0]!.sub).toBe('$1,200.00 · 2026-09-14 · Coding Pathway · September 2026')
  })

  it("opens a participant's file on Participants and a month's document on its month", () => {
    const none = {
      transaction: 0,
      participant: 0,
      staff: 0,
      document: 2,
      'budget-line': 0,
      finding: 0,
    }
    const doc = {
      kind: 'document' as const,
      title: 'a.pdf',
      detail: '',
      engagementId: 'E1',
      engagementName: 'Coding Pathway',
      period: null,
    }
    const found = recordsOf(
      {
        hits: [
          { ...doc, id: 'D1', reportId: null, participantFile: true },
          { ...doc, id: 'D2', reportId: 'R9', period: '2026-09' },
          { ...doc, id: 'D3', reportId: null },
        ],
        total: { ...none, document: 3 },
      },
      'W1'
    )
    expect(found.map((f) => f.to)).toEqual([
      '/engagements/E1/participants',
      '/reports/R9',
      '/engagements/E1/files',
    ])
  })
})
