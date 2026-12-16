<script setup lang="ts">
import { computed } from 'vue'

export interface CareerHarvestSteal {
  harvest?: number
  totalHarvestCount?: number
  steal?: number
  totalStealCount?: number
  mature?: number
}

const props = defineProps<{
  career: CareerHarvestSteal | null | undefined
  variant: 'ratio' | 'totals'
}>()

const harvest = computed(() => Math.max(0, Number(props.career?.harvest ?? props.career?.totalHarvestCount) || 0))
const steal = computed(() => Math.max(0, Number(props.career?.steal ?? props.career?.totalStealCount) || 0))
const mature = computed(() => Math.max(0, Number(props.career?.mature) || 0))
const ratioText = computed(() => {
  if (harvest.value <= 0) {
    if (props.career?.mature !== undefined)
      return '—'
    return steal.value > 0 ? '--' : '0%'
  }
  const percent = steal.value / harvest.value * 100
  return `${percent.toFixed(1).replace(/\.0$/, '')}%`
})
const ranchMetrics = computed(() => [
  {
    label: '累计产物',
    value: harvest.value.toLocaleString('zh-CN'),
  },
  {
    label: '累计成熟',
    value: mature.value.toLocaleString('zh-CN'),
  },
  {
    label: '收取好友产物',
    value: steal.value.toLocaleString('zh-CN'),
  },
])
</script>

<template>
  <span v-if="career && variant === 'ratio'" class="career-stat career-stat--ratio">
    <span class="i-carbon-chart-relationship text-sky-600 dark:text-sky-400" aria-hidden="true" />
    <span>收偷比</span>
    <span class="career-stat__value">{{ ratioText }}</span>
  </span>
  <div v-else-if="career && variant === 'totals'" class="career-totals">
    <template v-if="career.mature !== undefined">
      <span v-for="stat in ranchMetrics" :key="stat.label">{{ stat.label }} {{ stat.value }}</span>
    </template>
    <template v-else>
      <span>生涯收获 {{ harvest.toLocaleString('zh-CN') }}</span>
      <span>生涯偷菜 {{ steal.toLocaleString('zh-CN') }}</span>
    </template>
  </div>
</template>

<style scoped>
.career-stat {
  display: inline-flex;
  min-width: 0;
  flex-wrap: wrap;
  gap: 2px 8px;
  color: var(--ui-muted);
  font-size: var(--ui-font-size-tiny-12);
  font-weight: var(--fw-400);
  font-variant-numeric: tabular-nums;
}

.career-stat--ratio {
  flex-wrap: nowrap;
  white-space: nowrap;
}

.career-stat--ratio .career-stat__value {
  font-weight: var(--fw-400);
}

.career-totals {
  display: grid;
  gap: 4px;
  font-variant-numeric: tabular-nums;
}

.career-stat__value {
  margin: 0;
  color: var(--ui-ink);
  font-weight: var(--fw-650);
  font-variant-numeric: tabular-nums;
}

</style>
