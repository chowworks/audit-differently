import { createHash } from 'node:crypto'
import type { WatchDeps } from './source-watch'
import { download, type DownloadOptions } from './source-watch-download'

// Reads the sources outside eCFR: Delaware Code sections, the U.S. Code, GSA's mileage page and Delaware's
// executive orders. Each page is cut down to its legal text, so a change to a menu or banner is not a change.
// A page that no longer has the expected markup "could not be checked": it is never read as unchanged.

type Cut = (html: string, address: URL) => string | null

function between(html: string, start: string, end: string): string | null {
  const from = html.indexOf(start)
  if (from === -1) return null
  const to = html.indexOf(end, from + start.length)
  return to === -1 ? null : html.slice(from, to)
}

// One section of a chapter page, named by the address's #fragment. It ends where the next one starts.
const delawareSection: Cut = (html, address) => {
  const head = `<div class="SectionHead" id="${address.hash.slice(1)}">`
  const from = html.indexOf(head)
  if (!address.hash || from === -1) return null
  const ends = [html.indexOf('<div class="Section">', from), html.indexOf('<footer', from)].filter(
    (i) => i !== -1
  )
  return ends.length ? html.slice(from, Math.min(...ends)) : null
}

// The statute and its source credit, without the site's "current through Public Law ..." line or the notes.
const usCodeSection: Cut = (html, address) => {
  const [, title, section] = /\/t(\w+)\/s(\w+)\/?$/.exec(address.pathname) ?? []
  if (!title || !html.includes(`${title} U.S.C. ${section}`)) return null
  return between(html, '<div class="statutory-body-container">', '<div class="note-block"')
}

// The current rates, without the table of past years below them.
const gsaMileage: Cut = (html) => {
  const text = between(html, '<h1', 'Find a past mileage rate')
  return text?.includes('<table') ? text : null
}

const delawareExecutiveOrder: Cut = (html) => between(html, '<div class="eo-body">', '</article>')

const PAGES: Record<string, Cut> = {
  'delcode.delaware.gov': delawareSection,
  'uscode.house.gov': usCodeSection,
  'www.gsa.gov': gsaMileage,
  'governor.delaware.gov': delawareExecutiveOrder,
}

function withoutCode(html: string): string {
  return html.replace(/<(script|style)\b[\s\S]*?<\/\1>|<!--[\s\S]*?-->/g, ' ')
}

// One reader per run: a chapter page cited for several sections is downloaded once. A failed download is not
// kept.
export function webReader(
  get: typeof fetch = fetch,
  opts: DownloadOptions = {}
): WatchDeps['fetchText'] {
  const pages = new Map<string, Promise<Buffer>>()

  function page(url: string): Promise<Buffer> {
    let found = pages.get(url)
    if (!found) {
      found = download(get, url, async (res) => Buffer.from(await res.arrayBuffer()), opts).catch(
        (err) => {
          pages.delete(url)
          throw err
        }
      )
      pages.set(url, found)
    }
    return found
  }

  return async (url) => {
    try {
      const address = new URL(url)
      const isPdf = address.pathname.endsWith('.pdf')
      const cut = PAGES[address.hostname]
      if (!isPdf && !cut) return { text: null, reason: 'no reader for this site' }

      const bytes = await page(url.split('#')[0])
      if (isPdf) {
        // A scanned order has no text to read, so the file itself is fingerprinted.
        if (bytes.subarray(0, 4).toString() !== '%PDF') return { text: null, reason: 'not a PDF' }
        const sha = createHash('sha256').update(bytes).digest('hex')
        return { text: `PDF file with SHA-256 ${sha}`, reason: '' }
      }

      const text = cut(bytes.toString('utf8'), address)
      if (text === null) return { text: null, reason: 'the page does not have the expected text' }
      return { text: withoutCode(text), reason: '' }
    } catch (error) {
      return { text: null, reason: error instanceof Error ? error.message : String(error) }
    }
  }
}
