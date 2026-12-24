<script setup lang="ts">
import { formatMallLimit } from '@/utils/mall-purchase'
import { formatCompactAmount } from '@/utils/format-number'
import PurchaseDialog from '@/components/commerce/PurchaseDialog.vue'
import type { RareShopSlotDto } from '@/stores/commerce'
import { NPopover } from 'naive-ui/es/popover'
import { NButton } from 'naive-ui/es/button'
import { storeToRefs } from 'pinia'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import CommerceItemImage from '@/components/commerce/CommerceItemImage.vue'
import CommerceShopBar from '@/components/commerce/CommerceShopBar.vue'
import { isAccountOfflineCode } from '@/api'
import EmptyState from '@/components/ui/EmptyState.vue'
import OfflineState from '@/components/ui/OfflineState.vue'
import { useAccountPanelPresence, useReconnectRefresh } from '@/composables/useReconnectRefresh'
import { useAccountStore } from '@/stores/account'
import { useCommerceStore } from '@/stores/commerce'
import { useToastStore } from '@/stores/toast'

const accountStore = useAccountStore()
const commerceStore = useCommerceStore()
const toast = useToastStore()
const { currentAccountId } = storeToRefs(accountStore)
const { rare, rareLoading, rareRefreshing, rarePurchasingIndex, error } = storeToRefs(commerceStore)

const presence = useAccountPanelPresence()
const isOffline = computed(() => presence.value === 'offline' || isAccountOfflineCode(error.value))

const selected = ref<RareShopSlotDto | null>(null)
const count = ref(1)
const loadedAt = ref(Date.now())
const tick = ref(Date.now())
let ticker: ReturnType<typeof setInterval> | null = null

function soldOut(slot: RareShopSlotDto) {
  return slot.remaining <= 0
}

/** 整格总价：单颗单价 × 剩余颗数，和游戏内卡面显示一致。 */
function slotTotal(slot: RareShopSlotDto) {
  const unit = Number(slot.price?.count) || 0
  const amount = slot.remaining > 0 ? slot.remaining : 1
  return unit * amount
}

const currencies = computed(() => (rare.value?.currencies || []).map(currency => ({
  id: currency.id,
  name: currency.name,
  image: currency.image,
  amount: currency.balanceKnown ? currency.count : null,
})))

// 轮换时间是服务端下发的绝对时间戳（rotation.next_refresh_time，秒），
// 换算成毫秒后直接用；本地只负责把它显示成本地时钟的日期。
const refreshAt = computed(() => Math.max(0, Number(rare.value?.nextRefreshTime) || 0))
// 用回包里的 serverTime 校正本地时钟偏差，避免本机时间不准导致倒计时错位。
const clockSkew = computed(() => {
  const server = Number(rare.value?.serverTime) || 0
  return server > 0 ? server - loadedAt.value : 0
})
const now = computed(() => tick.value + clockSkew.value)
const remainingMs = computed(() => Math.max(0, refreshAt.value - now.value))
const adRemaining = computed(() => Math.max(0, Number(rare.value?.adRemaining) || 0))

function formatClock(ms: number) {
  const date = new Date(ms)
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  const today = new Date(now.value)
  if (date.toDateString() === today.toDateString())
    return `今天 ${hh}:${mm}`
  if (date.getFullYear() === today.getFullYear())
    return `${date.getMonth() + 1}月${date.getDate()}日 ${hh}:${mm}`
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 ${hh}:${mm}`
}

const status = computed(() => {
  if (!rare.value)
    return ''
  if (refreshAt.value <= 0)
    return '稀有货架 · 看广告可换一架'
  if (remainingMs.value <= 0)
    return `${formatClock(refreshAt.value)} 应已轮换 · 重新读取`
  return `${formatClock(refreshAt.value)} 轮换`
})

const maxCount = computed(() => {
  const slot = selected.value
  if (!slot)
    return 1
  // 可买上限 = 剩余颗数；余额不够时压到余额能买的数量。
  const affordable = slot.price.count > 0 && slot.price.balance !== null
    ? Math.floor(slot.price.balance / slot.price.count)
    : slot.remaining
  return Math.max(1, Math.min(slot.remaining || 1, affordable, 999))
})

function load() {
  return commerceStore.fetchRare(String(currentAccountId.value || ''))
}

function canBuy(slot: RareShopSlotDto) {
  return !isOffline.value && slot.available && slot.affordable === true && !soldOut(slot) && rarePurchasingIndex.value === null
}
function choose(slot: RareShopSlotDto) {
  if (!canBuy(slot))
    return
  selected.value = slot
  count.value = maxCount.value
}

async function confirmRefresh() {
  if (isOffline.value || rareRefreshing.value || !currentAccountId.value)
    return
  const ok = await commerceStore.refreshRare(String(currentAccountId.value || ''))
  if (ok)
    toast.success('稀有种子已刷新')
  else
    toast.error(error.value || '未确认货架刷新，请重新读取货架')
}

async function confirmPurchase(quantity: number) {
  const slot = selected.value
  if (isOffline.value || !slot)
    return
  const ok = await commerceStore.purchaseRare(String(currentAccountId.value || ''), slot, quantity)
  if (ok) {
    commerceStore.clearMessages()
    selected.value = null
  }
  else {
    toast.error(error.value || '购买失败')
  }
}

watch(currentAccountId, () => {
  selected.value = null
  load()
})
watch(isOffline, (offline) => {
  if (offline)
    selected.value = null
})
useReconnectRefresh(load, presence)
watch(rare, () => {
  loadedAt.value = Date.now()
  tick.value = Date.now()
})
onMounted(() => {
  load()
  ticker = setInterval(() => { tick.value = Date.now() }, 30000)
})
onBeforeUnmount(() => {
  if (ticker)
    clearInterval(ticker)
})
</script>

<template>
  <div class="rare-shop panel-fill">
    <section class="rare-page page-card-surface panel-scroll-layout margin-shell"><div class="margin-content layout-inset-0">
    <header class="panel-titlebar panel-titlebar--flush margin-shell"><div class="margin-content rare-heading">
    <CommerceShopBar
      :status="status"
      status-icon="i-carbon-flash"
      :currencies="currencies"
      :loading="rareLoading"
      :disabled="!currentAccountId || isOffline"
      refresh-label="重新读取稀有商店"
      @refresh="load"
    >
      <template #after-currencies>
        <span v-if="rare" class="rare-refresh-count">刷新次数 <span>{{ adRemaining }}</span></span>
      </template>
      <template #actions>
        <NPopover trigger="click" placement="bottom-end" :style="{ maxWidth: 'calc(100vw - 24px)' }" scrollable>
          <template #trigger>
            <NButton type="primary"><template #icon><span class="i-carbon-information" /></template>商店说明</NButton>
          </template>
          <div class="rare-instructions">
            <p>每周一、周五 00:00 刷新，上架 4 件；已购买的保留，未购买的随刷新替换。</p>
            <p>钻石刷新（30 钻石 1 次）目前没有抓包数据，暂无法实现。</p>
          </div>
        </NPopover>
      <NButton
        class="button-has-icon"
        type="primary"
        size="small"
        :disabled="!currentAccountId || isOffline || !rare || adRemaining <= 0 || rareRefreshing || rarePurchasingIndex !== null"
        :loading="rareRefreshing"
        @click="confirmRefresh"
      >
        <template #icon>
          <span class="i-carbon-video" />
        </template>
        看广告刷新
      </NButton>
      </template>
    </CommerceShopBar>

    </div></header>
    <div class="rare-content panel-scroll-body panel-end-space">




    <EmptyState v-if="!currentAccountId" title="请先选择账号" description="稀有货架与余额按当前账号读取" icon="i-carbon-user-avatar" />
    <OfflineState v-else-if="isOffline" />
    <div v-else-if="rareLoading && !rare" class="shop-loading">
      <span class="ui-loading-ring" />
    </div>
    <EmptyState v-else-if="!rare && error" tone="error" title="稀有商店读取失败" :description="error" icon="i-carbon-warning-alt">
      <NButton secondary @click="load">
        重新读取
      </NButton>
    </EmptyState>
    <EmptyState v-else-if="!rare?.goods.length" title="当前没有稀有种子" description="可在游戏内看广告换架后再来购买" icon="i-carbon-flash" />
    <section v-else class="rare-grid goods-grid" aria-live="polite">
      <article
        v-for="slot in rare.goods"
        :key="slot.index"
        class="rare-card goods-card"
        :class="{ 'is-unavailable': !slot.available }"
      >
        <h3 class="goods-card__name" :title="slot.reward.name">{{ slot.reward.name }}</h3>
        <div class="goods-card__rewards">
          <span class="reward-chip" :title="slot.reward.name">
            <CommerceItemImage :src="slot.reward.image" :alt="slot.reward.name" size="md" />
            <b>×{{ slot.remaining }}</b>
          </span>
        </div>
        <div class="goods-card__meta"><span class="commerce-limit">{{ formatMallLimit('限购', slot.boughtCount, slot.totalLimit) }}</span></div>
        <NButton type="primary" class="goods-card__purchase" :disabled="!canBuy(slot)" :loading="rarePurchasingIndex === slot.index" @click="choose(slot)">
          <template v-if="!soldOut(slot)">
            <CommerceItemImage :src="slot.price.image" :alt="slot.price.name" size="sm" />
            <span>{{ formatCompactAmount(slotTotal(slot)) }}</span>
          </template>
          <template v-else>已售罄</template>
        </NButton>
      </article>
    </section>

    </div>
    </div></section>



    <PurchaseDialog
      :open="!isOffline && !!selected"
      :goods="selected ? {
        id: selected.index,
        name: selected.reward.name,
        rewards: [{ ...selected.reward, count: 1 }],
        price: selected.price,
        isFree: selected.price.count === 0,
        purchasable: !soldOut(selected),
        originalPrice: null,
        limit: { remaining: selected.remaining },
      } : null"
      :pending="rarePurchasingIndex !== null"
      :quantity-cap="maxCount"
      @close="selected = null"
      @confirm="confirmPurchase"
    />
  </div>
</template>

<style scoped src="./mall-goods.css" />

<style scoped>
.rare-shop,
.rare-content {
  display: flex;
  flex-direction: column;
}
.rare-page {
  min-height: 0;
}
.rare-heading > :deep(*) {
  flex: 1;
  min-width: 0;
}
.rare-content:has(.rare-grid) {
  display: grid;
  grid-template-columns: 12px minmax(0, 1fr) 12px;
  grid-template-rows: 12px auto 12px;
  align-content: start;
}
.rare-content:has(.rare-grid)::after {
  content: none;
}
.rare-grid {
  grid-area: 2 / 2;
}
.rare-refresh-count {
  flex: 1 1 auto;
  white-space: nowrap;
  color: var(--ui-muted);
  font-size: var(--ui-font-size-small-13);
}
.rare-refresh-count > span {
  color: var(--ui-warning);
}
.rare-instructions {
  display: grid;
  gap: 6px;
}
.rare-instructions p {
  white-space: nowrap;
}
.shop-loading {
  display: grid;
  min-height: 240px;
  place-items: center;
  color: var(--ui-primary);
}
</style>
