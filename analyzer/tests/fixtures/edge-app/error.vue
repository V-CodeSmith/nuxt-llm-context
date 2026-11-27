<script setup lang="ts">
defineProps<{ error: { statusCode: number } }>()
</script>

<template>
  <main>
    <h1>{{ error.statusCode }}</h1>
  </main>
</template>
