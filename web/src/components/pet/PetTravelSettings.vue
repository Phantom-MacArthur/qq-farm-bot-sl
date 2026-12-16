<script setup lang="ts">
import type { AutomationConfig } from '@/stores/setting'
import { NCheckbox } from 'naive-ui/es/checkbox'
import { NPopover } from 'naive-ui/es/popover'
import { computed, h, onScopeDispose, ref, watch } from 'vue'
import travelCatalog from '../../../../core/src/activity-data/travel-2026122501.json'
import api, { getApiErrorMessage } from '@/api'
import { travelAsset } from '@/components/activity/gameplays/chuanshu/assets'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { useSettingStore } from '@/stores/setting'
import { useToastStore } from '@/stores/toast'
import { TRAVEL_AUTOMATION_KEYS } from '@/utils/account-feature-modules'
import '@/components/settings/settings-surface.css'

const props = defineProps<{ accountId: string }>()
const settingStore = useSettingStore()
const toast = useToastStore()
const auto = ref<AutomationConfig>({})
const loading = ref(false)
const loaded = ref(false)
const saving = ref(false)
const loadError = ref('')
const activityPaused = ref(false)
let active = true
onScopeDispose(() => { active = false })

function travelSettings(source: AutomationConfig): AutomationConfig {
  const draft: AutomationConfig = Object.fromEntries(TRAVEL_AUTOMATION_KEYS.filter(key => source[key] !== undefined).map(key => [key, source[key]]))
  if (!/^[1-9]\d*$/.test(draft.travel_auto_food_choice || ''))
    draft.travel_auto_food_choice = 'auto'
  if (draft.travel_auto_toy_choice === 'panda' || draft.travel_auto_panda_collection) {
    draft.travel_auto_toy_choice = 'auto'
    draft.travel_auto_panda_collection = false
  }
  draft.travel_auto_claim_book_progress ??= true
  return draft
}

async function load() {
  loading.value = true
  loadError.value = ''
  try {
    const { data } = await api.get('/api/settings', { headers: { 'x-account-id': props.accountId } })
    if (!active) return
    if (!data?.ok || !data.data?.automation) throw new Error(getApiErrorMessage(data, '读取旅行设置失败'))
    auto.value = travelSettings(data.data.automation)
    activityPaused.value = data.data.automation.activity_enabled === false
    loaded.value = true
  }
  catch (error) {
    if (active) loadError.value = getApiErrorMessage(error, '读取旅行设置失败')
  }
  finally {
    if (active) loading.value = false
  }
}

async function save() {
  if (!loaded.value || saving.value) return
  saving.value = true
  try {
    const result = await settingStore.saveSettings(props.accountId, { automation: travelSettings(auto.value) })
    if (!active) return
    if (result.ok || result.saved) {
      if (result.data?.automation) auto.value = travelSettings(result.data.automation)
      toast.success(result.ok ? '旅行设置已保存' : '旅行设置已保存，运行进程尚未确认应用')
    }
    else toast.error(result.error || '保存旅行设置失败')
  }
  finally {
    if (active) saving.value = false
  }
}

void load()

const travelDogOptions = [
  { label: '自动', value: 'auto' },
  ...travelCatalog.dogs.map(dog => ({ label: dog.name, value: String(dog.dog_id) })),
]
const travelDogCandidates = [...travelCatalog.dogs].sort((a, b) => b.speed - a.speed)
function setTravelDogCandidate(id: string, checked: boolean) {
  const selected = new Set(auto.value.travel_auto_dog_candidates ?? [])
  if (checked)
    selected.add(id)
  else
    selected.delete(id)
  auto.value.travel_auto_dog_candidates = [...selected]
}

const travelCityNames = new Map(travelCatalog.cities.map(city => [String(city.city_id), city.name]))
const travelEventNames = new Map(travelCatalog.events.map(event => [String(event.event_id), event.name]))

const travelFoodOptions = [
  { label: '自动', value: 'auto', effect: '优先前往缺卡城市' },
  ...travelCatalog.foods.map(food => ({
    label: food.name,
    value: String(food.food_id),
    icon: food.icon,
    effect: `(${[...food.effects.matchAll(/城市加权:(\d+):(\d+):加算/g)]
      .map(([, id = '', weight]) => `${weight}%${travelCityNames.get(id) || id}`).join('，')})`,
  })),
]
const travelFoodMax = computed(() => {
  const selected = travelCatalog.foods.find(food => String(food.food_id) === auto.value.travel_auto_food_choice)
  const max = selected?.place_max ?? Math.max(1, ...travelCatalog.foods.map(food => food.place_max))
  return max
})
const travelFoodCount = computed({
  get: () => Math.min(auto.value.travel_auto_food_count ?? 1, travelFoodMax.value),
  set: (value: string | number) => { auto.value.travel_auto_food_count = Math.max(1, Math.min(travelFoodMax.value, Math.floor(Number(value) || 1))) },
})
watch(() => auto.value.travel_auto_food_choice, () => {
  auto.value.travel_auto_food_count = travelFoodCount.value
})
const travelToyOptions = [
  { label: '不带玩具', value: 'none' },
  { label: '自动', value: 'auto', effect: '从库存选玩具。明信片集齐且仍缺熊猫藏品时，优先带绣花。' },
  ...travelCatalog.toys.map(toy => ({
    label: toy.name,
    value: String(toy.toy_id),
    icon: toy.icon,
    effect: toyEffect(toy),
  })),
]

function toyEffect(toy: (typeof travelCatalog.toys)[number]) {
  if (!toy.event_weights)
    return toy.desc
  const groups = new Map<string, Set<string>>()
  for (const [id, weight] of toy.event_weights.split(';').map(entry => entry.split(':'))) {
    if (!id || !weight)
      continue
    const names = groups.get(weight) ?? new Set<string>()
    names.add(travelEventNames.get(id) || id)
    groups.set(weight, names)
  }
  return Array.from(groups, ([weight, names]) => `${[...names].join('、')}（配置权重 ${weight}）`).join('，')
}

function renderTravelItem(option: { label?: unknown, icon?: string, effect?: string }) {
  const name = String(option.label ?? '')
  if (!option.icon)
    return h('span', { title: option.effect, style: { fontSize: 'var(--ui-font-size-small-13)' } }, name)

  return h('span', { class: 'min-w-0 flex items-center gap-2', title: `${name}\n${option.effect || ''}` }, [
    h('img', { src: travelAsset(option.icon), alt: name, class: 'h-6 w-6 shrink-0 object-contain' }),
    h('span', {
      class: 'travel-option-effect min-w-0 whitespace-normal',
      style: { fontSize: 'var(--ui-font-size-tiny-12)', color: 'var(--ui-muted)' },
    }, option.effect),
  ])
}


</script>

<template>
  <div class="travel-settings">
    <p v-if="loading" role="status">正在读取旅行设置…</p>
    <div v-else-if="loadError" class="flex items-center gap-2" role="alert">
      <span>{{ loadError }}</span>
      <BaseButton size="sm" variant="secondary" @click="load">重试</BaseButton>
    </div>
    <fieldset v-else-if="loaded" class="min-w-0 flex flex-col gap-3 border-0 p-0" :disabled="saving">
      <section class="settings-group gap-3">
        <BaseSwitch class="justify-self-start" v-model="auto.travel_auto_enabled" label="开启旅行自动化" />
        <p v-if="activityPaused && auto.travel_auto_enabled" class="settings-note">当前账号的「日常与活动」总开关已暂停。</p>
        <div class="flex flex-col gap-3">
          <div class="travel-dog-fields">
            <BaseSelect v-model="auto.travel_auto_dog_choice" label="宠物选择" inline-label :options="travelDogOptions" />
            <template v-if="!auto.travel_auto_dog_choice || auto.travel_auto_dog_choice === 'auto'">
              <NPopover trigger="click" placement="bottom">
                <template #trigger>
                  <button type="button" class="ui-info-button" aria-label="宠物自动选择说明">
                    <span class="i-carbon-information" aria-hidden="true" />
                  </button>
                </template>
                按旅行加成从高到低检查已勾选宠物。
              </NPopover>
              <div class="min-w-0 flex flex-wrap items-center justify-end gap-2" role="group" aria-label="候选宠物">
                <NCheckbox
                  v-for="dog in travelDogCandidates"
                  :key="dog.dog_id"
                  :theme-overrides="{ borderRadius: '50%' }"
                  :checked="auto.travel_auto_dog_candidates?.includes(String(dog.dog_id)) ?? false"
                  @update:checked="setTravelDogCandidate(String(dog.dog_id), $event)"
                >
                  <span class="travel-dog-name">{{ dog.name }}</span>
                </NCheckbox>
              </div>
            </template>
          </div>
          <div>
            <div class="travel-food-fields">
              <BaseSelect v-model="auto.travel_auto_food_choice" label="食物选择" inline-label :options="travelFoodOptions" :render-label="renderTravelItem" />
              <BaseInput v-model="travelFoodCount" label="数量" aria-label="每趟最多携带份数" type="number" inline-label :min="1" :max="travelFoodMax" />
              <BaseSwitch v-model="auto.travel_auto_buy_food" label="允许缺货补买" />
              <BaseSwitch v-if="auto.travel_auto_food_choice === 'auto'" v-model="auto.travel_auto_use_advanced_food" label="使用高级食物" />
            </div>
          </div>
          <div class="flex flex-col gap-3">
            <BaseSelect v-model="auto.travel_auto_toy_choice" label="玩具选择" inline-label :options="travelToyOptions" :render-label="renderTravelItem" />
            <BaseSwitch v-model="auto.travel_auto_guard_swap" label="允许换岗" />
          </div>
          <div class="flex flex-col gap-3">
            <h5>好友同游</h5>
            <div class="flex flex-wrap gap-x-4 gap-y-3">
              <BaseSwitch v-model="auto.travel_auto_invite" label="自动发起同游" />
              <BaseSwitch v-model="auto.travel_auto_accept_invite" label="自动接受同游" />
            </div>
          </div>
          <div class="flex flex-col gap-3">
            <h5>奖励领取</h5>
            <div class="flex flex-wrap gap-x-4 gap-y-3">
              <BaseSwitch v-model="auto.travel_auto_claim_settle" label="游历结算" />
              <BaseSwitch v-model="auto.travel_auto_claim_letter" label="宠物来信" />
              <BaseSwitch v-model="auto.travel_auto_claim_pass" label="免费战令" />
              <BaseSwitch v-model="auto.travel_auto_claim_card" label="自动收取赠卡" />
              <BaseSwitch v-model="auto.travel_auto_claim_book_progress" label="自动领取收集奖励" />
            </div>
          </div>
        </div>
      </section>
      <div class="flex justify-end">
        <BaseButton :loading="saving" @click="save">保存</BaseButton>
      </div>
    </fieldset>
  </div>
</template>

<style scoped>
.travel-dog-fields {
  display: grid;
  grid-template-columns: 156px auto minmax(0, 1fr);
  align-items: center;
  gap: 8px;
}
.travel-dog-name {
  font-size: var(--ui-font-size-small-13);
}
.travel-food-fields {
  display: grid;
  grid-template-columns: minmax(168px, 1fr);
  grid-auto-columns: max-content;
  grid-auto-flow: column;
  align-items: center;
  gap: 12px;
  overflow-x: auto;
}
.travel-settings :deep(.n-base-selection .travel-option-effect) {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
