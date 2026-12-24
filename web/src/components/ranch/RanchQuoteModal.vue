<script setup lang="ts">
import type { RanchItem } from '@/stores/ranch'
import { storeToRefs } from 'pinia'
import { computed } from 'vue'
import ActionConfirmDialog from '@/components/ActionConfirmDialog.vue'
import ConfirmModal from '@/components/ConfirmModal.vue'
import CommerceItemImage from '@/components/commerce/CommerceItemImage.vue'
import SaleDialog from '@/components/commerce/SaleDialog.vue'
import { formatCount, formatDuration, formatRanchReward, RANCH_RELEASE_MESSAGE, useRanchActions } from '@/components/ranch/ranch-shared'
import { useRanchStore } from '@/stores/ranch'

const { pending, confirm, cancel } = useRanchActions()
const { busy, state } = storeToRefs(useRanchStore())
const quote = computed(() => pending.value?.quote)
const batchTitles: Record<string, string> = {
  use: '批量使用',
  useCan: '批量使用',
  place: '批量放养',
  lockBag: '批量锁定',
  unlockBag: '批量解锁',
}
const batchOperation = computed(() => quote.value?.action === 'bagBatch' ? String(pending.value?.input.operation || '') : '')
const batchTitle = computed(() => batchTitles[batchOperation.value])
const batchPreviewItems = computed(() => {
  if (batchOperation.value !== 'lockBag' && batchOperation.value !== 'unlockBag')
    return quote.value?.costItems.map(item => ({ ...item, key: String(item.id) })) || []

  const uids = pending.value?.input.uids
  if (!Array.isArray(uids))
    return []
  const selected = new Set(uids.map(String))
  const bag: (RanchItem & { uid: string })[] = state.value?.bag || []
  return bag.filter(item => selected.has(String(item.uid))).map(item => ({ ...item, key: String(item.uid) }))
})
const usesActionConfirmDialog = computed(() => {
  const action = quote.value?.action
  return action === 'recallDecor' || action === 'placeDecor' || action === 'claimDecorReward' || action === 'upgrade'
    || action === 'speedUpUpgrade' || action === 'completeUpgrade' || action === 'place' || action === 'useCan' || action === 'cleanFriend' || action === 'stroke' || !!batchTitle.value
})
const usedItem = computed(() => quote.value?.action === 'useCan' ? quote.value.costItems[0] : undefined)
const bookRewardQuote = computed(() => quote.value?.action === 'claimIllustrated' ? quote.value : null)
const bookRewardTitle = computed(() => {
  const kind = pending.value?.input.kind
  if (kind === 'giant') return '巨大图鉴奖励'
  if (kind === 'shiny') return '闪耀图鉴奖励'
  return '动物图鉴奖励'
})
const bookRewardRows = computed(() => {
  const claim = bookRewardQuote.value
  return claim?.rewardLevels?.length ? claim.rewardLevels : [{ id: null, score: null, rewards: claim?.rewards || [] }]
})
const researchQuote = computed(() => quote.value?.action === 'research' ? quote.value : null)
const researchReward = computed(() => researchQuote.value?.rewards[0])
const releaseTitle = computed(() => quote.value?.action === 'release'
  ? `放生“${quote.value.label.replace(/^放生/, '')}”`
  : '')
const saleQuote = computed(() => quote.value?.action === 'sell'
  || (quote.value?.action === 'bagBatch' && pending.value?.input.operation === 'sell')
  ? quote.value
  : null)

/** 罐头桶以秒计量：报价里给的是最多消耗的秒数。 */
function costAmount(item: { id: number, count: string }) {
  return [1006, 7003, 7004].includes(Number(item.id)) ? `最多 ${formatDuration(item.count)}` : `×${formatCount(item.count)}`
}
function costName(item: { id: number, name: string }) {
  return Number(item.id) === 7003 ? '普通罐头桶' : Number(item.id) === 7004 ? '有机罐头桶' : item.name
}
</script>

<template>
  <SaleDialog
    v-if="saleQuote"
    :open="true"
    :title="saleQuote.label"
    :items="saleQuote.costItems"
    :proceeds="saleQuote.rewards"
    :message="saleQuote.message"
    :pending="busy"
    @close="cancel"
    @confirm="confirm"
  />
  <ActionConfirmDialog
    v-else-if="researchQuote"
    :show="true"
    :title="researchReward ? `培育“${researchReward.name}”` : researchQuote.label"
    :loading="busy"
    @cancel="cancel"
    @confirm="confirm"
  >
    <CommerceItemImage
      v-if="researchReward"
      class="research-preview"
      :src="researchReward.image"
      :alt="researchReward.name"
      size="sm"
    />
    <div v-if="researchQuote.costItems.length" class="research-cost">
      <span>消耗</span>
      <ul class="research-cost__items">
        <li v-for="cost in researchQuote.costItems" :key="cost.id">
          <CommerceItemImage v-if="cost.image" :src="cost.image" :alt="cost.name" size="sm" />
          <span v-else class="sr-only">{{ cost.name }}</span>
          <span>{{ formatCount(cost.count) }}</span>
        </li>
      </ul>
    </div>
    <p v-if="researchQuote.message" class="research-note">{{ researchQuote.message }}</p>
  </ActionConfirmDialog>
  <ActionConfirmDialog
    v-else-if="releaseTitle"
    :show="true"
    :title="releaseTitle"
    :message="RANCH_RELEASE_MESSAGE"
    :loading="busy"
    @cancel="cancel"
    @confirm="confirm"
  />
  <ActionConfirmDialog
    v-else-if="bookRewardQuote"
    :show="true"
    :title="bookRewardTitle"
    :message="bookRewardQuote.message"
    :width="360"
    :loading="busy"
    @cancel="cancel"
    @confirm="confirm"
  >
    <div class="book-claim-list" role="region" aria-label="可领取的图鉴奖励" tabindex="0">
      <div v-for="row in bookRewardRows" :key="row.id ?? 'total'" class="book-claim-row">
        <b>{{ row.id === null ? '本次奖励' : pending?.input.kind === 'giant' ? `第 ${row.id} 档` : `${row.id} 级` }}</b>
        <small v-if="row.score !== null">{{ formatCount(row.score) }} 评分</small>
        <div class="book-claim-items">
          <span v-for="reward in row.rewards" :key="reward.id" :title="reward.name">
            <img v-if="reward.image" :src="reward.image" :alt="reward.name">
            <span v-else>{{ reward.name }}</span>
            {{ formatCount(reward.count) }}
          </span>
        </div>
        <small class="book-claim-state">可领取</small>
      </div>
    </div>
  </ActionConfirmDialog>
  <component
    v-else
    :is="usesActionConfirmDialog ? ActionConfirmDialog : ConfirmModal"
    :show="!!pending"
    :title="batchTitle || ( usedItem ? `使用“${usedItem.name}”` : quote?.label || '确认牧场操作')"
    :message="batchTitle ? quote?.message || '' : ''"
    :loading="busy"
    @cancel="cancel"
    @confirm="confirm"
  >
    <template v-if="usedItem">
      <div class="item-use-preview">
        <CommerceItemImage :src="usedItem.image" :alt="usedItem.name" size="sm" />
      </div>
      <div class="item-use-quantity">
        <span>数量</span>
        <b>{{ formatCount(usedItem.count) }}</b>
      </div>
      <p v-if="quote?.message" class="quote__plain">{{ quote.message }}</p>
    </template>
    <div v-else-if="batchTitle" class="item-use-preview batch-item-preview">
      <CommerceItemImage
        v-for="item in batchPreviewItems"
        :key="item.key"
        :src="item.image"
        :alt="`${item.name}，${formatCount(item.count)} 件`"
        :title="`${item.name} · ${formatCount(item.count)} 件`"
        size="sm"
      />
    </div>
    <div v-else-if="quote" class="quote" :class="{ 'quote--mall': ['buy', 'exchange', 'buyCan'].includes(quote.action) }">
      <p v-if="quote.action === 'feed' && pending?.input.all === true" class="quote__count">
        可喂养 <b>{{ quote.count }}</b> 只动物
      </p>
      <p v-else-if="quote.count > 1" class="quote__count">
        本次共 <b>{{ quote.count }}</b> 项
      </p>
      <section v-if="quote.costItems.length" class="quote__group">
        <h4 v-if="quote.action !== 'speedUpUpgrade'">消耗</h4>
        <div v-for="cost in quote.costItems" :key="cost.id" class="quote__row" :class="{ 'quote__row--hourglass': quote.action === 'speedUpUpgrade' }">
          <span v-if="quote.action === 'speedUpUpgrade'" class="quote__cost-label">消耗</span>
          <span class="quote__well"><img v-if="cost.image" :src="cost.image" alt=""></span>
          <span class="quote__name" :class="{ 'sr-only': quote.action === 'speedUpUpgrade' }">{{ costName(cost) }}</span>
          <b class="quote__amount is-cost">{{ costAmount(cost) }}</b>
        </div>
      </section>
      <section v-if="quote.rewards.length" class="quote__group">
        <h4>获得</h4>
        <div v-for="reward in quote.rewards" :key="reward.id" class="quote__row">
          <span class="quote__well"><img v-if="reward.image" :src="reward.image" alt=""></span>
          <span class="quote__name">{{ reward.name }}</span>
          <b class="quote__amount">{{ formatRanchReward(reward) }}</b>
        </div>
      </section>
      <p v-if="quote.message || !quote.costItems.length && !quote.rewards.length" class="quote__plain">
        {{ quote.message || '确认执行这次操作？' }}
      </p>
    </div>
  </component>
</template>

<style scoped>
.book-claim-list {
  display: flex;
  max-height: min(50vh, 360px);
  flex-direction: column;
  gap: 12px;
  overflow: auto;
  scrollbar-color: var(--ui-muted) transparent;
}

.book-claim-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  padding: 12px;
  border: 1px solid color-mix(in srgb, var(--ui-primary) 45%, var(--ui-border));
  border-radius: 12px;
  background: var(--ui-primary-soft);
  font-size: var(--ui-font-size-small-13);
}

.book-claim-row > b,
.book-claim-row > small {
  white-space: nowrap;
}

.book-claim-row small,
.book-claim-items {
  font-size: var(--ui-font-size-tiny-12);
}

.book-claim-row small {
  color: var(--ui-subtle);
}

.book-claim-items {
  display: flex;
  min-width: 0;
  flex: 1 1 auto;
  flex-wrap: wrap;
  gap: 6px 12px;
  color: var(--ui-muted);
  font-variant-numeric: tabular-nums;
}

.book-claim-items > span {
  display: inline-flex;
  white-space: nowrap;
  align-items: center;
  gap: 3px;
}

.book-claim-items img {
  width: 25px;
  height: 25px;
  object-fit: contain;
}

.book-claim-row .book-claim-state {
  color: var(--ui-primary);
}

.item-use-preview,
.item-use-quantity {
  display: flex;
  align-items: center;
  gap: 12px;
}

.item-use-preview {
  justify-content: center;
  font-size: var(--ui-font-size-small-13);
}

.batch-item-preview {
  max-height: 150px;
  flex-wrap: wrap;
  overflow-y: auto;
}

.batch-item-preview :deep(img) {
  width: 100%;
  height: 100%;
  object-fit: contain;
}

.item-use-preview :deep(.item-image) {
  width: 42px;
  height: 42px;
  border: 0;
}

.item-use-quantity {
  justify-content: space-between;
  font-size: var(--ui-font-size-tiny-12);
}

.item-use-quantity b {
  font-size: var(--ui-font-size-small-13);
  font-variant-numeric: tabular-nums;
}

.research-preview.item-image {
  align-self: center;
  width: 42px;
  height: 42px;
  border: 0;
}

.research-cost {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: var(--ui-font-size-tiny-12);
}

.research-cost__items {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 12px;
  padding: 0;
  list-style: none;
}

.research-cost__items li {
  display: flex;
  align-items: center;
  gap: 4px;
  font-variant-numeric: tabular-nums;
}

.research-cost__items :deep(.item-image) {
  width: 18px;
  height: 18px;
  border: 0;
}

.research-note {
  color: var(--ui-muted);
  font-size: var(--ui-font-size-small-13);
  text-align: center;
}

.quote {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.quote__count,
.quote__plain {
  margin: 0;
  color: var(--ui-muted);
  font-size: var(--ui-font-size-small-13);
}

.quote__count b {
  color: var(--ui-ink);
  font-variant-numeric: tabular-nums;
}

.quote__group {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.quote__group h4 {
  margin: 0;
  color: var(--ui-subtle);
  font-size: var(--ui-font-size-tiny-12);
  font-weight: var(--fw-600);
}

.quote__row {
  display: grid;
  grid-template-columns: 36px minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  padding: 12px;
  border-radius: 10px;
  background: var(--ui-surface-soft);
}

.quote__row--hourglass {
  grid-template-columns: auto 36px minmax(0, 1fr);
  background: transparent;
}

.quote__row--hourglass .quote__amount {
  justify-self: end;
}

.quote__cost-label {
  color: var(--ui-muted);
  font-size: var(--ui-font-size-small-13);
}

.quote__well {
  display: grid;
  width: 36px;
  height: 36px;
  place-items: center;
  border-radius: 9px;
}

.quote__well img {
  width: 78%;
  height: 78%;
  object-fit: contain;
}

.quote__name {
  min-width: 0;
  overflow: hidden;
  color: var(--ui-ink);
  font-size: var(--ui-font-size-small-13);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.quote__amount {
  color: var(--ui-primary);
  font-size: var(--ui-font-size-medium-14);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.quote__amount.is-cost {
  color: var(--ui-warning);
}
</style>
