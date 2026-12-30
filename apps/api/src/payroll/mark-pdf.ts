import { BadRequestException } from '@nestjs/common'
import { sheetCopy } from './payroll-details'
import { PDFArray, PDFDict, PDFDocument, PDFName, rgb } from 'pdf-lib'
import type { PayrollSplitDto, StatementMark } from '@ad/types'
import { withNoteSheet, type NoteText } from '../expenses/books-note'
import { addNotePage, pictureWithNote, wordWithNote } from '../expenses/share-note'
import { csvText, parseCsv } from '../imports/table'
import * as ExcelJS from 'exceljs'
import { addSplitNote, splitNoteText } from './split-note'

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
  options: { strip?: boolean; note?: PayrollSplitDto | null; shared?: NoteText | null } = {}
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
  // A shared cost's receipt or payment: the note of its share first (owner's decision, 2026-12-29).
  if (options.shared) {
    try {
      await addNotePage(pdf, options.shared)
    } catch {
      // A note that cannot be drawn leaves the copy as it is: the file still proves the bill.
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

/** A split pay stub's note (`splitNoteText`) in the form a shared cost's note page takes. */
const splitAsNote = (split: PayrollSplitDto): NoteText => {
  const t = splitNoteText(split)
  return {
    title: t.title,
    body: t.body,
    head: ['Program', 'Amount'],
    rows: t.rows.map((r) => ({
      label: r.hours === null ? r.program : `${r.program}: ${r.hours} hours, ${r.share}`,
      amount: r.amount,
      mine: r.mine,
    })),
    total: {
      label: t.total.hours ? `All of it: ${t.total.hours} hours` : 'All of it',
      amount: t.total.amount,
    },
    after: [],
    footer: t.footer,
  }
}

/**
 * One item's own copy of its proof: the file's own highlight notes removed and only this item's marks drawn, so the copy
 * stands on its own for the auditor (owner's decision, 2026-10-16); a spreadsheet's marked rows filled yellow. A split
 * pay stub opens with the note of its split, a shared cost's proof with the note of its share (2026-12-29): a page
 * before a PDF's or a Word file's, a sheet before a workbook's. A picture becomes a PDF (the note, then the picture) and
 * a CSV a workbook, always, so the type a copy is served as never depends on its contents (`ownCopyFile`). The stored
 * original is never changed.
 */
export const itemCopy = async (
  bytes: Uint8Array,
  marks: StatementMark[],
  /** A split staff line's pay stub: its split, drawn as the copy's first page. */
  note?: PayrollSplitDto | null,
  /** A shared cost's proof (its receipt, its payment, the books export): the note of its share, first. */
  shared?: NoteText | null
): Promise<MarkedPdf> => {
  const type = typeOf(bytes)
  // A picture or a Word file has no page of its own for a split: its note is drawn the way a shared cost's is.
  const first = shared ?? (note ? splitAsNote(note) : null)
  if (type === 'png' || type === 'jpg') {
    try {
      return {
        bytes: await pictureWithNote(bytes, type === 'png', first),
        notDrawn: marks,
      }
    } catch {
      return { bytes, notDrawn: marks, asStored: true }
    }
  }
  if (type === 'docx') {
    if (!first) return { bytes, notDrawn: marks }
    try {
      return { bytes: wordWithNote(bytes, first), notDrawn: marks }
    } catch {
      return { bytes, notDrawn: marks, asStored: true }
    }
  }
  if (type === 'pdf') return markPdf(bytes, marks, { strip: true, note, shared })
  // A spreadsheet's marks are rows and cells, filled yellow (#22); a CSV becomes one first (its rows where they were).
  let marked: Buffer
  try {
    marked = await sheetCopy(type === 'csv' ? await csvAsSheet(bytes) : bytes, marks)
  } catch (e) {
    // A spreadsheet the size check refuses is not opened: the original as stored, its marks listed as not drawn.
    if (e instanceof BadRequestException) return { bytes, notDrawn: marks, asStored: true }
    throw e
  }
  if (!shared) return { bytes: new Uint8Array(marked), notDrawn: [] }
  try {
    return { bytes: new Uint8Array(await withNoteSheet(marked, shared)), notDrawn: [] }
  } catch {
    // A note that cannot be drawn leaves the copy as it is: the highlighted rows still show the split.
    return { bytes: new Uint8Array(marked), notDrawn: [] }
  }
}

/** What a file is, by how its bytes begin: a zip is a Word file when it holds one, else a workbook; text is a CSV. */
function typeOf(b: Uint8Array): 'pdf' | 'png' | 'jpg' | 'xlsx' | 'docx' | 'csv' {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png'
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg'
  if (isSheet(b)) return Buffer.from(b).includes('word/document.xml') ? 'docx' : 'xlsx'
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return 'pdf'
  // Anything else is read as a PDF would be (a damaged one comes back as stored), unless it is text with no NUL byte.
  return b.length &&
    !b.includes(0) &&
    !Buffer.from(b.subarray(0, 1024)).toString('latin1').includes('%PDF')
    ? 'csv'
    : 'pdf'
}

/** A CSV as a one-sheet workbook, row n of the file on row n of the sheet, so a mark on its rows lands where it was. */
async function csvAsSheet(bytes: Uint8Array): Promise<Buffer> {
  const book = new ExcelJS.Workbook()
  const sheet = book.addWorksheet('Sheet1')
  const widths: number[] = []
  parseCsv(csvText(Buffer.from(bytes)), { rows: 500_000, columns: 1_000 }).forEach((row, i) => {
    if (row.length) sheet.getRow(i + 1).values = row
    // Title rows above the header (one long cell) don't widen a column.
    if (row.filter((c) => c.trim()).length > 1)
      row.forEach((c, j) => (widths[j] = Math.max(widths[j] ?? 8, Math.min(40, c.length + 2))))
  })
  widths.forEach((w, j) => (sheet.getColumn(j + 1).width = w))
  return Buffer.from(await book.xlsx.writeBuffer())
}

/**
 * How an item's copy was served, for its access-log line: "highlighted", or "as stored" when the file went out as it is
 * (encrypted, damaged or too large to open), whether or not it had marks to draw.
 */
export const servedAs = (copy: MarkedPdf | null) => (copy?.asStored ? 'as stored' : 'highlighted')

/** The files the payroll match's own copies are drawn for: PDFs, and payroll details' spreadsheets. */
export const COPIED_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]

/** An xlsx file: it begins like a zip ("PK\x03\x04"). */
const isSheet = (b: Uint8Array) => b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04

/**
 * The files an item's own copy is drawn for on the month, in the audit package and through a shared link: every upload
 * type (`ownCopyFile` says what each is served as).
 */
export const OWN_COPY_TYPES = [
  ...COPIED_TYPES,
  'image/png',
  'image/jpeg',
  'text/csv',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]
