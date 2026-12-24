<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import CommerceItemImage from './CommerceItemImage.vue'
import TradeQuantityInput from './TradeQuantityInput.vue'
import ActionConfirmDialog from '@/components/ActionConfirmDialog.vue'

type SaleItem = { id: string | number, name: string, image?: string, count: number | string }

const props = defineProps<{
  open: boolean
  title: string
  items: SaleItem[]
  proceeds: SaleItem[]
  max?: number
  pending?: boolean
  confirmText?: string
  message?: string
}>()
const emit = defineEmits<{ close: [], confirm: [count: number] }>()

const count = ref(1)
const adjustable = computed(() => props.max !== undefined)
const canConfirm = computed(() => !props.pending && props.items.length > 0
  && (!adjustable.value || count.value <= (props.max ?? 0)))

function amount(value: number | string): bigint {
  const text = String(value)
  return /^\d+$/.test(text) ? BigInt(text) : 0n
}

const fixedCount = computed(() => props.items.reduce((sum, item) => sum + amount(item.count), 0n))

function setCount(value: unknown) {
  count.value = Math.max(1, Math.min(props.max ?? 1, Math.trunc(Number(value)) || 1))
}

// 共用出售模板：可改数量时默认填满可售上限，左右提供同高的最小和最大按钮。
watch(() => props.open, (open) => {
  if (open)
    setCount(props.max ?? 1)
}, { immediate: true })
watch(() => props.max, () => setCount(count.value))

</script>

<template>
  <ActionConfirmDialog
    :show="open"
    :title="title"
    :loading="pending"
    :disabled="!canConfirm"
    :confirm-text="pending ? '出售中' : confirmText"
    @confirm="emit('confirm', count)"
    @cancel="emit('close')"
  >
    <ul class="purchase-rewards dialog-scroll" :style="{ gridTemplateColumns: `repeat(${Math.min(3, Math.max(1, items.length))}, minmax(0, 1fr))` }">
      <li v-for="(item, index) in items" :key="`${item.id}:${index}`" :title="item.name">
        <CommerceItemImage :src="item.image || ''" :alt="item.name" size="sm" />
      </li>
    </ul>

    <div class="purchase-row">
      <div><span class="purchase-row__label">数量</span></div>
      <TradeQuantityInput
        v-if="adjustable"
        class="sale-quantity"
        :count="count"
        :max="max ?? 0"
        label="数量"
        :disabled="pending"
        @change="setCount"
      />
      <strong v-else class="purchase-row__label">{{ fixedCount.toLocaleString() }}</strong>
    </div>

    <div class="purchase-row">
      <div><span class="purchase-row__label">预计获得</span></div>
      <div class="sale-proceeds">
        <strong v-for="(item, index) in proceeds" :key="`${item.id}:${index}`" class="purchase-total">
          <CommerceItemImage v-if="item.image" :src="item.image" :alt="item.name" size="sm" />
          <span v-else class="sr-only">{{ item.name }}</span>
          <span>{{ (amount(item.count) * BigInt(adjustable ? count : 1)).toLocaleString() }}</span>
        </strong>
        <small v-if="!proceeds.length">以实际到账为准</small>
      </div>
    </div>

    <p v-if="message" class="purchase-intro">{{ message }}</p>
  </ActionConfirmDialog>
</template>

<style scoped src="./trade-dialog.css" />
<style scoped>
.purchase-rewards {
  grid-auto-rows: minmax(42px, auto);
  margin: 0;
}
.purchase-rewards li :deep(.item-image--sm) {
  width: 42px;
  height: 42px;
}
.purchase-rewards li :deep(img) {
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.sale-quantity {
  flex: 0 1 168px;
  justify-content: flex-end;
}
.sale-proceeds {
  display: grid;
  gap: 4px;
  justify-items: end;
}
</style>
