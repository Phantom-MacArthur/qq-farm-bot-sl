<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import RewardHistory from '@/components/RewardHistory.vue'
import DailyOverview from '@/components/DailyOverview.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import OfflineState from '@/components/ui/OfflineState.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import { useAccountPresence } from '@/composables/useReconnectRefresh'
import { useAccountStore } from '@/stores/account'
import { useStatusStore } from '@/stores/status'

const { active = true } = defineProps<{ active?: boolean }>()
const statusStore = useStatusStore()
const accountStore = useAccountStore()
const { dailyGifts, dailyGiftsLoading, dailyGiftsError, status, loading: statusLoading, error: statusError } = storeToRefs(statusStore)
const { currentAccountId, currentAccount } = storeToRefs(accountStore)

const presence = useAccountPresence()
const isOffline = computed(() => presence.value === 'offline')
const isConnected = computed(() => presence.value === 'online')
const displayedGifts = computed(() => {
  const overview = dailyGifts.value
  const snapshot = status.value?.farmGiftRewards
  if (!overview || !snapshot || snapshot.date !== overview.date
    || String(status.value.accountId || '') !== String(currentAccountId.value || ''))
    return overview

  return {
    ...overview,
    gifts: overview.gifts.map((gift) => {
      if (gift.key !== 'mall_free_gifts' && gift.key !== 'daily_share')
        return gift
      const receipt = snapshot[gift.key]
      return receipt?.doneToday && receipt.lastAt > 0 && receipt.rewards?.length && receipt.lastAt >= (gift.lastAt || 0)
        ? { ...gift, ...receipt }
        : gift
    }),
  }
})

async function refresh(maxAgeMs = 0) {
  const id = currentAccountId.value
  if (id && presence.value === 'unknown')
    await statusStore.fetchStatus(id)
  if (id === currentAccountId.value && isConnected.value)
    await statusStore.fetchDailyGifts(id, maxAgeMs)
}

/** 只有用户点击刷新才让图标转圈；挂载和账号切换引起的自动加载不碰按钮，避免刷新图标闪烁。 */
const manualRefreshing = ref(false)

async function refreshTasksOnDemand() {
  if (manualRefreshing.value)
    return

  manualRefreshing.value = true
  try {
    await refresh()
  }
  finally {
    manualRefreshing.value = false
  }
}

watch([currentAccountId, presence, () => active], ([id, next, visible], previous) => {
  if (visible && id && (next === 'online' || (next === 'unknown' && !statusLoading.value)))
    void refresh(previous?.[0] === id && previous?.[1] === 'offline' ? 0 : 30_000)
}, { immediate: true })
</script>

<template>
    <section class="min-w-0 flex flex-col task-panel-card page-card-surface rounded-2xl panel-scroll-layout margin-shell"><span class="margin-content">
      <div class="task-toolbar panel-titlebar shrink-0 margin-shell"><span class="margin-content">
        <!-- 按钮组走全局 .page-toolbar__actions 推到最右，与宠物页一致 -->
        <div class="page-toolbar__actions">
          <RewardHistory area="farm" />
          <RefreshButton
            title="刷新任务"
            :loading="manualRefreshing"
            :disabled="!isConnected || (!!dailyGiftsError && !displayedGifts)"
            @click="refreshTasksOnDemand"
          />
        </div>
      </span></div>
      <div class="panel-scroll-body panel-scroll-body--bleed panel-end-space">
        <EmptyState v-if="!currentAccountId" bare title="请先选择账号" icon="i-carbon-user-avatar" />
        <OfflineState v-else-if="isOffline" />
        <EmptyState v-else-if="presence === 'unknown' && statusError && !statusLoading" bare title="账号状态读取失败" :description="statusError" icon="i-carbon-warning" tone="error">
          <RefreshButton label="重试" :loading="manualRefreshing" @click="refreshTasksOnDemand" />
        </EmptyState>
        <div v-else-if="(dailyGiftsLoading && !displayedGifts) || presence === 'unknown'" class="flex justify-center py-12">
          <span class="ui-loading-ring" />
        </div>
        <EmptyState v-else-if="dailyGiftsError && !displayedGifts" bare title="农场奖励读取失败" :description="dailyGiftsError" icon="i-carbon-warning" tone="error">
          <RefreshButton label="重试" :loading="manualRefreshing" @click="refreshTasksOnDemand" />
        </EmptyState>
        <template v-else>
          <div v-if="dailyGiftsError" class="task-error flex shrink-0 items-center justify-between gap-3 ui-text-medium-14" role="alert">
            <span>{{ dailyGiftsError }}</span>
            <button class="shrink-0 text-green-600" @click="refresh()">
              重新加载
            </button>
          </div>
          <!-- 成长任务与每日礼包合并为同一列表 -->
          <DailyOverview :daily-gifts="displayedGifts" :platform="currentAccount?.platform" plain-rewards />
        </template>
      </div>
    </span></section>

</template>

<style scoped>
.task-panel-card {
  --panel-pad: var(--ui-main-card-inset);
  --inset-top: var(--panel-pad); --inset-right: var(--panel-pad); --inset-bottom: 0px; --inset-left: var(--ui-main-card-inset);
}

.task-error {
  padding: 12px var(--panel-pad) 12px var(--ui-main-card-inset);
  border-bottom: 1px solid var(--ui-border);
}

.task-error > span {
  min-width: 0;
  overflow-wrap: anywhere;
}

@container (max-width: 700px) {
  /* 刷新键只负责收起文案，图标等距、宽度由全局 .panel-refresh 模板算。
     容器查询命中不到 .panel-titlebar 自身，所以写在按钮这个后代上。 */
  .task-toolbar :deep(.panel-refresh) {
    --refresh-label: none;
  }
}
</style>
