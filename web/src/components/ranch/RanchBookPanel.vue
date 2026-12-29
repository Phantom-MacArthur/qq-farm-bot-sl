<script setup lang="ts">
import { NButton } from 'naive-ui/es/button'
import { storeToRefs } from 'pinia'
import { computed, nextTick, ref, watch } from 'vue'
import ActionConfirmDialog from '@/components/ActionConfirmDialog.vue'
import CommerceItemImage from '@/components/commerce/CommerceItemImage.vue'
import BookOverview from '@/components/illustrated/BookOverview.vue'
import BookTile from '@/components/illustrated/BookTile.vue'
import BookToolbar from '@/components/illustrated/BookToolbar.vue'
import { formatCount, useRanchActions, useRanchLoader } from '@/components/ranch/ranch-shared'
import RanchGate from '@/components/ranch/RanchGate.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import OfflineState from '@/components/ui/OfflineState.vue'
import PanelStat from '@/components/ui/PanelStat.vue'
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
  detailsOpen.value = false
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
const levels = computed<any[]>(() => book.value?.[props.kind]?.levels || [])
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
      hint: claimable.value ? '有可领取的图鉴奖励' : next > score ? `距下一档还差 ${next - score} 评分` : '已达到最高等级',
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
      hint: claimable.value ? '有可领取的体重奖励' : target ? `距下一档还差 ${formatCount(target - score)} 评分` : '已达成全部体重奖励',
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
    hint: normal.canClaim ? '有可领取的收集奖励' : next > progress ? `距下一级还差 ${formatCount(next - progress)} 评分` : '已达到最高等级',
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
  const list = rewardList.value
  const target = list?.querySelector<HTMLElement>('[data-next="true"]')
  if (target && list)
    list.scrollTop += target.getBoundingClientRect().top - list.getBoundingClientRect().top
}
</script>

<template>
  <div class="book-page panel-fill">
    <RanchGate :force-offline="isOffline" @retry="refresh">
      <template #offline="{ retry }">
        <BookToolbar v-model:filter="filter" v-model:query="query" :filters="filters" :label="`${bookTitle}筛选`" placeholder="关键词" disabled>
          <template #overview>
            <BookOverview
              embedded
              hide-title
              :title="bookTitle"
              :icon="bookIcon"
              :badge-value="0"
              badge-label="等级"
              progress-text="经验 0"
              :percent="0"
            >
              <template #heading>
                <PanelStat label="已收集" :value="0" />
              </template>
              <template #actions>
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
        <BookToolbar v-model:filter="filter" v-model:query="query" :filters="filters" :label="`${bookTitle}筛选`" placeholder="关键词">
          <template #overview>
            <BookOverview
              embedded
              hide-title
              :title="bookTitle"
              :icon="bookIcon"
              :badge-value="overview.badge"
              :badge-label="overview.badgeLabel"
              :progress-text="overview.progressText"
              :percent="overview.percent"
              :hint="overview.hint"
            >
              <template #heading>
                <PanelStat label="已收集" :value="ownedCount" :total="animals.length" />
              </template>
              <template #actions>
                <NButton secondary @click="detailsOpen = true">奖励详情</NButton>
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

        <ActionConfirmDialog
          :show="!!selectedShiny"
          :title="selectedShiny?.name || '闪耀动物详情'"
          :width="320"
          hide-confirm
          @cancel="selectedShiny = null"
        >
          <template v-if="selectedShiny">
            <div class="shiny-detail__head">
              <CommerceItemImage :src="selectedShiny.image" :alt="selectedShiny.name" size="sm" />
              <span>已点亮 {{ selectedShiny.collectedColors }}/5 色</span>
            </div>
            <div class="shiny-colors">
              <div v-for="color in selectedShiny.colors" :key="color.colorId" class="shiny-color" :class="{ 'is-collected': color.collected }">
                <span class="shiny-color__dot" :class="`is-color-${color.colorId}`" aria-hidden="true" />
                <b>{{ color.colorName }}</b>
                <span v-if="color.collected" class="shiny-color__status">
                  {{ [color.tierName, `成色值 ${formatCount(color.score)}`, `${formatCount(color.count)} 只`].filter(Boolean).join(' · ') }}
                </span>
                <span v-else class="shiny-color__status">未收集</span>
              </div>
            </div>
          </template>
        </ActionConfirmDialog>

        <ActionConfirmDialog
          :show="detailsOpen"
          :title="`${bookTitle}奖励`"
          :width="360"
          flush-body
          @after-enter="scrollToNext"
          @confirm="detailsOpen = false"
          @cancel="detailsOpen = false"
        >
          <div v-if="levels.length" ref="rewardList" class="reward-list" role="region" aria-label="图鉴奖励" tabindex="0">
            <div
              v-for="level in levels"
              :key="level.id"
              :data-next="level.id === nextLevel?.id"
              class="reward-row"
              :class="{ 'is-claimed': level.claimed, 'is-claimable': level.canClaim }"
            >
              <b class="reward-row__level">{{ isGiant ? `第 ${level.id} 档` : `${level.id} 级` }}</b>
              <small class="reward-row__progress">{{ formatCount(level.score) }} 评分</small>
              <div class="reward-row__items">
                <span v-for="reward in level.rewards" :key="reward.id" :title="reward.name">
                  <img :src="reward.image" :alt="reward.name" loading="lazy">{{ formatCount(reward.count) }}
                </span>
              </div>
              <span class="reward-row__state">
                <span v-if="level.claimed" class="i-carbon-checkmark" aria-hidden="true" />{{ level.claimed ? '已领取' : level.canClaim ? '可领取' : '未达成' }}
              </span>
            </div>
          </div>
          <p v-else class="book-rewards-footer ui-text-small-13">暂未读取到奖励详情</p>
          <div v-if="claimable" class="book-rewards-footer">
            <NButton block type="primary" :disabled="disabled" @click="detailsOpen = false; request('claimIllustrated', { kind })">
              领取奖励
            </NButton>
          </div>
        </ActionConfirmDialog>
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

.reward-list {
  display: flex;
  max-height: 60vh;
  min-height: 0;
  flex-direction: column;
  gap: 12px;
  padding-inline: 12px;
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--ui-muted) transparent;
}

.book-rewards-footer {
  padding-inline: 12px;
}

.reward-row {
  display: grid;
  grid-template-columns: auto auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
}

.reward-row.is-claimable,
.reward-row.is-claimed {
  border-color: color-mix(in srgb, var(--ui-primary) 45%, var(--ui-border));
  background: var(--ui-primary-soft);
}

.reward-row__level {
  font-size: var(--ui-font-size-small-13);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.reward-row__progress {
  color: var(--ui-subtle);
  font-size: var(--ui-font-size-tiny-12);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.reward-row__items {
  display: flex;
  min-width: 0;
  flex-wrap: wrap;
  gap: 6px 12px;
}

.reward-row__items > span {
  display: inline-flex;
  white-space: nowrap;
  align-items: center;
  gap: 3px;
  color: var(--ui-muted);
  font-size: var(--ui-font-size-tiny-12);
  font-weight: var(--fw-600);
  font-variant-numeric: tabular-nums;
}

.reward-row__items img {
  width: 25px;
  height: 25px;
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


.shiny-detail__head {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
  color: var(--ui-muted);
  font-size: var(--ui-font-size-small-13);
}

.shiny-detail__head :deep(.item-image) {
  width: 42px;
  height: 42px;
  border: 0;
}

.shiny-colors {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.shiny-color {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px;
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
  flex: none;
  font-weight: var(--fw-600);
}

.shiny-color__status {
  flex: 1;
  text-align: end;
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

@media (max-width: 360px) {
  .reward-row {
    grid-template-columns: auto auto minmax(0, 1fr);
  }

  .reward-row__state {
    grid-column: 1 / -1;
    text-align: left;
  }
}
</style>
