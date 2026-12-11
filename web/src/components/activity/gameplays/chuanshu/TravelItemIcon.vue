<script setup lang="ts">
import { ref, watch } from 'vue'

const props = defineProps<{ image?: string, name: string }>()
const failed = ref(false)
watch(() => props.image, () => { failed.value = false })
</script>

<template>
  <img v-if="image && !failed" class="travel-item-icon" :src="image" :alt="name" :title="name" @error="failed = true">
  <span v-else>{{ name }}</span>
</template>

<style scoped>
.travel-item-icon {
  display: inline-block;
  width: 1.4em;
  height: 1.4em;
  object-fit: contain;
  vertical-align: middle;
}
</style>
