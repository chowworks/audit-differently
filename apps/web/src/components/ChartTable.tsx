import { useId, useState, type ReactNode } from 'react'

/**
 * A chart's numbers as a table, behind a "Show as table" button under it (#118: every chart has a table alternative,
 * for a screen reader and for anyone who would rather read the figures than the drawing).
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
  const [open, setOpen] = useState(false)
  const id = useId()
  return (
    <div className="ad-chart-table">
      <button
        type="button"
        className="ad-linkbtn"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        {open ? 'Hide table' : 'Show as table'}
      </button>
      {open && (
        <div className="ad-tablewrap mt-2">
          <table id={id} className="ad-table">
            <caption className="sr-only">{caption}</caption>
            <thead>
              <tr>
                {head.map((h, i) => (
                  <th key={i} scope="col" className={i > 0 ? 'ad-num' : undefined}>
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
                      <td key={j} className="ad-num">
                        {c}
                      </td>
                    )
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
