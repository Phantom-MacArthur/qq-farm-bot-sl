<script setup lang="ts">
import ActionConfirmDialog from '@/components/ActionConfirmDialog.vue'
import RestaurantReward from './RestaurantReward.vue'

interface Award {
  rewards: { itemId: number, name: string, amount: number, icon?: string }[]
  claimed: boolean
  canClaim: boolean
  locked: boolean
}

defineProps<{
  opening: {
    claimableTaskCount: number
    claimableTierCount: number
    tiers: (Award & { tierId: number, threshold: number })[]
    tasks: (Award & { taskId: number, desc: string, progress: number, target: number })[]
  }
  busy: boolean
  loading: boolean
}>()
const emit = defineEmits<{ close: [], claim: [] }>()
</script>

<template>
  <ActionConfirmDialog
    show title="开业大吉" :width="460" flush-body
    confirm-text="一键领取" cancel-text="关闭" :loading="busy"
    :disabled="loading || !(opening.claimableTaskCount || opening.claimableTierCount)"
    @confirm="emit('claim')" @cancel="emit('close')"
  >
    <div class="opening-list" role="region" aria-label="开业大吉奖励列表" tabindex="0">
      <div v-if="!opening.tiers.length && !opening.tasks.length">
        暂无奖励
      </div>
      <div v-for="tier in opening.tiers" :key="tier.tierId" class="award" :class="{ claimed: tier.claimed }">
        <div>
          <b>{{ tier.threshold }} 积分</b>
          <div v-if="tier.canClaim" class="ready">
            可领取
          </div>
        </div>
        <div class="rewards">
          <RestaurantReward v-for="(reward, index) in tier.rewards" :key="index" class="reward" :reward="reward" :claimed="tier.claimed" :locked="tier.locked" />
        </div>
      </div>
      <div v-for="task in opening.tasks" :key="`task-${task.taskId}`" class="award" :class="{ claimed: task.claimed }">
        <div class="task">
          <b>{{ task.desc }}</b>
          <div class="status">
            <span>{{ task.progress }}/{{ task.target }}</span>
            <span v-if="task.canClaim" class="ready">可领取</span>
            <span v-else-if="task.locked">未解锁</span>
          </div>
          <div class="ui-progress-track ui-experience-track">
            <div class="ui-experience-fill" :style="{ width: `${Math.min(100, task.progress / Math.max(1, task.target) * 100)}%` }" />
          </div>
        </div>
        <div class="rewards">
          <RestaurantReward v-for="(reward, index) in task.rewards" :key="index" class="reward" :reward="reward" :claimed="task.claimed" :locked="task.locked" />
        </div>
      </div>
    </div>
  </ActionConfirmDialog>
</template>

<style scoped>
.opening-list {
  padding-inline: var(--ui-main-card-inset);
  color: var(--ui-muted);
  font-size: var(--ui-font-size-tiny-12);
}
.status,
.award,
.rewards {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--ui-card-grid-gap);
}
.opening-list {
  display: flex;
  flex-direction: column;
  gap: var(--ui-card-grid-gap);
  max-height: min(65vh, 100dvh - 175px);
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--ui-muted) transparent;
}
.award {
  padding: 6px var(--ui-main-card-inset);
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
}
b {
  color: var(--ui-ink);
  font-size: var(--ui-font-size-small-13);
}
.task {
  display: grid;
  gap: 4px;
  flex: 1;
}
.award.claimed {
  border-color: var(--ui-primary);
}
.ready {
  color: var(--ui-primary);
}
.rewards {
  flex-wrap: wrap;
  justify-content: flex-end;
  max-width: 55%;
  gap: 4px;
}
.reward {
  --reward-icon-size: 32px;
  padding: 4px;
}
</style>
