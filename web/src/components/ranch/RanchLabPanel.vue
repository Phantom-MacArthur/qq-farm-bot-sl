<script setup lang="ts">
import { NButton } from 'naive-ui/es/button'
import { storeToRefs } from 'pinia'
import { computed } from 'vue'
import { useRanchActions, useRanchLoader } from '@/components/ranch/ranch-shared'
import RanchGate from '@/components/ranch/RanchGate.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import { useRanchStore } from '@/stores/ranch'

const { state, loading } = storeToRefs(useRanchStore())
const { refresh } = useRanchLoader('lab')
const { disabled, request } = useRanchActions()

const labFacility = computed<any>(() => (state.value?.facilities || [])
  .find((facility: any) => Number(facility.moduleType) === 10))
const lab = computed<any>(() => state.value?.lab || null)
const animals = computed<any[]>(() => lab.value?.animals || [])
const remaining = computed(() => Number(lab.value?.remaining) || 0)
const total = computed(() => Number(lab.value?.freeTotal || 0) + Number(lab.value?.paidTotal || 0))
const requiredLevel = computed(() => lab.value?.requiredLevel ?? 26)
const expired = computed(() => {
  const reset = Number(lab.value?.resetTimeMs)
  return reset > 0 && reset <= Number(state.value?.serverTime || Date.now())
})
const refreshText = computed(() => {
  const days = (lab.value?.refreshWeekdays || []).map((day: number) => '日一二三四五六'[day]).filter(Boolean)
  return days.length ? `每周${days.join('、周')}刷新` : ''
})
const resetText = computed(() => {
  const time = Number(lab.value?.resetTimeMs) || 0
  if (!time)
    return '--'
  const date = new Date(time)
  return `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
})

const balances = computed(() => new Map<number, bigint>((state.value?.currencies || [])
  .map((item: any) => [Number(item.id), BigInt(item.count ?? 0)])))

function isShort(cost: any) {
  return (balances.value.get(Number(cost.id)) ?? 0n) < BigInt(cost.count ?? 0)
}

function researchBlockReason(animal: any) {
  if (animal.available === false)
    return `${animal.requiredLevel} 级解锁`
  if (expired.value)
    return '待刷新'
  if (remaining.value <= 0 || !animal.costItems?.length)
    return '次数用完'
  const missing = animal.costItems.find(isShort)
  return missing ? `${missing.name}不足` : ''
}

function unlock() {
  if (labFacility.value?.canActivate)
    void request('activateFacility', { facilityId: labFacility.value.id })
}

function research(animal: any) {
  if (!researchBlockReason(animal))
    void request('research', { animalId: animal.id })
}
</script>

<template>
  <div class="personal-panel">
    <RanchGate @retry="refresh">
      <div class="lab-bar">
        <div class="lab-bar__title">
          <span class="lab-bar__icon" aria-hidden="true"><span class="i-carbon-chemistry" /></span>
          <div>
            <strong>{{ labFacility?.name || '动物培育所' }}</strong>
            <small v-if="lab?.active">
              剩余 {{ remaining }}/{{ total }}<template v-if="refreshText"> · {{ refreshText }}</template>
            </small>
          </div>
        </div>
        <RefreshButton title="刷新培育所" :loading="loading" @click="refresh" />
      </div>

      <EmptyState
        v-if="!labFacility && !loading"
        title="尚未找到动物培育所"
        description="请在牧场中解锁动物培育所后再查看"
        icon="i-carbon-chemistry"
      />

      <section v-else-if="labFacility && !labFacility.active" class="lab-card lab-unlock">
        <div class="lab-unlock__info">
          <h3>{{ labFacility.name }}</h3>
          <span v-if="!labFacility.canActivate" class="lab-note">
            {{ state?.level < requiredLevel ? `牧场 ${requiredLevel} 级解锁（当前 ${state.level} 级）` : '当前状态暂不可解锁，请先在游戏内确认' }}
          </span>
        </div>
        <NButton type="primary" :disabled="disabled || !labFacility.canActivate" @click="unlock">
          解锁{{ labFacility.name }}
        </NButton>
      </section>

      <template v-else>
        <div class="lab-stats">
          <div class="lab-stat">
            <span>松果次数</span>
            <strong>{{ lab?.freeRemaining ?? 0 }}/{{ lab?.freeTotal ?? 0 }}</strong>
          </div>
          <div class="lab-stat">
            <span>点券次数</span>
            <strong>{{ lab?.paidRemaining ?? 0 }}/{{ lab?.paidTotal ?? 0 }}</strong>
          </div>
          <div class="lab-stat">
            <span>下次刷新</span>
            <strong>{{ resetText }}</strong>
          </div>
        </div>

        <section class="lab-section">
          <header class="lab-section__head">
            <div>
              <span>可培育动物</span>
              <strong>{{ animals.length }} 种闪耀幼崽</strong>
            </div>
          </header>
          <div class="lab-animal-grid">
            <article v-for="animal in animals" :key="animal.id" class="lab-animal">
              <div class="lab-animal__head">
                <img :src="animal.image" :alt="animal.shineName">
                <div class="min-w-0 flex-1">
                  <h3>{{ animal.name }} <small v-if="animal.layer">{{ animal.layer }}品</small></h3>
                  <span>获得 {{ animal.shineName }} ×1</span>
                </div>
              </div>
              <div class="lab-animal__foot">
                <div v-if="animal.costItems?.length" class="lab-animal__cost">
                  <span v-for="cost in animal.costItems" :key="cost.id" :class="{ 'is-short': isShort(cost) }">
                    <img :src="cost.image" :alt="cost.name" loading="lazy">{{ cost.name }} ×{{ cost.count }}
                  </span>
                </div>
                <span v-else class="lab-note">本周次数已用完</span>
                <NButton type="primary" size="small" :disabled="disabled || !!researchBlockReason(animal)" @click="research(animal)">
                  {{ researchBlockReason(animal) || '培育' }}
                </NButton>
              </div>
            </article>
          </div>
        </section>

      </template>
    </RanchGate>
  </div>
</template>

<style scoped>
.lab-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.lab-bar__title {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.lab-bar__icon {
  display: grid;
  width: 40px;
  height: 40px;
  flex: none;
  place-items: center;
  border-radius: 12px;
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
  font-size: var(--ui-font-size-large-20);
}

.lab-bar__title strong {
  display: block;
  color: var(--ui-ink);
  font-size: var(--ui-font-size-large-15);
}

.lab-bar__title small {
  display: block;
  margin-top: 2px;
  color: var(--ui-subtle);
  font-size: var(--ui-font-size-tiny-12);
}

.lab-card {
  padding: 18px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface);
  box-shadow: inset 0 1px 0 var(--glass-highlight), var(--ui-shadow-sm);
}

.lab-unlock {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}

.lab-unlock__info h3 {
  margin: 0 0 6px;
  color: var(--ui-ink);
  font-size: var(--ui-font-size-large-18);
}

.lab-unlock__info p {
  margin: 0;
  color: var(--ui-muted);
  font-size: var(--ui-font-size-small-13);
}

.lab-note {
  display: block;
  margin-top: 8px;
  color: var(--ui-warning);
  font-size: var(--ui-font-size-tiny-12);
}

.lab-stats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 180px), 1fr));
  gap: 12px;
}

.lab-stat {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 14px 16px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface);
}

.lab-stat span {
  color: var(--ui-subtle);
  font-size: var(--ui-font-size-tiny-12);
}

.lab-stat strong {
  color: var(--ui-ink);
  font-size: var(--ui-font-size-large-20);
  font-variant-numeric: tabular-nums;
}

.lab-section {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.lab-section__head span {
  display: block;
  color: var(--ui-subtle);
  font-size: var(--ui-font-size-tiny-12);
}

.lab-section__head strong {
  color: var(--ui-ink);
  font-size: var(--ui-font-size-large-15);
}

.lab-animal-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 250px), 1fr));
  gap: 14px;
}

.lab-animal {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 16px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface);
  box-shadow: inset 0 1px 0 var(--glass-highlight), var(--ui-shadow-sm);
}

.lab-animal__head {
  display: flex;
  align-items: center;
  gap: 12px;
}

.lab-animal__head img {
  width: 56px;
  height: 56px;
  flex: none;
  object-fit: contain;
}

.lab-animal__head h3 {
  margin: 0;
  color: var(--ui-ink);
  font-size: var(--ui-font-size-large-15);
}

.lab-animal__head h3 small {
  margin-left: 4px;
  padding: 1px 6px;
  border-radius: 999px;
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
  font-size: var(--ui-font-size-tiny-11);
  font-weight: 500;
}

.lab-animal__head span {
  display: block;
  margin-top: 2px;
  color: var(--ui-subtle);
  font-size: var(--ui-font-size-tiny-12);
}

.lab-animal__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: auto;
}

.lab-animal__cost {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 10px;
  color: var(--ui-muted);
  font-size: var(--ui-font-size-tiny-12);
  font-variant-numeric: tabular-nums;
}

.lab-animal__cost span {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}

.lab-animal__cost img {
  width: 20px;
  height: 20px;
  object-fit: contain;
}

.lab-animal__cost .is-short {
  color: var(--ui-danger);
}

.lab-animal p {
  margin: 0;
  color: var(--ui-muted);
  font-size: var(--ui-font-size-small-13);
  line-height: 1.6;
}

.lab-footnote {
  margin: 0;
  color: var(--ui-subtle);
  font-size: var(--ui-font-size-tiny-12);
}
</style>
