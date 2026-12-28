<script setup lang="ts">
import { decorPurchaseBlock, decorPurchaseGoods, formatMallLimit } from '@/utils/mall-purchase'
import { formatCompactAmount } from '@/utils/format-number'
import CommerceItemImage from './CommerceItemImage.vue'
import PurchaseDialog from './PurchaseDialog.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import DecorShopCard from './DecorShopCard.vue'
import DecorShopFrame from './DecorShopFrame.vue'
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import OfflineState from '@/components/ui/OfflineState.vue'
import { useAccountPresence, usePanelUnavailable, useReconnectRefresh } from '@/composables/useReconnectRefresh'
import { useToastStore } from '@/stores/toast'
import { useAccountStore } from '@/stores/account'
import { useCommerceStore } from '@/stores/commerce'

const accountStore = useAccountStore()
const commerceStore = useCommerceStore()
const toast = useToastStore()
const { currentAccountId } = storeToRefs(accountStore)
const { petDecor, petDecorLoading, petDecorError, purchasingGoodsId, error, notice } = storeToRefs(commerceStore)

// 宠物装扮：服务端 /api/pet-decor 只下发装扮/时装，不含犬只(看护页)与食物(旅行页)。
// 前端不再做 filter 隐藏——数据源本身就是纯装扮。
const skins = computed(() => petDecor.value?.skins || [])
const fashion = computed(() => petDecor.value?.fashion || [])
const items = computed(() => [...skins.value, ...fashion.value].sort((a, b) => b.rarity - a.rarity || a.itemId - b.itemId))

const presence = useAccountPresence()
const panelUnavailable = usePanelUnavailable()
const isOffline = computed(() => presence.value === 'offline')

const selectedGoodsId = ref<number | null>(null)
const selectedGoods = computed(() => skins.value.find(goods => goods.goodsId === selectedGoodsId.value))
const purchaseGoods = computed(() => selectedGoods.value ? decorPurchaseGoods(selectedGoods.value) : null)

async function confirmBuy(count: number) {
  const id = String(currentAccountId.value || '')
  const goods = selectedGoods.value
  if (!id || !goods || !purchaseGoods.value?.purchasable || purchasingGoodsId.value !== null)
    return
  const result = await commerceStore.buyShopGoods(id, goods, count, 3)
  if (result === null || id !== String(currentAccountId.value || ''))
    return
  if (result)
    selectedGoodsId.value = null
  else
    toast.error(error.value || '购买失败')
}

async function load(manual = false) {
  const id = String(currentAccountId.value || '')
  if (!id || presence.value === 'offline' || (manual && petDecorLoading.value))
    return
  const result = await commerceStore.fetchPetDecor(id, manual)
  if (!manual || result === null || id !== String(currentAccountId.value || ''))
    return
  if (result)
    toast.success('装扮列表已刷新')
  else if (!isOffline.value)
    toast.error(petDecorError.value || '装扮列表刷新失败')
}
watch(currentAccountId, () => {
  selectedGoodsId.value = null
  void load()
}, { immediate: true })
watch(isOffline, (offline) => {
  if (offline)
    selectedGoodsId.value = null
})
watch(panelUnavailable, unavailable => { if (!unavailable) void load() })
useReconnectRefresh(() => load(true), presence)
</script>

<template>
  <DecorShopFrame embedded class="mall-typography" :loading="petDecorLoading" :disabled="!currentAccountId || isOffline || purchasingGoodsId !== null" @refresh="load(true)">
    <EmptyState v-if="!currentAccountId" bare title="请先选择账号" icon="i-carbon-user-avatar" />
    <OfflineState v-else-if="isOffline" />
    <EmptyState v-else-if="panelUnavailable && !petDecorLoading && !items.length" bare title="面板连接暂不可用" icon="i-carbon-warning" />
    <EmptyState v-else-if="petDecorError && !items.length" bare title="宠物装扮加载失败" :description="petDecorError" icon="i-carbon-warning" tone="error" />
    <EmptyState v-else-if="!items.length" bare :title="petDecorLoading ? '正在读取宠物装扮' : '暂无宠物装扮'" icon="i-carbon-paint-brush" />
    <template v-else>
      <p v-if="notice && !error" class="decor-shop-notice" role="status">{{ notice }}</p>
      <div class="pet-decor-layout"><div class="pet-decor-grid">
        <DecorShopCard v-for="item in items" :key="item.itemId" :name="item.name" :image="item.image" :series="item.series"
          :source="'source' in item ? item.source : undefined" :rarity-color="item.rarityColor">
          <template v-if="'goodsId' in item">
            <span v-if="item.limitCount" class="commerce-limit">{{ formatMallLimit('限购', item.bought, item.limitCount) }}</span>
            <BaseButton v-if="!decorPurchaseBlock(item)" class="goods-card__purchase" variant="primary"
              :title="item.originalPrice ? `原价 ${item.originalPrice.toLocaleString()} ${item.currency?.name || '金币'}` : '购买'"
              :aria-label="`购买${item.name}，${item.price ? `${item.price.toLocaleString()} ${item.currency?.name || '金币'}` : '免费'}`"
              :disabled="purchasingGoodsId !== null" @click="selectedGoodsId = item.goodsId">
              <template v-if="item.price">
                <CommerceItemImage :src="item.currency?.image || ''" :alt="item.currency?.name || '金币'" size="sm" />
                <span>{{ formatCompactAmount(item.price) }}</span>
              </template>
              <template v-else>免费</template>
            </BaseButton>
            <BaseButton v-else class="goods-card__purchase" variant="secondary" disabled>{{ decorPurchaseBlock(item) }}</BaseButton>
          </template>
          <BaseButton v-else class="goods-card__purchase" variant="secondary" disabled>{{ item.acquire || '限定' }}</BaseButton>
        </DecorShopCard>
      </div></div>
    </template>
    <PurchaseDialog
      mall-typography
      allow-unconfirmed-balance
      :open="!!purchaseGoods"
      :goods="purchaseGoods"
      :quantity-cap="999"
      :pending="purchasingGoodsId !== null && purchasingGoodsId === selectedGoodsId"
      @close="selectedGoodsId = null"
      @confirm="confirmBuy"
    />
  </DecorShopFrame>
</template>

<style scoped>
.decor-shop-notice {
  padding: 8px 12px 0;
}
.pet-decor-layout {
  display: grid;
  grid-template-columns: 12px minmax(0, 1fr) 12px;
  grid-template-rows: 12px auto;
}
.pet-decor-grid {
  grid-area: 2 / 2;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 154px), 1fr));
  align-items: stretch;
  gap: 12px;
}
</style>
