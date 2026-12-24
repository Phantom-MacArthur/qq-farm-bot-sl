<script setup lang="ts">
import { NButton } from 'naive-ui/es/button'
import BaseInput from '@/components/ui/BaseInput.vue'

defineProps<{ count: number, max: number, label: string, disabled?: boolean }>()
const emit = defineEmits<{ change: [number] }>()
</script>

<template>
  <div class="trade-quantity">
    <NButton class="trade-quantity__limit" size="small" secondary :disabled="disabled || max < 1 || count <= 1" @click="emit('change', 1)">
      最小
    </NButton>
    <BaseInput
      type="number" size="small" :model-value="count" :min="1" :max="max || 1" :precision="0"
      :input-props="{ inputmode: 'numeric', style: { textAlign: 'right' } }" :aria-label="label"
      :disabled="disabled || max < 1" @update:model-value="emit('change', Number($event))"
    />
    <NButton class="trade-quantity__limit" size="small" secondary :disabled="disabled || max < 1 || count >= max" @click="emit('change', max)">
      最大
    </NButton>
  </div>
</template>

<style scoped>
.trade-quantity {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}
.trade-quantity > :deep(.base-field) {
  min-width: 0;
  flex: 1 1 76px;
}
.trade-quantity .trade-quantity__limit {
  --number-field-height: var(--ui-compact-field-height);
  --n-border-radius: var(--ui-compact-field-radius) !important;
  --n-padding: 0 6px !important;
  flex: none;
  height: var(--number-field-height) !important;
  font-weight: var(--fw-400);
}
</style>
