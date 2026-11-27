import { useContextStore } from '../stores/context'

/** Kick off the first scan when the studio opens. */
export default defineNuxtPlugin(async () => {
  if (!import.meta.client) return
  const store = useContextStore()
  if (store.status === 'idle') await store.scan()
})
