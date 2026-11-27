<script setup lang="ts">
import WidgetCard from '#components/WidgetCard'
import { formatDate } from '~/utils/format'

const posts = []
</script>

<template>
  <section>
    <WidgetCard v-for="post in posts" :key="post.id" :post="post" />
  </section>
</template>
