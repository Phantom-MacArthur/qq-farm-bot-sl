<script setup lang="ts">
import type { RanchItem } from '@/stores/ranch'
import SaleDialog from '@/components/commerce/SaleDialog.vue'
import { NButton } from 'naive-ui/es/button'
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import ActionConfirmDialog from '@/components/ActionConfirmDialog.vue'
import CommerceItemImage from '@/components/commerce/CommerceItemImage.vue'
import TradeQuantityInput from '@/components/commerce/TradeQuantityInput.vue'
import { formatCount, useRanchActions, useRanchLoader } from '@/components/ranch/ranch-shared'
import RanchGate from '@/components/ranch/RanchGate.vue'
import BagItemCard from '@/components/ui/BagItemCard.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import PanelStat from '@/components/ui/PanelStat.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import { useAccountStore } from '@/stores/account'
import { useRanchStore } from '@/stores/ranch'

/** 幼崽按适用设施分成窝、棚两类，窝在前，不混在一起。 */
type Category = 'all' | 'product' | 'coop' | 'shed' | 'can' | 'other'
const CATEGORIES: Array<{ value: Category, label: string, icon: string }> = [
  { value: 'all', label: '全部', icon: 'i-carbon-list-boxes' },
  { value: 'product', label: '产物', icon: 'i-carbon-wheat' },
  { value: 'coop', label: '窝幼崽', icon: 'i-carbon-home' },
  { value: 'shed', label: '棚幼崽', icon: 'i-carbon-building' },
  { value: 'can', label: '罐头', icon: 'i-carbon-flash' },
  { value: 'other', label: '其他', icon: 'i-carbon-box' },
]
const CATEGORY_APPEARANCE = {
  product: { categoryLabel: '产物', categoryTone: 'danger' },
  coop: { categoryLabel: '窝幼崽', categoryTone: 'primary' },
  shed: { categoryLabel: '棚幼崽', categoryTone: 'warning' },
  can: { categoryLabel: '罐头', categoryTone: 'blue' },
  other: { categoryLabel: '道具', categoryTone: 'neutral' },
} as const
const RANK: Record<Exclude<Category, 'all'>, number> = { product: 0, coop: 1, shed: 2, can: 3, other: 4 }
/** 设施类型：窝 6、棚 7，放养时只列出适用的设施。 */
const PEN_TYPE: Record<string, number> = { 窝: 6, 棚: 7 }

const { state } = storeToRefs(useRanchStore())
const { currentAccountId } = storeToRefs(useAccountStore())
const { refresh } = useRanchLoader('bag')
const { disabled, request } = useRanchActions()
const refreshing = ref(false)

async function refreshManually() {
  if (refreshing.value)
    return
  refreshing.value = true
  try {
    await refresh()
  }
  finally {
    refreshing.value = false
  }
}


const items = computed<any[]>(() => state.value?.bag || [])
const pens = computed<any[]>(() => (state.value?.facilities || []).filter((f: any) => f.ranch && f.state !== 2))
const category = ref<Category>('all')
const failed = ref<Record<string, boolean>>({})

function categoryOf(item: any): Exclude<Category, 'all'> {
  if (item.can)
    return 'can'
  if (item.animalId)
    return item.husbandryType === '棚' ? 'shed' : 'coop'
  if (item.product || [106, 107].includes(Number(item.type)))
    return 'product'
  return 'other'
}
const counts = computed(() => {
  const result: Record<Category, number> = { all: items.value.length, product: 0, coop: 0, shed: 0, can: 0, other: 0 }
  for (const item of items.value)
    result[categoryOf(item)]++
  return result
})
/** 服务器返回的顺序不固定：按分类排列，幼崽高等级在前，其余按编号，刷新后位置不变。 */
const sorted = computed(() => [...items.value].sort((a, b) => RANK[categoryOf(a)] - RANK[categoryOf(b)]
  || (Number(b.animalId) || 0) - (Number(a.animalId) || 0)
  || Number(a.id) - Number(b.id)
  || String(a.uid).localeCompare(String(b.uid))))
const keyword = ref('')
const categoryOptions = computed(() => CATEGORIES.map(cat => ({ value: cat.value, label: `${cat.label} ${counts.value[cat.value]}` })))
const filtered = computed(() => sorted.value.filter(item =>
  (category.value === 'all' || categoryOf(item) === category.value)
  && String(item.name || '').toLowerCase().includes(keyword.value.trim().toLowerCase()),
))
const batchActions = [
  { key: 'use', label: '使用' },
  { key: 'place', label: '放养' },
  { key: 'lockBag', label: '锁定' },
  { key: 'unlockBag', label: '解锁' },
  { key: 'sell', label: '出售' },
] as const
type BatchAction = typeof batchActions[number]['key']
const batchAction = ref<BatchAction | null>(null)
const selected = ref<string[]>([])
function eligible(item: any) {
  if (batchAction.value === 'unlockBag') return !!item.locked
  if (item.locked) return false
  if (batchAction.value === 'use') return !!(item.can || item.canUse)
  if (batchAction.value === 'place') return !!item.animalId
  if (batchAction.value === 'sell') return !!item.canSell
  return batchAction.value === 'lockBag'
}
const eligibleUids = computed(() => filtered.value.filter(eligible).map(item => String(item.uid)))
watch([category, keyword], () => { selected.value = [] }, { flush: 'sync' })
watch(batchAction, action => {
  if (action)
    selectAllEligible()
  else
    selected.value = []
}, { flush: 'sync' })
watch(eligibleUids, ids => { selected.value = selected.value.filter(id => ids.includes(id)) })
function selectAllEligible() {
  selected.value = eligibleUids.value.slice(0, 50)
}
function toggleBatchSelection() {
  batchAction.value = batchAction.value ? null : 'use'
}
function toggleItem(item: any) {
  if (!batchAction.value || !eligible(item) || disabled.value) return
  const uid = String(item.uid)
  selected.value = selected.value.includes(uid) ? selected.value.filter(id => id !== uid)
    : selected.value.length < 50 ? [...selected.value, uid] : selected.value
}
function submitBatch() {
  if (batchAction.value && selected.value.length)
    void request('bagBatch', { operation: batchAction.value, uids: [...selected.value] })
}

interface BagAction {
  key: 'useCan' | 'useItem' | 'place' | 'sell'
  label: string
  title: string
  submit: string
  primary?: boolean
}

function actionsFor(item: any): BagAction[] {
  if (item.locked)
    return []
  const actions: BagAction[] = []
  if (item.can)
    actions.push({ key: 'useCan', label: '使用', title: `使用“${item.name}”`, submit: '确认', primary: true })
  else if (item.animalId)
    actions.push({ key: 'place', label: '放养', title: `放养${item.name}`, submit: '放养', primary: true })
  else if (item.canUse)
    actions.push({ key: 'useItem', label: '使用', title: `使用“${item.name}”`, submit: '使用', primary: true })
  if (item.canSell)
    actions.push({ key: 'sell', label: '出售', title: `出售“${item.name}”`, submit: '确认' })
  return actions
}

const active = ref<{ item: any, action: BagAction } | null>(null)
const amountCount = ref(1)
watch(active, () => { amountCount.value = activeAction.value?.key === 'useCan' ? activeMax.value : 1 })
watch(currentAccountId, () => {
  batchAction.value = null
  selected.value = []
  active.value = null
})
const salePending = ref(false)
const activeAction = computed(() => active.value?.action)
const activeItem = computed(() => active.value?.item)
const destination = computed(() => pens.value.find(facility =>
  (!activeItem.value?.husbandryType || Number(facility.moduleType) === PEN_TYPE[activeItem.value.husbandryType])
  && facility.ranch.count < facility.ranch.capacity,
))
const activeMax = computed(() => {
  const item = activeItem.value
  if (!item)
    return 1
  const owned = Math.min(2147483647, Number(item.count) || 1)
  if (activeAction.value?.key === 'useCan') {
    const id = item.can.feed_type === '有机罐头' ? 7004 : 7003
    const bucket = state.value?.buckets?.find((row: any) => row.id === id)
    const room = Math.max(0, Number(bucket?.capacity || 0) - Number(bucket?.seconds || 0))
    return Math.min(owned, Math.floor(room / item.can.speed_up_secs))
  }
  if (activeAction.value?.key !== 'place')
    return owned
  const pen = destination.value
  return pen ? Math.min(owned, pen.ranch.capacity - pen.ranch.count) : 0
})

function setAmountCount(value: number) {
  amountCount.value = Math.max(1, Math.min(activeMax.value, Math.trunc(value) || 1))
}

watch(activeMax, () => setAmountCount(amountCount.value))

function open(item: any, action: BagAction) {
  active.value = { item, action }
}
function submit(count: number) {
  const selection = active.value
  const ranchId = selection?.action.key === 'place' ? destination.value?.id : undefined
  if (count > activeMax.value || (selection?.action.key === 'place' && !ranchId))
    return
  active.value = null
  if (selection) {
    const { item, action } = selection
    const confirmedUse = action.key === 'useItem'
      ? { costItems: [{ id: item.id, count: String(count) }], rewards: [] }
      : undefined
    void request(action.key, { uid: item.uid, itemId: item.id, ranchId, count }, confirmedUse)
  }
}
async function submitSale(count: number) {
  const selection = active.value
  if (!selection || selection.action.key !== 'sell' || salePending.value || disabled.value
    || !Number.isSafeInteger(count) || count < 1 || count > activeMax.value)
    return

  const { item } = selection
  const rewards = (item.sellPrices as RanchItem[] || []).map(price => ({
    id: price.id,
    count: (BigInt(price.count) * BigInt(count)).toString(),
  }))
  salePending.value = true
  try {
    // 校验服务端报价与弹窗中已确认的数量、收益一致，再提交出售。
    await request('sell', { uid: item.uid, itemId: item.id, count }, {
      costItems: [{ id: Number(item.id), count: String(count) }],
      rewards,
    })
  }
  finally {
    salePending.value = false
    if (active.value === selection)
      active.value = null
  }
}

watch(category, () => {
  failed.value = {}
})
</script>

<template>
  <section class="page-card-surface panel-scroll-layout ranch-bag margin-shell">
    <div class="margin-content">
      <header class="panel-titlebar panel-titlebar--flush margin-shell">
        <div class="margin-content">
          <BaseInput v-model="keyword" type="search" clearable placeholder="关键词" />
          <BaseSelect v-model="category" :options="categoryOptions" fit-width aria-label="背包分类" />
          <div class="page-toolbar__actions bag-toolbar__actions">
            <NButton
              class="panel-multiselect-toggle"
              size="medium"
              :type="batchAction ? 'default' : 'primary'"
              :secondary="!batchAction"
              :aria-label="batchAction ? '取消' : '多选'"
              :title="batchAction ? '取消' : '多选'"
              :disabled="disabled"
              @click="toggleBatchSelection"
            >
              <span class="i-carbon-checkbox-checked" aria-hidden="true" />
              <span class="panel-multiselect-toggle__label">{{ batchAction ? '取消' : '多选' }}</span>
            </NButton>
            <RefreshButton title="刷新背包" :loading="refreshing" :disabled="disabled" @click="refreshManually" />
          </div>
        </div>
      </header>
      <div class="ranch-bag-body panel-scroll-body panel-end-space">
        <RanchGate @retry="refresh">
          <div v-if="batchAction" class="bag-batch">
            <div class="farm-mode-switch" role="group" aria-label="多选操作类型">
              <button v-for="action in batchActions" :key="action.key" type="button" :aria-pressed="batchAction === action.key" @click="batchAction = action.key">
                {{ action.label }}
              </button>
            </div>
            <div class="farm-selectbar" role="toolbar" aria-label="所选物品操作">
              <div class="farm-selectbar__info" role="status" aria-live="polite">
                <PanelStat label="已选" :value="selected.length" :total="eligibleUids.length" />
                <span class="farm-selectbar__links">
                  <button type="button" @click="selectAllEligible">全选</button>
                  <button type="button" @click="selected = []">清空</button>
                </span>
              </div>
              <NButton
                :type="batchAction === 'sell' ? 'error' : 'primary'"
                :disabled="disabled || selected.length === 0"
                @click="submitBatch"
              >
                {{ batchActions.find(action => action.key === batchAction)?.label }}
              </NButton>
            </div>
          </div>
          <EmptyState v-if="!filtered.length" bare :title="keyword.trim() ? '没有匹配的物品' : '这个分类暂无物品'" icon="i-carbon-box" />
          <div v-else class="bag-item-grid" role="region" aria-label="牧场背包物品列表">
            <BagItemCard
              v-for="item in filtered"
              :key="item.uid"
              v-bind="CATEGORY_APPEARANCE[categoryOf(item)]"
              :name="item.name || `物品${item.id}`"
              :image="item.image"
              :image-failed="failed[item.uid]"
              :locked="item.locked"
              :quantity="formatCount(item.count)"
              :prices="item.sellPrices?.map((price: RanchItem) => ({ ...price, count: formatCount(price.count) }))"
              :actions="actionsFor(item)"
              :inline-actions="!!item.animalId"
              :actions-disabled="disabled"
              :selecting="!!batchAction"
              :selectable="eligible(item)"
              :selection-disabled="disabled || (selected.length >= 50 && !selected.includes(String(item.uid)))"
              :selected="selected.includes(String(item.uid))"
              @action="open(item, $event)"
              @toggle="toggleItem(item)"
              @image-error="failed[item.uid] = true"
            >
              <template #meta>
                <span v-if="item.giantCub" class="is-giant">巨大</span>
                <span v-if="item.product?.weightX10" title="重量">{{ (item.product.weightX10 / 100).toFixed(2).replace(/\.?0+$/, '') }}kg</span>
              </template>
            </BagItemCard>
          </div>
        </RanchGate>
      </div>
    </div>

    <SaleDialog
      v-if="activeAction?.key === 'sell' && activeItem"
      :open="true"
      :title="activeAction.title"
      :items="[activeItem]"
      :proceeds="activeItem.sellPrices || []"
      :max="activeMax"
      :confirm-text="activeAction.submit"
      :pending="salePending"
      @close="active = null"
      @confirm="submitSale"
    />
    <ActionConfirmDialog
      v-else
      :show="!!active"
      :title="activeAction?.key === 'place' ? `放养“${activeItem?.name || ''}”` : activeAction?.title || ''"
      :disabled="activeMax < 1"
      @cancel="active = null"
      @confirm="submit(amountCount)"
    >
      <div v-if="activeItem" class="bag-amount-item">
        <CommerceItemImage :src="activeItem.image" :alt="activeItem.name" size="sm" />
      </div>
      <p v-if="activeAction?.key === 'place' && !destination" class="bag-hint">
        {{ activeItem?.husbandryType || '窝和棚' }}已住满，先收获或升级设施。
      </p>
      <p v-if="activeAction?.key === 'useCan' && !activeMax" class="bag-hint">
        桶内剩余容量不足，暂时无法添加。
      </p>
      <div v-else class="bag-amount-row">
        <span class="bag-amount-label">{{ activeAction?.key === 'useCan' ? '添加数量' : '数量' }}</span>
        <TradeQuantityInput
          class="bag-amount-control"
          :count="amountCount"
          :max="activeMax"
          label="数量"
          @change="setAmountCount"
        />
      </div>
    </ActionConfirmDialog>
  </section>
</template>

<style scoped>
.bag-amount-item,
.bag-amount-row {
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: var(--ui-font-size-small-13);
}

.bag-amount-item {
  justify-content: center;
}

.bag-amount-item :deep(.item-image) {
  width: 42px;
  height: 42px;
  border: 0;
}

.bag-amount-row {
  justify-content: space-between;
}

.bag-amount-control {
  flex: 0 1 168px;
}

.bag-amount-label {
  font-size: var(--ui-font-size-tiny-12);
}

.ranch-bag {
  overflow: clip;
}
.bag-toolbar__actions {
  flex: 1 1 auto;
  justify-content: flex-end;
  flex-wrap: nowrap;
}

.bag-batch {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding-block-end: var(--ui-main-card-inset);
}

.ranch-bag-body > .bag-item-grid {
  --bag-item-min-width: 144px;
}

.ranch-bag-body {
  display: grid;
  grid-template-columns: var(--ui-main-card-inset) minmax(0, 1fr) var(--ui-main-card-inset);
  align-content: start;
}

.ranch-bag-body > *,
.ranch-bag-body::before,
.ranch-bag-body::after {
  grid-column: 2;
}

.ranch-bag-body:has(> :is(.bag-batch, .bag-item-grid))::before {
  content: '';
  block-size: var(--ui-main-card-inset);
}


.is-giant {
  color: var(--ui-warning);
}

.bag-hint {
  text-align: center;
  margin: 0;
  color: var(--ui-warning);
  font-size: var(--ui-font-size-tiny-12);
}
</style>
