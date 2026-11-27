<script setup lang="ts">
import type { User } from '~/composables/useAuth'
defineProps<{ user?: User }>()
</script>

<template>
  <header class="flex items-center justify-between">
    <NuxtLink to="/" class="font-bold">Shop</NuxtLink>
  </header>
</template>
