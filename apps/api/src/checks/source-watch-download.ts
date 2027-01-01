// One download with a timeout and retries, shared by the eCFR and web-page readers.

export interface DownloadOptions {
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

export async function download<T>(
  get: typeof fetch,
  url: string,
  read: (res: Response) => Promise<T>,
  opts: DownloadOptions = {}
): Promise<T> {
  const retries = opts.retries ?? 2
  const retryDelayMs = opts.retryDelayMs ?? 1_000
  let lastError: unknown
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await get(url, { signal: AbortSignal.timeout(30_000) })
      if (!res.ok) throw new HttpStatusError(res.status)
      return await read(res)
    } catch (err) {
      lastError = err
      if (attempt === retries || !isRetryable(err)) throw err
      await sleep(retryDelayMs * (attempt + 1))
    }
  }
  throw lastError
}
