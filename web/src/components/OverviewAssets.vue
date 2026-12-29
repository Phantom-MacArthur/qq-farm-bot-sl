<script setup lang="ts">
import { formatCompactAmount, formatNumber } from '@/utils/format-number'

interface OverviewAsset {
  key: string
  label: string
  icon: string
  amount: number | null
  hours?: boolean
  gain?: string
  display?: string
}

defineProps<{ items: OverviewAsset[] }>()

function assetText(item: OverviewAsset, full = false) {
  if (item.amount === null)
    return '--'
  if (item.display)
    return item.display
  const amount = full ? formatNumber(item.amount) : formatCompactAmount(item.amount)
  return `${amount}${item.hours ? 'h' : ''}`
}
</script>

<template>
  <section class="ov-card ov-assets">
    <div class="ov-assets__grid">
      <div v-for="item in items" :key="item.key" class="ov-asset margin-shell">
        <span class="margin-content">
          <span class="ov-asset__label"><img :src="item.icon" alt="" :class="{ 'ov-asset__grass': item.key === 'grass' }">{{ item.label }}</span>
          <span class="ov-asset__figures" :title="`${item.label} ${assetText(item, true)}`">
            <strong class="ov-asset__value ov-data">{{ assetText(item) }}</strong>
            <small v-if="item.gain" class="asset-daily-change ov-data">{{ item.gain }}</small>
          </span>
        </span>
      </div>
    </div>
  </section>
</template>

<style scoped>
.ov-card {
  --ov-card-padding: 8px;
  container-type: inline-size;
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 10px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface);
  box-shadow:
    inset 0 1px 0 var(--glass-highlight),
    var(--ui-shadow-sm);
}

.ov-assets,
.ov-assets * {
  font-weight: var(--fw-400);
}
.ov-assets .ov-data {
  color: var(--ui-success, var(--ui-primary));
}

.ov-assets {
  --inset-top: 0;
  --inset-right: 0;
  --inset-bottom: 0;
  --inset-left: 0;
  overflow: hidden;
}

.ov-assets__grid {
  display: grid;
  flex: 1;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  grid-auto-rows: 1fr;
  gap: 1px;
  overflow: clip;
}

.ov-asset {
  position: relative;
  display: flex;
  min-width: 0;
  flex-direction: column;
  justify-content: center;
  gap: 2px;
  --inset-top: var(--ov-card-padding);
  --inset-right: var(--ov-card-padding);
  --inset-bottom: var(--ov-card-padding);
  --inset-left: var(--ov-card-padding);
}

.ov-asset::before {
  position: absolute;
  inset: -1px 0 0 -1px;
  border-block-start: 1px solid var(--ui-border);
  border-inline-start: 1px solid var(--ui-border);
  pointer-events: none;
  content: '';
}

.ov-asset__label {
  display: flex;
  align-items: center;
  gap: 6px;
  overflow: hidden;
  color: var(--ui-muted);
  font-size: var(--ui-font-size-small-13);
  white-space: nowrap;
}

.ov-asset__label img {
  flex: none;
  width: 18px;
  height: 18px;
  object-fit: contain;
}

.ov-asset__grass {
  transform: scale(1.15);
}

.ov-asset__value {
  color: var(--ui-ink);
  font-size: var(--ui-font-size-tiny-12);
  font-weight: var(--fw-400);
  line-height: 1.25;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.ov-asset__figures {
  display: flex;
  min-width: 0;
  align-items: baseline;
  gap: 4px;
  white-space: nowrap;
}

.ov-asset__figures .asset-daily-change {
  font-size: var(--ui-font-size-tiny-12);
}
@container (max-width: 384px) {
  .ov-asset {
    --ov-card-padding: 6px;
  }
  .ov-asset__label {
    gap: 4px;
    font-size: var(--ui-font-size-tiny-12);
  }
  .ov-asset__label img {
    width: 16px;
    height: 16px;
  }
}

@container (max-width: 326px) {
  .ov-assets__grid:has(> :nth-child(4):last-child) {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
