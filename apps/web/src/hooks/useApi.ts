import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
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

/** Loads `path` when it or the session changes; `reload` fetches it again in place. `status` is a failed load's HTTP status. */
export function useLoad<T>(path: string | null) {
  const api = useApi()
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<number | null>(null)
  const [loading, setLoading] = useState(!!path)
  const version = useRef(0)
  const load = useCallback(async () => {
    if (!path) return
    const v = ++version.current
    setLoading(true)
    try {
      const d = await api.get<T>(path)
      if (v === version.current) {
        setData(d)
        setError(null)
        setStatus(null)
      }
    } catch (e) {
      if (v === version.current) {
        setError((e as Error).message)
        setStatus(e instanceof ApiError ? e.status : null)
      }
    } finally {
      if (v === version.current) setLoading(false)
    }
  }, [api, path])
  useEffect(() => {
    void load()
  }, [load])
  return { data, error, status, loading, reload: load, setData }
}
