import { useEffect, useRef, useState } from 'react'
import { useApi } from '@/hooks/useApi'
import { Button, ErrorNote } from '@/components/ui'
import { readWorkbook, type WorkbookView } from '@/lib/xlsx'
import { unpackedCheck } from '@/lib/zip-limit'
import './StatementViewer.css'
import './CsvViewer.css'

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

/**
 * A payroll spreadsheet (payroll details, the books' export behind an allocation worksheet) shown as a grid in the app,
 * like a CSV in the CSV viewer: a button per sheet, the rows its copy highlights filled yellow, opening at the sheet the
 * workbook opens at (a books line's note first), with Download under its own name. The bytes come through the API,
 * which logs the open; the file is read here, in the browser.
 */
export function SheetViewer({
  src,
  downloadName,
  bytes,
}: {
  src: string
  downloadName: string
  /** Bytes already fetched (an item's own copy, read once to tell its type): shown without fetching again. */
  bytes?: ArrayBuffer
}) {
  const api = useApi()
  const apiRef = useRef(api)
  apiRef.current = api
  const [book, setBook] = useState<WorkbookView | null>(null)
  const [shown, setShown] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [refused, setRefused] = useState<'too-large' | 'unreadable' | null>(null)
  /** The bytes as served, kept for Download: saving them fetches nothing again, so no second open is logged. */
  const kept = useRef<Blob | null>(null)
  const pane = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let done = false
    setError(null)
    setRefused(null)
    setBook(null)
    ;(async () => {
      try {
        const data = bytes ?? (await apiRef.current.bytes(src))
        if (done) return
        kept.current = new Blob([data], { type: XLSX_TYPE })
        // A workbook the size check doesn't pass is not opened here: it could freeze the tab. Download still works.
        const found = unpackedCheck(new Uint8Array(data))
        if (found !== 'ok') {
          setRefused(found)
          return
        }
        const read = readWorkbook(new Uint8Array(data))
        setBook(read)
        setShown(read.active)
      } catch (e) {
        if (!done) setError(`The file could not be shown: ${(e as Error).message}`)
      }
    })()
    return () => {
      done = true
    }
  }, [src, bytes])

  // The first highlighted row in view when a sheet opens.
  useEffect(() => {
    const el = pane.current
    if (!el || !book) return
    el.scrollTop = 0
    const first = el.querySelector<HTMLElement>('.aud-sheet-filled')
    if (first) el.scrollTop = Math.max(0, first.offsetTop - 40)
  }, [book, shown])

  const sheet = book?.sheets[shown]
  return (
    <div className="aud-statement">
      <ErrorNote
        message={
          refused
            ? `This spreadsheet ${refused === 'too-large' ? 'is too large to show' : "can't be shown"} here. Download it to open it.`
            : error
        }
      />
      {(book || refused) && (
        <div className="aud-statement-bar">
          <div className="flex flex-wrap items-center gap-1">
            {book &&
              book.sheets.length > 1 &&
              book.sheets.map((s, i) => (
                <Button
                  key={i}
                  size="sm"
                  kind={i === shown ? 'navy' : 'secondary'}
                  aria-pressed={i === shown}
                  onClick={() => setShown(i)}
                >
                  {s.name}
                </Button>
              ))}
            {sheet && (
              <span className="ml-1 text-xs text-soft">
                {sheet.rows.length} {sheet.rows.length === 1 ? 'row' : 'rows'}
              </span>
            )}
          </div>
          <Button
            size="sm"
            kind="navy"
            onClick={() => {
              if (!kept.current) return
              const url = URL.createObjectURL(kept.current)
              const a = document.createElement('a')
              a.href = url
              a.download = downloadName
              document.body.appendChild(a)
              a.click()
              a.remove()
              setTimeout(() => URL.revokeObjectURL(url), 10_000)
            }}
          >
            Download
          </Button>
        </div>
      )}
      <div ref={pane} className="aud-statement-pane aud-csv-pane">
        {!book && !error && !refused && <p className="text-sm text-soft">Opening the file…</p>}
        {book && !sheet && (
          <p className="text-sm text-soft">This workbook has no sheets to show.</p>
        )}
        {sheet && (
          <table className="aud-csv">
            <tbody>
              {sheet.rows.map((r, i) => (
                <tr key={i}>
                  {r.map((cell, j) => {
                    const at = `${i}:${j}`
                    const cls = [
                      sheet.filled.has(at) ? 'aud-sheet-filled' : '',
                      sheet.bold.has(at) ? 'font-semibold' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')
                    return (
                      <td key={j} className={cls || undefined}>
                        {cell}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
