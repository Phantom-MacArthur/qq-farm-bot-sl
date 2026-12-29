<script setup lang="ts">
defineProps<{ label: string, value: number | string, total?: number | string }>()
</script>

<template>
  <span class="panel-stat">{{ label }} <span>{{ total == null ? value : `${value}/${total}` }}</span></span>
</template>

<style scoped>
.panel-stat {
  color: var(--ui-muted);
  font-size: var(--ui-font-size-small-13);
  font-weight: var(--fw-400);
  white-space: nowrap;
}
.panel-stat > span {
  font-size: var(--ui-font-size-tiny-12);
  font-variant-numeric: tabular-nums;
}
</style>
