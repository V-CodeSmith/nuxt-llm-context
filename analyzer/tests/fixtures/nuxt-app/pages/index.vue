<script setup lang="ts">
import { useAuth } from '~/composables/useAuth'

const { user } = useAuth()
const { data: products } = await useFetch('/api/products')
</script>

<template>
  <section class="p-4 grid gap-6">
    <AppHeader :user="user" />
    <ProductCard v-for="p in products" :key="p.id" :product="p" />
    <BaseButton>Buy</BaseButton>
  </section>
</template>
