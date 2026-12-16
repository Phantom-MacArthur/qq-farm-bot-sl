<script setup lang="ts">
import type { MallGoodsDto } from '@/stores/commerce'
import { useEventListener } from '@vueuse/core'
import { NButton } from 'naive-ui/es/button'
import { computed, ref, watch } from 'vue'
import { formatCompactAmount } from '@/utils/format-number'
import { purchaseMaxCount } from '@/utils/purchase-count'
import CommerceItemImage from './CommerceItemImage.vue'
import TradeQuantityInput from './TradeQuantityInput.vue'

type PurchaseItem = Pick<MallGoodsDto['price'], 'name' | 'image'> & { id: number | string, count: number | string }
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
  allowUnconfirmedBalance?: boolean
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
  costs: props.goods?.isFree || (props.allowUnconfirmedBalance && props.goods?.price.balance == null)
    ? []
    : [{ id: props.goods?.price?.id, count: props.goods?.price?.count, balance: props.goods?.price?.balance }],
}))
const totalCost = computed(() => {
  if (props.goods?.isFree)
    return 0
  const price = props.goods?.price.count ?? 0
  return typeof price === 'string' ? BigInt(price) * BigInt(count.value) : price * count.value
})
const balanceUnknown = computed(() => !props.allowUnconfirmedBalance && !props.goods?.isFree && props.goods?.price.balance == null)
const remainingBalance = computed(() => {
  const balance = props.goods?.price.balance
  if (balance == null)
    return null
  const cost = totalCost.value
  return typeof balance === 'string' || typeof cost === 'bigint'
    ? BigInt(balance) - BigInt(cost)
    : balance - cost
})
const insufficient = computed(() => remainingBalance.value !== null && remainingBalance.value < 0)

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
          <span class="purchase-row__label">购买数量</span>
          <TradeQuantityInput :count="count" :max="maxCount" label="购买数量" :disabled="pending" @change="setCount" />
        </div>

        <div class="purchase-costs">
          <div class="purchase-costs__total">
            <span class="purchase-row__label">总价</span>
            <strong v-if="goods.isFree" class="purchase-total is-free">免费</strong>
            <strong v-else class="purchase-total" :class="{ 'is-short': insufficient }">
              <CommerceItemImage :src="goods.price.image" :alt="goods.price.name" size="sm" />
              <span :title="`${goods.price.name} ${fullAmount(totalCost)}`">{{ showCurrencyName ? formatCompactAmount(Number(totalCost)) : fullAmount(totalCost) }}</span>
            </strong>
          </div>
          <small class="purchase-balance">
            <span>购买后余额</span>
            <span v-if="remainingBalance !== null" class="purchase-balance__amount">
              <CommerceItemImage :src="goods.price.image" :alt="goods.price.name" size="sm" />
              <span>{{ fullAmount(insufficient ? 0 : remainingBalance) }}</span>
            </span>
            <span v-else>{{ goods.isFree ? '无需扣款' : '暂不可用' }}</span>
          </small>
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
