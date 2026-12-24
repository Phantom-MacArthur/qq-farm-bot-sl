<script setup lang="ts">
import { NButton } from 'naive-ui/es/button'
import { NPopover } from 'naive-ui/es/popover'
import { storeToRefs } from 'pinia'
import { computed, ref } from 'vue'
import { formatCount, formatDuration, RANCH_IMAGE, sortFacilities, useRanchActions, useRanchClock, useRanchLoader } from '@/components/ranch/ranch-shared'
import ActionConfirmDialog from '@/components/ActionConfirmDialog.vue'
import CommerceItemImage from '@/components/commerce/CommerceItemImage.vue'
import TradeQuantityInput from '@/components/commerce/TradeQuantityInput.vue'
import RanchGate from '@/components/ranch/RanchGate.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import { useRanchStore } from '@/stores/ranch'

const { state } = storeToRefs(useRanchStore())
const { refresh } = useRanchLoader('facilities')
const { disabled, request } = useRanchActions()
const { serverNow, remainingSeconds } = useRanchClock()

const facilities = computed<any[]>(() => sortFacilities(state.value?.facilities || []))
const grass = computed(() => Number(state.value?.grass) || 0)
const hourglass = computed(() => Number(state.value?.hourglassSeconds) || 0)
const labWeeklyTotal = 6
const labRemaining = computed(() => {
  const lab = state.value?.lab
  return lab?.active ? Math.max(0, labWeeklyTotal - Number(lab.freeUsed) - Number(lab.paidUsed)) : null
})
const grassTargetId = ref<string | null>(null)
const grassTarget = computed(() => facilities.value.find(facility => String(facility.id) === grassTargetId.value))
const grassCount = ref(1)
const grassMax = computed(() => {
  const target = grassTarget.value
  return target?.feed ? Math.max(0, Math.floor(Math.min(grass.value, target.capacity - target.feed.count, 2147483647))) : 0
})
const refreshing = ref(false)

async function refreshManually() {
  refreshing.value = true
  try {
    await refresh()
  }
  finally {
    refreshing.value = false
  }
}

function facilityIcon(f: any) {
  return f.feed ? 'i-carbon-wheat' : f.ranch ? 'i-carbon-home' : 'i-carbon-building'
}
function upgradeDuration(seconds: number) {
  const minutes = Math.ceil((Number(seconds) || 0) / 60)
  return `${Math.floor(minutes / 60)}h${minutes % 60}min`
}
function meter(f: any) {
  if (f.ranch)
    return { label: '动物', value: `${f.ranch.count} / ${f.ranch.capacity}`, percent: f.ranch.capacity ? f.ranch.count / f.ranch.capacity * 100 : 0 }
  if (f.feed)
    return { label: '牧草', value: `${f.feed.count} / ${f.capacity}`, percent: f.capacity ? f.feed.count / f.capacity * 100 : 0 }
  return { label: '容量', value: String(f.capacity), percent: 0 }
}
function upgradeDone(f: any) {
  const end = Number(f.upgradeEndTime)
  return f.upgradeState === 2 || end * (end < 1e11 ? 1000 : 1) <= serverNow.value
}
function accelerate(f: any) {
  const seconds = Math.min(hourglass.value, remainingSeconds(f.upgradeEndTime))
  if (seconds > 0)
    void request('speedUpUpgrade', { facilityId: f.id, seconds })
}

function openGrassDialog(facilityId: string) {
  grassCount.value = 1
  grassTargetId.value = String(facilityId)
}

function setGrassCount(count: number) {
  grassCount.value = Math.max(1, Math.min(grassMax.value, Math.trunc(count) || 1))
}

function submitGrass() {
  const facility = grassTarget.value
  const count = grassCount.value
  if (!facility || disabled.value || count > grassMax.value)
    return
  grassTargetId.value = null
  void request('addGrass', { facilityId: facility.id, count }, {
    costItems: [{ id: 7001, count: String(count) }],
    rewards: [],
  })
}
</script>

<template>
  <div class="page-card-surface panel-scroll-layout facility-panel margin-shell"><span class="margin-content">
    <div class="facility-bar panel-titlebar panel-titlebar--flush margin-shell"><span class="margin-content">
        <span class="facility-bar__stock"><img :src="RANCH_IMAGE(7001)" alt=""><b>{{ formatCount(state?.grass ?? 0) }}</b></span>
        <div class="page-toolbar__actions">
          <RefreshButton label="刷新设施" :loading="refreshing" :disabled="disabled" @click="refreshManually" />
        </div>
      </span></div>

    <div class="panel-scroll-body panel-end-space">
      <RanchGate @retry="refresh">
      <div class="facility-list panel-list has-divider">
        <article v-for="f in facilities" :key="f.id" class="facility margin-shell"><span class="margin-content">
          <header class="facility__head">
            <span class="facility__icon" aria-hidden="true"><span :class="facilityIcon(f)" /></span>
            <div class="min-w-0 flex-1">
              <h3>{{ f.name }}</h3>
              <small v-if="f.moduleType !== 10" class="facility__level">(Lv.{{ f.active ? f.level : 0 }})</small>
            </div>
            <span v-if="f.active && f.upgradeState" class="facility__badge is-busy">升级中</span>
          </header>

          <div v-if="f.moduleType === 10" class="facility__meter">
            <template v-if="f.active">
              <div class="facility__meter-labels">
                <span>本周剩余培育次数</span><b>{{ labRemaining ?? '—' }}/{{ labWeeklyTotal }}</b>
              </div>
              <div class="facility__track ui-progress-track" aria-hidden="true">
                <i :style="{ width: `${(labRemaining ?? 0) / labWeeklyTotal * 100}%` }" />
              </div>
            </template>
            <p v-else class="facility__note">
              {{ f.canActivate ? '待巡查自动解锁' : `牧场 ${state?.lab?.requiredLevel ?? 26} 级后，设施就绪时自动解锁` }}
            </p>
          </div>
          <div v-else-if="f.active" class="facility__meter">
            <div class="facility__meter-labels">
              <span>{{ meter(f).label }}</span><b>{{ meter(f).value }}</b>
            </div>
            <div class="facility__track ui-progress-track" aria-hidden="true">
              <i :style="{ width: `${Math.min(100, meter(f).percent)}%` }" />
            </div>
            <p v-if="f.next" class="facility__note facility__next">
              <span>下一级: 容量{{ f.capacity }}→{{ f.next.capacity }}</span>
              <span>升级时间: {{ upgradeDuration(f.next.durationSec) }}</span>
            </p>
            <p v-else-if="!f.upgradeState" class="facility__note">已满级</p>
            <p v-if="f.feed && String(f.feed.remainingSec) !== '-1'" class="facility__note">
              预计可供 {{ formatDuration(f.feed.remainingSec) }}
            </p>
            <p v-if="f.upgradeState" class="facility__note is-busy">
              {{ upgradeDone(f) ? '升级已完成，等待确认' : `剩余 ${formatDuration(remainingSeconds(f.upgradeEndTime))}` }}
            </p>
          </div>

          <div v-else class="facility__meter">
            <p class="facility__note">
              {{ f.moduleType === 7 ? (f.canActivate ? '待巡查自动解锁' : '牧场 21 级后，设施就绪时自动解锁') : '等待牧场开放' }}
            </p>
          </div>

          <footer v-if="f.moduleType !== 10 && f.active" class="facility__foot">
            <NButton v-if="f.feed" size="small" secondary :disabled="disabled || f.feed.count >= f.capacity || grass < 1" @click="openGrassDialog(f.id)">
              <span class="inline-flex items-center gap-0.5"><span class="i-carbon-add" aria-hidden="true" />补充牧草</span>
            </NButton>
            <NButton v-if="f.upgradeState && !upgradeDone(f)" size="small" secondary :disabled="disabled || hourglass < 1" @click="accelerate(f)">
              沙漏加速
            </NButton>
            <NButton v-else-if="f.upgradeState" size="small" type="primary" :disabled="disabled" @click="request('completeUpgrade', { facilityId: f.id })">
              完成升级
            </NButton>
            <NPopover v-else-if="f.next" trigger="hover" placement="top" :flip="true">
              <template #trigger>
                <span class="facility__trigger" tabindex="0">
                  <NButton size="small" :type="f.next.available ? 'primary' : 'default'" :secondary="!f.next.available" :disabled="disabled || !f.next.available" @click="request('upgrade', { facilityId: f.id })">
                    <span class="inline-flex items-center gap-0.5"><span class="i-carbon-upgrade" aria-hidden="true" />升级</span>
                  </NButton>
                </span>
              </template>
              <div class="facility__hint">
                <b>升级至 (Lv.{{ f.next.level }})</b>
                <span>容量 {{ f.capacity }} → {{ f.next.capacity }}</span>
                <span v-if="f.next.requiredLevel" :class="{ 'is-unmet': Number(state?.level) < f.next.requiredLevel }">当前 (Lv.{{ state?.level }}) / 需要 (Lv.{{ f.next.requiredLevel }})</span>
                <span v-for="cost in f.next.costs" :key="cost.id">{{ cost.name }} × {{ formatCount(cost.count) }}</span>
                <span>升级时间 {{ upgradeDuration(f.next.durationSec) }}</span>
              </div>
            </NPopover>
          </footer>
        </span></article>
      </div>
      </RanchGate>
    </div>

    <ActionConfirmDialog
      :show="!!grassTarget"
      :title="`为${grassTarget?.name || ''}补充牧草`"
      :disabled="disabled || grassCount > grassMax"
      @cancel="grassTargetId = null"
      @confirm="submitGrass"
    >
      <div class="grass-preview">
        <CommerceItemImage :src="RANCH_IMAGE(7001)" alt="牧草" size="sm" />
      </div>
      <div class="grass-quantity">
        <span>数量</span>
        <TradeQuantityInput
          :count="grassCount"
          :max="grassMax"
          :disabled="disabled"
          label="牧草数量"
          @change="setGrassCount"
        />
      </div>
    </ActionConfirmDialog>
  </span></div>
</template>

<style scoped>
.grass-preview,
.grass-quantity {
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: var(--ui-font-size-tiny-12);
}

.grass-preview {
  justify-content: center;
}

.grass-preview :deep(.item-image) {
  width: 42px;
  height: 42px;
  border: 0;
}

.grass-quantity {
  justify-content: space-between;
}

.facility-panel {
  --inset-top: 0; --inset-right: 0; --inset-bottom: 0; --inset-left: 0;
  overflow: clip;
}

.facility-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.facility-bar__stock {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--ui-muted);
  font-size: var(--ui-font-size-small-13);
}

.facility-bar__stock img {
  width: 20px;
  height: 20px;
  object-fit: contain;
}

.facility-bar__stock b {
  color: var(--ui-ink);
  font-variant-numeric: tabular-nums;
}

.facility-list {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr) max-content;
  column-gap: 12px;
}

.facility {
  grid-column: 1 / -1;
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr) max-content;
  grid-template-columns: subgrid;
  align-items: center;
  gap: 12px;
}

.facility > * {
  min-width: 0;
}

.facility:last-child {
  --inset-bottom: 0px;
}



@media (max-width: 700px) {
  .facility-list {
    grid-template-columns: minmax(0, 1fr);
  }

  .facility {
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
  }
}

.facility__head {
  display: flex;
  align-items: center;
  gap: 12px;
}

.facility__icon {
  display: grid;
  width: 40px;
  height: 40px;
  flex: none;
  place-items: center;
  border-radius: 12px;
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
  font-size: var(--ui-font-size-large-15);
}

.facility__head h3 {
  margin: 0;
  color: var(--ui-ink);
  font-size: var(--ui-font-size-large-15);
  font-weight: var(--fw-400);
}

.facility__level {
  display: block;
  padding-block-start: 4px;
  color: var(--ui-subtle);
  font-size: var(--ui-font-size-tiny-12);
  font-weight: var(--fw-400);
}

.facility__badge {
  flex: none;
  padding: 1px 8px;
  border-radius: 999px;
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
  font-size: var(--ui-font-size-tiny-12);
  line-height: 20px;
}

.facility__badge.is-busy {
  color: var(--ui-warning);
  background: var(--ui-warning-soft);
}

.facility__meter-labels {
  display: flex;
  justify-content: space-between;
  padding-block-end: 6px;
  color: var(--ui-muted);
  font-size: var(--ui-font-size-tiny-12);
}

.facility__meter-labels b {
  color: var(--ui-ink);
  font-weight: var(--fw-400);
  font-variant-numeric: tabular-nums;
}

.facility__track {
  height: 8px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--ui-surface-soft);
}

.facility__track i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, #9fd17d, var(--ui-primary));
  transition: width 0.4s ease;
}

.facility__note {
  padding-block-start: 6px;
  color: var(--ui-subtle);
  font-size: var(--ui-font-size-tiny-12);
}

.facility__next {
  display: flex;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 4px 12px;
}

.facility__next > :last-child {
  flex-grow: 1;
  text-align: end;
}

.facility__hint {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-width: min(320px, calc(100vw - 48px));
  overflow-wrap: anywhere;
}

.facility__trigger {
  display: inline-flex;
}

.is-unmet,
.facility__note.is-busy {
  color: var(--ui-warning);
}

.facility__foot {
  grid-column: -2 / -1;
  grid-row: 1;
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  flex-wrap: wrap;
  align-self: center;
}

@media (max-width: 700px) {
  .facility__foot {
    grid-row: auto;
  }
}

.facility-list :is(h3, b, small, .n-button),
.facility__hint b {
  font-weight: var(--fw-400) !important;
}

.facility__foot:empty {
  display: none;
}
</style>
