<script setup lang="ts">
import type { CollectionReward } from '@/stores/collections'
import { formatNumber, formatRewardAmount } from '@/utils/format-number'

defineProps<{ costs: CollectionReward[], compactGold?: boolean }>()
</script>

<template>
  <div class="collection-materials">
    <span v-for="cost in costs" :key="cost.itemId">
      <img v-if="cost.image" :src="cost.image" alt="">{{ cost.name }}<b>×{{ compactGold && cost.itemId === 1001 ? formatRewardAmount(cost.itemId, cost.count) : formatNumber(cost.count) }}</b>
    </span>
  </div>
</template>

<style scoped>
.collection-materials {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.collection-materials > span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px 4px 6px;
  border-radius: 999px;
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
  font-size: var(--ui-font-size-tiny-12);
}

.collection-materials b {
  color: var(--ui-ink);
  font-weight: var(--fw-600);
  font-variant-numeric: tabular-nums;
}

.collection-materials img {
  width: 20px;
  height: 20px;
  object-fit: contain;
}
</style>
