<script setup lang="ts">
import BaseInput from '@/components/ui/BaseInput.vue'
import type { QingMeiActivityDto } from '@/stores/activity-center'
import { computed, ref, watch } from 'vue'

const props = defineProps<{
  activity: QingMeiActivityDto | null
  pendingSeed: boolean
  pendingStart: boolean
  pendingContinue: boolean
  pendingSell: boolean
}>()

const emit = defineEmits<{
  claimSeed: []
  start: [ingredients: Array<{ uid: string, count: number }>]
  continue: []
  settle: []
}>()

const selectedUids = ref<Set<string>>(new Set())
const ingredientCounts = ref<Record<string, number>>({})
const ingredients = computed(() => props.activity?.ingredients || [])
const selectedIngredients = computed(() => ingredients.value
  .filter(item => selectedUids.value.has(item.uid))
  .map(item => ({ uid: item.uid, count: ingredientCounts.value[item.uid] || 1 })))
const allSelected = computed(() => ingredients.value.length > 0 && selectedUids.value.size === ingredients.value.length)
const selectedTotal = computed(() => selectedIngredients.value.reduce((sum, item) => sum + item.count, 0))
const busy = computed(() => props.pendingSeed || props.pendingStart || props.pendingContinue || props.pendingSell)
const quotes = computed(() => (props.activity?.quoteTotals || []).map((total, index) => ({
  index: index + 1,
  unitPrice: props.activity?.quotePrices[index] || '0',
  total,
})))
const seed = computed(() => props.activity?.dailySeed?.reward || null)
const seedCount = computed(() => seed.value?.count || '24')

function mutantTypeLabel(item: { mutantTypeNames?: string[], mutantTypes?: string[] }) {
  if (item.mutantTypeNames?.length)
    return item.mutantTypeNames.join('+')
  if (item.mutantTypes?.length)
    return item.mutantTypes.join('+')
  return ''
}

watch(ingredients, (items) => {
  const availableUids = new Set(items.map(item => item.uid))
  selectedUids.value = new Set([...selectedUids.value].filter(uid => availableUids.has(uid)))
  const nextCounts: Record<string, number> = {}
  for (const item of items)
    nextCounts[item.uid] = Math.max(1, Math.min(ingredientCounts.value[item.uid] || Number(item.count) || 1, Number(item.count) || 1))
  ingredientCounts.value = nextCounts
}, { immediate: true })

function toggleIngredient(uid: string) {
  const next = new Set(selectedUids.value)
  if (next.has(uid))
    next.delete(uid)
  else next.add(uid)
  selectedUids.value = next
}

function toggleAll() {
  selectedUids.value = allSelected.value ? new Set() : new Set(ingredients.value.map(item => item.uid))
}

function setCount(uid: string, value: unknown) {
  const item = ingredients.value.find(entry => entry.uid === uid)
  const maximum = Math.max(1, Number(item?.count || 1))
  ingredientCounts.value = { ...ingredientCounts.value, [uid]: Math.max(1, Math.min(Math.trunc(Number(value) || 1), maximum)) }
}

function itemCount(uid: string) {
  return ingredientCounts.value[uid] || 1
}
</script>

<template>
  <div class="qingmei-page">
    <section v-if="activity" class="qingmei-panel balance-panel">
      <div class="ingredient">
        <img v-if="activity.ingredient.image" :src="activity.ingredient.image" alt="黑布林">
        <div>
          <span>我的材料 · 黑布林</span>
          <strong>{{ activity.balanceKnown ? activity.balance : '--' }}</strong>
        </div>
      </div>
      <div class="ingredient">
        <img v-if="seed?.image" :src="seed.image" alt="">
        <div>
          <span>今日种子</span>
          <strong>黑布林种子 ×{{ seedCount }}</strong>
        </div>
      </div>
      <div class="ingredient" v-if="activity.rewardBalanceKnown">
        <img v-if="activity.rewardItem?.image" :src="activity.rewardItem.image" alt="">
        <div><span>金豆豆</span><strong>{{ Number(activity.rewardBalance).toLocaleString() }}</strong></div>
      </div>
      <button
        type="button"
        class="seed-button"
        :disabled="busy || activity.dailySeed?.claimed"
        @click="emit('claimSeed')"
      >
        {{ activity.dailySeed?.claimed ? '今日已领取' : '领取今日黑布林种子' }}
      </button>
    </section>

    <section v-if="activity" class="qingmei-panel brew-panel">
      <div class="section-heading">
        <div>
          <span>本轮酿造</span>
          <strong :class="{ 'brew-not-started': !activity.currentRound }">{{ activity.currentRound ? `第 ${activity.currentRound}/${activity.maxRounds} 轮` : '尚未开始' }}</strong>
        </div>
      </div>

      <div v-if="!activity.started" class="brew-setup">
        <div class="setup-heading">
          <span class="setup-label">选择酿造原料</span><button type="button" :disabled="busy || ingredients.length === 0" @click="toggleAll">
            {{ allSelected ? '取消全选' : '全选' }}
          </button>
        </div>
        <div class="ingredient-list">
          <div v-for="item in ingredients" :key="item.key" class="ingredient-choice" :class="{ selected: selectedUids.has(item.uid) }">
            <button type="button" class="ingredient-toggle" :disabled="busy" :aria-pressed="selectedUids.has(item.uid)" @click="toggleIngredient(item.uid)">
              <img v-if="item.image" :src="item.image" alt="">
              <span><strong>{{ item.name || '黑布林果实' }}</strong><small>UID {{ item.uid }} · 背包拥有 ×{{ item.count }}<template v-if="mutantTypeLabel(item)"> · 变异 {{ mutantTypeLabel(item) }}</template></small></span>
              <span class="selection-mark"><span v-if="selectedUids.has(item.uid)" class="i-carbon-checkmark" /></span>
            </button>
            <div class="count-control">
              <BaseInput
                type="number" class="w-16" :model-value="itemCount(item.uid)" :min="1" :max="Number(item.count)" :precision="0"
                :input-props="{ inputmode: 'numeric' }" :disabled="busy || !selectedUids.has(item.uid)"
                aria-label="使用数量" @update:model-value="setCount(item.uid, $event)"
              />
              <button type="button" class="maximum-button" :disabled="busy || !selectedUids.has(item.uid) || itemCount(item.uid) >= Number(item.count)" @click="setCount(item.uid, item.count)">
                全部
              </button>
            </div>
          </div>
        </div>
        <div class="start-controls">
          <span>已选 {{ selectedIngredients.length }} 组，共 {{ selectedTotal }} 个</span>
          <button type="button" :disabled="busy || selectedIngredients.length === 0 || !activity.actions.start.enabled" @click="emit('start', selectedIngredients)">
            开始酿造
          </button>
        </div>
      </div>

      <template v-else>
        <div class="quote-grid">
          <div
            v-for="quote in quotes"
            :key="quote.index"
            class="quote"
          >
            <span>第 {{ quote.index }} 轮</span>
            <strong>{{ Number(quote.total).toLocaleString() }} 金豆豆</strong>
            <small>单价 {{ quote.unitPrice }}</small>
          </div>
          <div v-for="index in Math.max(0, activity.maxRounds - quotes.length)" :key="`pending-${index}`" class="quote pending">
            <span>第 {{ quotes.length + index }} 轮</span>
            <strong>待酿造</strong>
          </div>
        </div>
        <div class="brew-actions">
          <button type="button" class="continue-button" :disabled="busy || !activity.actions.continue.enabled" @click="emit('continue')">
            继续酿造
          </button>
          <button type="button" class="sell-button" :disabled="busy || !activity.actions.settle.enabled" @click="emit('settle')">
            <div class="i-carbon-share" />
            分享出售（1.5倍）
          </button>
        </div>
      </template>
    </section>

    <section v-if="activity?.rules.paragraphs.length" class="qingmei-rules">
      <h2>{{ activity.rules.title || '活动说明' }}</h2>
      <p v-for="line in activity.rules.paragraphs" :key="line">
        {{ line }}
      </p>
    </section>

    <div v-else-if="!activity" class="qingmei-empty">
      当前账号没有进行中的琼酿活动
    </div>
  </div>
</template>

<style scoped>
.qingmei-page {
  min-height: 100%;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 12px;
  color: var(--ui-ink);
  background: transparent;
}
.qingmei-panel {
  padding: 12px;
  border: 1px solid var(--ui-border);
  border-radius: 14px;
  background: var(--ui-surface);
  box-shadow: var(--ui-shadow-sm);
}
.balance-panel {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.ingredient {
  display: flex;
  align-items: center;
  gap: 10px;
}
.ingredient img {
  width: 48px;
  height: 48px;
  object-fit: contain;
}
.ingredient div,
.section-heading div {
  display: flex;
  flex-direction: column;
}
.ingredient span,
.section-heading span {
  color: var(--ui-muted);
  font-size: var(--ui-font-size-tiny-12);
}
.ingredient strong {
  font-size: var(--ui-font-size-tiny-12);
}
.seed-button,
.start-controls button,
.brew-actions button {
  min-height: var(--ui-content-item-control-height-30);
  padding: 0 13px;
  border: 0;
  border-radius: 10px;
  color: #fff;
  background: var(--ui-primary-fill);
  font-weight: var(--fw-700);
  cursor: pointer;
}
.seed-button:disabled,
.start-controls button:disabled,
.brew-actions button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.section-heading div {
  display: flex;
  flex-direction: column;
}
.section-heading span {
  color: var(--ui-muted);
  font-size: var(--ui-font-size-tiny-11);
}
.section-heading {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding-block-end: 12px;
}
.section-heading strong {
  padding-block-start: 2px;
  font-size: var(--ui-font-size-large-15);
}
.section-heading .brew-not-started {
  font-size: var(--ui-font-size-tiny-12);
}
.base-price {
  padding: 4px 7px;
  border-radius: 4px;
  color: var(--ui-warning) !important;
  background: var(--ui-warning-soft);
  border: 1px solid color-mix(in srgb, var(--ui-warning) 35%, var(--ui-border));
}
.brew-setup {
  display: grid;
  gap: 12px;
}
.setup-heading,
.start-controls {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.setup-label,
.start-controls > span {
  color: var(--ui-muted);
  font-size: var(--ui-font-size-tiny-12);
}
.setup-heading button {
  padding: 0;
  border: 0;
  color: var(--ui-primary);
  background: transparent;
  font-size: var(--ui-font-size-tiny-12);
  font-weight: var(--fw-700);
  cursor: pointer;
}
.setup-heading button:disabled {
  background: transparent !important;
  opacity: 0.45;
  cursor: not-allowed;
}
.ingredient-list {
  display: grid;
  gap: 12px;
}
.ingredient-choice {
  display: grid;
  gap: 12px;
  padding: 12px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  color: var(--ui-ink);
  background: var(--ui-surface-soft);
}
.ingredient-choice.selected {
  border-color: color-mix(in srgb, var(--ui-primary) 55%, transparent);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ui-primary) 35%, transparent);
  background: var(--ui-primary-soft);
}
.ingredient-toggle {
  width: 100%;
  display: grid;
  grid-template-columns: 48px minmax(0, 1fr) 24px;
  align-items: center;
  gap: 10px;
  padding: 0;
  border: 0;
  color: inherit;
  background: transparent;
  text-align: left;
  cursor: pointer;
}
.ingredient-toggle:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.ingredient-toggle img {
  width: 46px;
  height: 46px;
  object-fit: contain;
}
.ingredient-toggle > span {
  display: flex;
  min-width: 0;
  flex-direction: column;
}
.ingredient-toggle strong {
  overflow: hidden;
  font-size: var(--ui-font-size-medium-14);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ingredient-toggle small {
  padding-block-start: 3px;
  color: var(--ui-muted);
  font-size: var(--ui-font-size-tiny-12);
}
/* 多选勾选框全站统一：16px 圆形（对齐「作物图鉴」图标右上角的 .book-tile__check）。 */
.selection-mark {
  width: 16px;
  height: 16px;
  display: grid !important;
  flex: none;
  place-items: center;
  border: 1px solid var(--ui-border);
  border-radius: 50%;
  color: white;
  background: var(--ui-surface-solid);
  font-size: var(--ui-font-size-tiny-12);
}
.ingredient-choice.selected .selection-mark {
  border-color: var(--ui-primary-fill);
  background: var(--ui-primary-fill);
}
.start-controls > button {
  min-width: 112px;
}
.count-control {
  display: grid;
  grid-template-columns: max-content 50px;
  align-items: center;
  gap: 5px;
}
.count-control > .maximum-button {
  height: var(--ui-content-item-control-height-30);
  border: 1px solid var(--ui-border);
  border-radius: 8px;
}
.count-control > .maximum-button {
  display: grid;
  place-items: center;
  padding: 0;
  color: var(--ui-ink);
  background: var(--ui-surface-soft);
}
.count-control > .maximum-button:disabled {
  opacity: 0.45;
}
.count-control .maximum-button {
  font-size: var(--ui-font-size-tiny-12);
  font-weight: var(--fw-700);
}
.quote-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}
.quote {
  height: 88px;
  display: flex;
  min-width: 0;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
}
.quote span,
.quote small {
  font-size: var(--ui-font-size-tiny-12);
}
.quote strong {
  max-width: 100%;
  overflow: hidden;
  color: var(--ui-warning);
  font-size: var(--ui-font-size-large-15);
  text-overflow: ellipsis;
}
.quote.pending {
  opacity: 0.58;
}
.quote.pending strong {
  color: var(--ui-subtle);
  font-size: var(--ui-font-size-tiny-12);
}
.brew-actions {
  display: grid;
  grid-template-columns: 1fr 1.35fr;
  gap: 12px;
  padding-block-start: 12px;
}
.brew-actions .continue-button {
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}
.sell-button {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}
.first-quote-hint {
  padding-block-start: 9px;
  color: var(--ui-muted);
  font-size: var(--ui-font-size-tiny-12);
  text-align: center;
}
.qingmei-rules {
  padding: 12px;
  border: 1px solid var(--ui-border);
  border-radius: 14px;
  color: var(--ui-muted);
  background: var(--ui-surface);
  font-size: var(--ui-font-size-tiny-12);
  line-height: 1.65;
}
.qingmei-rules h2 {
  padding-block-end: 3px;
  margin: 0;
  color: var(--ui-ink);
  font-size: var(--ui-font-size-medium-14);
}
.qingmei-rules p {
  padding-block: 4px;
  margin: 0;
}
.qingmei-empty {
  padding: 12px;
  text-align: center;
  color: var(--ui-muted);
}
</style>
