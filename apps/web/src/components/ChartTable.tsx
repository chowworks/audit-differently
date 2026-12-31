import type { ReactNode } from 'react'
import '@/pages/forecast/forecast.css'

/**
 * A chart's numbers as a table, behind "Show as a table" under it (#118: every chart has a table alternative, for a
 * screen reader and for anyone who would rather read the figures than the drawing). Drawn like the burn rate page's
 * own table toggle (`fc-table-toggle`).
 */
export function ChartTable({
  caption,
  head,
  rows,
}: {
  /** What the table holds, read out as its name: "Youth Wages: spending by month". */
  caption: string
  head: string[]
  /** One row per item; the first cell names it (a row header). */
  rows: ReactNode[][]
}) {
  return (
    <details className="fc-table-toggle mt-3">
      <summary>Show as a table</summary>
      <div className="aud-tablewrap">
        <table className="aud-table">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr>
              {head.map((h, i) => (
                <th key={i} scope="col" className={i > 0 ? 'aud-num' : undefined}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                {r.map((c, j) =>
                  j === 0 ? (
                    <th key={j} scope="row">
                      {c}
                    </th>
                  ) : (
                    <td key={j} className="aud-num">
                      {c}
                    </td>
                  )
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  )
}
