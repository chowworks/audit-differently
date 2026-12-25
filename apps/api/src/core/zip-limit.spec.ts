import { zipSync } from 'fflate'
import { unpackedCheck } from './zip-limit'

const MB = 1024 * 1024
const enc = new TextEncoder()

/** The central directory's record of each part, to change what the zip declares. */
function centralRecords(zip: Uint8Array): number[] {
  const at: number[] = []
  for (let i = 0; i + 4 <= zip.length; i++)
    if (zip[i] === 0x50 && zip[i + 1] === 0x4b && zip[i + 2] === 0x01 && zip[i + 3] === 0x02)
      at.push(i)
  return at
}

describe('unpackedCheck', () => {
  it('passes an ordinary workbook-sized zip', () => {
    const zip = zipSync({
      '[Content_Types].xml': enc.encode('<Types/>'),
      'xl/worksheets/sheet1.xml': enc.encode('<row>1</row>'.repeat(1000)),
    })
    expect(unpackedCheck(zip)).toBe('ok')
  })

  it('refuses a small file that unpacks past the limit', () => {
    const zip = zipSync({ 'xl/sharedStrings.xml': new Uint8Array(70 * MB) }, { level: 9 })
    expect(zip.length).toBeLessThan(MB)
    expect(unpackedCheck(zip)).toBe('too-large')
  })

  it('counts what a part really unpacks to, not the size the zip declares', () => {
    const zip = zipSync({ 'xl/sharedStrings.xml': new Uint8Array(70 * MB) }, { level: 9 })
    for (const at of centralRecords(zip)) {
      // Declare 1 KB unpacked.
      zip[at + 24] = 0x00
      zip[at + 25] = 0x04
      zip[at + 26] = 0
      zip[at + 27] = 0
    }
    expect(unpackedCheck(zip)).toBe('too-large')
  })

  it('adds up every part, so many parts under the limit each still count together', () => {
    const files: Record<string, Uint8Array> = {}
    for (let i = 0; i < 8; i++) files[`part${i}.xml`] = new Uint8Array(10 * MB)
    expect(unpackedCheck(zipSync(files, { level: 9 }))).toBe('too-large')
  })

  it('keeps the limit it is given', () => {
    const zip = zipSync({ 'a.xml': new Uint8Array(2 * MB) })
    expect(unpackedCheck(zip, MB)).toBe('too-large')
    expect(unpackedCheck(zip, 3 * MB)).toBe('ok')
  })

  it('counts every record the directory holds, even past the count the zip declares', () => {
    const files: Record<string, Uint8Array> = {}
    for (let i = 0; i < 8; i++) files[`part${i}.xml`] = new Uint8Array(10 * MB)
    const zip = zipSync(files, { level: 9 })
    // Declare one part in the end record (entries on this disk, and in all).
    const eocd = zip.length - 22
    zip[eocd + 8] = 1
    zip[eocd + 9] = 0
    zip[eocd + 10] = 1
    zip[eocd + 11] = 0
    // A check that stopped at the declared count would see 10 MB of the 80 MB.
    expect(unpackedCheck(zip)).toBe('too-large')
  })

  it('calls a zip that holds more records than it declares unreadable, even under the limit', () => {
    const zip = zipSync({ 'a.xml': enc.encode('<a/>'), 'b.xml': enc.encode('<b/>') })
    const eocd = zip.length - 22
    zip[eocd + 8] = 1
    zip[eocd + 10] = 1
    expect(unpackedCheck(zip)).toBe('unreadable')
  })

  it('calls a zip whose declared count is more than the records it holds unreadable', () => {
    const zip = zipSync({ 'a.xml': enc.encode('<a/>') })
    const eocd = zip.length - 22
    zip[eocd + 8] = 2
    zip[eocd + 10] = 2
    expect(unpackedCheck(zip)).toBe('unreadable')
  })

  it('calls bytes that are not a zip unreadable', () => {
    expect(unpackedCheck(enc.encode('Date,Amount\n2026-09-01,10.00\n'))).toBe('unreadable')
    expect(unpackedCheck(new Uint8Array(0))).toBe('unreadable')
  })
})
