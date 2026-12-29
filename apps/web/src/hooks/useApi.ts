import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type SetStateAction,
} from 'react'
import { useSession } from '@/auth/session'
import { ApiError, apiBytes, apiDownload, apiFetch } from '@/services/api'

/**
 * A shared link's page (#236) has no account: its calls carry the session its emailed code opened, in place of the
 * signed-in person's token, so the document viewers read the link's files as they read any other.
 */
const TokenOverride = createContext<(() => Promise<string | null>) | null>(null)
export const ApiTokenProvider = TokenOverride.Provider

/** The API bound to the current session: get, post, patch, put, del, upload, bytes and download. */
export function useApi() {
  const session = useSession()
  const override = useContext(TokenOverride)
  const getToken = override ?? session.getToken
  return useMemo(() => {
    const call = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
      const token = await getToken()
      return apiFetch<T>(path, token, {
        method,
        body:
          body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
      })
    }
    return {
      get: <T>(path: string) => call<T>('GET', path),
      post: <T>(path: string, body?: unknown) => call<T>('POST', path, body),
      patch: <T>(path: string, body?: unknown) => call<T>('PATCH', path, body),
      put: <T>(path: string, body?: unknown) => call<T>('PUT', path, body),
      del: <T>(path: string, body?: unknown) => call<T>('DELETE', path, body),
      upload: <T>(path: string, form: FormData) => call<T>('POST', path, form),
      bytes: async (path: string) => apiBytes(path, await getToken()),
      download: async <T = never>(path: string, fileName: string) =>
        apiDownload<T>(path, await getToken(), fileName),
    }
  }, [getToken])
}

/** What an address answered, kept with that address. */
export interface Answer<T> {
  path: string
  data: T | null
  error: string | null
  status: number | null
}

/** The answer, only while its own address is the one asked for: another workspace's, engagement's or month's is none. */
export const answerFor = <T>(answer: Answer<T> | null, path: string | null) =>
  answer?.path === path ? answer : null

/**
 * Loads `path` when it or the session changes; `reload` fetches it again in place, with what is there kept meanwhile.
 * `status` is a failed load's HTTP status. Records are only ever shown for the address they were loaded from: when
 * `path` changes, `data` and `error` are empty from that render on, and a `setData` for the address left does nothing.
 */
export function useLoad<T>(path: string | null) {
  const api = useApi()
  const [answer, setAnswer] = useState<Answer<T> | null>(null)
  const [busy, setBusy] = useState(false)
  const version = useRef(0)
  const now = useRef(path)
  now.current = path
  const load = useCallback(async () => {
    // A reload asked for by the address left would drop the new one's answer.
    if (!path || now.current !== path) return
    const v = ++version.current
    setBusy(true)
    try {
      const data = await api.get<T>(path)
      if (v === version.current) setAnswer({ path, data, error: null, status: null })
    } catch (e) {
      if (v === version.current)
        setAnswer((was) => ({
          path,
          data: answerFor(was, path)?.data ?? null,
          error: (e as Error).message,
          status: e instanceof ApiError ? e.status : null,
        }))
    } finally {
      if (v === version.current) setBusy(false)
    }
  }, [api, path])
  useEffect(() => {
    void load()
  }, [load])

  const setData = useCallback(
    (next: SetStateAction<T | null>) => {
      if (!path || now.current !== path) return
      setAnswer((was) => {
        const here = answerFor(was, path)
        const data =
          typeof next === 'function'
            ? (next as (was: T | null) => T | null)(here?.data ?? null)
            : next
        return { path, data, error: here?.error ?? null, status: here?.status ?? null }
      })
    },
    [path]
  )

  const here = answerFor(answer, path)
  return {
    data: here?.data ?? null,
    error: here?.error ?? null,
    status: here?.status ?? null,
    loading: !!path && (busy || !here),
    reload: load,
    setData,
  }
}
