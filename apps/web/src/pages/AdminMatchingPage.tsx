import { ExpenseMatchingSection } from '@/pages/AdminExpenseMatchingPage'
import { HighlightsSection } from '@/pages/AdminHighlightsPage'
import { MatchStatsSection } from '@/pages/AdminMatchStatsPage'
import { PayrollReadingSection } from '@/pages/AdminPayrollReadingPage'
import { AdminToolHead } from '@/pages/AdminPage'

/**
 * Admin tools → File Matching (owner's decision, 2026-10-19): one page for the payroll and receipt matchers. First how
 * they are running (statistics, every matcher), then how payroll files are read (the words and day windows) and what is
 * highlighted on payroll proof, then the day windows the books' bills are matched to their proof by. Every change to
 * them is in the Admin change history.
 */
export function AdminMatchingPage() {
  return (
    <>
      <AdminToolHead to="/admin/matching" />
      <div className="grid gap-6">
        <section className="grid gap-3" aria-label="Statistics">
          <h2 className="aud-group-title">Statistics</h2>
          <MatchStatsSection />
        </section>
        <section className="grid gap-3" aria-label="Configuration">
          <h2 className="aud-group-title">Configuration</h2>
          <PayrollReadingSection />
          <HighlightsSection />
          <ExpenseMatchingSection />
        </section>
      </div>
    </>
  )
}
