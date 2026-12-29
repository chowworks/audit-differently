import type { WatchDeps } from './source-watch'

// Reads a section from eCFR's web service. The rule sets link to the website page, which answers a program
// with a "Request Access" page and status 200, so that page is never downloaded: its address is turned into
// the service's, and only the section asked for is accepted back.
const API = 'https://www.ecfr.gov/api/versioner/v1'
const PAGE = /^https:\/\/www\.ecfr\.gov\/current\/title-(\d+)\/section-([\d.-]+)$/

interface Titles {
  titles: { number: number; up_to_date_as_of: string }[]
}

export interface EcfrReaderOptions {
  retries?: number
  retryDelayMs?: number
}

class HttpStatusError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`)
  }
}

function isRetryable(err: unknown): boolean {
  if (err instanceof HttpStatusError) {
    return err.status === 429 || err.status >= 500
  }
  return true
}

function sleep(ms: number): Promise<void> {
  return ms <= 0 ? Promise.resolve() : new Promise((resolve) => setTimeout(resolve, ms))
}

// One reader per run: the list of dates is read once and kept once it succeeds. A failed fetch is not
// cached, so one transient error cannot poison every remaining section.
export function ecfrReader(
  get: typeof fetch = fetch,
  opts: EcfrReaderOptions = {}
): WatchDeps['fetchText'] {
  const retries = opts.retries ?? 2
  const retryDelayMs = opts.retryDelayMs ?? 1_000
  let titles: Promise<Titles> | undefined

  async function download(url: string): Promise<string> {
    let lastError: unknown
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const res = await get(url, { signal: AbortSignal.timeout(30_000) })
        if (!res.ok) throw new HttpStatusError(res.status)
        return await res.text()
      } catch (err) {
        lastError = err
        if (attempt === retries || !isRetryable(err)) throw err
        await sleep(retryDelayMs * (attempt + 1))
      }
    }
    throw lastError
  }

  function loadTitles(): Promise<Titles> {
    if (!titles) {
      titles = download(`${API}/titles.json`)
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
      const text = await download(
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
