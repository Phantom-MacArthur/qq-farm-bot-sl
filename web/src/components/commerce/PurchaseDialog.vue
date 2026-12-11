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
  pending?: boolean
  quantityCap?: number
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

watch([() => props.open, () => props.goods?.id], () => count.value = 1)
watch(maxCount, () => setCount(count.value))

function setCount(value: number) {
  count.value = Math.max(1, Math.min(maxCount.value, Math.floor(value) || 1))
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open && goods" class="purchase-mask" @click.self="!pending && emit('close')">
    <section class="purchase-dialog" :class="{ 'mall-typography': mallTypography }" role="dialog" aria-modal="true" :aria-label="`购买${goods.name}`">
      <div class="purchase-body">
        <p class="purchase-intro">购买“{{ goods.name }}”将获得以下物品</p>
        <ul class="purchase-rewards dialog-scroll" :style="{ gridTemplateColumns: `repeat(${Math.min(3, Math.max(1, goods.rewards.length))}, minmax(0, 1fr))` }">
          <li v-for="reward in goods.rewards" :key="reward.id" :title="reward.name">
            <CommerceItemImage :src="reward.image" :alt="reward.name" size="sm" />
            <b>×{{ fullAmount(reward.count) }}</b>
          </li>
        </ul>

        <div class="purchase-row">
          <div>
            <span class="purchase-row__label">购买数量</span>
          </div>
          <BaseInput
            type="number" :model-value="count" :min="1" :max="maxCount || 1" :precision="0"
            :input-props="{ inputmode: 'numeric' }" aria-label="购买数量"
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
          {{ pending ? '购买中' : '确认' }}
        </NButton>
        <NButton :disabled="pending" @click="emit('close')">取消</NButton>
      </footer>
    </section>
    </div>
  </Teleport>
</template>

<style scoped src="./trade-dialog.css" />
