<script setup lang="ts">
import BaseInput from '@/components/ui/BaseInput.vue'

defineProps<{ title: string }>()
const minimum = defineModel<number>('minimum')
const maximum = defineModel<number>('maximum')
</script>

<template>
  <section class="settings-group settings-group--spaced">
    <h4 class="settings-group__title">{{ title }}</h4>
    <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span class="whitespace-nowrap">巡查间隔</span>
      <BaseInput v-model.number="minimum" type="number" min="1" :aria-label="`${title}最小值`" />
      <span aria-hidden="true">–</span>
      <BaseInput v-model.number="maximum" type="number" min="1" :aria-label="`${title}最大值`" />
    </div>
  </section>
</template>
