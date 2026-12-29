<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import ActionConfirmDialog from '@/components/ActionConfirmDialog.vue'
import BookBuffChip from '@/components/illustrated/BookBuffChip.vue'
import BookTile from '@/components/illustrated/BookTile.vue'
import { formatDuration, useRanchActions, useRanchClock, useRanchLoader } from '@/components/ranch/ranch-shared'
import RanchGate from '@/components/ranch/RanchGate.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import PanelStat from '@/components/ui/PanelStat.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import { useRanchStore } from '@/stores/ranch'

import {
  DECOR_AURA_COLORS,
  DECOR_WEIGHT_PRESETS,
  decorEntryLabel,
  formatDecorPct,
  planDecorSwap,
  rankDecorCombos,
} from '@/utils/decor-optimizer'
import { useAccountStore } from '@/stores/account'
import { useToastStore } from '@/stores/toast'

const ranch = useRanchStore()
const { state, loading } = storeToRefs(ranch)
const { currentAccountId } = storeToRefs(useAccountStore())
const toast = useToastStore()
const { refresh } = useRanchLoader('decor')
const { disabled, request } = useRanchActions()
const { remainingSeconds } = useRanchClock()

const decor = computed<any>(() => state.value?.decor || null)
const placed = computed<any[]>(() => decor.value?.placed || [])
const available = computed<any[]>(() => decor.value?.available || [])
const full = computed(() => !!decor.value && decor.value.placedCount >= decor.value.limit)

/* 搭配建议：权重预设 + 只数/数值模式（纯本地估算，不触发放置操作） */
const presetIndex = ref<string | number>(0)
const presetOptions = DECOR_WEIGHT_PRESETS.map((preset, index) => ({ label: preset.name, value: index }))
const recommendationIndex = ref<string | number>(0)
const flatMode = ref(false)
const activeWeights = computed<Record<string, number>>(() => {
  const preset = DECOR_WEIGHT_PRESETS[Number(presetIndex.value)] || DECOR_WEIGHT_PRESETS[0]!
  return preset.weights
})
const pool = computed<any[]>(() => [...placed.value, ...available.value])
const limit = computed(() => Number(decor.value?.limit) || 3)

const ranked = computed(() => rankDecorCombos(pool.value, activeWeights.value, {
  flatMode: flatMode.value,
  limit: limit.value,
  topN: 3,
}))
const recommendationOptions = computed(() => ranked.value.map((row, index) => ({
  label: `${ranked.value.length > 1 ? `#${index + 1} · ` : ''}${row.combo.map(entry => entry.name).join(' · ')}`,
  value: index,
})))
const recommendation = computed(() => ranked.value[Number(recommendationIndex.value)] ?? ranked.value[0])
const selectedRecommendationIndex = computed({
  get: () => ranked.value[Number(recommendationIndex.value)] ? Number(recommendationIndex.value) : 0,
  set: (value: string | number) => { recommendationIndex.value = value },
})

watch([presetIndex, flatMode], () => { recommendationIndex.value = 0 })

function comboPctList(evalRow: any) {
  return DECOR_AURA_COLORS
    .map(color => ({ ...color, pct: evalRow.pct[color.key] || 0, weight: Number(activeWeights.value[color.key]) || 0 }))
    .filter(item => item.pct > 0.005 || item.weight > 0)
}

/* 推荐方案一键替换：先收回多余、再放置缺额，串行报价执行，失败即中断刷新 */
const applying = ref(false)
const swapTarget = ref<any>(null)
const swapPlan = computed(() => swapTarget.value ? planDecorSwap(placed.value, swapTarget.value.combo) : null)

function applyCombo(row: any) {
  if (disabled.value || applying.value)
    return
  const plan = planDecorSwap(placed.value, row.combo)
  if (plan.unchanged) {
    toast.info('当前装扮已是该组合')
    return
  }
  swapTarget.value = row
}

function cancelSwap() {
  if (!applying.value)
    swapTarget.value = null
}

async function confirmSwap() {
  const target = swapTarget.value
  if (!target || applying.value)
    return
  const accountId = String(currentAccountId.value || '')
  if (!accountId)
    return
  const plan = planDecorSwap(placed.value, target.combo)
  applying.value = true
  try {
    for (const entry of plan.recalls) {
      const quote = await ranch.quote(accountId, 'recallDecor', { slot: entry.slot })
      if (!quote)
        throw new Error('收回报价读取失败，请刷新核对')
      const ok = await ranch.execute(accountId, 'recallDecor', { slot: entry.slot }, quote.expected, { quiet: true, requireConfirmed: true })
      if (!ok)
        throw new Error(`收回 ${entry.name} 未生效`)
    }
    for (const entry of plan.places) {
      const quote = await ranch.quote(accountId, 'placeDecor', { uid: entry.uid })
      if (!quote)
        throw new Error('放置报价读取失败，请刷新核对')
      const ok = await ranch.execute(accountId, 'placeDecor', { uid: entry.uid }, quote.expected, { quiet: true, requireConfirmed: true })
      if (!ok)
        throw new Error(`放置 ${entry.name} 未生效`)
    }
    await ranch.reload(accountId)
    toast.success('已按推荐组合替换装扮')
    swapTarget.value = null
  }
  catch (error: any) {
    toast.error(error?.message || '替换中断，请刷新核对装扮')
    swapTarget.value = null
    await ranch.reload(accountId)
  }
  finally {
    applying.value = false
  }
}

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
        <div class="decor-toolbar__row">
          <PanelStat v-if="decor" label="已放置" :value="decor.placedCount" :total="decor.limit" />
          <RefreshButton title="刷新牧场装扮" :loading="loading" :disabled="disabled" @click="refresh" />
        </div>
        <div v-if="decor?.buffs?.length" class="decor-toolbar__auras">
          <BookBuffChip v-for="buff in decor.buffs" :key="buff.colorId" :title="buffTitle(buff)">
            {{ buff.buffName.replace(/加成$/, '') }} {{ formatPercent(buff.percent) }}
          </BookBuffChip>
        </div>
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
            <section v-if="pool.length" class="decor-optimizer" aria-labelledby="decor-recommendations">
              <h3 id="decor-recommendations" class="decor-optimizer__heading">搭配建议</h3>

              <div class="decor-optimizer__tools">
                <BaseSelect
                  v-model="presetIndex"
                  class="decor-optimizer__preference"
                  :options="presetOptions"
                  aria-label="搭配偏好"
                  size="small"
                  :consistent-menu-width="false"
                  :menu-props="{ class: 'ranch-decor-select-menu' }"
                  fit-width
                />
                <BaseSelect
                  v-if="recommendationOptions.length > 1"
                  v-model="selectedRecommendationIndex"
                  class="decor-optimizer__recommendation"
                  :options="recommendationOptions"
                  aria-label="推荐组合"
                  size="small"
                  :consistent-menu-width="false"
                  :menu-props="{ class: 'ranch-decor-select-menu' }"
                  fit-width
                />
                <label class="decor-optimizer__flat">
                  <input v-model="flatMode" type="checkbox">
                  只数模式（每只同色动物贡献相同，不按数值加权）
                </label>
              </div>

              <div v-if="recommendation" class="opt-row">
                <div class="opt-row__pct">
                  <span v-for="item in comboPctList(recommendation)" :key="item.key" class="decor-aura">
                    <b class="shine-tag" :class="`shine-tag--${item.key}`">{{ item.name }}</b>
                    <span>{{ item.attr }} {{ formatDecorPct(item.pct) }}</span>
                  </span>
                </div>
                <BaseButton
                  class="opt-row__action"
                  size="sm"
                  variant="primary"
                  :disabled="disabled || applying"
                  @click="applyCombo(recommendation)"
                >
                  采用
                </BaseButton>
              </div>
            </section>

            <ActionConfirmDialog
              :show="!!swapTarget"
              title="替换为该组合"
              message=""
              :loading="applying"
              confirm-text="采用该组合"
              @cancel="cancelSwap"
              @confirm="confirmSwap"
            >
              <div v-if="swapPlan" class="swap-confirm">
                <div v-if="swapPlan.recalls.length" class="swap-confirm__group">
                  <h4>
                    <PanelStat label="收回" :value="swapPlan.recalls.length" />
                  </h4>
                  <p v-for="entry in swapPlan.recalls" :key="`r-${entry.slot}`" class="swap-confirm__line">
                    {{ decorEntryLabel(entry) }}
                  </p>
                </div>
                <div v-if="swapPlan.places.length" class="swap-confirm__group">
                  <h4>
                    <PanelStat label="放置" :value="swapPlan.places.length" />
                  </h4>
                  <p v-for="entry in swapPlan.places" :key="`p-${entry.uid}`" class="swap-confirm__line">
                    {{ decorEntryLabel(entry) }}
                  </p>
                </div>
                <p class="swap-confirm__hint">
                  先收回腾出装扮位，再放入新组合；对应色系光环档位按服务端重新结算。
                </p>
              </div>
            </ActionConfirmDialog>

            <section class="decor-section" :class="{ 'decor-section--divided': pool.length }" aria-labelledby="decor-placed">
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
              <h3 id="decor-available">
                <PanelStat label="可放置闪耀动物" :value="available.length" />
              </h3>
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
  display: grid;
  gap: 12px;
  padding: 12px 0;
  font-size: 13px;
}

.decor-toolbar__row,
.decor-toolbar__auras {
  display: flex;
  align-items: center;
  gap: 12px;
  padding-inline: var(--ui-main-card-inset);
}

.decor-toolbar__row {
  display: grid;
  grid-template-columns: 1fr auto;
}

.decor-toolbar__row > :last-child {
  grid-column: 2;
}

.decor-toolbar__auras {
  flex-wrap: wrap;
  padding-block-start: 12px;
  border-top: 1px solid var(--ui-border);
}

.decor-aura {
  display: inline-flex;
  align-items: center;
  gap: 12px;
  color: var(--ui-ink);
  font-size: var(--ui-font-size-tiny-12);
  font-variant-numeric: tabular-nums;
}

.decor-aura .shine-tag {
  padding: 0 4px;
  line-height: 1.3;
}

.decor-body {
  --decor-inline-inset: 12px;
  --decor-gap: 12px;
  align-content: start;
  padding-inline: var(--decor-inline-inset);
}

.decor-body:has(> .decor-section) {
  padding-block: 12px;
}

.decor-body,
.decor-section {
  display: grid;
  gap: 12px;
}

.decor-section--divided,
.decor-section + .decor-section {
  position: relative;
  padding-block-start: calc(var(--decor-gap) + 1px);
}

.decor-section--divided::before,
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
  gap: 12px;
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
  gap: 12px;
}

.decor-actions > * {
  flex: 1 1 auto;
  font-size: var(--ui-font-size-small-13);
}

.shine-tag {
  display: inline-flex;
  align-items: center;
  flex: none;
  padding: 1px 8px;
  border-radius: 999px;
  color: #fff;
  font-size: 11px;
  font-weight: var(--fw-600);
  line-height: 1.6;
}

.shine-tag--gold {
  background: #c58b32;
}

.shine-tag--purple {
  background: #8a68b5;
}

.shine-tag--blue {
  background: #4b83c4;
}

.shine-tag--white {
  background: #a8a196;
}

.shine-tag--black {
  background: #4b4640;
}

.decor-optimizer {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.decor-optimizer__heading {
  display: block;
  color: var(--ui-ink);
  font-size: 13px;
}

.decor-optimizer__tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.decor-optimizer__preference :deep(.toolbar-fit--select) {
  min-inline-size: 112px;
}

.decor-optimizer__recommendation :deep(.toolbar-fit--select) {
  min-inline-size: 240px;
}

:global(.ranch-decor-select-menu) {
  max-inline-size: calc(100vw - 24px);
}

:global(.ranch-decor-select-menu.n-base-select-menu .n-base-select-option .n-base-select-option__content) {
  white-space: normal;
  overflow-wrap: anywhere;
  text-overflow: clip;
}

.decor-optimizer__flat {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  color: var(--ui-subtle);
  font-size: 12px;
  line-height: 1.5;
}

.decor-optimizer__flat input {
  flex: none;
}

.opt-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
}

.opt-row__pct {
  display: flex;
  flex: 1;
  min-inline-size: 0;
  flex-wrap: wrap;
  gap: 12px;
}

.opt-row__action {
  flex: none;
}

.swap-confirm,
.swap-confirm__group {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.swap-confirm__group h4 {
  font-size: 13px;
  font-weight: var(--fw-600);
  color: var(--ui-ink);
}

.swap-confirm__line {
  color: var(--ui-subtle);
  font-size: 12.5px;
}

.swap-confirm__hint {
  color: var(--ui-subtle);
  font-size: 11.5px;
  line-height: 1.5;
}
</style>
