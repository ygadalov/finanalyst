import { createClient } from '@supabase/supabase-js'

export const SUPABASE_URL = 'https://wtylnmynyuijnuphdjwe.supabase.co'
export const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_p9TlSTUhfHMZlI8kMmfE3A_dZmWyXuf'
export const STORAGE_BUCKET = 'ras-source-files'

export const SUPABASE_NETWORK_ERROR_EVENT = 'finanalyst:supabase-network-error'
export const SUPABASE_NETWORK_RESTORED_EVENT = 'finanalyst:supabase-network-restored'

const READ_METHODS = new Set(['GET', 'HEAD'])
const RETRYABLE_STATUSES = new Set([502, 503, 504])
const REST_CACHE_TTL_MS = 10000
const REST_CACHE_LIMIT = 40
const CACHEABLE_RESOURCES = new Set([
  'companies',
  'reporting_periods',
  'line_mappings',
  'metric_definitions',
  'industry_profiles',
  'company_industry_profiles',
])

type ResponseSnapshot = {
  body: ArrayBuffer
  headers: [string, string][]
  status: number
  statusText: string
}

type PendingGet = {
  generation: number
  promise: Promise<ResponseSnapshot>
}

const restGetCache = new Map<string, { snapshot: ResponseSnapshot; expiresAt: number }>()
const pendingRestGets = new Map<string, PendingGet>()
let restCacheGeneration = 0

function requestMethod(input: RequestInfo | URL, init?: RequestInit): string {
  return (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
}

function requestUrl(input: RequestInfo | URL): string {
  return input instanceof Request ? input.url : String(input)
}

function requestKey(input: RequestInfo | URL, init?: RequestInit): string {
  const headers = new Headers(input instanceof Request ? input.headers : undefined)
  new Headers(init?.headers).forEach((value, key) => headers.set(key, value))
  return `${requestUrl(input)}\n${JSON.stringify([...headers.entries()])}`
}

function cacheableResource(url: string): boolean {
  const match = new URL(url).pathname.match(/\/rest\/v1\/([^/]+)$/)
  return match ? CACHEABLE_RESOURCES.has(match[1]) : false
}

function snapshotResponse(snapshot: ResponseSnapshot): Response {
  const emptyBody = snapshot.status === 204 || snapshot.status === 205 || snapshot.status === 304
  return new Response(emptyBody ? null : snapshot.body.slice(0), {
    status: snapshot.status,
    statusText: snapshot.statusText,
    headers: snapshot.headers,
  })
}

function notifyNetworkError() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(SUPABASE_NETWORK_ERROR_EVENT))
}

function notifyNetworkRestored() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(SUPABASE_NETWORK_RESTORED_EVENT))
}

async function fetchOnce(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  originalSignal: AbortSignal | undefined,
  method: string,
): Promise<Response> {
  const controller = new AbortController()
  const forwardAbort = () => controller.abort()
  if (originalSignal?.aborted) forwardAbort()
  originalSignal?.addEventListener('abort', forwardAbort, { once: true })
  const timeout = setTimeout(() => controller.abort(), READ_METHODS.has(method) ? 15000 : 60000)
  try {
    return await fetch(input, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timeout)
    originalSignal?.removeEventListener('abort', forwardAbort)
  }
}

async function retrying<T>(
  operation: () => Promise<T>,
  method: string,
  originalSignal: AbortSignal | undefined,
  shouldRetry: (value: T) => boolean,
  beforeRetry?: (value: T) => void,
  allowRetry = true,
): Promise<T> {
  const canRetry = allowRetry && READ_METHODS.has(method)
  const attempts = canRetry ? 3 : 1
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const value = await operation()
      if (canRetry && attempt < attempts - 1 && shouldRetry(value)) {
        beforeRetry?.(value)
        await new Promise((resolve) => setTimeout(resolve, 350 * (2 ** attempt)))
        continue
      }
      notifyNetworkRestored()
      return value
    } catch (error) {
      if (originalSignal?.aborted) throw error
      if (canRetry && attempt < attempts - 1) {
        await new Promise((resolve) => setTimeout(resolve, 350 * (2 ** attempt)))
        continue
      }
      notifyNetworkError()
      throw new Error(
        'Не удалось соединиться с сервером данных. Проверьте сеть или VPN и повторите операцию.',
        { cause: error },
      )
    }
  }
  throw new Error('Не удалось выполнить запрос к серверу данных.')
}

function invalidateRestCache() {
  restCacheGeneration += 1
  restGetCache.clear()
  pendingRestGets.clear()
}

async function supabaseFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const method = requestMethod(input, init)
  const originalSignal = init?.signal ?? (input instanceof Request ? input.signal : undefined)
  if (!READ_METHODS.has(method)) invalidateRestCache()

  const url = requestUrl(input)
  // postgrest-js уже повторяет сетевые ошибки GET/HEAD; не умножаем его попытки своими.
  const isPostgrestRequest = new URL(url).pathname.startsWith('/rest/v1/')
  const isRestGet = method === 'GET' && isPostgrestRequest
  if (isRestGet) {
    const key = requestKey(input, init)
    const cached = restGetCache.get(key)
    if (cached && cached.expiresAt > Date.now()) return snapshotResponse(cached.snapshot)
    if (cached) restGetCache.delete(key)

    const pending = pendingRestGets.get(key)
    if (pending?.generation === restCacheGeneration) {
      return snapshotResponse(await pending.promise)
    }

    const generation = restCacheGeneration
    const promise = retrying(async (): Promise<ResponseSnapshot> => {
      const response = await fetchOnce(input, init, undefined, method)
      const headers: [string, string][] = []
      response.headers.forEach((value, header) => headers.push([header, value]))
      return {
        body: await response.arrayBuffer(),
        headers,
        status: response.status,
        statusText: response.statusText,
      }
    }, method, undefined, (snapshot) => RETRYABLE_STATUSES.has(snapshot.status), undefined, false)
    pendingRestGets.set(key, { generation, promise })

    try {
      const snapshot = await promise
      const successful = snapshot.status >= 200 && snapshot.status < 300
      if (successful && generation === restCacheGeneration && cacheableResource(url)) {
        if (restGetCache.size >= REST_CACHE_LIMIT) {
          const oldest = restGetCache.keys().next().value
          if (oldest) restGetCache.delete(oldest)
        }
        restGetCache.set(key, { snapshot, expiresAt: Date.now() + REST_CACHE_TTL_MS })
      }
      return snapshotResponse(snapshot)
    } finally {
      if (pendingRestGets.get(key)?.promise === promise) pendingRestGets.delete(key)
    }
  }

  return retrying(
    () => fetchOnce(input, init, originalSignal, method),
    method,
    originalSignal,
    (response) => RETRYABLE_STATUSES.has(response.status),
    (response) => { void response.body?.cancel() },
    !isPostgrestRequest,
  )
}

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  global: { fetch: supabaseFetch },
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
})

export function errorText(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'object' && error && 'message' in error) {
    return String((error as { message: unknown }).message)
  }
  return String(error)
}
