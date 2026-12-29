<script setup lang="ts">
import type { ActivityDirectoryItemDto } from '@/stores/activity-center'
import { NModal } from 'naive-ui/es/modal'
import { NTab } from 'naive-ui/es/tabs'
import { storeToRefs } from 'pinia'
import { computed, onUnmounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { usePathTab } from '@/router/usePathTab'
import api from '@/api'
import { activityHasGameplay } from '@/components/activity/gameplays'
import PageTabs from '@/components/PageTabs.vue'
import GiftCodeRedeemCard from '@/components/settings/GiftCodeRedeemCard.vue'
import OfflineState from '@/components/ui/OfflineState.vue'
import PanelStat from '@/components/ui/PanelStat.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import { useReconnectRefresh } from '@/composables/useReconnectRefresh'
import { useAccountStore } from '@/stores/account'
import { normalizeActivityDirectory, useActivityCenterStore } from '@/stores/activity-center'
import PetMascot from './PetMascot.vue'
import { useActivityClock } from './useActivityClock'

type ActivityViewTab = 'active' | 'past'
const props = withDefaults(defineProps<{ offline: boolean, space?: 'farm' | 'ranch' }>(), { space: 'farm' })
const emit = defineEmits<{
  back: []
  open: [activity: ActivityDirectoryItemDto]
}>()
const router = useRouter()
const currentTab = usePathTab<ActivityViewTab>('active')
const giftCodeOpen = ref(false)

const accountStore = useAccountStore()
const activityStore = useActivityCenterStore()
const { currentAccountId } = storeToRefs(accountStore)
const { activities: farmActivities, season, shop, solarTerms, constellation, qixi, qingMei, charity, weather, loading: farmLoading, error: farmError, loadedAccountId: farmLoadedAccountId, serverClockOffset: farmClockOffset } = storeToRefs(activityStore)
const { serverNow: farmNow } = useActivityClock()
const ranchDirectory = ref<ActivityDirectoryItemDto[]>([])
const ranchLoading = ref(false)
const ranchError = ref('')
const ranchLoadedAccountId = ref('')
const ranchClockOffset = ref(0)
const savedCatalog = ref<{ space: typeof props.space, activities: ActivityDirectoryItemDto[] } | null>(null)
const catalogLoading = ref(false)
const catalogError = ref('')
let directorySequence = 0
let catalogSequence = 0
const accountActivities = computed(() => props.space === 'ranch' ? ranchDirectory.value : farmActivities.value)
const currentCatalog = computed(() => savedCatalog.value?.space === props.space ? savedCatalog.value : null)
const usingPublicDirectory = computed(() => props.offline || !currentAccountId.value)
const activities = computed(() => !usingPublicDirectory.value && accountDataLoaded.value && !accountError.value
  ? accountActivities.value
  : currentCatalog.value?.activities ?? accountActivities.value)
const loading = computed(() => catalogLoading.value || (!usingPublicDirectory.value && (props.space === 'ranch' ? ranchLoading.value : farmLoading.value)))
const accountError = computed(() => props.space === 'ranch' ? ranchError.value : farmError.value)
const error = computed(() => usingPublicDirectory.value ? catalogError.value : accountError.value || catalogError.value)
const loadedAccountId = computed(() => props.space === 'ranch' ? ranchLoadedAccountId.value : farmLoadedAccountId.value)
const serverNow = computed(() => props.space === 'ranch' ? farmNow.value - farmClockOffset.value + ranchClockOffset.value : farmNow.value)

type ActivityStatus = 'active' | 'upcoming' | 'ended'

const dateFormatter = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

const accountDataLoaded = computed(() => !!currentAccountId.value && loadedAccountId.value === String(currentAccountId.value))
const catalogAvailable = computed(() => Boolean(currentCatalog.value || (!usingPublicDirectory.value && accountDataLoaded.value && !accountError.value)))
const stellarDetailsAvailable = computed(() => !!(season.value || shop.value || constellation.value || solarTerms.value))
const displayActivities = computed<ActivityDirectoryItemDto[]>(() => {
  const entries: ActivityDirectoryItemDto[] = activities.value.length > 0
    ? [...activities.value]
    : props.space === 'farm' && stellarDetailsAvailable.value
      ? [{
        id: season.value?.pass?.activityId || season.value?.id || 'stellar',
        activityIds: [season.value?.pass?.activityId || season.value?.id || 'stellar'],
        name: season.value?.title || '千星游记',
        startTime: season.value?.startTime || null,
        endTime: season.value?.endTime || null,
        gameplayKey: 'stellar',
        gameplayTargets: ['travel', 'constellation', 'shop', 'solar'],
        detailTarget: season.value?.pass ? 'travel' : constellation.value ? 'constellation' : shop.value ? 'shop' : 'solar',
      } satisfies ActivityDirectoryItemDto]
      : []

  const appendDetailEntry = (entry: ActivityDirectoryItemDto) => {
    if (props.space === 'farm' && !entries.some(item => item.activityIds.some(id => entry.activityIds.includes(id))))
      entries.push(entry)
  }
  if (qixi.value) {
    appendDetailEntry({
      id: qixi.value.groupId || qixi.value.activityId,
      activityIds: [qixi.value.groupId, qixi.value.bridgeActivityId, qixi.value.giftActivityId].filter(Boolean),
      name: qixi.value.title,
      startTime: qixi.value.startTime,
      endTime: qixi.value.endTime,
      gameplayKey: 'qixi',
      gameplayTargets: ['qixi'],
      detailTarget: 'qixi',
    })
  }
  if (qingMei.value) {
    appendDetailEntry({
      id: qingMei.value.activityId,
      activityIds: [qingMei.value.dailyActivityId, qingMei.value.activityId].filter(Boolean),
      name: qingMei.value.title,
      startTime: qingMei.value.startTime,
      endTime: qingMei.value.endTime,
      gameplayKey: 'qingmei',
      gameplayTargets: ['qingmei'],
      detailTarget: 'qingmei',
    })
  }
  if (charity.value) {
    appendDetailEntry({
      id: charity.value.groupId || charity.value.activityId,
      activityIds: [charity.value.groupId, charity.value.activityId].filter(Boolean),
      name: charity.value.title,
      startTime: charity.value.startTime,
      endTime: charity.value.endTime,
      gameplayKey: 'charity',
      gameplayTargets: ['charity'],
      detailTarget: 'charity',
    })
  }
  if (weather.value) {
    appendDetailEntry({
      id: weather.value.groupId || weather.value.activityId,
      activityIds: [weather.value.groupId, weather.value.catalogActivityId, weather.value.taskActivityId, weather.value.researchActivityId].filter(Boolean),
      name: weather.value.title,
      startTime: weather.value.startTime,
      endTime: weather.value.endTime,
      gameplayKey: 'weather',
      gameplayTargets: ['weather'],
      detailTarget: 'weather',
    })
  }

  const statusRank: Record<ActivityStatus, number> = { active: 0, upcoming: 1, ended: 2 }
  return entries.sort((left, right) => {
    const leftStatus = activityStatus(left)
    const rightStatus = activityStatus(right)
    if (leftStatus !== rightStatus)
      return statusRank[leftStatus] - statusRank[rightStatus]
    if (leftStatus === 'ended')
      return (right.endTime || 0) - (left.endTime || 0)
    return (left.startTime || 0) - (right.startTime || 0)
  })
})
const hasActivities = computed(() => displayActivities.value.length > 0)

function accountId() {
  return String(currentAccountId.value || '')
}

async function loadPublicDirectory() {
  const space = props.space
  const version = ++catalogSequence
  catalogLoading.value = true
  catalogError.value = ''
  try {
    const { data } = await api.get('/api/activity/directory', { params: { space }, skipErrorToast: true } as any)
    if (version !== catalogSequence || space !== props.space)
      return false
    if (!data?.ok)
      throw new Error(data?.error || '读取活动目录失败')
    if (data.available || (Array.isArray(data.activities) && data.activities.length > 0)) {
      savedCatalog.value = { space, activities: normalizeActivityDirectory(data.activities) }
      return true
    }
    return false
  }
  catch (cause: any) {
    if (version === catalogSequence)
      catalogError.value = cause?.message || '读取活动目录失败'
    return false
  }
  finally {
    if (version === catalogSequence)
      catalogLoading.value = false
  }
}

async function load(force = false) {
  const version = ++directorySequence
  if (usingPublicDirectory.value) {
    ranchLoading.value = false
    return loadPublicDirectory()
  }
  if (props.space === 'ranch') {
    const id = accountId()
    if (ranchLoadedAccountId.value !== id)
      ranchDirectory.value = []
    ranchError.value = ''
    ranchLoading.value = !!id
    if (!id) {
      ranchLoadedAccountId.value = ''
      ranchLoading.value = false
      return false
    }
    try {
      const response = await api.get('/api/activity-center/ranch-activities', { headers: { 'x-account-id': id }, skipErrorToast: true } as any)
      if (version !== directorySequence || id !== accountId())
        return false
      if (!response.data?.ok)
        throw new Error(response.data?.error || '读取牧场活动失败')
      ranchDirectory.value = normalizeActivityDirectory(response.data.data.activities)
      savedCatalog.value = { space: 'ranch', activities: ranchDirectory.value }
      ranchClockOffset.value = response.data.data.serverTime * 1000 - Date.now()
      ranchLoadedAccountId.value = id
      return true
    }
    catch (cause: any) {
      if (version === directorySequence && id === accountId()) {
        ranchError.value = cause?.message || '读取牧场活动失败'
        return loadPublicDirectory()
      }
      return false
    }
    finally {
      if (version === directorySequence && id === accountId())
        ranchLoading.value = false
    }
  }
  const id = accountId()
  const loaded = await (force ? activityStore.refresh(id) : activityStore.lazyLoad(id))
  if (version !== directorySequence || id !== accountId() || props.space !== 'farm' || usingPublicDirectory.value)
    return loaded
  if (loaded) {
    savedCatalog.value = { space: 'farm', activities: farmActivities.value }
    return true
  }
  return loadPublicDirectory()
}

watch([currentAccountId, () => props.space], () => {
  void load(true)
}, { immediate: true })
watch(() => props.offline, (offline) => {
  if (offline)
    void load(true)
})
onUnmounted(() => {
  directorySequence++
  catalogSequence++
})
function validActivityTime(value: unknown): number | null {
  const timestamp = Number(value)
  return timestamp > 0 && Number.isFinite(new Date(timestamp).getTime()) ? timestamp : null
}
function activityStatus(activity: ActivityDirectoryItemDto): ActivityStatus {
  if (activity.gameplayKey === 'yishuhuanfu')
    return 'ended'
  const startTime = validActivityTime(activity.startTime)
  const endTime = validActivityTime(activity.endTime)
  if (endTime !== null && serverNow.value >= endTime)
    return 'ended'
  if (startTime !== null && serverNow.value < startTime)
    return 'upcoming'
  return 'active'
}
function activityStatusLabel(activity: ActivityDirectoryItemDto) {
  return { active: '进行中', upcoming: '未开始', ended: '已结束' }[activityStatus(activity)]
}
function isNewbieActivity(activity: ActivityDirectoryItemDto) {
  return activity.activityIds.some(id => id === '2026092200' || id === '2026092201')
}
const LONG_TERM_MS = 365 * 24 * 60 * 60 * 1000
/**
 * 常驻条目：新手福利，或开放期超过一年且工具没有对应玩法的条目。
 * 目录里的日期只是全局开放期，不代表账号有资格，所以不和限时活动混排，也不显示“进行中”。
 */
function isStandingActivity(activity: ActivityDirectoryItemDto) {
  if (activityStatus(activity) === 'ended')
    return false
  if (isNewbieActivity(activity))
    return true
  const startTime = validActivityTime(activity.startTime)
  const endTime = validActivityTime(activity.endTime)
  return !activityHasGameplay(activity) && startTime !== null && endTime !== null && endTime - startTime > LONG_TERM_MS
}
const timedActivities = computed(() => displayActivities.value.filter(activity => !isStandingActivity(activity)))
const standingActivities = computed(() => displayActivities.value.filter(isStandingActivity))
/** 进行中与即将开始的限时活动用大卡片；已结束的折叠到往期列表。 */
const currentActivities = computed(() => timedActivities.value.filter(activity => activityStatus(activity) !== 'ended'))
interface PastActivityRow { key: string, name: string, activity: ActivityDirectoryItemDto }
/**
 * 往期活动：同名同时段的多个内部 ID（groupId 与 activityId）合并成一行。
 * 内部 ID 对用户无意义，不往外展示；顺序沿用目录排序：结束越晚越靠前。
 * 不再按月份分组，统一交给列表按行展示（与「宠物管理」的宠物列表一致）。
 */
const pastActivities = computed(() => {
  const rows = new Map<string, PastActivityRow>()
  for (const activity of timedActivities.value) {
    if (activityStatus(activity) !== 'ended')
      continue
    const name = activityDisplayName(activity)
    const key = `${name}|${activity.startTime ?? ''}|${activity.endTime ?? ''}`
    if (!rows.has(key))
      rows.set(key, { key, name, activity })
  }
  return [...rows.values()]
})
/**
 * 同名活动通常是同一玩法在不同时期复办。按“名称 + 起止时间”去重后统计期数，
 * 只统计当前目录里能看到的期次（包括进行中的那一期）。
 */
const editionCounts = computed(() => {
  const periods = new Map<string, Set<string>>()
  for (const activity of timedActivities.value) {
    const name = activityDisplayName(activity)
    const set = periods.get(name) || new Set<string>()
    set.add(`${activity.startTime ?? ''}|${activity.endTime ?? ''}`)
    periods.set(name, set)
  }
  return new Map([...periods].map(([name, set]) => [name, set.size]))
})
const activeCards = computed(() => [...currentActivities.value, ...standingActivities.value])
const showGiftCode = computed(() => props.space === 'farm' && currentTab.value === 'active')
const activeEntries = computed(() => [
  ...activeCards.value.filter(activityCanOpen),
  ...(showGiftCode.value ? ['gift-code' as const] : []),
  ...activeCards.value.filter(activity => !activityCanOpen(activity)),
])
/** 标题栏计数：按当前页签切换口径，「进行中」统计页签内的活动数，「往期活动」统计已结束数。 */
const activitySummary = computed(() => {
  if (!catalogAvailable.value && !hasActivities.value && !showGiftCode.value)
    return null
  return currentTab.value === 'past'
    ? { label: '已结束的活动', value: pastActivities.value.length }
    : { label: '进行中的活动', value: activeCards.value.length + Number(showGiftCode.value) }
})
function activityDisplayName(activity: ActivityDirectoryItemDto) {
  return activity.gameplayKey === 'pet' ? '萌宠日记' : activity.name
}
function activityIconSrc(activity: ActivityDirectoryItemDto) {
  if (activity.gameplayKey === 'winterwish' || activity.detailTarget === 'winterwish')
    return '/activity-assets/winter-wish/icon_skinLottery.png'
  if (activity.gameplayKey === 'qingmei' || activity.detailTarget === 'qingmei')
    return '/activity-assets/qingmei/icon.png'
  if (activity.gameplayKey === 'muge')
    return '/activity-assets/muge/icon.png'
  if (activity.activityIds.some(id => ['2026111800', '2026111801'].includes(id)))
    return '/activity-assets/friend-recall/icon.png'
  if (activity.gameplayKey === 'pet')
    return '/activity-assets/pet-diary/S3Open_dog_1.png'
  if (activity.gameplayKey === 'milk')
    return '/activity-assets/milk-tea/logo.png'
  if (activity.gameplayKey === 'yishuhuanfu')
    return '/activity-assets/yishuhuanfu/icon.png'
  if (activity.gameplayKey === 'wish' || activity.gameplayKey === 'happy')
    return `/activity-assets/autumn/${activity.gameplayKey}.png`
  return ''
}
function standingPeriod(activity: ActivityDirectoryItemDto) {
  const endTime = validActivityTime(activity.endTime)
  if (activityStatus(activity) === 'active' && (endTime === null || endTime - serverNow.value > LONG_TERM_MS))
    return '长期开放'
  return formatActivityPeriod(activity)
}
function linksToPetTravel(activity: ActivityDirectoryItemDto) {
  return activity.activityIds.some(id => id === '2026122500' || id === '2026122501') || activity.name.includes('川蜀纪行')
}
function activityCanOpen(activity: ActivityDirectoryItemDto) {
  return (linksToPetTravel(activity) || activityHasGameplay(activity)) && activityStatus(activity) === 'active'
}
function formatActivityPeriod(activity: ActivityDirectoryItemDto) {
  const startTime = validActivityTime(activity.startTime)
  const endTime = validActivityTime(activity.endTime)
  const start = startTime === null ? '' : dateFormatter.format(startTime)
  const end = endTime === null ? '' : dateFormatter.format(endTime)
  if (start && end)
    return `${start} - ${end}`
  if (start)
    return `${start} 开始`
  if (end)
    return `${end} 结束`
  return '活动时间待定'
}
function openActivity(activity: ActivityDirectoryItemDto) {
  if (!activityCanOpen(activity))
    return
  if (linksToPetTravel(activity))
    void router.push({ name: 'pets', params: { tab: 'travel' } })
  else
    emit('open', activity)
}
// 重新上线时按一次刷新键
useReconnectRefresh(() => load(true))
</script>

<template>
  <section class="activity-picker page-stack" :class="{ 'fixed-content-page': props.space === 'farm' }">
    <!-- 页签样式与「图鉴」一致：透明底、只保留文字与下划线。 -->
    <PageTabs v-model:value="currentTab">
      <NTab name="active">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-play-filled-alt" />进行中</span>
      </NTab>
      <NTab name="past">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-time" />往期活动</span>
      </NTab>
    </PageTabs>

    <!-- 标题栏与列表同在一个卡片内，外壳对齐「个人 → 农场」的 page-card-surface；
         卡片本身不设内边距，由各行自己带水平边距，分割线才能铺满整张卡。 -->
    <div class="activity-card panel-scroll-layout">
      <div class="activity-toolbar panel-titlebar panel-titlebar--flush margin-shell"><span class="margin-content">
        <span class="activity-toolbar__summary">
          <PanelStat v-if="activitySummary" v-bind="activitySummary" />
          <template v-else>活动目录</template>
        </span>
        <RefreshButton
          title="刷新活动"
          :loading="loading"
          :disabled="loading"
          @click="load(true)"
        />
      </span></div>
      <div class="panel-scroll-body">
      <div v-if="loading && !hasActivities" class="picker-state">
        <div class="ui-loading-ring" />
        <strong>正在加载活动</strong>
      </div>
      <OfflineState v-else-if="error && !hasActivities && !catalogAvailable" :retry="props.offline ? undefined : () => load(true)" />
      <div v-else-if="!catalogAvailable && !hasActivities" class="picker-state empty-activities">
        <div class="i-carbon-calendar" />
        <strong>活动目录尚未同步</strong>
        <span>账号连上游戏并同步活动后，这里会保留活动入口。</span>
        <button type="button" @click="load(true)">
          刷新活动
        </button>
      </div>
      <p v-else-if="currentTab === 'active' ? !activeCards.length && !showGiftCode : !pastActivities.length" class="p-3 text-center text-[var(--ui-muted)]">
        {{ currentTab === 'active' ? '当前没有进行中的活动' : '当前没有往期活动' }}
      </p>
      <div v-if="showGiftCode || (currentTab === 'active' ? activeCards.length : pastActivities.length)" class="picker-sections" :class="{ 'picker-sections--active panel-end-space': currentTab === 'active' }">
        <!-- 进行中：限时活动与常驻条目统一用卡片；常驻用橙黄描边区分。 -->
        <section v-if="currentTab === 'active'" class="picker-section picker-section--active" aria-label="进行中活动">
          <div class="picker-list">
            <template v-for="activity in activeEntries" :key="activity === 'gift-code' ? activity : activity.id">
              <button
                v-if="activity !== 'gift-code'"
                type="button"
                class="activity-entry"
                :class="[
                  `activity-entry--${activityStatus(activity)}`,
                  {
                    'activity-entry--supported': activityCanOpen(activity),
                    'activity-entry--standing': isStandingActivity(activity),
                  },
                ]"
                :disabled="!activityCanOpen(activity)"
                @click="openActivity(activity)"
              >
                <span class="activity-entry__topline">
                  <span class="activity-entry__ident">
                    <span class="activity-entry__icon"><PetMascot v-if="activity.gameplayKey === 'pet'" stage="puppy" class="activity-entry__pet" /><img v-else-if="activityIconSrc(activity)" :src="activityIconSrc(activity)" alt="" width="36" height="36" style="object-fit: contain"><span v-else class="i-carbon-calendar" /></span>
                    <span class="activity-entry__name">{{ activityDisplayName(activity) }}</span>
                  </span>
                  <span class="activity-entry__status">{{ isStandingActivity(activity) ? '常驻' : activityStatusLabel(activity) }}</span>
                </span>
                <span class="activity-entry__period">
                  <span class="activity-entry__period-text">{{ isStandingActivity(activity) ? standingPeriod(activity) : formatActivityPeriod(activity) }}</span>
                  <span class="activity-entry__hint">
                    <span v-if="activityCanOpen(activity)">{{ linksToPetTravel(activity) ? '前往宠物旅行' : '查看详情' }} <span class="i-carbon-arrow-right" /></span>
                    <span v-else-if="activityStatus(activity) === 'upcoming'">活动未开始 <span class="i-carbon-locked" /></span>
                    <span v-else>暂未支持详情 <span class="i-carbon-locked" /></span>
                  </span>
                </span>
              </button>
              <button
                v-else
                type="button"
                class="activity-entry activity-entry--active activity-entry--supported activity-entry--standing"
                @click="giftCodeOpen = true"
              >
                <span class="activity-entry__topline">
                  <span class="activity-entry__ident">
                    <span class="activity-entry__icon"><span class="i-carbon-gift" /></span>
                    <span class="activity-entry__name">口令码兑换</span>
                  </span>
                  <span class="activity-entry__status">常驻</span>
                </span>
                <span class="activity-entry__period">
                  <span class="activity-entry__period-text">长期开放</span>
                  <span class="activity-entry__hint">查看详情 <span class="i-carbon-arrow-right" /></span>
                </span>
              </button>
            </template>
          </div>
        </section>

        <!-- 往期活动：与「宠物管理」的宠物列表同款行式列表，不再按月份分组。 -->
        <section v-else class="picker-section" aria-label="往期活动">
          <ul id="past-activities-list" class="past-list panel-end-space">
            <li v-for="row in pastActivities" :key="row.key" class="past-row">
              <div class="past-row__identity">
                <span class="past-row__avatar"><img v-if="activityIconSrc(row.activity)" :src="activityIconSrc(row.activity)" alt=""><span v-else class="i-carbon-calendar" /></span>
                <strong class="past-row__name">{{ row.name }}</strong>
                <div class="past-row__meta">
                  <span class="past-row__status">已结束</span>
                  <span v-if="(editionCounts.get(row.name) || 0) > 1" class="past-row__edition" title="目录中同名活动的不同期次数">共 {{ editionCounts.get(row.name) }} 期</span>
                </div>
              </div>
              <div class="past-row__period">
                <small>活动时间</small>
                <p>{{ formatActivityPeriod(row.activity) }}</p>
              </div>
            </li>
          </ul>
        </section>
      </div>
      </div>
    </div>
    <NModal
      v-model:show="giftCodeOpen"
      preset="card"
      aria-label="口令码兑换"
      class="max-h-[90vh] max-w-[calc(100vw-24px)] w-2xl overflow-auto"
      content-style="padding: 0"
      :closable="false"
    >
      <div class="gift-code-dialog-layout">
        <GiftCodeRedeemCard @cancel="giftCodeOpen = false" />
      </div>
    </NModal>
  </section>
</template>

<style scoped>
.gift-code-dialog-layout {
  display: grid;
  grid-template: 12px auto 12px / 12px minmax(0, 1fr) 12px;
}

.gift-code-dialog-layout > * {
  grid-area: 2 / 2;
}

.activity-picker {
  width: 100%;
  min-width: 0;
  color: var(--ui-ink);
}

/* 卡片外壳对齐「个人 → 农场」的 page-card-surface；padding 为 0，
   水平内边距下放给标题栏与每一行，这样行间分割线能铺满整张卡。
   底色用不透明的 --ui-surface-solid，与「图鉴」的 CatalogPanel 一致：
   沿用半透的 --glass-card 会透出页面底色，内容区看起来发灰。
   overflow: clip 只裁内容贴合圆角、不形成滚动容器，
   不会把标题栏的吸顶困死在卡片内（同 BookToolbar .book-card 的做法）。 */
.activity-card {
  width: 100%;
  min-width: 0;
  overflow: clip;
  border: 1px solid var(--glass-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface-solid);
  box-shadow:
    inset 0 1px 0 var(--glass-highlight),
    var(--ui-shadow-sm);
}

.picker-sections--active::before {
  content: '';
  display: block;
  block-size: 12px;
}

.picker-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

/* 标题栏格式走全局 .panel-titlebar + --flush（卡片本身无内边距，不做出血）；
   这里只保留计数文案的字号色阶和左右分推。 */
.activity-toolbar {
  justify-content: space-between;
}

.activity-toolbar__summary {
  min-width: 0;
  overflow: hidden;
  color: var(--ui-muted);
  font-size: var(--ui-font-size-small-13);
  font-weight: var(--fw-400);
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 往期活动：与「宠物管理」的宠物列表同款行式列表。
   列表本身不再包一层边框卡片，行直接铺在页内卡片上，只靠行间分隔线保持结构。 */
.past-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.past-row {
  display: grid;
  grid-template-columns: 12px minmax(0, 1fr) 14px auto 12px;
  grid-template-rows: 12px auto 12px;
  align-items: center;
}

.past-row:last-child {
  grid-template-rows: 12px auto;
}

.past-row__identity {
  grid-area: 2 / 2;
}

.past-row__period {
  grid-area: 2 / 4;
}

.past-row + .past-row {
  border-top: 1px solid var(--ui-border);
}

/* 身份块：头像与名称同一行，状态与期数在名称下方 */
.past-row__identity {
  display: grid;
  min-width: 0;
  grid-template-columns: 40px minmax(0, 1fr);
  grid-template-rows: auto auto;
  column-gap: 10px;
  row-gap: 0;
  align-items: center;
}

.past-row__avatar {
  display: grid;
  width: 40px;
  height: 40px;
  place-items: center;
  grid-row: 1 / span 2;
  border-radius: 12px;
  color: var(--ui-subtle);
  background: var(--ui-surface-soft);
  font-size: var(--ui-font-size-large-15);
}

.past-row__avatar img {
  width: 90%;
  height: 90%;
  object-fit: contain;
  filter: saturate(0.6);
}

.past-row__name {
  min-width: 0;
  overflow: hidden;
  color: var(--ui-ink);
  font-size: var(--ui-font-size-small-13);
  font-weight: var(--fw-400);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.past-row__meta {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 6px;
}

.past-row__status {
  color: var(--ui-subtle);
  font-size: var(--ui-font-size-tiny-12);
}

.past-row__edition {
  flex: none;
  padding: 0 6px;
  border-radius: 5px;
  color: var(--ui-blue);
  background: var(--ui-blue-soft);
  font-size: var(--ui-font-size-tiny-12);
  line-height: 16px;
}

/* 右侧活动时间：标签与时间值同排一行，标签在左 */
.past-row__period {
  display: flex;
  align-items: baseline;
  gap: 6px;
  white-space: nowrap;
}

.past-row__period small {
  color: var(--ui-subtle);
  font-size: var(--ui-font-size-small-13);
}

.past-row__period p {
  color: var(--ui-muted);
  font-size: var(--ui-font-size-tiny-12);
  font-variant-numeric: tabular-nums;
}

.picker-section--active {
  display: grid;
  grid-template-columns: 12px minmax(0, 1fr) 12px;
  column-gap: 0;
}

.picker-list {
  grid-column: 2;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}

.picker-state {
  width: 100%;
  min-height: 300px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  align-self: center;
  /* 卡片自身无内边距，状态区自己带水平留白 */
  padding: 30px var(--ui-main-card-inset) 30px var(--ui-main-card-inset);
  color: var(--ui-muted);
  text-align: center;
}

.picker-state > div {
  font-size: var(--ui-font-size-large-15);
}

.picker-state strong {
  color: var(--ui-ink);
  font-size: var(--ui-font-size-large-15);
}

.picker-state span {
  max-width: 420px;
  color: var(--ui-muted);
  font-size: var(--ui-font-size-tiny-12);
}

.picker-state:has(> button) > span {
  padding-block-end: 8px;
}

.picker-state button {
  min-height: var(--ui-content-item-control-height-30);

  padding: 0 15px;
  border: 1px solid var(--ui-border);
  border-radius: 6px;
  color: var(--ui-primary);
  background: var(--ui-surface);
  font-weight: var(--fw-400);
  cursor: pointer;
}

.picker-state button:disabled {
  opacity: 0.55;
  cursor: wait;
}

</style>
