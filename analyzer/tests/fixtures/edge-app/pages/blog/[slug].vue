<script setup lang="ts">
const route = useRoute()
definePageMeta({ middleware: 'auth' })
</script>

<template>
  <article>{{ route.params.slug }}</article>
</template>
