export default defineNuxtConfig({
  modules: [
    '@pinia/nuxt',
    '../dist/module.mjs',
  ],
  llmContext: {
    outputPath: 'llms.txt',
    maxTokens: 1200,
    shareUrl: true,
  },
  devtools: { enabled: false },
  compatibilityDate: '2025-01-01',
  app: {
    head: {
      title: 'nuxt-llm-context playground',
      meta: [{ name: 'viewport', content: 'width=device-width, initial-scale=1' }],
    },
  },
})
