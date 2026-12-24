<script setup lang="ts">
import EmptyState from '@/components/ui/EmptyState.vue'
import { storeToRefs } from 'pinia'
import { computed } from 'vue'
import ActivityHeader from '@/components/activity/ActivityHeader.vue'
import ActivityShell from '@/components/activity/ActivityShell.vue'
import { QingMeiBrewTab } from '@/components/activity/gameplays/qingmei'
import { useReconnectRefresh } from '@/composables/useReconnectRefresh'
import { useAccountStore } from '@/stores/account'
import { useActivityCenterStore } from '@/stores/activity-center'
import { useActivityClock } from './useActivityClock'

const emit = defineEmits<{ back: [] }>()
const accountStore = useAccountStore()
const activityStore = useActivityCenterStore()
const { currentAccountId } = storeToRefs(accountStore)
const { qingMei, loading, error, actionError, notice, pendingActions } = storeToRefs(activityStore)
const { remaining } = useActivityClock()
const remainingText = remaining(computed(() => qingMei.value?.endTime))

function accountId() {
  return String(currentAccountId.value || '')
}
function refreshActivity() {
  return activityStore.loadDetails(accountId(), 'qingmei')
}
// 重新上线时按一次刷新键
useReconnectRefresh(refreshActivity)
</script>

<template>
  <ActivityShell theme="day">
    <div class="activity-center">
      <ActivityHeader
        :title="qingMei?.title || '琼酿换万金'"
        :remaining="remainingText"
        :loading="loading"
        follow-theme
        show-refresh
        show-refresh-label
        @back="emit('back')"
        @refresh="refreshActivity"
      />
      <EmptyState v-if="!currentAccountId" class="activity-state detail-state" bare title="请先选择账号" description="活动数据按当前账号加载" icon="i-carbon-user-avatar" />
      <div v-else-if="loading && !qingMei" class="activity-state detail-state">
        <div class="ui-loading-ring" /><strong>正在加载琼酿活动</strong>
      </div>
      <template v-else>
        <div v-if="error || actionError || notice" class="activity-message" :class="{ success: notice && !error && !actionError }" role="status">
          <span>{{ actionError || error || notice }}</span><button v-if="error" type="button" :disabled="loading" @click="refreshActivity">
            重试
          </button>
        </div>
        <main class="activity-content gameplay-content">
          <QingMeiBrewTab
            :activity="qingMei"
            :pending-seed="pendingActions.claimQingMeiSeed"
            :pending-start="pendingActions.startQingMeiBrew"
            :pending-continue="pendingActions.continueQingMeiBrew"
            :pending-sell="pendingActions.settleQingMeiBrew"
            @claim-seed="activityStore.claimQingMeiDailySeed(accountId())"
            @start="activityStore.startQingMeiBrew(accountId(), $event)"
            @continue="activityStore.continueQingMeiBrew(accountId())"
            @settle="activityStore.settleQingMeiBrew(accountId())"
          />
        </main>
      </template>
    </div>
  </ActivityShell>
</template>
