import { BadRequestException } from '@nestjs/common'
import { sheetCopy } from './payroll-details'
import { PDFArray, PDFDict, PDFDocument, PDFName, rgb } from 'pdf-lib'
import type { BooksSplitDto, PayrollSplitDto, StatementMark } from '@ad/types'
import { withBooksNote } from '../expenses/books-note'
import { addSplitNote } from './split-note'

/** What marking did: the copy's bytes, and the marks that could not be drawn on it. */
export interface MarkedPdf {
  bytes: Uint8Array
  /** Marks left off the copy: all of them when the statement is encrypted or damaged (then `bytes` is the original). */
  notDrawn: StatementMark[]
  /** The file went out as given (encrypted, damaged or too large to open): nothing of the copy was drawn. */
  asStored?: true
}

/** The notes a copy for one item keeps: links and form fields, which point at no one. */
const KEPT = new Set(['/Link', '/Widget'])

/**
 * Removes every note the file already carries over its pages but links and form fields: highlights, boxes, circles,
 * ink, stamps, sticky notes and the rest (a bank's statement often comes marked up, perhaps around another person's
 * line), so the only marks on a copy are the item's own. Marks printed into the page itself cannot be told from the
 * page and stay.
 */
function stripPointers(pdf: PDFDocument) {
  for (const page of pdf.getPages()) {
    const annots = page.node.lookup(PDFName.of('Annots'))
    if (!(annots instanceof PDFArray)) continue
    for (let i = annots.size() - 1; i >= 0; i--) {
      const a = annots.lookup(i)
      const kind = a instanceof PDFDict ? a.get(PDFName.of('Subtype'))?.toString() : undefined
      if (!kind || !KEPT.has(kind)) annots.remove(i)
    }
  }
}

/**
 * A copy of the statement with each marked line highlighted (a semi-transparent yellow box with an outline), for the
 * audit package. The stored original is never changed: this works on the bytes given and returns new ones. An
 * encrypted statement (an owner password is common on bank statements) cannot be redrawn usefully, since its pages
 * stay encrypted, and a damaged one cannot be opened: both come back as given, with every mark in `notDrawn`. A mark
 * on a page the statement does not have is in `notDrawn` too. Never throws for a bad file.
 */
export async function markPdf(
  bytes: Uint8Array,
  marks: StatementMark[],
  options: { strip?: boolean; note?: PayrollSplitDto | null } = {}
): Promise<MarkedPdf> {
  let pdf: PDFDocument
  try {
    pdf = await PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true })
  } catch {
    return { bytes, notDrawn: marks, asStored: true }
  }
  if (pdf.isEncrypted) return { bytes, notDrawn: marks, asStored: true }
  if (options.strip) stripPointers(pdf)
  const pages = pdf.getPages()
  const notDrawn: StatementMark[] = []
  for (const m of marks) {
    const page = pages[m.page - 1]
    if (!page) {
      notDrawn.push(m)
      continue
    }
    page.drawRectangle({
      x: m.x,
      y: m.y,
      width: m.width,
      height: m.height,
      color: rgb(1, 0.84, 0),
      opacity: 0.35,
      borderColor: rgb(0.85, 0.55, 0),
      borderWidth: 1,
      borderOpacity: 0.9,
    })
  }
  // A split staff line's pay stub: the note of its split first, once the marks are on the stub's own pages.
  if (options.note) {
    try {
      await addSplitNote(pdf, options.note)
    } catch {
      // A note that cannot be drawn leaves the copy as it is: the stub still proves the pay.
    }
  }
  try {
    return { bytes: await pdf.save(), notDrawn }
  } catch {
    return { bytes, notDrawn: marks, asStored: true }
  }
}

/** Said where marks could not be drawn, followed by `markPlace` of each. */
export const NOT_DRAWN =
  'The marked lines could not be drawn on this copy (encrypted, damaged or too large to open):'

/** Where a mark sits, so a reader can find the line by hand: "page 2, at 48, 677". */
export const markPlace = (m: StatementMark) =>
  `page ${m.page}, at ${Math.round(m.x)}, ${Math.round(m.y)}`

/**
 * One item's own copy of a payroll proof: the file's own highlight notes removed and only this item's marks drawn, so
 * the copy stands on its own for the auditor (owner's decision, 2026-10-16); a spreadsheet's marked rows filled yellow.
 * The stored original is never changed.
 */
export const itemCopy = async (
  bytes: Uint8Array,
  marks: StatementMark[],
  /** A split staff line's pay stub: its split, drawn as the copy's first page. */
  note?: PayrollSplitDto | null,
  /** A books line's accounting export: how the books charge its shared cost, the copy's first sheet. */
  booksNote?: BooksSplitDto | null
): Promise<MarkedPdf> => {
  // Payroll details is a spreadsheet (an xlsx begins like a zip): its marks are rows and cells, filled yellow (#22).
  if (!isSheet(bytes)) return markPdf(bytes, marks, { strip: true, note })
  let marked: Buffer
  try {
    marked = await sheetCopy(bytes, marks)
  } catch (e) {
    // A spreadsheet the size check refuses is not opened: the original as stored, its marks listed as not drawn.
    if (e instanceof BadRequestException) return { bytes, notDrawn: marks, asStored: true }
    throw e
  }
  if (!booksNote) return { bytes: new Uint8Array(marked), notDrawn: [] }
  try {
    return { bytes: new Uint8Array(await withBooksNote(marked, booksNote)), notDrawn: [] }
  } catch {
    // A note that cannot be drawn leaves the copy as it is: the highlighted rows still show the split.
    return { bytes: new Uint8Array(marked), notDrawn: [] }
  }
}

/**
 * How an item's copy was served, for its access-log line: "highlighted", or "as stored" when the file went out as it is
 * (encrypted, damaged or too large to open), whether or not it had marks to draw.
 */
export const servedAs = (copy: MarkedPdf | null) => (copy?.asStored ? 'as stored' : 'highlighted')

/** The files an item's own copy is drawn for: PDFs, and payroll details' spreadsheets. */
export const COPIED_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]

/** An xlsx file: it begins like a zip ("PK\x03\x04"). */
const isSheet = (b: Uint8Array) => b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04
