<script setup lang="ts">
import type { GameSpace } from '@/components/space-transition'
import type { Account } from '@/stores/account'
import { NDropdown } from 'naive-ui/es/dropdown'
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from 'vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import OfflineState from '@/components/ui/OfflineState.vue'
import PanelStat from '@/components/ui/PanelStat.vue'
import { getPlatformClass } from '@/stores/account'
import { formatCompactAmount, formatNumber } from '@/utils/format-number'

interface CareerItem {
  seedId: number
  name: string
  image?: string
  harvestCount?: number
}

interface CareerProfile {
  name?: string
  avatar?: string
  level?: number
  exp?: number
  gid?: number
  totalHarvestCount?: number
  totalStealCount?: number
  restaurant?: {
    name: string
    level: number
    exp: number
    cuisine: string
    decorLevel: number
    decorScore: number
    totalSold: number
    mainSold: number
    sideSold: number
    moochCount: number
    flowers: number
    items: CareerItem[]
  } | null
  ranch?: { harvest: number, steal: number, level?: number, exp?: number } | null
}

const props = defineProps<{
  show: boolean
  initialSpace: GameSpace
  account?: Account | null
  profile?: CareerProfile | null
  items?: CareerItem[]
  loading?: boolean
  error?: string
  isOffline?: boolean
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'refresh'): void
}>()

const careerLabels = { farm: '农场生涯', ranch: '牧场生涯', restaurant: '餐厅生涯' }
const careerOptions = Object.entries(careerLabels).map(([key, label]) => ({ key, label }))
const career = ref<GameSpace>(props.initialSpace)
const restaurant = computed(() => career.value === 'restaurant')
const isRanchCareer = computed(() => career.value === 'ranch')
const shop = computed(() => restaurant.value ? props.profile?.restaurant : null)
const shopStats = computed(() => [
  { label: '累计售出', value: shop.value?.totalSold ?? 0, icon: '/restaurant-assets/ui/tab-main.png' },
  { label: '累计蹭饭', value: shop.value?.moochCount ?? 0, icon: '/restaurant-assets/ui/icon-eat.png' },
])
function switchCareer(key: string | number) {
  if (key === 'farm' || key === 'ranch' || key === 'restaurant')
    career.value = key
}

const itemLabel = computed(() => restaurant.value ? '销量' : '收获数')
const harvestedItems = computed(() => ((restaurant.value ? shop.value?.items : props.items) || [])
  .filter(item => Number(item.harvestCount) > 0)
  .sort((a, b) => Number(b.harvestCount) - Number(a.harvestCount)))

const totalHarvest = computed(() => isRanchCareer.value
  ? props.profile?.ranch?.harvest ?? null
  : Number(props.profile?.totalHarvestCount ?? harvestedItems.value.reduce((sum, item) => sum + Number(item.harvestCount || 0), 0)))
const topItems = computed(() => harvestedItems.value.slice(0, 3))
const name = computed(() => String(props.profile?.name || props.account?.nick || props.account?.name || '农场主'))
const avatar = computed(() => String(props.profile?.avatar || props.account?.avatar || ''))
const careerProfile = computed(() => {
  if (restaurant.value)
    return shop.value
  return isRanchCareer.value && props.profile?.ranch?.level ? props.profile.ranch : props.profile
})
const level = computed(() => Number(careerProfile.value?.level || 0))
const exp = computed(() => Number(careerProfile.value?.exp || 0))
const gid = computed(() => String(props.profile?.gid || ''))
const totalStealCount = computed(() => isRanchCareer.value
  ? props.profile?.ranch?.steal ?? null
  : Number(props.profile?.totalStealCount || 0))

// 轻量焦点管理：打开时聚焦面板，ESC 关闭（替代 origin 的 useModalFocus）
const modalSurface = ref<HTMLElement | null>(null)
const modalId = useId()

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape')
    emit('close')
}

watch(() => props.show, (show) => {
  if (show) {
    career.value = props.initialSpace
    window.addEventListener('keydown', onKeydown)
    nextTick(() => modalSurface.value?.focus())
  }
  else {
    window.removeEventListener('keydown', onKeydown)
  }
})
watch(() => props.account?.id, () => {
  career.value = props.initialSpace
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <Transition name="career-fade">
    <div v-if="show" class="fixed inset-0 z-[10020] flex items-center justify-center bg-black/45 p-3 backdrop-blur-sm" @click.self="emit('close')">
      <section ref="modalSurface" :class="{ 'career-panel--restaurant': restaurant }" role="dialog" aria-modal="true" :aria-labelledby="`${modalId}-title`" tabindex="-1" class="career-panel max-h-[min(76vh,680px)] max-w-md w-full flex flex-col gap-3 overflow-hidden rounded-3xl bg-[var(--ui-surface-strong)] p-3 shadow-2xl">
        <header class="relative flex shrink-0 items-start gap-3">
          <div class="h-16 w-16 flex shrink-0 items-center justify-center overflow-hidden rounded-xl bg-[var(--ui-surface-soft)] ring-2 ring-[var(--ui-border)]">
            <img v-if="avatar" :src="avatar" :alt="name" class="h-full w-full object-cover">
            <span v-else class="ui-text-large-20 text-amber-700 font-bold dark:text-amber-300">{{ name.slice(0, 1) }}</span>
          </div>
          <div class="min-w-0 flex flex-1 flex-col gap-1.5">
            <h2 :id="`${modalId}-title`" class="ui-text-large-15 truncate text-[var(--ui-ink)] leading-5 font-normal">
              {{ name }}
            </h2>
            <div v-if="!restaurant || shop" class="ui-text-tiny-12 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 font-normal">
              <span class="text-[var(--ui-primary)] font-bold">Lv.{{ level }}</span>
              <span class="text-blue-400 font-bold" :title="`经验: ${formatNumber(exp)}`">经验 {{ formatCompactAmount(exp) }}</span>
            </div>
            <p v-if="shop" class="ui-text-tiny-12 flex items-center gap-1.5 text-[var(--ui-muted)]">
              <span class="truncate" :title="shop.name">{{ shop.name }}</span>
              <span class="shrink-0 rounded px-1 leading-tight font-medium" :class="getPlatformClass('wx')">{{ shop.cuisine }}</span>
            </p>
            <p v-else-if="gid && !restaurant" class="ui-text-tiny-12 truncate text-[var(--ui-muted)] font-bold">
              ID {{ gid }}
            </p>
          </div>
          <NDropdown trigger="click" placement="bottom-end" :to="false" :options="careerOptions" :value="career" @select="switchCareer">
            <BaseButton class="shrink-0" size="sm" variant="secondary" :aria-label="`切换生涯，当前${careerLabels[career]}`">
              <template #icon>
                <span class="i-carbon-arrows-horizontal" aria-hidden="true" />
              </template>
              {{ careerLabels[career] }}
            </BaseButton>
          </NDropdown>
        </header>

        <div :key="career" class="career-body min-h-0 flex flex-col gap-3">
          <OfflineState v-if="isOffline" />
          <div v-else-if="loading" class="h-56 flex flex-col items-center justify-center gap-3 text-[var(--ui-muted)]">
            <div class="ui-loading-ring" />
            <span>正在读取角色生涯...</span>
          </div>

          <div v-else-if="error" class="h-48 flex flex-col items-center justify-center gap-3 text-center">
            <div class="ui-text-large-30 i-carbon-warning-alt text-amber-500" />
            <p class="ui-text-medium-14 text-[var(--ui-muted)]">
              {{ error }}
            </p>
            <button class="ui-text-medium-14 rounded-lg bg-amber-500 px-3 py-2 text-white hover:bg-amber-600" @click="emit('refresh')">
              重新加载
            </button>
          </div>

          <div v-else-if="restaurant && !shop" class="ui-text-small-13 py-8 text-center text-[var(--ui-muted)]">
            暂无餐厅生涯记录
          </div>
          <template v-else>
            <div v-if="shop" class="grid grid-cols-2 gap-3" role="group" aria-label="餐厅生涯">
              <div v-for="stat in shopStats" :key="stat.label" class="ui-text-small-13 flex items-center justify-between gap-2 rounded-xl bg-[var(--ui-surface-soft)] px-3 py-2">
                <img :src="stat.icon" :alt="stat.label" :title="stat.label" class="h-6 w-6 object-contain">
                <span class="text-[var(--ui-primary)]" :title="`${stat.label} ${formatNumber(stat.value)}`">{{ formatCompactAmount(stat.value) }}</span>
              </div>
            </div>
            <div v-else class="flex gap-2.5" role="group" :aria-label="isRanchCareer ? '牧场生涯' : '农场生涯'">
              <div class="flex flex-1 items-center justify-between gap-2.5 rounded-2xl bg-[var(--ui-surface-soft)] px-3 py-2 shadow-sm">
                <div class="ui-text-medium-14 flex items-center gap-2.5 text-orange-600 dark:text-orange-300">
                  <img src="/game-config/module_icons/planting.png" alt="" class="h-5 w-5 object-contain">
                  <span>历史累计收获</span>
                </div>
                <div class="ui-text-medium-14 text-orange-600 font-bold dark:text-orange-300" :title="totalHarvest === null ? '暂无牧场生涯记录' : `收获数: ${formatNumber(totalHarvest)}`">
                  {{ totalHarvest === null ? '—' : formatCompactAmount(totalHarvest) }}
                </div>
              </div>
              <div class="flex flex-1 items-center justify-between gap-2.5 rounded-2xl bg-[var(--ui-surface-soft)] px-3 py-2 shadow-sm">
                <div class="ui-text-medium-14 flex items-center gap-2.5 text-rose-600">
                  <img src="/game-config/module_icons/steal.png" alt="" class="h-5 w-5 object-contain">
                  <span>{{ isRanchCareer ? '摘取好友产物' : '摘取好友作物' }}</span>
                </div>
                <div class="ui-text-medium-14 text-rose-600 font-bold" :title="totalStealCount === null ? '暂无牧场生涯记录' : `收获数: ${formatNumber(totalStealCount)}`">
                  {{ totalStealCount === null ? '—' : formatCompactAmount(totalStealCount) }}
                </div>
              </div>
            </div>

            <div v-if="!isRanchCareer && topItems.length" class="career-ranking grid grid-cols-3 gap-3">
              <div v-for="(item, index) in topItems" :key="item.seedId" class="relative grid rounded-xl bg-[var(--ui-surface-soft)] p-2 text-center shadow-sm" :title="`${itemLabel} ${formatNumber(Number(item.harvestCount))}`">
                <span class="ui-text-tiny-12 absolute left-1.5 top-2 h-5 w-5 flex items-center justify-center rounded-full text-white font-bold" :class="index === 0 ? 'bg-amber-400' : index === 1 ? 'bg-slate-400' : 'bg-orange-400'">
                  {{ index + 1 }}
                </span>
                <div class="h-12 w-12 flex items-center justify-center justify-self-center">
                  <img v-if="item.image" :src="item.image" :alt="item.name" class="max-h-full max-w-full object-contain">
                  <div v-else class="h-full w-full text-green-400" :class="restaurant ? 'i-carbon-restaurant' : 'i-carbon-sprout'" />
                </div>
                <div class="ui-text-medium-14 whitespace-nowrap pt-1 text-amber-800 font-bold" :title="`${itemLabel} ${formatNumber(Number(item.harvestCount))}`">
                  {{ formatCompactAmount(Number(item.harvestCount)) }}
                </div>
                <div class="ui-text-tiny-11 truncate text-[var(--ui-muted)]">
                  {{ item.name }}
                </div>
              </div>
            </div>

            <template v-if="!isRanchCareer">
              <div class="flex shrink-0 items-baseline gap-3">
                <h3 :id="`${modalId}-harvest`">
                  <PanelStat :label="restaurant ? '销量明细' : '收获明细'" :value="harvestedItems.length" />
                </h3>
              </div>
              <div v-if="harvestedItems.length" class="career-harvest-scroll min-h-0 overflow-y-auto" role="region" :aria-labelledby="`${modalId}-harvest`" tabindex="0">
                <div class="grid grid-cols-5 gap-2.5">
                  <div v-for="item in harvestedItems" :key="item.seedId" class="grid overflow-hidden rounded-xl bg-[var(--ui-surface-soft)] p-2 text-center shadow-sm" :title="`${itemLabel} ${formatNumber(Number(item.harvestCount))}`">
                    <div class="h-10 w-10 flex items-center justify-center justify-self-center">
                      <img v-if="item.image" :src="item.image" :alt="item.name" class="max-h-full max-w-full object-contain">
                      <div v-else class="h-full w-full text-green-400" :class="restaurant ? 'i-carbon-restaurant' : 'i-carbon-sprout'" />
                    </div>
                    <div class="ui-text-tiny-11 truncate pt-1 text-[var(--ui-muted)]">
                      {{ item.name }}
                    </div>
                    <div class="ui-text-tiny-11 whitespace-nowrap pt-0.5 text-[var(--ui-ink)] font-bold">
                      {{ formatCompactAmount(Number(item.harvestCount)) }}
                    </div>
                  </div>
                </div>
              </div>
              <div v-else class="ui-text-medium-14 rounded-2xl bg-[var(--ui-surface-soft)] py-8 text-center text-[var(--ui-muted)]">
                {{ restaurant ? '暂无销售记录' : '暂无收获记录' }}
              </div>
            </template>
          </template>
        </div>
      </section>
    </div>
  </Transition>
</template>

<style scoped>
.career-fade-enter-active,
.career-fade-leave-active {
  transition: opacity 0.18s ease;
}
.career-fade-enter-from,
.career-fade-leave-to {
  opacity: 0;
}
.career-panel--restaurant {
  max-height: min(92dvh, 700px);
}
.career-panel--restaurant .career-body {
  overflow-y: auto;
}
.career-panel--restaurant .career-harvest-scroll {
  min-height: 110px;
}
@media (max-height: 620px) {
  .career-panel--restaurant .career-ranking {
    display: none;
  }
}
.career-harvest-scroll {
  scrollbar-width: none;
}
.career-harvest-scroll::-webkit-scrollbar {
  display: none;
}
</style>
