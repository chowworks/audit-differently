import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PDFDocument } from 'pdf-lib'
import { markPdf, markPlace } from './mark-pdf'
import { readStatement } from './statement-lines'
import { encryptedPdf } from './testing'

/** The audit package's copy of a statement with its marked lines highlighted; the original bytes never change. */
const fixture = () =>
  readFileSync(join(__dirname, '../../test/fixtures/statements/riverbend-2026-09-statement.pdf'))

const MARK = { page: 1, x: 48, y: 677.4, width: 520, height: 14 }

describe('markPdf', () => {
  it('draws the boxes on a copy that is still a valid PDF with the same pages and text', async () => {
    const original = fixture()
    const before = Buffer.from(original)
    const offPage = { page: 9, x: 0, y: 0, width: 1, height: 1 }
    const out = await markPdf(new Uint8Array(original), [
      { page: 2, x: 48, y: 677, width: 520, height: 14 },
      offPage,
    ])
    expect(original.equals(before)).toBe(true)
    expect(out.notDrawn).toEqual([offPage])
    expect(Buffer.from(out.bytes).equals(original)).toBe(false)
    expect(Buffer.from(out.bytes).subarray(0, 5).toString()).toBe('%PDF-')
    const copy = await PDFDocument.load(out.bytes)
    expect(copy.getPageCount()).toBe(2)
    const text = await readStatement(Buffer.from(out.bytes))
    expect(text.lines.some((l) => l.text.includes('-2,240.00'))).toBe(true)
  })

  it('draws nothing on an encrypted statement and says every mark was not drawn', async () => {
    const encrypted = await encryptedPdf()
    const out = await markPdf(encrypted, [MARK])
    expect(out.notDrawn).toEqual([MARK])
    expect(Buffer.from(out.bytes).equals(Buffer.from(encrypted))).toBe(true)
  })

  it('gives a damaged file back as it is, with every mark not drawn', async () => {
    const junk = new TextEncoder().encode('not a pdf at all')
    const out = await markPdf(junk, [MARK])
    expect(out).toEqual({ bytes: junk, notDrawn: [MARK], asStored: true })
  })

  it('says where a mark sits in whole points', () => {
    expect(markPlace(MARK)).toBe('page 1, at 48, 677')
  })
})

describe('itemCopy', () => {
  it("removes the file's own notes of every kind and keeps its links and form fields, then draws only the item's marks", async () => {
    const { PDFDocument: Doc, PDFName: Name } = await import('pdf-lib')
    const pdf = await Doc.create()
    const page = pdf.addPage([612, 792])
    const note = (subtype: string) =>
      pdf.context.register(
        pdf.context.obj({ Type: 'Annot', Subtype: subtype, Rect: [10, 10, 50, 20] })
      )
    page.node.set(
      Name.of('Annots'),
      pdf.context.obj([
        note('Highlight'),
        note('Popup'),
        note('Link'),
        // A box drawn round another person's line, and a sticky note beside it.
        note('Square'),
        note('Text'),
        note('Circle'),
        note('Ink'),
        note('FreeText'),
        note('Stamp'),
        note('Widget'),
      ])
    )
    const { itemCopy } = await import('./mark-pdf')
    const out = await itemCopy(await pdf.save(), [
      { page: 1, x: 50, y: 600, width: 100, height: 12 },
    ])
    expect(out.notDrawn).toEqual([])
    const back = await Doc.load(out.bytes)
    const kinds = back
      .getPages()[0]!
      .node.Annots()!
      .asArray()
      .map((r) =>
        (back.context.lookup(r) as unknown as { get: (n: unknown) => unknown })
          .get(Name.of('Subtype'))!
          .toString()
      )
    expect(kinds).toEqual(['/Link', '/Widget'])
  })

  it('gives a spreadsheet past the size limit back as stored, with every mark not drawn', async () => {
    const { zipSync } = await import('fflate')
    const zip = zipSync({ 'xl/sharedStrings.xml': new Uint8Array(70 * 1024 * 1024) }, { level: 9 })
    const { itemCopy } = await import('./mark-pdf')
    const mark = { page: 1, x: 1, y: 2, width: 0, height: 0 }
    const out = await itemCopy(zip, [mark])
    expect(out.bytes).toBe(zip)
    expect(out.notDrawn).toEqual([mark])
    expect(out.asStored).toBe(true)
  })

  it('says a refused spreadsheet went out as stored even with no marks to draw (a file linked by hand)', async () => {
    const { zipSync } = await import('fflate')
    const zip = zipSync({ 'xl/sharedStrings.xml': new Uint8Array(70 * 1024 * 1024) }, { level: 9 })
    const { itemCopy, servedAs } = await import('./mark-pdf')
    expect(servedAs(await itemCopy(zip, []))).toBe('as stored')
    expect(servedAs(null)).toBe('highlighted')
  })
})
