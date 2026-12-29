import { Inflate } from 'fflate'

/**
 * What an .xlsx or .docx (both zips) may unpack to before it is read. The readers (ExcelJS, mammoth) unpack every part
 * in memory, so a small file that unpacks to gigabytes would fill the API's memory and stop it for everyone.
 */
export const MAX_OFFICE_UNPACKED = 60 * 1024 * 1024

/** At most this many parts: a real workbook or Word file has a few dozen. */
const MAX_ENTRIES = 10_000
const SLICE = 16 * 1024

const u16 = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8)
const u32 = (b: Uint8Array, at: number) => (u16(b, at) | (u16(b, at + 2) << 16)) >>> 0

/** What `unpackedCheck` found: within the limit, past it, or not a zip it could walk. */
export type UnpackedCheck = 'ok' | 'too-large' | 'unreadable'

/**
 * Whether the zip unpacks to at most `max` bytes in all, counted by actually unpacking each part its central directory
 * lists, never by the sizes it declares, which a file can lie about. Stops as soon as the count passes `max`. The
 * directory walked is the one the readers' JSZip opens: the last end record in the file, its directory exactly where
 * that record says and ending right at it, so no part the readers unpack goes uncounted. A zip that can't be walked
 * that way is 'unreadable'; one that uses zip64 or lists too many parts is 'too-large' (no spreadsheet or Word file
 * of the size we accept needs either).
 */
export function unpackedCheck(bytes: Uint8Array, max = MAX_OFFICE_UNPACKED): UnpackedCheck {
  // The end-of-central-directory record: the last one anywhere in the file, as JSZip searches.
  let eocd = -1
  for (let i = bytes.length - 4; i >= 0; i--)
    if (u32(bytes, i) === 0x06054b50) {
      eocd = i
      break
    }
  if (eocd < 0 || eocd + 22 > bytes.length) return 'unreadable'
  const disk = u16(bytes, eocd + 4)
  const dirDisk = u16(bytes, eocd + 6)
  const onDisk = u16(bytes, eocd + 8)
  const count = u16(bytes, eocd + 10)
  const size = u32(bytes, eocd + 12)
  let at = u32(bytes, eocd + 16)
  // Any field at its largest value sends JSZip to the zip64 records.
  if (
    disk === 0xffff ||
    dirDisk === 0xffff ||
    onDisk === 0xffff ||
    count === 0xffff ||
    size === 0xffffffff ||
    at === 0xffffffff ||
    count > MAX_ENTRIES
  )
    return 'too-large'
  // One disk, and the directory exactly where the end record says (JSZip shifts every offset otherwise).
  if (disk !== 0 || dirDisk !== 0 || onDisk !== count || at + size !== eocd) return 'unreadable'
  const dirStart = at
  // Every record the directory holds, not only as many as the count declares: a reader that walks the records until
  // they end (JSZip) must find none this check did not count. Each part's place is checked before anything is
  // unpacked.
  const parts: { method: number; local: number; start: number; end: number; size: number }[] = []
  for (; at + 4 <= bytes.length && u32(bytes, at) === 0x02014b50;) {
    if (parts.length >= MAX_ENTRIES) return 'too-large'
    if (at + 46 > bytes.length) return 'unreadable'
    const method = u16(bytes, at + 10)
    const packed = u32(bytes, at + 20)
    const size = u32(bytes, at + 24)
    const local = u32(bytes, at + 42)
    if (packed === 0xffffffff || local === 0xffffffff || size === 0xffffffff) return 'too-large'
    at += 46 + u16(bytes, at + 28) + u16(bytes, at + 30) + u16(bytes, at + 32)
    if (method !== 0 && method !== 8) return 'unreadable'
    if (local + 30 > dirStart || u32(bytes, local) !== 0x04034b50) return 'unreadable'
    const start = local + 30 + u16(bytes, local + 26) + u16(bytes, local + 28)
    // Its data lies before the directory.
    if (start + packed > dirStart) return 'unreadable'
    parts.push({ method, local, start, end: start + packed, size })
  }
  // The records found must be the ones declared, ending where the end record begins.
  if (parts.length !== count || at !== eocd) return 'unreadable'
  // No two parts share or overlap their bytes: parts pointing at the same data could cost far more unpacking than
  // the file holds while adding little to the count. So at most the file's own bytes are ever unpacked.
  const byPlace = [...parts].sort((p, q) => p.local - q.local)
  for (let i = 1; i < byPlace.length; i++)
    if (byPlace[i]!.local < byPlace[i - 1]!.end) return 'unreadable'
  // What the parts declare counts too: a reader (fflate) sets aside memory for each part by its declared size.
  if (parts.reduce((n, p) => n + p.size, 0) > max) return 'too-large'
  let total = 0
  for (const { method, start, end, size } of parts) {
    const before = total
    const data = bytes.subarray(start, end)
    if (method === 0) total += data.length
    else {
      const inflate = new Inflate((chunk) => {
        total += chunk.length
      })
      try {
        for (let i = 0; i < data.length && total <= max; i += SLICE)
          inflate.push(data.subarray(i, i + SLICE), i + SLICE >= data.length)
      } catch {
        return 'unreadable'
      }
    }
    if (total > max) return 'too-large'
    // A part that unpacks to other than it declares is a file the readers might size differently.
    if (total - before !== size) return 'unreadable'
  }
  return 'ok'
}

/** Throws `tooLarge` past the limit and `unreadable` when the file is not a zip the check can walk. */
export function assertUnpacksWithin(
  bytes: Uint8Array,
  errors: { tooLarge: () => Error; unreadable: () => Error },
  max = MAX_OFFICE_UNPACKED
): void {
  const found = unpackedCheck(bytes, max)
  if (found === 'too-large') throw errors.tooLarge()
  if (found === 'unreadable') throw errors.unreadable()
}
