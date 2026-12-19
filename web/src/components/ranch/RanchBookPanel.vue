<script setup lang="ts">
import { NButton } from 'naive-ui/es/button'
import { NModal } from 'naive-ui/es/modal'
import { storeToRefs } from 'pinia'
import { computed, nextTick, ref, watch } from 'vue'
import BookOverview from '@/components/illustrated/BookOverview.vue'
import BookTile from '@/components/illustrated/BookTile.vue'
import BookToolbar from '@/components/illustrated/BookToolbar.vue'
import { formatCount, useRanchActions, useRanchLoader } from '@/components/ranch/ranch-shared'
import RanchGate from '@/components/ranch/RanchGate.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import OfflineState from '@/components/ui/OfflineState.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import { useAccountPanelPresence } from '@/composables/useReconnectRefresh'
import { useRanchStore } from '@/stores/ranch'

const props = defineProps<{ kind: 'normal' | 'giant' | 'shiny' }>()
const { state, loading } = storeToRefs(useRanchStore())
const presence = useAccountPanelPresence()
const isOffline = computed(() => presence.value === 'offline' || presence.value === 'none')
const { refresh } = useRanchLoader('illustrated')
const { disabled, request } = useRanchActions()

const isGiant = computed(() => props.kind === 'giant')
const isShiny = computed(() => props.kind === 'shiny')
const bookTitle = computed(() => isShiny.value ? '闪耀图鉴' : isGiant.value ? '巨大图鉴' : '动物图鉴')
const bookIcon = computed(() => isShiny.value ? 'i-carbon-star' : isGiant.value ? 'i-carbon-gem' : 'i-carbon-pet-image-o')
const book = computed(() => state.value?.book || null)
const shinyBook = computed(() => book.value?.shiny)
const selectedShiny = ref<any>(null)
const animals = computed<any[]>(() => {
  if (isShiny.value)
    return shinyBook.value?.animals || []
  const entries = book.value?.animals || []
  return isGiant.value ? entries.flatMap((entry: any) => entry.giantItem ? [{ ...entry, ...entry.giantItem }] : []) : entries
})
const owned = (entry: any) => isShiny.value ? !!entry.hasShine : isGiant.value ? !!entry.giant?.unlocked : !!entry.unlocked
const ownedCount = computed(() => animals.value.filter(owned).length)

const filter = ref('all')
const query = ref('')
const detailsOpen = ref(false)
const rewardList = ref<HTMLElement | null>(null)
watch(() => props.kind, () => {
  filter.value = 'all'
  query.value = ''
  selectedShiny.value = null
})
watch(isOffline, (offline) => {
  if (offline)
    detailsOpen.value = false
})

const filters = computed(() => [
  { value: 'all', label: '全部', count: animals.value.length },
  { value: 'owned', label: '已收集', count: ownedCount.value },
  { value: 'missing', label: '未收集', count: animals.value.length - ownedCount.value },
])
const visible = computed(() => animals.value.filter((entry) => {
  const keyword = query.value.trim()
  if (keyword && !String(entry.name || '').includes(keyword))
    return false
  if (filter.value === 'owned')
    return owned(entry)
  if (filter.value === 'missing')
    return !owned(entry)
  return true
}))

/** 普通图鉴：按收集进度升级；巨大图鉴：按体重总分逐档领奖。 */
const levels = computed<any[]>(() => book.value?.giant?.levels || [])
const nextLevel = computed(() => levels.value.find(level => !level.claimed && !level.canClaim) || null)
const claimable = computed(() => isShiny.value ? !!shinyBook.value?.canClaim : isGiant.value ? levels.value.some(level => level.canClaim) : !!book.value?.normal?.canClaim)
const overview = computed(() => {
  if (!book.value)
    return null
  if (isShiny.value) {
    const shiny = shinyBook.value
    if (!shiny)
      return null
    const score = Number(shiny.totalProgress) || 0
    const next = Number(shiny.nextProgress) || 0
    return {
      badge: formatCount(score),
      badgeLabel: '总分',
      progressText: next ? `${formatCount(score)} / ${formatCount(next)}` : formatCount(score),
      percent: next ? Math.min(100, score / next * 100) : 100,
      hint: claimable.value ? '有可领取的图鉴奖励' : next > score ? `距下一档还差 ${next - score} 分` : '已达到最高等级',
    }
  }
  if (isGiant.value) {
    const score = Number(book.value.giant.score) || 0
    const target = Number(nextLevel.value?.score) || 0
    return {
      badge: formatCount(score),
      badgeLabel: '总分',
      progressText: target ? `${formatCount(score)} / ${formatCount(target)}` : formatCount(score),
      percent: target ? Math.min(100, score / target * 100) : 100,
      hint: claimable.value ? '有可领取的体重奖励' : target ? `距下一档还差 ${formatCount(target - score)} 分` : '已达成全部体重奖励',
    }
  }
  const normal = book.value.normal
  const progress = Number(normal.progress) || 0
  const next = Number(normal.nextProgress) || 0
  return {
    badge: normal.level,
    badgeLabel: '等级',
    progressText: `${progress} / ${next || '—'}`,
    percent: next ? Math.min(100, progress / next * 100) : 100,
    hint: normal.canClaim ? '有可领取的收集奖励' : next > progress ? `距下一级还差 ${next - progress} 进度` : '已达到最高等级',
  }
})

function tileMeta(entry: any) {
  if (isShiny.value)
    return entry.hasShine ? `已点亮 ${entry.collectedColors}/5 色` : '未收集'
  if (!isGiant.value)
    return entry.unlocked ? '已收集' : '未收集'
  if (!entry.giant?.unlocked)
    return entry.giant?.harvestCount && entry.giant.harvestCount !== '0' ? `已收获 ${entry.giant.harvestCount} 次` : '未收集'
  return `${entry.giant.tierName ? `${entry.giant.tierName} · ` : ''}${entry.giant.weightKg} kg`
}
async function scrollToNext() {
  await nextTick()
  const target = rewardList.value?.querySelector<HTMLElement>('[data-next="true"]')
  if (target && rewardList.value)
    rewardList.value.scrollTop = target.offsetTop - rewardList.value.offsetTop
}
</script>

<template>
  <div class="book-page panel-fill">
    <RanchGate :force-offline="isOffline" @retry="refresh">
      <template #offline="{ retry }">
        <BookToolbar v-model:filter="filter" v-model:query="query" :filters="filters" :label="`${bookTitle}筛选`" placeholder="搜索动物" disabled>
          <template #overview>
            <BookOverview
              embedded
              :title="bookTitle"
              :icon="bookIcon"
              :badge-value="0"
              badge-label="等级"
              caption="已收集 0 / —"
              progress-text="经验 0"
              :percent="0"
            >
              <template v-if="isGiant" #actions>
                <NButton secondary disabled>奖励详情</NButton>
              </template>
            </BookOverview>
          </template>
          <template #actions>
            <RefreshButton disabled />
          </template>
          <template #body>
            <OfflineState :retry="retry" />
          </template>
        </BookToolbar>
      </template>

      <template v-if="book && overview">
        <BookToolbar v-model:filter="filter" v-model:query="query" :filters="filters" :label="`${bookTitle}筛选`" placeholder="搜索动物">
          <template #overview>
            <BookOverview
              embedded
              :title="bookTitle"
              :icon="bookIcon"
              :badge-value="overview.badge"
              :badge-label="overview.badgeLabel"
              :caption="`已收集 ${ownedCount} / ${animals.length}`"
              :progress-text="overview.progressText"
              :percent="overview.percent"
              :hint="overview.hint"
            >
              <template #actions>
                <NButton v-if="isGiant" secondary @click="detailsOpen = true">奖励详情</NButton>
                <NButton v-if="claimable" type="primary" :disabled="disabled" @click="request('claimIllustrated', { kind })">领取奖励</NButton>
              </template>
              <template v-if="isGiant && book.mutations?.length">
                <span class="book-chip-label">出现规则</span>
                <span v-for="mutation in book.mutations" :key="mutation.type" class="book-chip">{{ mutation.name }} · {{ mutation.description }} · 基础概率 {{ mutation.baseProbabilityPercent }}%</span>
              </template>
              <template v-else-if="isShiny && shinyBook">
                <span v-for="buff in shinyBook.buffs" :key="buff.attrId" class="book-chip">{{ buff.name }} {{ buff.percent }}%</span>
                <span v-if="shinyBook.nextBuff" class="book-chip">下一档 {{ shinyBook.nextBuff.name }} {{ shinyBook.nextBuff.percent }}%</span>
              </template>
              <template v-else-if="!isGiant && book.normal.canClaim && book.normal.rewards?.length">
                <span class="book-chip-label">可领取</span>
                <span v-for="reward in book.normal.rewards" :key="reward.id" class="book-chip">{{ reward.name }} ×{{ formatCount(reward.count) }}</span>
              </template>
            </BookOverview>
          </template>
          <template #actions>
            <RefreshButton :loading="loading" @click="refresh" />
          </template>
          <template #body>
            <div v-if="visible.length" class="book-grid" :style="isGiant ? { '--tile-accent': 'var(--ui-warning)' } : undefined">
              <BookTile
                v-for="entry in visible"
                :key="entry.id"
                :name="entry.name"
                :image="entry.image"
                :state="owned(entry) ? 'owned' : 'missing'"
                :meta="tileMeta(entry)"
                :meta-tone="isGiant && owned(entry) ? 'warning' : 'muted'"
                :fresh="isShiny ? !!entry.isNew : isGiant && !!entry.giant?.isNew"
                :interactive="isShiny"
                @select="selectedShiny = entry"
              />
            </div>
            <EmptyState
              v-else
              bare
              :title="animals.length ? '没有符合条件的动物' : '暂无图鉴记录'"
              :description="animals.length ? '换个筛选或搜索词试试' : '饲养动物后会记录到图鉴'"
              :icon="animals.length ? 'i-carbon-search' : 'i-carbon-book'"
            />
          </template>
        </BookToolbar>

        <NModal :show="!!selectedShiny" @update:show="!$event && (selectedShiny = null)">
          <div v-if="selectedShiny" class="book-rewards-modal" role="dialog" aria-modal="true" :aria-label="selectedShiny.name">
            <div class="shiny-detail">
              <div class="shiny-detail__head">
                <img :src="selectedShiny.image" :alt="selectedShiny.name">
                <strong>{{ selectedShiny.name }}</strong>
              </div>
              <div class="shiny-colors">
                <div v-for="color in selectedShiny.colors" :key="color.colorId" class="shiny-color" :class="{ 'is-collected': color.collected }">
                  <span class="shiny-color__dot" :class="`is-color-${color.colorId}`" />
                  <b>{{ color.colorName }}</b>
                  <span>{{ color.collected ? `${color.tierName} · 成色值 ${formatCount(color.score)}` : '未收集' }}</span>
                </div>
              </div>
              <NButton secondary @click="selectedShiny = null">关闭</NButton>
            </div>
          </div>
        </NModal>

        <NModal v-model:show="detailsOpen" @after-enter="scrollToNext">
          <div
            class="book-rewards-modal max-w-2xl w-[calc(100vw-24px)]"
            role="dialog"
            aria-modal="true"
            aria-label="巨大图鉴体重奖励"
          >
            <div ref="rewardList" class="reward-list dialog-scroll custom-scrollbar" role="region" aria-label="体重奖励" tabindex="0">
              <div
                v-for="level in levels"
                :key="level.id"
                :data-next="level.id === nextLevel?.id"
                class="reward-row"
                :class="{ 'is-claimed': level.claimed, 'is-claimable': level.canClaim }"
              >
                <div class="reward-row__level">
                  <b>{{ formatCount(level.score) }} 分</b><small>第 {{ level.id }} 档</small>
                </div>
                <div class="reward-row__items">
                  <span v-for="reward in level.rewards" :key="reward.id" :title="reward.name">
                    <img :src="reward.image" :alt="reward.name" loading="lazy">×{{ formatCount(reward.count) }}
                  </span>
                </div>
                <span class="reward-row__state">
                  <span v-if="level.claimed" class="i-carbon-checkmark" aria-hidden="true" />{{ level.claimed ? '已领取' : level.canClaim ? '可领取' : '未达成' }}
                </span>
              </div>
            </div>
            <div v-if="claimable" class="book-rewards-footer">
              <NButton block type="primary" :disabled="disabled" @click="detailsOpen = false; request('claimIllustrated', { kind })">
                领取奖励
              </NButton>
            </div>
          </div>
        </NModal>
      </template>
    </RanchGate>
  </div>
</template>

<style scoped>
.book-page {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 12px;
}

.book-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(112px, 1fr));
  gap: 10px;
}

.book-rewards-modal {
  container-type: inline-size;
  display: grid;
  max-height: calc(100dvh - 24px);
  grid-template-columns: 12px minmax(0, 1fr) 12px;
  grid-template-rows: 12px minmax(0, auto) auto 12px;
  overflow: hidden;
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface-solid);
  box-shadow: var(--ui-shadow-sm);
}

.reward-list {
  --ui-dialog-scroll-gap: 0px;
  display: grid;
  max-height: 60vh;
  min-height: 0;
  grid-row: 2;
  grid-column: 1 / -1;
  /* 以弹窗宽度计算条目宽度，滚动条占用右侧留白。 */
  grid-template-columns: 12px minmax(0, calc(100cqw - 24px)) minmax(0, 1fr);
  align-content: start;
  row-gap: 6px;
  overflow-y: auto;
  scrollbar-gutter: auto;
}

.book-rewards-footer {
  display: grid;
  grid-row: 3;
  grid-column: 2;
  grid-template-rows: 12px auto;
}

.book-rewards-footer > * {
  grid-row: 2;
}

.reward-row {
  display: grid;
  grid-column: 2;
  grid-template-columns: 76px minmax(0, 1fr) 64px;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
}

.reward-row.is-claimable {
  border-color: color-mix(in srgb, var(--ui-primary) 45%, var(--ui-border));
  background: var(--ui-primary-soft);
}

.reward-row.is-claimed {
  opacity: 0.55;
}

.reward-row__level {
  display: flex;
  flex-direction: column;
}

.reward-row__level b {
  font-size: var(--ui-font-size-medium-14);
  font-variant-numeric: tabular-nums;
}

.reward-row__level small {
  color: var(--ui-subtle);
  font-size: var(--ui-font-size-tiny-12);
}

.reward-row__items {
  display: flex;
  min-width: 0;
  flex-wrap: wrap;
  gap: 6px 12px;
}

.reward-row__items > span {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  color: var(--ui-muted);
  font-size: var(--ui-font-size-tiny-12);
  font-weight: var(--fw-600);
  font-variant-numeric: tabular-nums;
}

.reward-row__items img {
  width: 28px;
  height: 28px;
  object-fit: contain;
}

.reward-row__state {
  color: var(--ui-subtle);
  font-size: var(--ui-font-size-tiny-12);
  text-align: right;
  white-space: nowrap;
}

.reward-row.is-claimable .reward-row__state {
  color: var(--ui-primary);
  font-weight: var(--fw-600);
}


.shiny-detail {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.shiny-detail__head {
  display: flex;
  align-items: center;
  gap: 12px;
}

.shiny-detail__head img {
  width: 64px;
  height: 64px;
  flex: none;
  object-fit: contain;
}

.shiny-detail__head strong {
  color: var(--ui-ink);
  font-size: var(--ui-font-size-large-15);
}

.shiny-detail__head p {
  margin: 4px 0 0;
  color: var(--ui-muted);
  font-size: var(--ui-font-size-tiny-12);
  line-height: 1.6;
}

.shiny-colors {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.shiny-color {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  color: var(--ui-subtle);
  font-size: var(--ui-font-size-tiny-12);
}

.shiny-color.is-collected {
  color: var(--ui-ink);
  background: var(--ui-surface-soft);
}

.shiny-color b {
  min-width: 36px;
  font-weight: var(--fw-600);
}

.shiny-color__dot {
  width: 10px;
  height: 10px;
  flex: none;
  border-radius: 999px;
  background: var(--ui-subtle);
}

.shiny-color__dot.is-color-1 { background: #e6b422; }
.shiny-color__dot.is-color-2 { background: #9b6ad6; }
.shiny-color__dot.is-color-3 { background: #4d9fe8; }
.shiny-color__dot.is-color-4 { background: #d9dde4; }
.shiny-color__dot.is-color-5 { background: #3a3d45; }

.shiny-detail__tip {
  margin: 0;
  color: var(--ui-muted);
  font-size: var(--ui-font-size-tiny-12);
}

@media (max-width: 520px) {
  .reward-row {
    grid-template-columns: 64px minmax(0, 1fr);
  }

  .reward-row__state {
    grid-column: 2;
    text-align: left;
  }
}
</style>
