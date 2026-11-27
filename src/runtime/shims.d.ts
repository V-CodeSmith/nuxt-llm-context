/**
 * Minimal ambient declarations for the Nuxt/Vue auto-imports this module's
 * runtime files use. Full app type support comes from `.nuxt/types` once the
 * module is installed; these only exist so the package typechecks standalone.
 */
/// <reference types="node" />

declare function useState<T>(key: string, init: () => T): import('vue').Ref<T>
declare function computed<T>(getter: () => T): import('vue').ComputedRef<T>
declare function useRuntimeConfig(event?: unknown): Record<string, any>
declare function $fetch<T = unknown>(url: string, options?: { query?: Record<string, string> }): Promise<T>

declare function defineNuxtPlugin(plugin: (nuxtApp: Record<string, any>) => unknown): unknown

/** Nitro/Nuxt virtual module, resolved by the framework at build time. */
declare module '#imports' {
  export function defineEventHandler<T>(handler: (event: any) => T | Promise<T>): (event: any) => T | Promise<T>
  export function getQuery(event: any): Record<string, string | undefined>
  export function setResponseStatus(event: any, status: number): void
  export function setHeader(event: any, name: string, value: string): void
  export function useRuntimeConfig(event?: any): Record<string, any>
}

interface ImportMeta {
  readonly dev: boolean
  readonly server: boolean
  readonly client: boolean
}
