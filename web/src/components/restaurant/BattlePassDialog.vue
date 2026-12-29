<script setup lang="ts">
import ActionConfirmDialog from '@/components/ActionConfirmDialog.vue'
import RestaurantReward from './RestaurantReward.vue'

interface Reward {
  itemId: number
  name: string
  amount: number
  icon: string
}

interface Tier {
  tierId: number
  freeRewards: Reward[]
  paidRewards: Reward[]
  freeClaimed: boolean
  paidClaimed: boolean
  canClaim: boolean
}

const props = defineProps<{
  pass: { unlocked: boolean, tiers: Tier[], claimableCount: number }
  busy: boolean
  loading: boolean
}>()
const emit = defineEmits<{ close: [], claim: [] }>()
const tracks = [
  { label: '免费奖励', rewards: 'freeRewards', claimed: 'freeClaimed' },
  { label: '进阶奖励', rewards: 'paidRewards', claimed: 'paidClaimed' },
] as const

function isClaimed(tier: Tier) {
  const hasFree = tier.freeRewards.length > 0
  const hasPaid = props.pass.unlocked && tier.paidRewards.length > 0
  return (hasFree || hasPaid) && (!hasFree || tier.freeClaimed) && (!hasPaid || tier.paidClaimed)
}
</script>

<template>
  <ActionConfirmDialog
    show title="爆单计划" :width="460" flush-body
    confirm-text="一键领取" cancel-text="关闭" :loading="busy" :disabled="loading || !pass.claimableCount"
    @confirm="emit('claim')" @cancel="emit('close')"
  >
    <div class="pass-row pass-head">
      <span>等级</span>
      <span v-for="track in tracks" :key="track.label">{{ track.label }}</span>
    </div>
    <div class="pass-list" role="region" aria-label="爆单计划奖励列表" tabindex="0">
      <div v-if="!pass.tiers.length" class="pass-empty">
        暂无奖励
      </div>
      <div v-for="tier in pass.tiers" :key="tier.tierId" class="pass-row milestone" :class="{ claimed: isClaimed(tier) }">
        <div class="level">
          <b>Lv.{{ tier.tierId }}</b>
          <span v-if="tier.canClaim">可领取</span>
        </div>
        <div v-for="track in tracks" :key="track.label" class="rewards" :aria-label="track.label">
          <span v-if="!tier[track.rewards].length">—</span>
          <RestaurantReward
            v-for="(reward, index) in tier[track.rewards]" :key="index" class="reward" :reward="reward"
            :claimed="tier[track.claimed]" :locked="track.rewards === 'paidRewards' && !pass.unlocked"
          />
        </div>
      </div>
    </div>
  </ActionConfirmDialog>
</template>

<style scoped>
.pass-row,
.pass-empty {
  font-size: var(--ui-font-size-tiny-12);
  color: var(--ui-muted);
}
.pass-row {
  display: grid;
  grid-template-columns: 48px repeat(2, minmax(0, 1fr));
  align-items: center;
  gap: var(--ui-content-vertical-gap);
  padding-inline: var(--ui-main-card-inset);
  text-align: center;
}
.pass-head {
  margin-inline: var(--ui-main-card-inset);
}
.pass-list {
  display: flex;
  flex-direction: column;
  gap: var(--ui-card-grid-gap);
  padding-inline: var(--ui-main-card-inset);
  max-height: min(65vh, 100dvh - 175px);
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--ui-muted) transparent;
}
.milestone {
  padding-block: 6px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
}
.milestone.claimed {
  border-color: var(--ui-primary);
}
.level b {
  display: block;
  color: var(--ui-ink);
  font-size: var(--ui-font-size-small-13);
  font-variant-numeric: tabular-nums;
}
.level span {
  color: var(--ui-primary);
}
.rewards {
  display: grid;
  gap: var(--ui-content-vertical-gap);
}
.reward {
  --reward-icon-size: 32px;
  column-gap: var(--ui-content-vertical-gap);
  padding: 4px;
}
.pass-empty {
  text-align: center;
}
</style>
