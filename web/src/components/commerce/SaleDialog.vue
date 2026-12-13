<script setup lang="ts">
import BaseInput from '@/components/ui/BaseInput.vue'
import { useEventListener } from '@vueuse/core'
import { NButton } from 'naive-ui/es/button'
import { computed, ref, watch } from 'vue'
import CommerceItemImage from './CommerceItemImage.vue'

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

function close() {
  if (!props.pending)
    emit('close')
}

useEventListener('keydown', (event) => {
  if (event.key === 'Escape' && props.open && !props.pending) {
    event.preventDefault()
    close()
  }
})
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="purchase-mask" @click.self="close">
      <section class="purchase-dialog mall-typography sale-dialog" role="dialog" aria-modal="true" :aria-label="title">
        <div class="purchase-body">
          <p class="purchase-intro">{{ title }}</p>
          <ul class="purchase-rewards dialog-scroll" :style="{ gridTemplateColumns: `repeat(${Math.min(3, Math.max(1, items.length))}, minmax(0, 1fr))` }">
            <li v-for="(item, index) in items" :key="`${item.id}:${index}`" :title="item.name">
              <CommerceItemImage :src="item.image || ''" :alt="item.name" size="sm" fit-visible-pixels />
            </li>
          </ul>

          <div class="purchase-row">
            <div><span class="purchase-row__label">出售数量</span></div>
            <div v-if="adjustable" class="sale-quantity">
              <NButton class="sale-quantity__limit" size="small" secondary :disabled="pending || !max || count === 1" @click="setCount(1)">
                最小
              </NButton>
              <BaseInput
                type="number" size="small" :model-value="count" :min="1" :max="max || 1" :precision="0"
                :input-props="{ inputmode: 'numeric' }" aria-label="出售数量"
                :disabled="pending || !max" @update:model-value="setCount"
              />
              <NButton class="sale-quantity__limit" size="small" secondary :disabled="pending || !max || count >= max" @click="setCount(max)">
                最大
              </NButton>
            </div>
            <strong v-else class="purchase-row__label">{{ fixedCount.toLocaleString() }}</strong>
          </div>

          <div class="purchase-row purchase-row--total">
            <div><span class="purchase-row__label">预计获得</span></div>
            <div class="sale-proceeds">
              <strong v-for="(item, index) in proceeds" :key="`${item.id}:${index}`" class="purchase-total">
                <CommerceItemImage v-if="item.image" :src="item.image" :alt="item.name" size="sm" />
                <span>{{ (amount(item.count) * BigInt(adjustable ? count : 1)).toLocaleString() }} {{ item.name }}</span>
              </strong>
              <small v-if="!proceeds.length">以实际到账为准</small>
            </div>
          </div>

          <p v-if="message" class="purchase-intro">{{ message }}</p>
        </div>
        <footer class="purchase-foot">
          <NButton type="primary" :loading="pending" :disabled="!canConfirm" @click="emit('confirm', count)">
            {{ pending ? '出售中' : (confirmText || '确认') }}
          </NButton>
          <NButton :disabled="pending" @click="close">取消</NButton>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped src="./trade-dialog.css" />
<style scoped>
/* 物品预览紧贴标题和数量行，其余区块保留 12px 分隔。 */
.sale-dialog .purchase-body {
  --sale-spacing: 12px;
  display: flex;
  flex-direction: column;
  padding: var(--sale-spacing) var(--sale-spacing) 0;
}
.sale-dialog .purchase-body::before {
  content: none;
}
.sale-dialog :is(.purchase-intro, .purchase-rewards) {
  margin: 0;
}
.sale-dialog .purchase-rewards li :deep(.item-image--sm) {
  width: 42px;
  height: 42px;
}
.sale-dialog .purchase-body > .purchase-intro:not(:first-child),
.sale-dialog .purchase-row--total {
  padding-block-start: var(--sale-spacing);
}
.sale-dialog .purchase-row--total {
  position: relative;
  display: flex;
  gap: var(--sale-spacing);
  border: 0;
}
.sale-dialog .purchase-row--total::before {
  content: '';
  position: absolute;
  inset-inline: calc(-1 * var(--sale-spacing));
  inset-block-start: calc(var(--sale-spacing) / 2);
  border-top: 1px solid var(--ui-border);
}
.sale-quantity {
  display: flex;
  align-items: center;
  gap: 4px;
}
/* 数量快捷按钮对齐 BaseInput 的紧凑数字框，不继承普通弹窗按钮的 30px 高度。 */
.sale-quantity .sale-quantity__limit {
  --number-field-height: var(--ui-compact-field-height);
  --number-field-font-size: var(--ui-font-size-small-13);
  --n-border-radius: var(--ui-compact-field-radius) !important;
  --n-padding: 0 6px !important;
  flex: none;
  height: var(--number-field-height) !important;
  font-weight: var(--fw-400);
}
.sale-proceeds {
  display: grid;
  gap: 4px;
  justify-items: end;
}
</style>
