<script setup lang="ts">
const { data } = await useFetch('/api/posts')
</script>

<template>
  <div>
    <WidgetCard v-for="post in data" :key="post.id" :post="post" />
  </div>
</template>
