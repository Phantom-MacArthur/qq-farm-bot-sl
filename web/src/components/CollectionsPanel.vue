<script setup lang="ts">
import type { CollectionItem } from '@/stores/collections'
import { NButton } from 'naive-ui/es/button'
import { NCard } from 'naive-ui/es/card'
import { NModal } from 'naive-ui/es/modal'
import { NPopover } from 'naive-ui/es/popover'
import { storeToRefs } from 'pinia'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import ActionConfirmDialog from '@/components/ActionConfirmDialog.vue'
import CommerceItemImage from '@/components/commerce/CommerceItemImage.vue'
import BookBuffChip from '@/components/illustrated/BookBuffChip.vue'
import BookOverview from '@/components/illustrated/BookOverview.vue'
import BookTile from '@/components/illustrated/BookTile.vue'
import BookToolbar from '@/components/illustrated/BookToolbar.vue'
import CollectionMaterialList from '@/components/illustrated/CollectionMaterialList.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import OfflineState from '@/components/ui/OfflineState.vue'
import PanelStat from '@/components/ui/PanelStat.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import { useAccountPanelPresence } from '@/composables/useReconnectRefresh'
import { vLazySrc } from '@/directives/lazy-src'
import { useAccountStore } from '@/stores/account'
import { useCollectionsStore } from '@/stores/collections'
import { useToastStore } from '@/stores/toast'
import { formatNumber } from '@/utils/format-number'

const { currentAccountId } = storeToRefs(useAccountStore())
const presence = useAccountPanelPresence()
const firstReadFailed = computed(() => !!error.value && !data.value)
const isOffline = computed(() => presence.value === 'offline' || presence.value === 'none' || firstReadFailed.value)
const isConnected = computed(() => presence.value === 'online')
const store = useCollectionsStore()
const { data, loading, error, pending } = storeToRefs(store)
const toast = useToastStore()
const seriesId = ref(0)
const search = ref('')
const status = ref('all')
const selected = ref<CollectionItem | null>(null)
const rewardsOpen = ref(false)
const upgradeConfirmation = ref<CollectionItem | null>(null)

/** 稀有度色标：普通、稀有、珍品、天工。 */
const RARITY_COLORS: Record<number, string> = { 1: 'var(--ui-primary)', 2: 'var(--ui-blue)', 3: 'var(--ui-violet)', 4: 'var(--ui-warning)' }
const PANDA_COLLECTION_SERIES_ID = 3002
function rarityColor(rarity: number) {
  return RARITY_COLORS[rarity] || 'var(--ui-primary)'
}

function itemStatus(item: CollectionItem) {
  return item.activated ? 'active' : Number(item.ownCount) > 0 ? 'pending' : 'missing'
}
function itemState(item: CollectionItem) {
  return { active: '已激活', pending: '待激活', missing: '未获得' }[itemStatus(item)]
}
function itemMeta(item: CollectionItem) {
  if (item.activated)
    return `${item.score.toLocaleString()} 分`
  return Number(item.ownCount) > 0 ? `待激活 · 持有 ${item.ownCount}` : '未获得'
}

const allItems = computed(() => (data.value?.series || []).flatMap(series => series.items))
const statusFilters = computed(() => {
  const counts = { active: 0, pending: 0, missing: 0 }
  for (const item of allItems.value)
    counts[itemStatus(item)]++
  return [
    { value: 'all', label: '全部', count: allItems.value.length },
    { value: 'active', label: '已激活', count: counts.active },
    { value: 'pending', label: '待激活', count: counts.pending },
    { value: 'missing', label: '未获得', count: counts.missing },
  ]
})
const seriesOptions = computed(() => [{ label: '全部系列', value: 0 }, ...(data.value?.series || []).map(series => ({ label: series.name, value: series.id }))])
const visibleItems = computed(() => {
  const keyword = search.value.trim()
  return (data.value?.series || []).filter(series => !seriesId.value || series.id === seriesId.value).flatMap(series => series.items
    .filter(item => (!keyword || `${item.name} ${series.name}`.includes(keyword))
      && (status.value === 'all' || itemStatus(item) === status.value))
    .map(item => ({
      item,
      accent: rarityColor(series.rarity),
      isPanda: series.id === PANDA_COLLECTION_SERIES_ID,
      showNew: item.isNew && series.id !== PANDA_COLLECTION_SERIES_ID,
    })))
})
const progress = computed(() => data.value?.nextRewardScore ? Math.min(100, data.value.score / data.value.nextRewardScore * 100) : 100)
const selectedSeries = computed(() => data.value?.series.find(series => series.items.some(item => item.id === selected.value?.id)))
interface StarCostConfigRow {
  series_id: number
  star_level: number
  items_need: string
}

const fallbackStarConfig = ref<StarCostConfigRow[]>([])
const fallbackStarSeriesId = computed(() => {
  const item = selected.value
  if (item && (item.starCosts?.filter(tier => tier.starLevel > item.starLevel && tier.starLevel <= item.maxStarLevel).length ?? 0) < item.maxStarLevel - item.starLevel)
    return selectedSeries.value?.id
})

watch(fallbackStarSeriesId, async (id, _, onCleanup) => {
  fallbackStarConfig.value = []
  if (id === undefined)
    return
  const controller = new AbortController()
  onCleanup(() => controller.abort())
  try {
    const response = await fetch('/game-config/collections/CollectionStarLevelNeed.json', { signal: controller.signal })
    if (!response.ok)
      return
    const rows: StarCostConfigRow[] = await response.json()
    if (!controller.signal.aborted && Array.isArray(rows))
      fallbackStarConfig.value = rows.filter(row => row.series_id === id)
  }
  catch {
    // The next tier from the account snapshot is still available.
  }
})

const selectedStarCosts = computed(() => {
  const item = selected.value
  if (!item)
    return []
  const configuredTiers = fallbackStarConfig.value.map(row => ({
    starLevel: row.star_level,
    costs: (row.items_need || '').split(';').flatMap((entry) => {
      const [id, count] = entry.split(':')
      if (!id || !count)
        return []
      const itemId = id === '0' ? item.id : Number(id)
      const name = itemId === item.id ? item.name : itemId === 1001 ? '金币' : `物品${itemId}`
      const image = itemId === item.id ? item.image : `/game-config/seed_images_named/seed_images/${itemId}.png`
      return [{ itemId, name, image, count }]
    }),
  }))
  const tiers = [...configuredTiers, ...(item.starCosts ?? [])]
  const upcoming = new Map(tiers.filter(tier => tier.starLevel > item.starLevel && tier.starLevel <= item.maxStarLevel)
    .map(tier => [tier.starLevel, tier.costs]))
  if (item.starLevel < item.maxStarLevel && item.nextStarCosts.length)
    upcoming.set(item.starLevel + 1, item.nextStarCosts)
  return [...upcoming.entries()].sort(([left], [right]) => left - right)
    .map(([starLevel, costs]) => ({ starLevel, costs }))
})

async function refresh() {
  if (currentAccountId.value && isConnected.value && !pending.value)
    await store.fetch(currentAccountId.value)
}

async function operate(action: 'upgrade' | 'claim' | 'display', input: Record<string, unknown>, message: string) {
  const result = await store.operate(String(currentAccountId.value || ''), action, input)
  if (result.stale)
    return
  if (result.ok)
    toast.success(result.data?.skipped ? '当前状态已更新，无需重复操作' : message)
  else
    toast.error(result.error || '藏品操作失败')
}

async function upgrade() {
  const item = upgradeConfirmation.value
  if (!item)
    return
  await operate('upgrade', {
    collectionId: item.id,
    expectedStarLevel: item.starLevel,
    expectedCosts: item.nextStarCosts.map(cost => ({ itemId: cost.itemId, count: cost.count })),
  }, item.activated ? `${item.name}已升至 ${item.starLevel + 1} 星` : `${item.name}已激活`)
  if (upgradeConfirmation.value === item)
    upgradeConfirmation.value = null
}

async function toggleDisplay() {
  const item = selected.value
  if (!item)
    return
  await operate('display', {
    collectionId: item.id,
    displayed: !item.displayed,
    expectedDisplayItemId: data.value?.display?.itemId || '0',
  }, item.displayed ? '已取消展示' : `正在展示${item.name}`)
}

watch(data, () => {
  if (selected.value)
    selected.value = allItems.value.find(item => item.id === selected.value?.id) || null
})
// 切号或重新上线时都会执行刷新键的 refresh
watch([currentAccountId, isConnected], () => {
  store.reset()
  selected.value = null
  rewardsOpen.value = false
  upgradeConfirmation.value = null
  void refresh()
}, { immediate: true })
onBeforeUnmount(() => store.reset())
</script>

<template>
  <div class="book-page collections-page">
    <div v-if="!isOffline && (presence === 'unknown' || (loading && !data))" class="book-loading" role="status" aria-label="正在读取藏品">
      <span class="ui-loading-ring" />
    </div>
    <template v-else-if="isOffline || data">
      <BookToolbar v-model:filter="status" v-model:query="search" :filters="statusFilters" label="藏品筛选" placeholder="关键词" :disabled="isOffline">
        <template #overview>
          <BookOverview
            embedded
            hide-title
            title="蓝晶藏品"
            icon="i-carbon-trophy"
            :badge-value="isOffline ? 0 : data?.activatedCount ?? 0"
            :badge-label="isOffline ? '等级' : '已激活'"
            :progress-text="isOffline || data?.nextRewardScore == null ? '' : `${data.score.toLocaleString()}/${data.nextRewardScore.toLocaleString()}`"
            :percent="isOffline ? 0 : progress"
            :hint="isOffline || !data ? '' : data.nextRewardScore == null ? '评分奖励已全部领取' : `距下一级还差 ${Math.max(0, data.nextRewardScore - data.score).toLocaleString()} 评分`"
          >
            <template #heading>
              <PanelStat label="已收藏" :value="isOffline ? 0 : data?.activatedCount ?? 0" :total="isOffline ? undefined : data?.totalCount" />
            </template>
            <template #actions>
              <NButton secondary :disabled="isOffline" @click="rewardsOpen = true">
                评分奖励
              </NButton>
            </template>
            <template v-if="!isOffline && data?.currentBuffs.length">
              <BookBuffChip v-for="buff in data.currentBuffs" :key="buff.id">{{ buff.description }}</BookBuffChip>
            </template>
          </BookOverview>
        </template>
        <BaseSelect v-model="seriesId" :options="seriesOptions" fit-width aria-label="藏品系列" :disabled="isOffline" />
        <template #actions>
          <RefreshButton :loading="loading" :disabled="loading || !!pending || isOffline" @click="refresh" />
        </template>
        <!-- 所有藏品平铺在标题栏同一张卡片里，不再按系列分组；稀有度色标挂在各自的卡片上 -->
        <template #body>
          <OfflineState v-if="isOffline" :retry="firstReadFailed && isConnected ? refresh : undefined" />
          <div v-else-if="visibleItems.length" class="book-grid">
            <BookTile
              v-for="{ item, accent, isPanda, showNew } in visibleItems"
              :key="item.id"
              class="collection-tile"
              :class="{ 'is-panda-collection': isPanda }"
              :style="{ '--tile-accent': accent }"
              :name="item.name"
              :image="item.image"
              :state="item.activated ? 'owned' : Number(item.ownCount) > 0 ? 'pending' : 'missing'"
              :fresh="showNew"
              :meta="itemMeta(item)"
              :meta-tone="!item.activated && Number(item.ownCount) > 0 ? 'warning' : 'muted'"
              interactive
              :label="`${item.name}，${itemState(item)}${item.displayed ? '，展示中' : ''}，查看详情`"
              @select="selected = item"
            >
              <template v-if="item.displayed" #corner>
                <span class="tile-display" title="展示中" aria-hidden="true"><span class="i-carbon-view" /></span>
              </template>
              <template #extra>
                <span class="tile-stars" :aria-label="`${item.starLevel} 星，共 ${item.maxStarLevel || 5} 星`">
                  <span v-for="star in item.maxStarLevel || 5" :key="star" class="i-carbon-star-filled" :class="{ 'is-lit': star <= item.starLevel }" />
                </span>
              </template>
            </BookTile>
          </div>
          <EmptyState v-else bare title="没有符合条件的藏品" description="换个系列、状态或搜索词试试" icon="i-carbon-search" />
        </template>
      </BookToolbar>
    </template>

    <NModal :show="!!selected" @update:show="show => { if (!show) selected = null }">
      <NCard v-if="selected" class="max-w-md w-[calc(100vw-32px)]" :aria-label="selected.name" :content-style="{ padding: '12px' }">
        <div
          class="collection-detail"
          :class="{ 'is-panda-collection': selectedSeries?.id === PANDA_COLLECTION_SERIES_ID }"
          :style="{ '--tile-accent': rarityColor(selectedSeries?.rarity || 1) }"
        >
          <div class="collection-detail__hero">
            <span class="collection-detail__well" :class="{ 'is-missing': itemStatus(selected) === 'missing' }">
              <img v-if="selected.image" :src="selected.image" :alt="selected.name">
            </span>
            <div class="collection-detail__heading">
              <div class="collection-detail__heading-top">
                <span class="collection-detail__series"><b>{{ selectedSeries?.rarityName }}</b>{{ selectedSeries?.name }}</span>
                <NPopover trigger="click" placement="bottom-end" :style="{ maxWidth: 'calc(100vw - 32px)', padding: '12px' }">
                  <template #trigger>
                    <button type="button" class="ui-info-button collection-detail__info" aria-label="查看藏品后续升星信息">
                      <span class="i-carbon-information" aria-hidden="true" />
                    </button>
                  </template>
                  <div class="collection-upgrade-info">
                    <div v-for="tier in selectedStarCosts" :key="tier.starLevel" class="collection-upgrade-info__tier">
                      <strong>{{ tier.starLevel === 1 ? '激活至 1 星' : `升至 ${tier.starLevel} 星` }}</strong>
                      <CollectionMaterialList :costs="tier.costs" compact-gold icon-only />
                    </div>
                    <p v-if="!selectedStarCosts.length">{{ selected.starLevel >= selected.maxStarLevel ? '已达最高星级' : '暂无升星材料数据' }}</p>
                    <ul v-if="!selected.activated && selected.requirements.length" class="collection-upgrade-info__requirements">
                      <li v-for="requirement in selected.requirements" :key="requirement">{{ requirement }}</li>
                    </ul>
                  </div>
                </NPopover>
              </div>
              <span class="tile-stars is-large" :aria-label="`${selected.starLevel} 星，共 ${selected.maxStarLevel || 5} 星`">
                <span v-for="star in selected.maxStarLevel || 5" :key="star" class="i-carbon-star-filled" :class="{ 'is-lit': star <= selected.starLevel }" />
              </span>
              <p v-if="selected.description">
                {{ selected.description }}
              </p>
            </div>
          </div>
          <div class="collection-detail__footer">
            <div class="collection-detail__summary">
              <span>持有 {{ formatNumber(selected.ownCount) }}</span>
              <span>评分 {{ formatNumber(selected.score) }}</span>
            </div>
            <div class="collection-detail__actions">
              <NButton v-if="selected.activated" secondary :disabled="!!pending || loading" :loading="pending === 'display'" @click="toggleDisplay">
                {{ selected.displayed ? '取消展示' : '展示' }}
              </NButton>
              <NButton
                v-if="selected.starLevel < selected.maxStarLevel"
                type="primary"
                :disabled="!!pending || loading || !selected.canUpgrade"
                :loading="pending === 'upgrade'"
                :title="!selected.unlocked ? '未满足解锁条件' : !selected.canUpgrade ? '藏品副本不足' : ''"
                @click="upgradeConfirmation = selected"
              >
                {{ selected.activated ? '升星' : '激活' }}
              </NButton>
            </div>
          </div>
        </div>
      </NCard>
    </NModal>

    <ActionConfirmDialog
      :show="rewardsOpen"
      title="藏品评分奖励"
      :width="460"
      flush-body
      :loading="pending === 'claim'"
      @confirm="rewardsOpen = false"
      @cancel="rewardsOpen = false"
    >
      <div class="milestone-list" role="region" aria-label="评分奖励列表" tabindex="0">
        <div v-for="milestone in data?.milestones" :key="milestone.level" class="milestone" :class="{ 'is-claimed': milestone.claimed, 'is-reached': milestone.reached && !milestone.claimed }">
          <div class="milestone__score">
            <b>{{ milestone.score.toLocaleString() }}</b><small>评分</small>
          </div>
          <div class="milestone__rewards">
            <span v-for="buff in milestone.buffs" :key="buff.id" class="milestone__buff">{{ buff.description }}</span>
            <span v-for="reward in milestone.rewards" :key="reward.itemId" :title="reward.name">
              <img v-if="reward.image" v-lazy-src="reward.image" :alt="reward.name" loading="lazy" decoding="async"><span v-else>{{ reward.name }}</span>{{ reward.count }}
            </span>
          </div>
          <NButton v-if="milestone.reached && !milestone.claimed" size="small" type="primary" :loading="pending === 'claim'" :disabled="!!pending || loading" title="领取全部已达标奖励" @click="operate('claim', {}, '已领取全部达标评分奖励')">
            领取
          </NButton>
          <span v-else class="milestone__state">
            <span v-if="milestone.claimed" class="i-carbon-checkmark" aria-hidden="true" />{{ milestone.claimed ? '已领取' : milestone.reached ? '可领取' : '未达成' }}
          </span>
        </div>
      </div>
    </ActionConfirmDialog>
    <ActionConfirmDialog
      :show="!!upgradeConfirmation"
      :title="upgradeConfirmation ? `${upgradeConfirmation.activated ? '升星' : '激活'}“${upgradeConfirmation.name}”` : '藏品操作'"
      :loading="pending === 'upgrade'"
      @confirm="upgrade"
      @cancel="upgradeConfirmation = null"
    >
      <template v-if="upgradeConfirmation">
        <CommerceItemImage
          v-if="upgradeConfirmation.image"
          class="collection-confirm-preview"
          :src="upgradeConfirmation.image"
          :alt="upgradeConfirmation.name"
          size="sm"
        />
        <div class="collection-confirm-row">
          <span>目标星级</span>
          <span>{{ upgradeConfirmation.starLevel + 1 }} 星</span>
        </div>
        <div v-if="upgradeConfirmation.nextStarCosts.length" class="collection-confirm-cost">
          <span>消耗</span>
          <CollectionMaterialList :costs="upgradeConfirmation.nextStarCosts" compact-gold />
        </div>
      </template>
    </ActionConfirmDialog>
  </div>
</template>

<style scoped>
.collection-confirm-preview.item-image {
  align-self: center;
  width: 42px;
  height: 42px;
  border: 0;
}

.collection-confirm-row,
.collection-confirm-cost {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: var(--ui-font-size-tiny-12);
}

.collection-confirm-cost > span {
  flex: none;
}

.collection-confirm-cost :deep(.collection-materials) {
  justify-content: flex-end;
}

.book-page {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 12px;
}

.book-loading {
  display: grid;
  min-height: 240px;
  place-items: center;
  color: var(--ui-primary);
  font-size: var(--ui-font-size-large-15);
}

.book-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 100px), 1fr));
  gap: 10px;
}

.collection-tile {
  --content-inset: 12px;
}

.collection-tile :deep(.book-tile__well-spacing) {
  padding-block-end: 0;
}

.is-panda-collection :deep(.book-tile__well > img),
.is-panda-collection .collection-detail__well > img {
  scale: 1.12;
}

.tile-display {
  position: absolute;
  inset-block-start: 0;
  inset-inline-end: 0;
  display: grid;
  width: 18px;
  height: 18px;
  place-items: center;
  border-radius: 999px;
  color: var(--tile-accent);
  background: var(--ui-surface-strong);
  box-shadow: var(--ui-shadow-sm);
  font-size: var(--ui-font-size-tiny-12);
  transform: translateX(50%);
}

.tile-stars {
  display: flex;
  height: 12px;
  justify-content: center;
  gap: 1px;
  color: var(--ui-border-strong);
  font-size: var(--ui-font-size-tiny-12);
}

.tile-stars .is-lit {
  color: var(--ui-warning);
}

.tile-stars.is-large {
  height: 16px;
  justify-content: flex-start;
  font-size: var(--ui-font-size-small-13);
}

.collection-detail {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.collection-detail__hero {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}

.collection-detail__well {
  display: grid;
  width: 96px;
  height: 96px;
  flex: none;
  place-items: center;
  border-radius: 14px;
}

.collection-detail__well img {
  width: 100%;
  height: 100%;
  object-fit: contain;
}

.collection-detail__well.is-missing img {
  opacity: 0.45;
  filter: grayscale(1);
}

.collection-detail__heading {
  display: flex;
  flex: 1 1 auto;
  min-width: 0;
  flex-direction: column;
  gap: 12px;
}

.collection-detail__heading-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.collection-detail__series {
  display: inline-flex;
  align-items: center;
  gap: 12px;
  color: var(--ui-muted);
  font-size: var(--ui-font-size-tiny-12);
}

.collection-detail__series b {
  padding: 0 6px;
  border-radius: 5px;
  color: var(--tile-accent);
  background: color-mix(in srgb, var(--tile-accent) 13%, transparent);
  font-size: var(--ui-font-size-tiny-12);
  font-weight: var(--fw-600);
  line-height: 18px;
}

.collection-detail__heading p {
  margin: 0;
  color: var(--ui-muted);
  font-size: var(--ui-font-size-tiny-12);
  line-height: 1.6;
  overflow-wrap: anywhere;
}

.collection-detail__info {
  flex: none;
}

.collection-detail__footer {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 12px;
}

.collection-detail__summary {
  display: flex;
  flex: 1 1 auto;
  flex-wrap: wrap;
  gap: 12px;
  color: var(--ui-muted);
  font-size: var(--ui-font-size-tiny-12);
  font-variant-numeric: tabular-nums;
}

.collection-detail__actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 12px;
}

.collection-upgrade-info,
.collection-upgrade-info__requirements {
  display: flex;
  flex-direction: column;
  gap: 12px;
  font-size: var(--ui-font-size-tiny-12);
}

.collection-upgrade-info {
  overflow-x: auto;
}

.collection-upgrade-info__tier {
  display: grid;
  width: max-content;
  grid-template-columns: 6em auto;
  align-items: center;
  column-gap: 12px;
  white-space: nowrap;
}

.collection-upgrade-info__tier > strong {
  color: var(--ui-ink);
  font-weight: var(--fw-600);
}

.collection-upgrade-info p,
.collection-upgrade-info__requirements {
  margin: 0;
}

.collection-upgrade-info__requirements {
  padding: 12px;
  border-radius: 10px;
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
  font-size: var(--ui-font-size-tiny-12);
  line-height: 1.6;
}

.collection-upgrade-info :deep(.collection-materials) {
  flex-wrap: nowrap;
  gap: 12px;
}

.milestone-list {
  display: flex;
  max-height: 65vh;
  flex-direction: column;
  gap: 12px;
  padding-inline: 12px;
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--ui-muted) transparent;
}

.milestone {
  display: grid;
  grid-template-columns: 72px minmax(0, 1fr) 64px;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  font-size: var(--ui-font-size-tiny-12);
}

.milestone.is-reached {
  border-color: color-mix(in srgb, var(--ui-primary) 45%, var(--ui-border));
  background: var(--ui-primary-soft);
}

.milestone.is-claimed {
  border-color: color-mix(in srgb, var(--ui-primary) 40%, var(--ui-border));
  background: var(--ui-primary-soft);
}

.milestone__score {
  display: flex;
  align-items: baseline;
  gap: 4px;
  white-space: nowrap;
}

.milestone__score b {
  font-size: var(--ui-font-size-small-13);
  font-variant-numeric: tabular-nums;
}

.milestone__score small {
  color: var(--ui-subtle);
  font-size: var(--ui-font-size-tiny-12);
}

.milestone__rewards {
  display: flex;
  min-width: 0;
  flex-wrap: wrap;
  gap: 4px 12px;
  color: var(--ui-muted);
}

.milestone__rewards > span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.milestone__rewards img {
  width: 25px;
  height: 25px;
  object-fit: contain;
}

.milestone__buff {
  color: var(--ui-primary);
}

.milestone__state {
  color: var(--ui-subtle);
  text-align: right;
  white-space: nowrap;
}

.milestone.is-reached .milestone__state {
  color: var(--ui-primary);
  font-weight: var(--fw-600);
}
</style>
