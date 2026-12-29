import type { WatchDeps } from './source-watch'
import { download, type DownloadOptions } from './source-watch-download'

// Reads a section from eCFR's web service. The rule sets link to the website page, which answers a program
// with a "Request Access" page and status 200, so that page is never downloaded: its address is turned into
// the service's, and only the section asked for is accepted back.
const API = 'https://www.ecfr.gov/api/versioner/v1'
const PAGE = /^https:\/\/www\.ecfr\.gov\/current\/title-(\d+)\/section-([\d.-]+)$/

interface Titles {
  titles: { number: number; up_to_date_as_of: string }[]
}

// One reader per run: the list of dates is read once and kept once it succeeds. A failed fetch is not
// cached, so one transient error cannot poison every remaining section.
export function ecfrReader(
  get: typeof fetch = fetch,
  opts: DownloadOptions = {}
): WatchDeps['fetchText'] {
  let titles: Promise<Titles> | undefined

  const read = (url: string) => download(get, url, (res) => res.text(), opts)

  function loadTitles(): Promise<Titles> {
    if (!titles) {
      titles = read(`${API}/titles.json`)
        .then((body) => JSON.parse(body) as Titles)
        .catch((err) => {
          titles = undefined
          throw err
        })
    }
    return titles
  }

  return async (url) => {
    const [, title, section] = PAGE.exec(url) ?? []
    if (!title) return { text: null, reason: 'not an eCFR section address' }
    try {
      const date = (await loadTitles()).titles.find(
        (t) => t.number === Number(title)
      )?.up_to_date_as_of
      if (!date) return { text: null, reason: `no date for title ${title}` }
      const part = section.split('.')[0]
      const text = await read(
        `${API}/full/${date}/title-${title}.xml?part=${part}&section=${section}`
      )
      if (!text.includes(`<DIV8 N="${section}"`)) {
        return { text: null, reason: 'not the section asked for' }
      }
      return { text, reason: '' }
    } catch (error) {
      return { text: null, reason: error instanceof Error ? error.message : String(error) }
    }
  }
}
