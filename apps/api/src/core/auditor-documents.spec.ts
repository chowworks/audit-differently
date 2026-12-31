import { citedByLink } from './auditor-documents'

describe('what an auditor may open (#185)', () => {
  it("never cites a receipt only an expense excluded from the grant holds: it is the organization's own (#116)", () => {
    expect(citedByLink.OR).toContainEqual({
      expenses: {
        some: { expense: { monthlyReport: { status: 'submitted' }, excludedFromGrant: false } },
      },
    })
  })
})
