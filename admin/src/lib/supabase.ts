import { createClient } from '@supabase/supabase-js'

export const SUPABASE_URL = 'https://wtylnmynyuijnuphdjwe.supabase.co'
export const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_p9TlSTUhfHMZlI8kMmfE3A_dZmWyXuf'
export const STORAGE_BUCKET = 'ras-source-files'

async function supabaseFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
  const originalSignal = init?.signal ?? (input instanceof Request ? input.signal : undefined)
  const controller = new AbortController()
  const forwardAbort = () => controller.abort()
  originalSignal?.addEventListener('abort', forwardAbort, { once: true })
  const timeout = setTimeout(() => controller.abort(), method === 'GET' || method === 'HEAD' ? 15000 : 60000)
  try {
    // PostgREST сам выполняет ограниченные повторы для идемпотентных запросов.
    return await fetch(input, { ...init, signal: controller.signal })
  } catch (error) {
    if (originalSignal?.aborted) throw error
    throw new Error('Supabase недоступен: проверьте интернет-соединение и повторите операцию.', { cause: error })
  } finally {
    clearTimeout(timeout)
    originalSignal?.removeEventListener('abort', forwardAbort)
  }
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
