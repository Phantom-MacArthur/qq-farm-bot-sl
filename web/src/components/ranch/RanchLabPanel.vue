<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed } from 'vue'
import CommerceItemImage from '@/components/commerce/CommerceItemImage.vue'
import BookTile from '@/components/illustrated/BookTile.vue'
import { formatCount, useRanchActions, useRanchLoader } from '@/components/ranch/ranch-shared'
import RanchGate from '@/components/ranch/RanchGate.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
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
const requiredLevel = computed(() => lab.value?.requiredLevel ?? 26)
const expired = computed(() => {
  const reset = Number(lab.value?.resetTimeMs)
  return reset > 0 && reset <= Number(state.value?.serverTime || Date.now())
})
const resetText = computed(() => {
  const time = Number(lab.value?.resetTimeMs) || 0
  if (!time)
    return '--'
  const date = new Date(time)
  return `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
})

const quotas = computed(() => [
  { id: 1008, name: '松果', remaining: lab.value?.freeRemaining, total: lab.value?.freeTotal },
  { id: 1002, name: '点券', remaining: lab.value?.paidRemaining, total: lab.value?.paidTotal },
].map(quota => ({
  ...quota,
  image: state.value?.currencies?.find((item: any) => Number(item.id) === quota.id)?.image,
  count: lab.value?.active ? `${quota.remaining ?? 0}/${quota.total ?? 0}` : '—',
})))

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
  return ''
}

function researchLabel(animal: any) {
  const reason = researchBlockReason(animal)
  const details = reason || animal.costItems.map((cost: any) => `${cost.name} ${formatCount(cost.count)}${isShort(cost) ? '（余额不足）' : ''}`).join('、')
  return `培育${animal.shineName}：${details}`
}

function research(animal: any) {
  if (!researchBlockReason(animal) && !animal.costItems.some(isShort))
    void request('research', { animalId: animal.id })
}
</script>

<template>
  <section class="page-card-surface panel-scroll-layout margin-shell" aria-label="动物培育">
    <div class="margin-content">
      <header class="panel-titlebar panel-titlebar--flush margin-shell">
        <div class="margin-content">
          <div class="lab-quota" aria-label="剩余培育次数">
            <span v-for="quota in quotas" :key="quota.id" class="lab-currency lab-currency--quota" :title="`${quota.name}次数 ${quota.count}`">
              <CommerceItemImage :src="quota.image" :alt="`${quota.name}次数`" size="sm" />
              <span>{{ quota.count }}</span>
            </span>
          </div>
          <div class="page-toolbar__actions lab-refresh">
            <span>下次刷新 {{ resetText }}</span>
            <RefreshButton title="刷新动物培育" :loading="loading" @click="refresh" />
          </div>
        </div>
      </header>

      <div class="lab-body panel-scroll-body">
        <RanchGate @retry="refresh">
          <EmptyState
            v-if="!labFacility && !loading"
            bare
            title="动物培育尚未开放"
            description="牧场达到等级要求后，巡查时自动解锁"
            icon="i-carbon-chemistry"
          />

          <EmptyState
            v-else-if="labFacility && !labFacility.active"
            bare
            title="动物培育尚未解锁"
            :description="Number(state?.level) < requiredLevel ? `牧场 ${requiredLevel} 级后自动解锁（当前 ${state?.level} 级）` : '设施就绪后，牧场巡查时自动解锁'"
            icon="i-carbon-locked"
          />

          <template v-else-if="lab?.active">
            <EmptyState v-if="!animals.length" bare title="暂无培育项目" icon="i-carbon-pet-image-o" />
            <div v-else class="lab-grid" role="region" aria-label="闪耀幼崽培育列表">
              <BookTile
                v-for="animal in animals"
                :key="animal.id"
                :name="animal.shineName"
                :image="animal.image"
                fit-visible-pixels
                class="lab-tile"
              >
                <template #extra>
                  <div class="lab-animal-meta">{{ animal.name }}<template v-if="animal.layer"> · {{ animal.layer }} 品</template></div>
                  <BaseButton
                    class="lab-purchase"
                    :variant="researchBlockReason(animal) || animal.costItems?.some(isShort) ? 'secondary' : 'primary'"
                    :disabled="disabled || !!researchBlockReason(animal) || animal.costItems?.some(isShort)"
                    :aria-label="researchLabel(animal)"
                    @click="research(animal)"
                  >
                    <template v-if="researchBlockReason(animal)">
                      {{ researchBlockReason(animal) }}
                    </template>
                    <span v-for="cost in researchBlockReason(animal) ? [] : animal.costItems" :key="cost.id" class="lab-purchase__cost" :class="{ 'is-short': isShort(cost) }">
                      <CommerceItemImage :src="cost.image" alt="" size="sm" />
                      <span>{{ formatCount(cost.count) }}</span>
                    </span>
                  </BaseButton>
                </template>
              </BookTile>
            </div>
          </template>
        </RanchGate>
      </div>
    </div>
  </section>
</template>

<style scoped>
.lab-quota {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  color: var(--ui-muted);
  font-size: var(--ui-font-size-small-13);
}

.lab-refresh,
.lab-animal-meta {
  color: var(--ui-muted);
  font-size: var(--ui-font-size-tiny-12);
}

.lab-body:not(:has(> .offline-state)) {
  padding: var(--ui-main-card-inset);
  padding-block-end: 12px;
}

.lab-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 190px), 1fr));
  gap: 12px;
}

.lab-purchase {
  width: 100%;
}

.lab-purchase__cost + .lab-purchase__cost {
  margin-inline-start: 16px;
}

.lab-purchase__cost {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-variant-numeric: tabular-nums;
}

.lab-purchase__cost.is-short {
  color: var(--ui-danger);
}

.lab-purchase__cost :deep(.item-image) {
  width: 18px;
  height: 18px;
  border: 0;
  background: transparent;
}

.lab-currency {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding-inline: 5px 8px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-control);
  color: var(--ui-ink);
  background: var(--ui-surface);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.lab-currency--quota {
  height: 34px;
  color: var(--ui-muted);
  font-size: var(--ui-font-size-tiny-12);
}

.lab-currency :deep(.item-image) {
  width: 20px;
  height: 20px;
  border: 0;
  background: transparent;
}

.lab-currency--quota :deep(.item-image) {
  width: 24px;
  height: 24px;
}

.lab-tile > :deep(.margin-content) {
  row-gap: 12px;
  padding-block: 12px;
}

.lab-tile :deep(.book-tile__well-spacing) {
  place-items: center;
  padding: 0;
}

.lab-tile :deep(.book-tile__well),
.lab-tile :deep(.book-tile__fitted-image) {
  width: 46px;
  height: 46px;
}

.lab-tile :deep(.book-tile__fitted-image) {
  border: 0;
}
</style>
