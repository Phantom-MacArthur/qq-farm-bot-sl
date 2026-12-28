<script setup lang="ts">
import { decorPurchaseBlock, decorPurchaseGoods, formatMallLimit } from '@/utils/mall-purchase'
import type { ShopDecorDto } from '@/stores/commerce'
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import CommerceItemImage from '@/components/commerce/CommerceItemImage.vue'
import CommerceShopBar from '@/components/commerce/CommerceShopBar.vue'
import PurchaseDialog from '@/components/commerce/PurchaseDialog.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import OfflineState from '@/components/ui/OfflineState.vue'
import { useAccountPresence } from '@/composables/useReconnectRefresh'
import { useAccountStore } from '@/stores/account'
import { useCommerceStore } from '@/stores/commerce'
import { useToastStore } from '@/stores/toast'
import { formatCompactAmount } from '@/utils/format-number'
import DecorShopCard from '@/components/commerce/DecorShopCard.vue'
import DecorShopFrame from '@/components/commerce/DecorShopFrame.vue'

interface SceneDecor {
  id: number
  name: string
  image: string
  rarity: number
  rarityColor: string
  series?: string
  source?: string
  activityOnly?: boolean
  acquire?: string
  slotType?: number
  equipped?: boolean
  owned?: boolean
  goods?: ShopDecorDto
}

const { active = true } = defineProps<{ active?: boolean }>()
const commerceStore = useCommerceStore()
const toast = useToastStore()
const { currentAccountId } = storeToRefs(useAccountStore())
const { decor, decorLoading, equippingSkinId, purchasingGoodsId, error, decorError, notice } = storeToRefs(commerceStore)
const presence = useAccountPresence()
const isOffline = computed(() => presence.value === 'offline')
const keyword = ref('')
const selectedPart = ref(0)
const partNames = ['全部', '小屋', '木牌', '栅栏', '盆栽', '狗屋', '仓库', '道路', '围栏', '远山']
const partOptions = partNames.map((label, value) => ({ label, value }))
const busy = computed(() => equippingSkinId.value !== null || purchasingGoodsId.value !== null)

const items = computed(() => {
  const state = decor.value
  const rows = new Map<number, SceneDecor>()
  const equipped = new Set(state?.equipped.map(row => row.skinId))
  for (const item of state?.activityDecor ?? [])
    rows.set(item.skinId, { ...item, id: item.skinId })
  for (const goods of state?.shopDecor ?? [])
    rows.set(goods.skinId, { ...rows.get(goods.skinId), ...goods, id: goods.skinId, goods })
  for (const item of state?.owned ?? []) {
    const previous = rows.get(item.skinId)
    rows.set(item.skinId, {
      ...previous, ...item, id: item.skinId,
      series: item.series || previous?.series,
      equipped: equipped.has(item.skinId),
      owned: true,
    })
  }
  return Array.from(rows.values()).sort((a, b) => a.id - b.id)
})
const partOf = (item: SceneDecor) => Math.floor(item.id / 1000) - 200
const visibleGroups = computed(() => {
  const term = keyword.value.trim().toLowerCase()
  const matching = items.value.filter(item =>
    !term || [item.name, item.series].some(value => value?.toLowerCase().includes(term)),
  )
  const groups = new Map<number, SceneDecor[]>()
  for (const item of matching) {
    const part = partOf(item)
    if (selectedPart.value && part !== selectedPart.value)
      continue
    const group = groups.get(part)
    if (group)
      group.push(item)
    else
      groups.set(part, [item])
  }
  if (selectedPart.value) {
    groups.get(selectedPart.value)?.sort((a, b) =>
      Number(!!b.equipped) - Number(!!a.equipped) || Number(!!b.owned) - Number(!!a.owned) || a.id - b.id,
    )
  }
  return Array.from(groups, ([part, cards]) => ({ part, cards }))
})

const selectedGoodsId = ref<number | null>(null)
const selectedGoods = computed(() => decor.value?.shopDecor.find(goods => goods.goodsId === selectedGoodsId.value))
const purchaseGoods = computed(() => {
  const goods = selectedGoods.value
  if (!goods)
    return null
  const balance = decor.value?.currencies?.find(currency => currency.id === goods.priceId)?.amount ?? goods.balance
  return decorPurchaseGoods(goods, balance)
})
async function confirmBuy(count: number) {
  const id = String(currentAccountId.value || '')
  const goods = selectedGoods.value
  if (!id || !goods || !purchaseGoods.value?.purchasable || busy.value)
    return
  const result = await commerceStore.buyShopGoods(id, goods, count)
  if (result === null || id !== String(currentAccountId.value || ''))
    return
  if (result)
    selectedGoodsId.value = null
  else
    toast.error(error.value || '购买失败')
}

async function changeEquipment(item: SceneDecor) {
  const id = String(currentAccountId.value || '')
  if (!id || !item.slotType || item.equipped || busy.value)
    return
  if (!await commerceStore.equipDecor(id, item.id, item.slotType))
    toast.error(error.value || '装扮操作失败')
}

async function load(manual = false, maxAgeMs = manual ? 0 : 30_000) {
  const id = String(currentAccountId.value || '')
  if (!active || !id || isOffline.value || (manual && decorLoading.value))
    return
  const result = await commerceStore.fetchDecor(id, maxAgeMs)
  if (!manual || result === null || id !== String(currentAccountId.value || ''))
    return
  if (result)
    toast.success('装扮列表已刷新')
  else if (!isOffline.value)
    toast.error(decorError.value || '装扮列表刷新失败')
}
watch(currentAccountId, () => {
  selectedGoodsId.value = null
})
watch([currentAccountId, presence, () => active], ([id, next, visible], previous) => {
  if (visible && next !== 'offline')
    void load(false, previous?.[0] === id && previous?.[1] === 'offline' ? 0 : 30_000)
}, { immediate: true })
watch(isOffline, (offline) => {
  if (offline)
    selectedGoodsId.value = null
})
</script>

<template>
  <DecorShopFrame class="mall-typography" :loading="decorLoading" :disabled="!currentAccountId || isOffline || busy" @refresh="load(true)">
    <template #toolbar>
      <CommerceShopBar class="scene-decor-toolbar" :currencies="decor?.currencies" :loading="decorLoading" :disabled="!currentAccountId || isOffline || busy" @refresh="load(true)">
        <template #after-currencies>
          <div class="scene-decor-filters">
            <BaseInput v-model="keyword" type="search" clearable placeholder="关键词" />
            <BaseSelect v-model="selectedPart" :options="partOptions" fit-width aria-label="装备部位" />
          </div>
        </template>
      </CommerceShopBar>
    </template>
    <EmptyState v-if="!currentAccountId" bare title="请先选择账号" icon="i-carbon-user-avatar" />
    <OfflineState v-else-if="isOffline" />
    <EmptyState v-else-if="decorError && !items.length" bare title="场景装扮加载失败" :description="decorError" icon="i-carbon-warning" tone="error" />
    <EmptyState v-else-if="!visibleGroups.length" bare :title="decorLoading ? '正在读取场景装扮' : items.length ? '没有匹配的装扮' : '暂无场景装扮'" />
    <template v-else>
      <p v-if="notice && !error" class="decor-shop-notice" role="status">{{ notice }}</p>
      <div class="has-divider">
        <div v-for="group in visibleGroups" :key="group.part" class="scene-decor-group">
          <div class="scene-decor-grid">
            <DecorShopCard v-for="item in group.cards" :key="item.id" :name="item.name" :image="item.image" :series="item.series" :source="item.activityOnly ? item.source : undefined" :rarity="item.rarity" :rarity-color="item.rarityColor" :equipped="item.equipped" :locked="!item.owned">
              <span v-if="item.goods?.limitCount" class="commerce-limit">{{ formatMallLimit('限购', item.goods.bought, item.goods.limitCount) }}</span>
              <BaseButton v-if="item.equipped" class="goods-card__purchase" variant="secondary" disabled>已装备</BaseButton>
              <BaseButton v-else-if="item.owned && item.slotType" class="goods-card__purchase" variant="primary" :disabled="busy" @click="changeEquipment(item)">装备</BaseButton>
              <BaseButton v-else-if="item.goods && !decorPurchaseBlock(item.goods)" class="goods-card__purchase" variant="primary"
                :title="item.goods.originalPrice ? `原价 ${item.goods.originalPrice.toLocaleString()} ${item.goods.currency?.name || '金币'}` : '购买'"
                :aria-label="`购买${item.name}，${item.goods.price ? `${item.goods.price.toLocaleString()} ${item.goods.currency?.name || '金币'}` : '免费'}`"
                :disabled="busy" @click="selectedGoodsId = item.goods.goodsId">
                <template v-if="item.goods.price">
                  <CommerceItemImage :src="item.goods.currency?.image || ''" :alt="item.goods.currency?.name || '金币'" size="sm" />
                  <span>{{ formatCompactAmount(item.goods.price) }}</span>
                </template>
                <template v-else>免费</template>
              </BaseButton>
              <BaseButton v-else class="goods-card__purchase" variant="secondary" disabled>
                {{ item.owned ? '已拥有' : item.goods ? decorPurchaseBlock(item.goods) : item.acquire && item.acquire !== '商城售卖' ? item.acquire : '限定' }}
              </BaseButton>
            </DecorShopCard>
          </div>
        </div>
      </div>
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
.scene-decor-toolbar {
  flex: 1 1 100%;
  flex-wrap: wrap;
}
/* 无货币时保留标题栏模板的 12px 内边距，去掉空占位额外产生的间隙。 */
.scene-decor-toolbar > :deep(span:first-child:empty) {
  display: none;
}

.scene-decor-filters {
  display: flex;
  flex: 1 1 auto;
  min-width: 0;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.scene-decor-grid {
  grid-column: 2;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 154px), 1fr));
  align-items: stretch;
  gap: 12px;
}
.scene-decor-group {
  display: grid;
  grid-template-columns: 12px minmax(0, 1fr) 12px;
  grid-template-rows: 12px auto 12px;
}
.scene-decor-group:last-child {
  grid-template-rows: 12px auto;
}
.scene-decor-grid {
  grid-row: 2;
}
.decor-shop-notice {
  padding: 8px 12px 0;
}
</style>
