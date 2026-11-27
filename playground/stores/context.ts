import { defineStore } from 'pinia'

/** Playground state. Scanning itself comes from the module's composable. */
export const useContextStore = defineStore('llm-context', () => {
  const { result, error, pending, scan: runScan } = useLLMContext()

  const writing = ref(false)
  const copied = ref(false)

  const status = computed<'idle' | 'scanning' | 'ready' | 'error'>(() => {
    if (pending.value) return 'scanning'
    if (error.value) return 'error'
    return result.value ? 'ready' : 'idle'
  })

  const tokenCount = computed(() => result.value?.tokenEstimate ?? 0)
  const coreCount = computed(() => result.value?.coreFiles.length ?? 0)
  const unusedCount = computed(() => result.value?.unusedFiles.length ?? 0)
  const usageCount = computed(() => Object.keys(result.value?.componentUsage ?? {}).length)
  const naiveTokens = computed(
    () => result.value?.files.reduce((sum, file) => sum + file.tokens, 0) ?? 0,
  )
  const savings = computed(() => {
    if (!naiveTokens.value) return 0
    return Math.max(0, Math.round((1 - tokenCount.value / naiveTokens.value) * 100))
  })

  async function scan(write = false) {
    const data = await runScan({ write, force: true })
    if (write && data) {
      writing.value = true
      setTimeout(() => (writing.value = false), 1200)
    }
  }

  async function copy() {
    if (!result.value) return
    await navigator.clipboard.writeText(result.value.llmsTxt)
    copied.value = true
    setTimeout(() => (copied.value = false), 1400)
  }

  return {
    result,
    error,
    pending,
    status,
    writing,
    copied,
    tokenCount,
    coreCount,
    unusedCount,
    usageCount,
    naiveTokens,
    savings,
    scan,
    copy,
  }
})
