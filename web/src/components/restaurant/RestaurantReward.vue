<script setup lang="ts">
import { computed, ref } from 'vue'
import { itemIcon } from './itemIcon'

const props = defineProps<{
  reward: { itemId: number, name: string, amount: number, icon?: string }
  claimed?: boolean
  locked?: boolean
}>()

const failed = ref('')
const icon = computed(() => props.reward.icon || itemIcon(props.reward.itemId))
</script>

<template>
  <span class="restaurant-reward" :class="{ 'is-locked': locked }" :title="reward.name">
    <img v-if="icon && failed !== icon" :src="icon" :alt="reward.name" loading="lazy" @error="failed = icon">
    <span v-else>{{ reward.name }}</span>
    <span class="amount"><slot>×{{ Number(reward.amount || 0).toLocaleString('zh-CN') }}</slot></span>
    <span v-if="claimed" class="sr-only">已领取</span>
  </span>
</template>

<style scoped>
.restaurant-reward {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 4px;
  vertical-align: middle;
  font-size: var(--ui-font-size-tiny-12);
  color: var(--ui-ink);
  font-variant-numeric: tabular-nums;
}
.restaurant-reward img {
  width: var(--reward-icon-size, 24px);
  height: var(--reward-icon-size, 24px);
  object-fit: contain;
}
.amount {
  white-space: nowrap;
}
.is-locked img {
  filter: grayscale(100%);
  opacity: 0.65;
}
</style>
