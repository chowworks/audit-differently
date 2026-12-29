import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { PDFDocument, StandardFonts, rgb, type PDFFont } from 'pdf-lib'
import { ALLOCATION_TYPE_LABELS, type AllocationType, type BooksSplitDto } from '@ad/types'
import { booksNote, fileWord, type NoteText } from './books-note'
import { unpackedCheck } from '../core/zip-limit'

export type { NoteText }

/**
 * The note a shared cost's receipt or payment proof opens with (owner's decision, 2026-12-29: the split pay stub's note
 * page is the model). The proof shows the whole bill and the line is one program's share of it, so its own copy first
 * says so: as the books split it, every program's dollars with this line's row marked; else what the bookkeeper
 * supplied, word for word. Drawn as a page, a sheet or a Word page of its own before the file's, so nothing of the file
 * is changed.
 */

/** The expense fields a note is drawn from. */
export interface SharedExpense {
  allocationType: AllocationType | string
  totalCost: unknown
  allocatedAmount: unknown
  allocationNote: string | null
  booksSplit?: unknown
}

const money = (n: number) =>
  `${n < 0 ? '−' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/**
 * The note of a shared expense's proof, or null for a direct one. A books line with its split kept shows the books'
 * split; any other shows what the bookkeeper supplied: the whole amount, the amount charged, the option chosen and
 * their own words for how the share was worked out.
 */
export function shareNote(e: SharedExpense, kind: string): NoteText | null {
  if (e.allocationType === 'direct') return null
  const split = e.booksSplit as BooksSplitDto | null | undefined
  if (e.allocationType === 'books' && split?.rows?.length) return booksNote(split, kind)
  const total = Number(e.totalCost)
  const charged = Number(e.allocatedAmount)
  const word = fileWord(kind)
  const how = ALLOCATION_TYPE_LABELS[e.allocationType as AllocationType] ?? e.allocationType
  return {
    title: `Why this line is ${money(charged)} of ${money(total)}`,
    body: `This ${word} shows the whole ${money(total)}. This line is ${money(charged)} of it, as the bookkeeper supplied it below.`,
    head: ['', 'Amount'],
    rows: [
      { label: 'Total', amount: money(total), mine: false },
      { label: 'Charged to this program', amount: money(charged), mine: true },
    ],
    total: null,
    after: [
      { label: `How much goes to this program: ${how}` },
      ...(e.allocationNote ? [{ label: `How the share was worked out: ${e.allocationNote}` }] : []),
    ],
    footer: `Added by Audit Differently to this copy of the ${word}. The ${word} follows.`,
  }
}

// ── As a PDF page ──────────────────────────────────────────────────────────

/** Text a standard font can draw: a character it has no glyph for becomes "?", never a failed copy. */
function drawable(font: PDFFont, text: string) {
  let out = ''
  for (const ch of text) {
    try {
      font.encodeText(ch)
      out += ch
    } catch {
      out += '?'
    }
  }
  return out
}

function wrap(font: PDFFont, size: number, text: string, width: number): string[] {
  const lines: string[] = []
  let now = ''
  for (const word of text.split(/\s+/)) {
    const next = now ? `${now} ${word}` : word
    if (now && font.widthOfTextAtSize(next, size) > width) {
      lines.push(now)
      now = word
    } else now = next
  }
  if (now) lines.push(now)
  return lines
}

/** Puts the note before the file's first page, the same size as it (else US Letter), as a split pay stub's note is. */
export async function addNotePage(pdf: PDFDocument, note: NoteText): Promise<void> {
  const regular = await pdf.embedFont(StandardFonts.Helvetica)
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold)
  const first = pdf.getPages()[0]?.getSize()
  // The document's own page size, never smaller than Letter: a small receipt's page would leave the note no room.
  const size = {
    width: Math.max(first?.width ?? 0, 612),
    height: Math.max(first?.height ?? 0, 792),
  }
  const margin = 48
  // The note goes before the document's pages, on as many pages as it takes (a cost shared by many programs).
  let at = 0
  let page = pdf.insertPage(at, [size.width, size.height])
  const width = size.width - margin * 2
  let y = size.height - margin
  const room = (h: number) => {
    if (y - h >= margin) return
    page = pdf.insertPage(++at, [size.width, size.height])
    y = size.height - margin
  }
  const ink = rgb(0.1, 0.12, 0.16)
  const soft = rgb(0.38, 0.42, 0.48)
  const text = (t: string, x: number, at: number, font: PDFFont, s: number, color = ink) =>
    page.drawText(drawable(font, t), { x, y: at, size: s, font, color })
  const right = (t: string, x: number, at: number, font: PDFFont, s: number, color = ink) =>
    text(t, x - font.widthOfTextAtSize(drawable(font, t), s), at, font, s, color)
  const para = (t: string, font: PDFFont, s: number, gap: number, color = ink) => {
    for (const l of wrap(font, s, drawable(font, t), width)) {
      room(s + gap)
      y -= s + gap
      text(l, margin, y, font, s, color)
    }
  }
  const rule = () =>
    page.drawLine({
      start: { x: margin, y },
      end: { x: margin + width, y },
      thickness: 0.8,
      color: soft,
    })

  para(note.title, bold, 15, 4)
  y -= 6
  para(note.body, regular, 10.5, 4.5)
  y -= 18

  const s = 10
  const amountX = margin + width
  const labelWidth = width * 0.7
  const row = (label: string, amount: string | undefined, font: PDFFont, mark: boolean) => {
    const lines = wrap(font, s, drawable(font, label), labelWidth)
    const h = lines.length * (s + 3) + 8
    room(h)
    if (mark)
      page.drawRectangle({
        x: margin - 4,
        y: y - h + 2,
        width: width + 8,
        height: h,
        color: rgb(1, 0.84, 0),
        opacity: 0.35,
        borderColor: rgb(0.85, 0.55, 0),
        borderWidth: 1,
        borderOpacity: 0.9,
      })
    let at = y - s - 2
    for (const l of lines) {
      text(l, margin, at, font, s)
      at -= s + 3
    }
    if (amount) right(amount, amountX, y - s - 2, font, s)
    y -= h
  }
  room(s + 6 + 2 * (s + 11))
  if (note.head[0]) text(note.head[0], margin, y - s, bold, 9, soft)
  right(note.head[1], amountX, y - s, bold, 9, soft)
  y -= s + 6
  rule()
  for (const r of note.rows)
    row(r.mine ? `${r.label}  (this line)` : r.label, r.amount, r.mine ? bold : regular, r.mine)
  if (note.total) {
    rule()
    row(note.total.label, note.total.amount, bold, false)
  }
  if (note.after.length) {
    y -= 8
    for (const a of note.after) row(a.label, a.amount, regular, false)
  }
  y -= 18
  para(note.footer, regular, 8.5, 3, soft)
}

/** A picture as a PDF: the note's page (when there is one), then the picture on a page of its own, scaled to fit. */
export async function pictureWithNote(
  bytes: Uint8Array,
  png: boolean,
  note: NoteText | null
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  const image = png ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes)
  const [w, h, margin] = [612, 792, 36]
  const scale = Math.min(1, (w - 2 * margin) / image.width, (h - 2 * margin) / image.height)
  pdf.addPage([w, h]).drawImage(image, {
    x: (w - image.width * scale) / 2,
    y: (h - image.height * scale) / 2,
    width: image.width * scale,
    height: image.height * scale,
  })
  if (note) await addNotePage(pdf, note)
  return pdf.save()
}

// ── As a Word page ─────────────────────────────────────────────────────────

const xml = (t: string) =>
  t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const run = (
  t: string,
  o: { bold?: boolean; size?: number; color?: string; italic?: boolean } = {}
) =>
  `<w:r><w:rPr>${o.bold ? '<w:b/>' : ''}${o.italic ? '<w:i/>' : ''}${o.color ? `<w:color w:val="${o.color}"/>` : ''}${o.size ? `<w:sz w:val="${o.size}"/>` : ''}</w:rPr><w:t xml:space="preserve">${xml(t)}</w:t></w:r>`
const para = (runs: string, after = 120) =>
  `<w:p><w:pPr><w:spacing w:after="${after}"/></w:pPr>${runs}</w:p>`
const cell = (t: string, o: { bold?: boolean; right?: boolean; fill?: boolean } = {}) =>
  `<w:tc><w:tcPr>${o.fill ? '<w:shd w:val="clear" w:color="auto" w:fill="FFF176"/>' : ''}</w:tcPr><w:p><w:pPr><w:spacing w:after="0"/>${o.right ? '<w:jc w:val="right"/>' : ''}</w:pPr>${run(t, { bold: o.bold })}</w:p></w:tc>`

/** The note as Word paragraphs and a table, ending in a page break, for the top of a Word file's body. */
export function noteWordXml(note: NoteText): string {
  const rows = [
    `<w:tr>${cell(note.head[0], { bold: true })}${cell(note.head[1], { bold: true, right: true })}</w:tr>`,
    ...note.rows.map(
      (r) =>
        `<w:tr>${cell(r.mine ? `${r.label}  ← this line` : r.label, { bold: r.mine, fill: r.mine })}${cell(r.amount, { bold: r.mine, right: true, fill: r.mine })}</w:tr>`
    ),
    ...(note.total
      ? [
          `<w:tr>${cell(note.total.label, { bold: true })}${cell(note.total.amount, { bold: true, right: true })}</w:tr>`,
        ]
      : []),
  ]
  const table = `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders><w:insideH w:val="single" w:sz="4" w:color="CCCCCC"/></w:tblBorders></w:tblPr><w:tblGrid><w:gridCol w:w="6500"/><w:gridCol w:w="2500"/></w:tblGrid>${rows.join('')}</w:tbl>`
  return [
    para(run(note.title, { bold: true, size: 30 })),
    para(run(note.body)),
    table,
    ...note.after.map((a) => para(run(a.amount ? `${a.label}: ${a.amount}` : a.label))),
    para(run(note.footer, { italic: true, color: '666666', size: 18 })),
    '<w:p><w:r><w:br w:type="page"/></w:r></w:p>',
  ].join('')
}

/** A Word file with the note as its first page: the rest of the document untouched, after it. */
export function wordWithNote(bytes: Uint8Array, note: NoteText): Uint8Array {
  // A Word file that would unpack past what memory holds is never opened (as `assertUnpacksWithin` guards the readers).
  if (unpackedCheck(bytes) !== 'ok') throw new Error('Word file too large or unreadable')
  const files = unzipSync(bytes)
  const doc = files['word/document.xml']
  if (!doc) throw new Error('Not a Word document')
  const text = strFromU8(doc)
  const at = text.search(/<w:body[^>]*>/)
  if (at < 0) throw new Error('Not a Word document')
  const open = text.indexOf('>', at) + 1
  files['word/document.xml'] = strToU8(text.slice(0, open) + noteWordXml(note) + text.slice(open))
  return zipSync(files)
}
