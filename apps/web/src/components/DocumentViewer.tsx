import { Suspense, lazy, useEffect, useRef, useState } from 'react'
import type { DocumentDto, StatementMark } from '@ad/types'
import { useApi } from '@/hooks/useApi'
import { isCsv, isDocx, isImage, isPdf, isXlsx } from '@/lib/format'

/** Each viewer loads when a file of its kind is first shown (pdf.js and the Word reader are large). */
const StatementViewer = lazy(() =>
  import('@/components/StatementViewer').then((m) => ({ default: m.StatementViewer }))
)
const CsvViewer = lazy(() =>
  import('@/components/CsvViewer').then((m) => ({ default: m.CsvViewer }))
)
const SheetViewer = lazy(() =>
  import('@/components/SheetViewer').then((m) => ({ default: m.SheetViewer }))
)
const ImageViewer = lazy(() =>
  import('@/components/FileViewers').then((m) => ({ default: m.ImageViewer }))
)
const DocxViewer = lazy(() =>
  import('@/components/FileViewers').then((m) => ({ default: m.DocxViewer }))
)

type Viewable = { fileName: string; contentType?: string }

/** Whether the app shows this file itself: every type an upload takes. */
export const canView = (f: Viewable) => isPdf(f) || isCsv(f) || isXlsx(f) || isDocx(f) || isImage(f)

/**
 * A file shown in the app, by its type: a PDF in the statement viewer (at `page`), a CSV or spreadsheet as a grid, a
 * Word file as a page, a picture as itself. The bytes come from `src`, through the API, which logs the open.
 */
export function DocumentViewer({
  file,
  doc,
  src,
  page,
  mark,
  said,
}: {
  file: Viewable
  /** What the statement viewer needs of the document. */
  doc: Pick<DocumentDto, 'id' | 'sensitivity'> & { kind?: string; fileName?: string }
  src: string
  page?: number
  /** A PDF's line highlighted by the viewer itself. */
  mark?: StatementMark
  /** What a payroll proof was matched to: told to a screen reader. */
  said?: string
}) {
  const name = file.fileName
  // An item's own copy promised as a PDF or a workbook (a picture's or a CSV's) is the original when it could not be
  // made: read once, then shown as what it is, under its own name.
  if (/\/proof\//.test(src) && (isPdf(file) || isXlsx(file)))
    return <OwnCopy file={file} doc={doc} src={src} page={page} mark={mark} said={said} />
  return (
    <Suspense fallback={<p className="text-sm text-soft">Opening the file…</p>}>
      {isCsv(file) ? (
        <CsvViewer src={src} downloadName={name} />
      ) : isXlsx(file) ? (
        <SheetViewer src={src} downloadName={name} />
      ) : isDocx(file) ? (
        <DocxViewer src={src} downloadName={name} />
      ) : isImage(file) ? (
        <ImageViewer src={src} type={file.contentType || 'image/png'} downloadName={name} />
      ) : (
        <StatementViewer
          doc={doc}
          src={src}
          page={page}
          mark={mark}
          said={said}
          downloadName={name || undefined}
        />
      )}
    </Suspense>
  )
}

/** What bytes are, by how they begin. */
function sniff(b: Uint8Array): 'pdf' | 'png' | 'jpg' | 'zip' | 'text' {
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return 'pdf'
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png'
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg'
  if (b[0] === 0x50 && b[1] === 0x4b) return 'zip'
  return 'text'
}

/**
 * An item's own copy, read once and shown as what the server sent: the PDF or workbook it was made as, or, when the
 * copy could not be made (a damaged picture, a CSV too large), the original, under the original's name.
 */
function OwnCopy({
  file,
  doc,
  src,
  page,
  mark,
  said,
}: {
  file: Viewable
  doc: Pick<DocumentDto, 'id' | 'sensitivity'> & { kind?: string; fileName?: string }
  src: string
  page?: number
  mark?: StatementMark
  said?: string
}) {
  const api = useApi()
  const apiRef = useRef(api)
  apiRef.current = api
  const [got, setGot] = useState<{ bytes: ArrayBuffer; type: ReturnType<typeof sniff> } | null>(
    null
  )
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let done = false
    setGot(null)
    setError(null)
    ;(async () => {
      try {
        const bytes = await apiRef.current.bytes(src)
        if (!done) setGot({ bytes, type: sniff(new Uint8Array(bytes)) })
      } catch (e) {
        if (!done) setError(`The file could not be shown: ${(e as Error).message}`)
      }
    })()
    return () => {
      done = true
    }
  }, [src])
  if (error) return <p className="text-sm text-danger">{error}</p>
  if (!got) return <p className="text-sm text-soft">Opening the file…</p>
  // Made as promised: the promised name. Not made: the stored file, under its own name.
  const made = (got.type === 'pdf' && isPdf(file)) || (got.type === 'zip' && isXlsx(file))
  const name = made ? file.fileName : (doc.fileName ?? file.fileName)
  return (
    <Suspense fallback={<p className="text-sm text-soft">Opening the file…</p>}>
      {got.type === 'pdf' ? (
        <StatementViewer
          doc={doc}
          src={src}
          bytes={got.bytes}
          page={page}
          mark={mark}
          said={said}
          downloadName={name}
        />
      ) : got.type === 'zip' ? (
        <SheetViewer src={src} bytes={got.bytes} downloadName={name} />
      ) : got.type === 'png' || got.type === 'jpg' ? (
        <ImageViewer
          file={new Blob([got.bytes], { type: got.type === 'png' ? 'image/png' : 'image/jpeg' })}
          type={got.type === 'png' ? 'image/png' : 'image/jpeg'}
          downloadName={name}
        />
      ) : (
        <CsvViewer src={src} bytes={got.bytes} downloadName={name} />
      )}
    </Suspense>
  )
}
