<script setup lang="ts">
defineProps<{ product: { id: number, name: string } }>()
</script>

<template>
  <article class="rounded border">
    <h2>{{ product.name }}</h2>
  </article>
</template>
