import { useLLMContext } from './composables/useLLMContext'

/**
 * Exposes `$llmContext` — the same API as `useLLMContext()` — so it is reachable
 * as `useNuxtApp().$llmContext`. Nothing is scanned until `scan()` is called.
 */
export default defineNuxtPlugin(() => {
  const context = useLLMContext()

  return {
    provide: {
      llmContext: {
        scan: context.scan,
        result: context.result,
        pending: context.pending,
        error: context.error,
      },
    },
  }
})
