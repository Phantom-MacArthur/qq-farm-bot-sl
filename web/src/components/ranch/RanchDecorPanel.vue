<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed } from 'vue'
import BookOverview from '@/components/illustrated/BookOverview.vue'
import BookTile from '@/components/illustrated/BookTile.vue'
import { formatDuration, useRanchActions, useRanchClock, useRanchLoader } from '@/components/ranch/ranch-shared'
import RanchGate from '@/components/ranch/RanchGate.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import { useRanchStore } from '@/stores/ranch'

const { state, loading } = storeToRefs(useRanchStore())
const { refresh } = useRanchLoader('decor')
const { disabled, request } = useRanchActions()
const { remainingSeconds } = useRanchClock()

const decor = computed<any>(() => state.value?.decor || null)
const placed = computed<any[]>(() => decor.value?.placed || [])
const available = computed<any[]>(() => decor.value?.available || [])
const full = computed(() => !!decor.value && decor.value.placedCount >= decor.value.limit)

function nextDropText(entry: any) {
  if (!entry?.nextDropAtMs)
    return ''
  const seconds = remainingSeconds(entry.nextDropAtMs)
  return seconds > 0 ? `${formatDuration(seconds)}后掉落` : '即将掉落'
}

function formatPercent(value: number) {
  const percent = Number(value) || 0
  return percent > 0 ? `+${percent}%` : '0%'
}

function buffTitle(buff: any) {
  if (buff.basePercent > 0 || buff.extraPercent > 0)
    return `${buff.desc} · 基础 ${formatPercent(buff.basePercent)} / 额外 ${formatPercent(buff.extraPercent)}`
  return buff.desc
}

function titleOf(entry: any) {
  return `${entry.colorName} · ${entry.tierName} ${entry.score}`
}

function place(entry: any) {
  if (!entry?.uid || full.value)
    return
  void request('placeDecor', { uid: entry.uid })
}

function claimGift(entry: any) {
  if (!entry?.slot || Number(entry.pendingGifts) <= 0)
    return
  void request('claimDecorReward', { slot: entry.slot })
}

function recall(entry: any) {
  if (!entry?.slot)
    return
  void request('recallDecor', { slot: entry.slot })
}
</script>

<template>
  <section class="page-card-surface panel-scroll-layout margin-shell" aria-label="牧场装扮">
    <div class="margin-content">
      <header class="panel-titlebar panel-titlebar--flush decor-toolbar">
        <BookOverview
          embedded
          title="牧场装扮"
          icon="i-carbon-star"
          :badge-value="decor ? `${decor.placedCount}/${decor.limit}` : '—'"
          badge-label="装扮位"
          :caption="decor && full ? '装扮位已满' : undefined"
        >
          <template #actions>
            <RefreshButton title="刷新牧场装扮" :loading="loading" @click="refresh" />
          </template>
          <template v-if="decor?.buffs?.length">
            <span class="book-chip-label">光环加成</span>
            <span v-for="buff in decor.buffs" :key="buff.colorId" class="book-chip" :title="buffTitle(buff)">
              {{ buff.buffName }} {{ formatPercent(buff.percent) }}
            </span>
          </template>
        </BookOverview>
      </header>

      <div class="decor-body panel-scroll-body">
        <RanchGate @retry="refresh">
          <EmptyState
            v-if="!decor && !loading"
            bare
            title="暂无装扮信息"
            description="请在牧场中解锁闪耀动物并刷新装扮"
            icon="i-carbon-star"
          />
          <template v-else-if="decor">
            <section class="decor-section" aria-labelledby="decor-placed">
              <h3 id="decor-placed">当前装扮</h3>
              <div v-if="placed.length" class="decor-grid">
                <BookTile
                  v-for="entry in placed"
                  :key="entry.slot"
                  :name="entry.name"
                  :image="entry.image"
                  fit-visible-pixels
                  class="decor-tile"
                >
                  <template #extra>
                    <div class="decor-meta">{{ titleOf(entry) }}</div>
                    <div v-if="entry.pendingGifts > 0 || entry.nextDropAtMs > 0" class="decor-meta">
                      <template v-if="entry.pendingGifts > 0">闪耀礼包 ×{{ entry.pendingGifts }} 待领取</template>
                      <template v-else>{{ nextDropText(entry) }}</template>
                    </div>
                    <div class="decor-actions">
                      <BaseButton v-if="entry.pendingGifts > 0" variant="primary" :disabled="disabled" @click="claimGift(entry)">
                        领取礼包
                      </BaseButton>
                      <BaseButton variant="secondary" :disabled="disabled" @click="recall(entry)">
                        收回
                      </BaseButton>
                    </div>
                  </template>
                </BookTile>
              </div>
              <EmptyState v-else bare title="还没有放置闪耀动物" icon="i-carbon-star" />
            </section>

            <section class="decor-section" aria-labelledby="decor-available">
              <h3 id="decor-available">可放置闪耀动物 <small>{{ available.length }} 只</small></h3>
              <div v-if="available.length" class="decor-grid">
                <BookTile
                  v-for="entry in available"
                  :key="entry.uid"
                  :name="entry.name"
                  :image="entry.image"
                  fit-visible-pixels
                  class="decor-tile"
                >
                  <template #extra>
                    <div class="decor-meta">{{ titleOf(entry) }}</div>
                    <div class="decor-actions">
                      <BaseButton :variant="full ? 'secondary' : 'primary'" :disabled="disabled || full" @click="place(entry)">
                        {{ full ? '放置已满' : '放置' }}
                      </BaseButton>
                    </div>
                  </template>
                </BookTile>
              </div>
              <EmptyState
                v-else
                bare
                title="没有可放置的闪耀动物"
                description="培育闪耀幼崽，放养成熟收获后即可获得闪耀成体"
                icon="i-carbon-chemistry"
              />
            </section>
          </template>
        </RanchGate>
      </div>
    </div>
  </section>
</template>

<style scoped>
.decor-toolbar {
  display: block;
  padding: 12px 0 6px;
}

.decor-toolbar :deep(.book-overview--embedded) {
  row-gap: 6px;
}

.decor-toolbar :deep(.book-overview__extra) {
  padding-block-start: 6px;
}

.decor-body {
  --decor-inline-inset: 12px;
  align-content: start;
  padding: 12px var(--decor-inline-inset);
}

.decor-body,
.decor-section {
  display: grid;
  --decor-gap: 12px;
  gap: var(--decor-gap);
}

.decor-section + .decor-section {
  position: relative;
  padding-block-start: calc(var(--decor-gap) + 1px);
}

.decor-section + .decor-section::before {
  position: absolute;
  inset-inline: calc(-1 * var(--decor-inline-inset));
  inset-block-start: 0;
  block-size: 1px;
  background: var(--ui-border);
  content: '';
}

.decor-body :deep(.empty-state--bare) {
  padding-block: 0;
}

.decor-section h3 {
  color: var(--ui-ink);
  font-size: var(--ui-font-size-small-13);
}

.decor-section h3 small,
.decor-meta {
  color: var(--ui-muted);
  font-size: var(--ui-font-size-small-13);
}

.decor-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 190px), 1fr));
  align-items: start;
  gap: 12px;
}

.decor-tile > :deep(.margin-content) {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px 12px;
}

.decor-tile :deep(.book-tile__well-spacing) {
  place-items: center;
  padding: 0;
}

.decor-tile :deep(.book-tile__well) {
  inline-size: 46px;
  block-size: 46px;
}

.decor-tile :deep(.book-tile__fitted-image) {
  width: 36px;
  height: 36px;
  border: 0;
}

.decor-section :deep(.empty-state__title),
.decor-section :deep(.empty-state__description) {
  font-size: var(--ui-font-size-small-13);
}

.decor-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 12px;
}

.decor-actions > * {
  flex: 1 1 auto;
  font-size: var(--ui-font-size-small-13);
}
</style>
