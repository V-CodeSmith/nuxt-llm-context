import type { ComputedRef, Ref } from 'vue'
import type { ScanResult } from '../../types'

export interface UseLLMContextReturn {
  /** Latest scan result, or null before the first scan. */
  result: Ref<ScanResult | null>
  /** True while the analyzer is running. */
  pending: Ref<boolean>
  /** Last error message, cleared on the next scan. */
  error: Ref<string | null>
  /** True once a scan has produced a result. */
  ready: ComputedRef<boolean>
  /** Run the analyzer. `write: true` also writes the output file (dev only). */
  scan: (options?: { write?: boolean, force?: boolean }) => Promise<ScanResult | null>
}

/**
 * Programmatic access to the generated context.
 *
 * Talks to the dev-only `/__llm-context/scan` route, so this is a development
 * and playground helper — in a production build the route is not registered.
 */
export function useLLMContext(): UseLLMContextReturn {
  const state = useState<ScanResult | null>('llm-context:result', () => null)
  const pending = useState<boolean>('llm-context:pending', () => false)
  const error = useState<string | null>('llm-context:error', () => null)

  const ready = computed(() => !!state.value?.llmsTxt)
  const config = useRuntimeConfig() as { public: { llmContext?: { enabled?: boolean } } }

  async function scan(options: { write?: boolean, force?: boolean } = {}) {
    if (import.meta.server) return state.value
    if (pending.value) return state.value
    if (state.value && !options.force) return state.value

    pending.value = true
    error.value = null
    try {
      const query: Record<string, string> = {}
      if (options.write) query.write = '1'
      state.value = await $fetch<ScanResult>('/__llm-context/scan', { query })
      return state.value
    }
    catch (err) {
      const typed = err as { data?: { error?: string, message?: string }, message?: string }
      error.value = typed.data?.error || typed.data?.message || typed.message || 'scan failed'
      return null
    }
    finally {
      pending.value = false
    }
  }

  if (config.public.llmContext?.enabled === false) {
    error.value = 'nuxt-llm-context is disabled in this build'
  }

  return { result: state, pending, error, ready, scan }
}
