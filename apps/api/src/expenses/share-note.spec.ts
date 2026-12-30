import * as ExcelJS from 'exceljs'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { PDFDocument } from 'pdf-lib'
import type { BooksSplitDto } from '@ad/types'
import { itemCopy } from '../payroll/mark-pdf'
import { booksNote, splitMarks } from './books-note'
import { shareNote } from './share-note'

/**
 * A shared cost's receipt or payment opens with the note of its share (owner's decision, 2026-12-29), the way a split
 * pay stub opens with its split: a page before a PDF's or a Word file's, a sheet before a workbook's, a picture made a
 * PDF. Fictional figures.
 */

const typed = {
  allocationType: 'payroll',
  totalCost: '3000.00',
  allocatedAmount: '540.00',
  allocationNote: '18% of payroll hours, December time reports',
  booksSplit: null,
}

const split: BooksSplitDto = {
  how: 'entry',
  transactionId: '7104',
  date: '2026-12-31',
  account: 'Contract services',
  total: 3000,
  rows: [
    { className: 'Youth Coding Program', amount: 540, mine: true },
    { className: 'Adult IT', amount: 360, mine: false },
    { className: 'G&A', amount: 2100, mine: false },
  ],
  less: [],
  billed: 540,
  at: [{ page: 1, row: 2 }],
}

/** A 1 x 1 picture. */
const PNG = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
  )
)

async function pdfText(bytes: Uint8Array) {
  const { extractText, getDocumentProxy } = await import('unpdf')
  const { text } = await extractText(await getDocumentProxy(new Uint8Array(bytes)), {
    mergePages: false,
  })
  return text as string[]
}

describe('shareNote', () => {
  it('is null for a direct expense', () => {
    expect(shareNote({ ...typed, allocationType: 'direct' }, 'receipt')).toBeNull()
  })

  it('states what the bookkeeper supplied for a share typed by hand, word for word', () => {
    const n = shareNote(typed, 'receipt')!
    expect(n.title).toBe('Why this line is $540.00 of $3,000.00')
    expect(n.body).toContain('This receipt shows the whole $3,000.00')
    expect(n.rows).toEqual([
      { label: 'Total', amount: '$3,000.00', mine: false },
      { label: 'Charged to this program', amount: '$540.00', mine: true },
    ])
    expect(n.after.map((a) => a.label)).toEqual([
      'How much goes to this program: Shared, by payroll hours',
      'How the share was worked out: 18% of payroll hours, December time reports',
    ])
    expect(n.footer).toBe(
      'Added by Audit Differently to this copy of the receipt. The receipt follows.'
    )
  })

  it("shows the books' split, every program's dollars, on a books line's bank statement", () => {
    const n = shareNote({ ...typed, allocationType: 'books', booksSplit: split }, 'bank-statement')!
    expect(n.title).toBe('How the books charge this $3,000.00')
    expect(n.rows.find((r) => r.mine)).toEqual({
      label: 'Youth Coding Program',
      amount: '$540.00',
      mine: true,
    })
    expect(n.footer).toContain('this copy of the bank statement')
  })
})

describe("a shared cost's own copy", () => {
  it('puts the note before a PDF receipt, its own pages after', async () => {
    const doc = await PDFDocument.create()
    doc.addPage([612, 792]).drawText('INVOICE 1208 Ledger & Co. $3,000.00')
    const copy = await itemCopy(await doc.save(), [], null, shareNote(typed, 'invoice'))
    const pages = await pdfText(copy.bytes)
    expect(pages).toHaveLength(2)
    expect(pages[0]).toContain('Why this line is $540.00 of $3,000.00')
    expect(pages[1]).toContain('INVOICE 1208')
  })

  it('runs a long note onto more pages before a small receipt, losing no program', async () => {
    const doc = await PDFDocument.create()
    doc.addPage([200, 300]).drawText('RECEIPT 77', { size: 8 })
    const many: BooksSplitDto = {
      ...split,
      rows: Array.from({ length: 60 }, (_, i) => ({
        className: `Program ${i + 1}`,
        amount: 50,
        mine: i === 0,
      })),
    }
    const copy = await itemCopy(await doc.save(), [], null, booksNote(many, 'invoice'))
    const pages = await pdfText(copy.bytes)
    expect(pages.length).toBeGreaterThan(2)
    expect(pages.join(' ')).toContain('Program 60')
    expect(pages.at(-1)).toContain('RECEIPT 77')
  })

  it('makes a photo of a receipt a PDF: the note, then the picture', async () => {
    const copy = await itemCopy(PNG, [], null, shareNote(typed, 'receipt'))
    const pdf = await PDFDocument.load(copy.bytes)
    expect(pdf.getPageCount()).toBe(2)
    expect((await pdfText(copy.bytes))[0]).toContain('Charged to this program')
  })

  it('puts the note first in a Word receipt, the document after it', async () => {
    const body = '<w:p><w:r><w:t>Invoice 1208</w:t></w:r></w:p>'
    const docx = zipSync({
      '[Content_Types].xml': strToU8('<Types/>'),
      'word/document.xml': strToU8(
        `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`
      ),
    })
    const copy = await itemCopy(docx, [], null, shareNote(typed, 'invoice'))
    const xml = strFromU8(unzipSync(copy.bytes)['word/document.xml']!)
    expect(xml.indexOf('Why this line is $540.00 of $3,000.00')).toBeGreaterThan(0)
    expect(xml.indexOf('w:type="page"')).toBeLessThan(xml.indexOf('Invoice 1208'))
  })

  it('puts a Note sheet first in an Excel receipt', async () => {
    const book = new ExcelJS.Workbook()
    book.addWorksheet('Invoice').addRow(['Monthly accounting services', 3000])
    const copy = await itemCopy(
      new Uint8Array(await book.xlsx.writeBuffer()),
      [],
      null,
      shareNote(typed, 'invoice')
    )
    const back = new ExcelJS.Workbook()
    await back.xlsx.load(copy.bytes as unknown as ArrayBuffer)
    expect(back.worksheets.map((w) => w.name)).toEqual(['Note', 'Invoice'])
  })

  it('makes a CSV books export a workbook: the note first, the split rows highlighted where they were', async () => {
    const csv = strToU8(
      [
        'Transaction date,Class full name,Amount,Transaction ID',
        '12/31/2026,Allocation Required,-3000,7104',
        '12/31/2026,Youth Coding Program,540,7104',
      ].join('\n')
    )
    const copy = await itemCopy(csv, splitMarks(split), null, booksNote(split))
    const back = new ExcelJS.Workbook()
    await back.xlsx.load(copy.bytes as unknown as ArrayBuffer)
    expect(back.worksheets.map((w) => w.name)).toEqual(['Note', 'Sheet1'])
    const books = back.worksheets[1]!
    const fill = (r: number) =>
      (books.getRow(r).getCell(1).fill as { fgColor?: { argb?: string } } | undefined)?.fgColor
        ?.argb ?? null
    expect([fill(1), fill(2), fill(3)]).toEqual([null, 'FFFFF176', null])
    expect(books.getRow(3).getCell(2).value).toBe('Youth Coding Program')
  })

  it('leaves a direct cost’s files as they are: no note', async () => {
    const doc = await PDFDocument.create()
    doc.addPage()
    const copy = await itemCopy(await doc.save(), [], null, null)
    expect((await PDFDocument.load(copy.bytes)).getPageCount()).toBe(1)
  })
})
