<script setup lang="ts">
import BaseInput from '@/components/ui/BaseInput.vue'
import type { MallGoodsDto } from '@/stores/commerce'
import { useEventListener } from '@vueuse/core'
import { NButton } from 'naive-ui/es/button'
import { computed, ref, watch } from 'vue'
import { formatCompactAmount } from '@/utils/format-number'
import { purchaseMaxCount } from '@/utils/purchase-count'
import CommerceItemImage from './CommerceItemImage.vue'

type PurchaseItem = Pick<MallGoodsDto['price'], 'id' | 'name' | 'image'> & { count: number | string }
type PurchaseGoods = Pick<MallGoodsDto, 'name' | 'isFree' | 'purchasable' | 'originalPrice'> & {
  id: number | string
  discountText?: string
  rewards: PurchaseItem[]
  price: PurchaseItem & { balance: number | string | null }
  limit: Pick<NonNullable<MallGoodsDto['limit']>, 'remaining'> | null
}

const props = defineProps<{
  open: boolean
  goods: PurchaseGoods | null
  limitLabel?: string
  showCurrencyName?: boolean
  hideRewards?: boolean
  pending?: boolean
  quantityCap?: number
  quantityLabel?: string
  confirmLabel?: string
  mallTypography?: boolean
}>()

const emit = defineEmits<{
  close: []
  confirm: [count: number]
}>()

useEventListener('keydown', (event) => {
  if (event.key === 'Escape' && props.open && props.goods && !props.pending) {
    event.preventDefault()
    emit('close')
  }
})

const count = ref(1)
const maxCount = computed(() => purchaseMaxCount({
  cap: props.quantityCap,
  limitRemaining: props.goods?.limit?.remaining ?? null,
  costs: props.goods?.isFree ? [] : [{ id: props.goods?.price?.id, count: props.goods?.price?.count, balance: props.goods?.price?.balance }],
}))
const totalCost = computed(() => {
  const price = props.goods?.price.count ?? 0
  return typeof price === 'string' ? BigInt(price) * BigInt(count.value) : price * count.value
})
const balanceUnknown = computed(() => !props.goods?.isFree && props.goods?.price.balance == null)
const insufficient = computed(() => {
  const balance = props.goods?.price.balance
  if (props.goods?.isFree || balance == null)
    return false
  return typeof totalCost.value === 'bigint' ? totalCost.value > BigInt(balance) : totalCost.value > Number(balance)
})

function fullAmount(amount: number | string | bigint) {
  return (typeof amount === 'string' ? BigInt(amount) : amount).toLocaleString()
}

watch(() => [props.open, props.goods?.id], () => count.value = 1)
watch(maxCount, () => setCount(count.value))

function setCount(value: number) {
  count.value = Math.max(1, Math.min(maxCount.value, Math.floor(value) || 1))
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open && goods" class="purchase-mask" @click.self="!pending && emit('close')">
    <section class="purchase-dialog" :class="{ 'mall-typography': mallTypography }" role="dialog" aria-modal="true" :aria-label="`购买${goods.name}`">
      <div class="purchase-body dialog-scroll">
        <p class="purchase-intro">购买“{{ goods.name }}”将获得以下物品</p>
        <ul class="purchase-rewards dialog-scroll" :style="{ gridTemplateColumns: `repeat(${Math.min(3, Math.max(1, goods.rewards.length))}, minmax(0, 1fr))` }">
          <li v-for="reward in goods.rewards" :key="reward.id" :title="reward.name">
            <CommerceItemImage :src="reward.image" :alt="reward.name" size="sm" />
            <b>×{{ fullAmount(reward.count) }}</b>
          </li>
        </ul>

        <div class="purchase-row">
          <div>
            <span class="purchase-row__label">{{ quantityLabel || '购买数量' }}</span>
          </div>
          <BaseInput
            type="number" :model-value="count" :min="1" :max="maxCount || 1" :precision="0"
            :input-props="{ inputmode: 'numeric' }" :aria-label="quantityLabel || '购买数量'" class="w-18"
            :disabled="pending || maxCount < 1" @update:model-value="setCount(Number($event))"
          />
        </div>

        <div class="purchase-row purchase-row--total">
          <div>
            <span class="purchase-row__label">总价</span>
            <small v-if="!goods.isFree && goods.price.balance != null">余额 {{ fullAmount(goods.price.balance) }}</small>
          </div>
          <strong v-if="goods.isFree" class="purchase-total is-free">免费</strong>
          <strong v-else class="purchase-total" :class="{ 'is-short': insufficient }">
            <CommerceItemImage :src="goods.price.image" :alt="goods.price.name" size="sm" />
            <span :title="showCurrencyName ? `${goods.price.name} ${fullAmount(totalCost)}` : undefined">{{ showCurrencyName ? formatCompactAmount(Number(totalCost)) : fullAmount(totalCost) }}</span>
          </strong>
        </div>

        <p v-if="balanceUnknown" class="purchase-error" role="alert">
          余额暂不可用，请刷新商城
        </p>
        <p v-else-if="insufficient" class="purchase-error" role="alert">
          {{ goods.price.name }}余额不足
        </p>
      </div>

      <footer class="purchase-foot">
        <NButton type="primary" :loading="pending" :disabled="pending || maxCount < 1 || insufficient || balanceUnknown || !goods.purchasable" @click="emit('confirm', count)">
          {{ pending ? '购买中' : (confirmLabel || (goods.isFree ? '领取' : '购买')) }}
        </NButton>
        <NButton :disabled="pending" @click="emit('close')">取消</NButton>
      </footer>
    </section>
    </div>
  </Teleport>
</template>

<style scoped>
.purchase-mask {
  position: fixed;
  z-index: 80;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 12px;
  background: rgba(35, 47, 38, 0.32);
  -webkit-backdrop-filter: blur(5px);
  backdrop-filter: blur(5px);
}

.purchase-dialog {
  width: 300px;
  max-width: 100%;
  max-height: min(680px, calc(100dvh - 24px));
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  color: var(--ui-ink);
  background: var(--ui-surface-strong);
  box-shadow: var(--ui-shadow-lg);
}

.purchase-heading {
  border-bottom: 1px solid var(--ui-border);
}

.purchase-head {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 0;
  margin: 12px;

}

.purchase-head :deep(.item-image--md) {
  width: 52px;
  height: 52px;
  border: 0;
  border-radius: 14px;
}

.purchase-head__text {
  min-width: 0;
  flex: 1;
}

.purchase-head h2 {
  margin: 0;
  overflow: hidden;
  font-size: var(--ui-font-size-large-15);
  font-weight: 400;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.purchase-head p {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  margin: 4px 0 0;
  color: var(--ui-muted);
  font-size: var(--ui-content-item-font-height-tiny-12);
  font-variant-numeric: tabular-nums;
}

.purchase-head p b {
  color: var(--ui-warning);
  font-size: var(--ui-font-size-small-13);
}

.purchase-head p del {
  color: var(--ui-subtle);
}

.purchase-head p :deep(.item-image--sm),
.purchase-total :deep(.item-image--sm) {
  width: 18px;
  height: 18px;
  border: 0;
  background: transparent;
}

.purchase-tag {
  margin-left: 4px;
  padding: 0 6px;
  border-radius: 5px;
  color: var(--ui-danger);
  background: var(--ui-danger-soft);
  font-weight: var(--fw-600);
  line-height: 18px;
}

.purchase-intro {
  text-align: center;
  margin: 12px 12px 0;
  font-size: var(--ui-font-size-small-13);
  font-weight: 400;
}

.purchase-body {
  display: flex;
  min-height: 0;
  flex-direction: column;
  gap: 12px;
  margin: 0;
  padding: 0;
  overflow-y: auto;
}

.purchase-section-label {
  margin: 0 12px;
  color: var(--ui-muted);
  font-size: var(--ui-content-item-font-height-tiny-12);
  font-weight: var(--fw-600);
}

.purchase-rewards {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  max-height: 232px;
  gap: 12px;
  margin: 0 12px;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}

.purchase-rewards li {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}

.purchase-rewards li :deep(.item-image--sm) {
  width: 30px;
  height: 30px;
  border: 0;
  background: transparent;
}
.purchase-rewards b {
  font-size: var(--ui-font-size-small-13);
  font-weight: 400;
}

.purchase-row {
  margin-inline: 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.purchase-row > div:first-child {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.purchase-row__label {
  font-size: var(--ui-font-size-small-13);
  font-weight: var(--fw-600);
}

.purchase-row small {
  color: var(--ui-subtle);
  font-size: var(--ui-content-item-font-height-tiny-12);
  font-variant-numeric: tabular-nums;
}

.purchase-row--total {
  margin-inline: 0;
  padding: 0;
  border-top: 1px solid var(--ui-border);
}

.purchase-row--total > :first-child {
  margin: 12px 0 0 12px;
}

.purchase-row--total > :last-child {
  margin: 12px 12px 0 0;
}

.purchase-total {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--ui-warning);
  font-size: var(--ui-font-size-large-15);
  font-variant-numeric: tabular-nums;
}

.purchase-total.is-free {
  color: var(--ui-primary);
}

.purchase-total.is-short {
  color: var(--ui-danger);
}

.purchase-error {
  margin: 0;
  padding: 8px 10px;
  border-radius: 8px;
  color: var(--ui-danger);
  background: var(--ui-danger-soft);
  font-size: var(--ui-content-item-font-height-tiny-12);
}

.purchase-foot {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
  padding: 0;
  margin: 12px;
}

.purchase-foot :deep(.n-button) {
  height: var(--ui-content-item-control-height-30);
}
</style>
