<script setup lang="ts">
import type { RestaurantSection } from '@/stores/restaurant'
import type { DishSlot } from '@/utils/restaurant-recipes'
import { createReusableTemplate } from '@vueuse/core'
import { NButton } from 'naive-ui/es/button'
import { NPopover } from 'naive-ui/es/popover'
import { NTab } from 'naive-ui/es/tabs'
import { storeToRefs } from 'pinia'
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router'
import ActionConfirmDialog from '@/components/ActionConfirmDialog.vue'
import CommerceItemImage from '@/components/commerce/CommerceItemImage.vue'
import CommerceShopBar from '@/components/commerce/CommerceShopBar.vue'
import PurchaseDialog from '@/components/commerce/PurchaseDialog.vue'
import TradeQuantityInput from '@/components/commerce/TradeQuantityInput.vue'
import BookOverview from '@/components/illustrated/BookOverview.vue'
import PageTabs from '@/components/PageTabs.vue'
import BattlePassDialog from '@/components/restaurant/BattlePassDialog.vue'
import { itemIcon } from '@/components/restaurant/itemIcon'
import OpeningDialog from '@/components/restaurant/OpeningDialog.vue'
import RestaurantActionButton from '@/components/restaurant/RestaurantActionButton.vue'
import RestaurantAutomation from '@/components/restaurant/RestaurantAutomation.vue'
import RestaurantPanel from '@/components/restaurant/RestaurantPanel.vue'
import RestaurantReward from '@/components/restaurant/RestaurantReward.vue'
import RunLogCard from '@/components/RunLogCard.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import OfflineState from '@/components/ui/OfflineState.vue'
import PanelStat from '@/components/ui/PanelStat.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import { useAccountPanelPresence, useReconnectRefresh } from '@/composables/useReconnectRefresh'
import catalogData from '@/data/restaurantCatalog.json'
import levelExp from '@/data/restaurantLevelExp.json'
import { restaurantMenuRoutes } from '@/router/menu'
import { getPlatformClass, useAccountStore } from '@/stores/account'
import { useOverviewStore } from '@/stores/overview'
import { useRestaurantStore } from '@/stores/restaurant'
import { useToastStore } from '@/stores/toast'
import { formatCompactAmount } from '@/utils/format-number'
import { furnitureUsage, placementApplied, planFurniture } from '@/utils/restaurant-layout'
import { recipeState } from '@/utils/restaurant-recipes'
import trialData from '../../../core/src/config/restaurantIngredients.json'

interface SectionTab { key: RestaurantSection, label: string, icon: string, path: string }

const AVATARS = [{ label: '默认形象 1', value: 1 }, { label: '默认形象 2', value: 2 }]
const ROLES = [{ label: '厨师', value: 1 }, { label: '服务员', value: 2 }, { label: '安保', value: 3 }]
const TABS: SectionTab[] = restaurantMenuRoutes.map(item => ({
  key: item.meta!.restaurantSection!,
  path: `/${item.path}`,
  label: item.label,
  icon: item.icon,
}))

const CATALOG: any = catalogData
const CUISINES = Object.entries(CATALOG.cuisines || {}).map(([id, name]) => ({ id: Number(id), name: String(name) }))
const ITEM_NAMES: Record<string, string> = Object.fromEntries(Object.entries(CATALOG.items || {}).map(([id, meta]: [string, any]) => [id, String(meta?.name || '')]))

const route = useRoute()
const router = useRouter()
const toast = useToastStore()
const restaurant = useRestaurantStore()
const { state, loading, busy, error, visit, layoutPreview } = storeToRefs(restaurant)
const availableRoles = computed(() => ROLES.filter(role => state.value?.employ?.availableRoles?.includes(role.value) ?? true))
const blocked = computed(() => busy.value || loading.value)
const refreshing = ref(false)
const account = useAccountStore()
const { currentAccountId } = storeToRefs(account)
const overview = useOverviewStore()
let nextFriendRefresh = 0
const presence = useReconnectRefresh(reload, useAccountPanelPresence())

const section = computed<RestaurantSection>(() => {
  const raw = route.meta.restaurantSection as RestaurantSection | undefined
  return raw && TABS.some(tab => tab.key === raw) ? raw : 'overview'
})

const createForm = reactive({ name: '', cuisineId: 2, avatar: 1 })
const pickerSlot = ref<number | null>(null)
const dishSearch = ref('')
const [DefineCandidate, CandidateCard] = createReusableTemplate<{ candidate: any }>()
const hireRoles = reactive<Record<string, number>>({})
const friendDialog = ref<{ mode: '雇佣' | '偷师' | '使用', friend: any } | null>(null)
const friendCandidate = computed(() => (state.value?.candidates || []).find((c: any) =>
  c.type === 2 && c.person?.uid === friendDialog.value?.friend.gid))
const socialItems = computed(() => (state.value?.bag?.items || []).filter((i: any) => [390001, 6021, 6022].includes(i.itemId) && !i.locked && i.count > 0))
function canHireCandidate(candidate: any) {
  return candidate.hireable && candidate.options.length > 0
}
const hireableCount = computed(() => state.value?.candidates?.filter(canHireCandidate).length ?? 0)
function candidateKey(candidate: any) {
  return `${candidate.type}:${candidate.staffCfgId}:${candidate.person?.uid || candidate.name}`
}
const failedAvatars = reactive<Record<string, boolean>>({})
const failedImages = reactive<Record<string, boolean>>({})

const nowMs = ref(Date.now())
let ticker: ReturnType<typeof setInterval> | null = null

const recipeKind = ref<'main' | 'side'>('main')
const recipeCuisine = ref<'all' | number>('all')
const detailDish = ref<any>(null)
const researchMode = ref(false)
const bagItem = ref<any>(null)
const useTarget = ref('')
const useCount = ref(1)
const validUseCount = computed(() => Number.isSafeInteger(useCount.value) && useCount.value > 0 && useCount.value <= bagItem.value?.count)
const useTargets = computed(() => {
  const friends = (state.value?.friends || []).map((friend: any) => ({ label: friend.name, value: friend.gid }))
  return bagItem.value?.itemId === 390001 ? friends : [{ label: '自家餐厅', value: 'self' }, ...friends]
})
function openItem(item: any, gid?: string) {
  bagItem.value = item
  useCount.value = 1
  useTarget.value = gid || (item.itemId === 390001 ? '' : 'self')
}
async function useBagItem() {
  if (!useTarget.value || !bagItem.value || !validUseCount.value || blocked.value)
    return
  const result = await act('useItem', { itemId: bagItem.value.itemId, count: useCount.value, gid: useTarget.value === 'self' ? '' : useTarget.value })
  if (result) {
    bagItem.value = null
    friendDialog.value = null
  }
}
const buildCategory = ref('')
const furnitureCatalog = computed(() => {
  const { layout, build } = state.value || {}
  const stored = build?.owned || []
  return (build?.items || []).map((item: any) => {
    const id = item.furnitureCfgId
    const used = layout ? furnitureUsage(layout, id, item.isSkin) : 0
    const spares = stored.filter((f: any) => f.itemId === id)
    const owned = item.isSkin ? Number(!!(item.owned || used)) : used + spares.length
    return { ...item, used, owned, instanceId: spares[0]?.instanceId }
  })
})
const ownedBuildCount = computed(() => furnitureCatalog.value.filter((item: any) => item.owned > 0).length)
const selectedFurniture = ref<any>(null)
const inventoryIds = computed<number[]>(() => (state.value?.build?.owned || [])
  .filter((f: any) => f.itemId === selectedFurniture.value?.furnitureCfgId)
  .map((f: any) => f.instanceId))
const furniturePlan = computed(() => {
  const item = selectedFurniture.value
  const layout = state.value?.layout
  if (!item || !layout)
    return []
  const id = item.furnitureCfgId
  return planFurniture(item, Number(CATALOG.furniture[id]?.baseId || id), layout, state.value.expansion || {}, inventoryIds.value)
})
const canSaveLayout = computed(() => !!layoutPreview.value?.quote && layoutPreview.value.costs.every((c: any) => c.itemId === 1034))
// 推荐根据菜名、描述和客户端候选材料整理，匹配结果以服务端试做回包为准。
const ingredients: { names: Record<number, string>, counts: Record<number, number>, suggestions: Record<number, number[]> } = trialData
const trialSelections = ref<Record<number, number[]>>({})
const trialMatches = ref<Record<number, number[]>>({})
const trialMisses = ref<Record<number, number[]>>({})
watch(currentAccountId, () => {
  trialSelections.value = {}
  trialMatches.value = {}
  trialMisses.value = {}
})
const mallSlot = ref(0)
const mallSearch = ref('')

// 客户端 RSTRestaurantLevel（rstRes 1ff98）记录的是每级起点的累计经验。
const experience = computed(() => {
  const level = Number(state.value?.info?.level)
  const total = Number(state.value?.info?.exp)
  const base = levelExp[level - 1]
  if (base == null || !Number.isFinite(total))
    return { text: '经验暂不可用', percent: 0 }
  const next = levelExp[level]
  if (next == null)
    return { text: '已满级', percent: 100 }
  const needed = next - base
  const current = Math.min(needed, Math.max(0, total - base))
  return { text: `${fmt(current)} / ${fmt(needed)}`, percent: current / needed * 100 }
})
const ITEM_EMOJI: Record<string, string> = { 1004: '💎', 1034: '🪙', 1035: '⏱️', 1036: '🎫', 80041: '🥡' }
const balances = computed(() => [1034, 1036, 1004].map((id) => {
  const bag = state.value?.bag
  const balance = bag?.currencies?.find((item: any) => item.itemId === id)
    ?? bag?.items?.find((item: any) => item.itemId === id)
  const count = balance?.count ?? (bag?.currencies && !state.value?.bagError ? 0 : null)
  const amount = id === 1004 ? overview.diamond ?? balance?.count ?? null : count
  return {
    id,
    label: itemName(id),
    icon: id === 1004 ? '/game-config/resource-icons/diamond.png' : itemIcon(id),
    amount,
  }
}))
const opening = computed(() => state.value?.opening || null)
const battlePass = computed(() => state.value?.battlePass || null)
const activityDialog = ref<'records' | 'opening' | 'battlePass' | 'automation' | 'tasks' | null>(null)
const pendingReplacement = ref<{ slot: DishSlot, dish: any, previous: any } | null>(null)
const slotGroups = computed(() => [1, 2].map((kind) => {
  const slots: DishSlot[] = (state.value?.slots || []).filter((slot: DishSlot) => slot.kind === kind)
  return { kind, label: kind === 1 ? '主菜' : '配餐', slots, opened: slots.filter(slot => slot.unlocked).length }
}).filter(group => group.slots.length))
const lowStockSlots = computed(() => (state.value?.slots || []).filter((slot: any) => slot.active && slot.dishId > 0 && slot.maxStock > 0 && slot.stock < slot.maxStock))
const completedRecipes = computed(() => {
  const map = new Map<number, any>()
  for (const p of state.value?.recipes || [])
    map.set(Number(p.recipeId), p)
  return Object.entries(CATALOG.dishes || {}).map(([id, raw]: [string, any]) => {
    const recipeId = Number(id)
    const progress = map.get(recipeId) || null
    const status = Number(progress?.status ?? 0)
    const dish = { ...raw, recipeId }
    const flags = recipeState(dish, status, Number(state.value?.info?.level || 0), progress?.levelLocked)
    const proficiency = Math.max(0, Number(progress?.proficiency || 0))
    const proficiencyMax = Number(raw.proficiencyMax || progress?.proficiencyMax || 0)
    return {
      ...raw,
      ...(progress || {}),
      recipeId,
      name: raw.name,
      type: raw.type,
      requiredCount: ingredients.counts[recipeId],
      ingredients: Array.isArray(raw.ingredients) ? raw.ingredients : [],
      typeName: raw.type === 'side' ? '配餐' : '主菜',
      cuisineName: raw.cuisineId ? (CATALOG.cuisines?.[String(raw.cuisineId)] || `菜系 ${raw.cuisineId}`) : '通用配餐',
      icon: `/restaurant-assets/dishes/${recipeId}.png`,
      progress,
      status,
      ...flags,
      proficiency,
      proficiencyMax,
      trialProgress: progress?.trialProgress || { failCount: 0, canReveal: false, ingredientIds: [] },
    }
  }).sort((a, b) => a.rank - b.rank || a.level - b.level || a.recipeId - b.recipeId)
})

const masteredRecipes = computed(() => completedRecipes.value.filter(recipe => recipe.mastered))
const activeDispatches = computed(() => (state.value?.studyDispatches || []).filter((d: any) => d.canRecall))
const forecast = computed(() => state.value?.businessForecast)
const stockGroups = computed(() => slotGroups.value.map(group => ({
  ...group,
  slots: group.slots.filter(slot => slot.unlocked),
  listed: group.slots.filter(slot => slot.active && slot.dishId > 0).length,
})))
function localTime(ms: number) {
  return new Date(ms).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
}
const stockForecast = computed(() => {
  const mains = slotGroups.value.find(group => group.kind === 1)?.slots || []
  if (!mains.some(slot => slot.dishId && slot.unlocked))
    return '请先上架主菜'
  if (!mains.some(slot => slot.dishId && slot.stock > 0))
    return '主菜已售罄'
  const time = forecast.value?.sellOutAtMs
  return time > nowMs.value ? localTime(time) : '—'
})
const overviewStats = computed(() => [
  { icon: 'i-carbon-currency', label: '预计金币 / 小时', value: forecast.value ? fmt(forecast.value.coinPerHour) : '—' },
  { icon: 'i-carbon-chart-line', label: '预计经验 / 小时', value: forecast.value ? fmt(forecast.value.expPerHour) : '—' },
  { icon: 'i-carbon-shopping-cart', label: '预计订单 / 小时', value: forecast.value ? fmt(forecast.value.ordersPerHour) : '—' },
  { icon: 'i-carbon-time', label: '预计售罄', value: stockForecast.value },
])
const mallTabs = computed<any[]>(() => state.value?.mall?.tabs || [])
const mallOptions = computed(() => [
  { value: 0, label: '全部商店' },
  ...mallTabs.value.map(t => ({ value: t.slotType, label: t.name })),
])
const activeMallTab = computed(() => mallTabs.value.find(tab => Number(tab.slotType) === mallSlot.value))
const mallError = computed(() => state.value?.mall?.error || (mallSlot.value
  ? activeMallTab.value?.error
  : mallTabs.value.filter(tab => tab.error).map(tab => [tab.name, tab.error].join(' · ')).join('，')))
const mallCurrencies = computed(() => balances.value.map(b => ({ id: b.id, name: b.label, image: b.icon, amount: b.amount })))
const mallProducts = computed<any[]>(() => {
  const search = mallSearch.value.trim().toLowerCase()
  const products = activeMallTab.value?.products ?? mallTabs.value.flatMap(tab => tab.products || [])
  return products.filter((p: any) =>
    [p.name, ...p.rewards.map((r: any) => r.name)].join(' ').toLowerCase().includes(search),
  ).map((p: any) => {
    const currency = mallCurrencies.value.find(c => c.id === p.price.itemId)
    return {
      ...p,
      purchasable: p.canBuy,
      rewards: p.rewards.map((r: any) => ({ id: r.itemId, name: r.name, image: r.icon || itemIcon(r.itemId), count: r.amount })),
      price: { ...p.price, id: p.price.itemId, image: currency?.image || p.price.icon, balance: currency?.amount ?? null },
      limit: p.remaining == null ? null : { remaining: p.remaining },
    }
  })
})

const restaurantTasks = computed(() => (state.value?.tasks || [])
  .filter((task: any) => ['成长任务', '每日任务'].includes(task.groupName))
  .sort((a: any, b: any) => a.taskId - b.taskId))
const furnitureGroups = computed(() => {
  const groups = new Map<string, any[]>()
  for (const item of furnitureCatalog.value) {
    const items = groups.get(item.furnitureType) || []
    items.push(item)
    groups.set(item.furnitureType, items)
  }
  for (const f of state.value?.build?.owned || []) {
    const group = groups.get(f.type)
    if (!group || !['桌椅', '灶台'].includes(f.type) || group.some(item => item.furnitureCfgId === f.itemId))
      continue
    const count = state.value.build.owned.filter((x: any) => x.itemId === f.itemId).length
    const used = furnitureUsage(state.value.layout, f.itemId, false)
    group.unshift({ ...f, name: `库存${f.type}`, furnitureIcon: f.icon, furnitureType: f.type, furnitureTypeCode: f.typeCode, used, owned: count + used })
  }
  return Array.from(groups, ([name, items]) => ({ name, items }))
    .sort((a, b) => a.items[0].furnitureTypeCode - b.items[0].furnitureTypeCode)
})
const activeGroup = computed(() => furnitureGroups.value.find(group => group.name === buildCategory.value) || furnitureGroups.value[0])
const buildItems = computed(() => activeGroup.value?.items || [])
const decorPercent = computed(() => {
  const decor = state.value?.decor
  if (!decor || !decor.nextLevelScore)
    return 0
  return Math.min(100, Math.max(0, Math.round(decor.score / decor.nextLevelScore * 100)))
})
const filteredRecipes = computed(() => completedRecipes.value.filter((recipe: any) => {
  if (recipe.type !== recipeKind.value)
    return false
  if (recipeKind.value === 'main' && recipeCuisine.value !== 'all' && Number(recipe.cuisineId) !== Number(recipeCuisine.value))
    return false
  return true
}))

watch(
  () => [currentAccountId.value, section.value] as const,
  ([accountId, view]) => {
    activityDialog.value = null
    mallSlot.value = 0
    mallSearch.value = ''
    bagItem.value = null
    friendDialog.value = null
    pendingReplacement.value = null
    detailDish.value = null
    selectedFurniture.value = null
    buildCategory.value = ''
    if (!accountId || presence.value === 'offline')
      restaurant.reset(String(accountId || ''))
    else
      void restaurant.load(String(accountId), view, true)
  },
  { immediate: true },
)

watch(error, (message) => {
  if (message && state.value && presence.value !== 'offline')
    toast.error(message)
})

watch(() => state.value?.activityError, (message) => {
  if (message && section.value === 'overview' && presence.value !== 'offline')
    toast.error(`活动数据读取失败：${message}`)
})

watch(state, (next) => {
  nextFriendRefresh = Date.now() + (next?.friends?.length && !next.friendError ? 60000 : 10000)
  pickerSlot.value = null
  pendingReplacement.value = null
  if (!next)
    return
  if ((section.value === 'overview' || section.value === 'mall') && next.exists && currentAccountId.value)
    void overview.refreshDiamond(String(currentAccountId.value))
  for (const candidate of next.candidates || []) {
    if (candidate.hireable)
      hireRoles[candidateKey(candidate)] = Number(next.employ.suggestedRole || 2)
  }
  if (mallSlot.value && !activeMallTab.value)
    mallSlot.value = 0
  detailDish.value = null
  selectedFurniture.value = null
  restaurant.clearLayoutPreview()
})

onBeforeRouteUpdate(() => !busy.value)

onMounted(() => {
  ticker = setInterval(() => {
    nowMs.value = Date.now()
    if (section.value === 'friends' && presence.value === 'online' && currentAccountId.value
      && !blocked.value && !friendDialog.value && !document.hidden && nowMs.value >= nextFriendRefresh) {
      nextFriendRefresh = nowMs.value + 15000
      void reload()
    }
  }, 1000)
})
onBeforeUnmount(() => {
  if (ticker)
    clearInterval(ticker)
  restaurant.reset(String(currentAccountId.value || ''), presence.value === 'online')
})

function selectSection(key: string) {
  if (key === section.value || busy.value)
    return
  const tab = TABS.find(item => item.key === key)
  if (tab)
    void router.push(tab.path)
}
function reload() {
  const id = String(currentAccountId.value || '')
  if (id)
    return restaurant.load(id, section.value)
}
async function refreshManually() {
  if (blocked.value)
    return
  refreshing.value = true
  const id = currentAccountId.value
  const view = section.value
  try {
    if (currentAccountId.value === id && section.value === view)
      await reload()
  }
  finally {
    refreshing.value = false
  }
}
async function reloadAccount() {
  const id = currentAccountId.value
  await account.reloadCurrentAccount()
  // 账号仍在线时不会触发重连监听，主动恢复当前页。
  if (id === currentAccountId.value && presence.value === 'online' && !state.value && !loading.value)
    await reload()
}
async function act(action: string, payload: Record<string, unknown> = {}) {
  const id = String(currentAccountId.value || '')
  if (!id)
    return null
  const result = await restaurant.operate(id, action, payload)
  if (result) {
    if (result.sceneRestored === false || result.status === 'skipped')
      toast.warning(result.notice || '请刷新核对操作结果')
    else if (!['saveLayout', 'previewLayout', 'visitFriend'].includes(action))
      toast.success(result.notice || '操作完成')
    if (result.refreshRequired && !result.snapshot && !busy.value)
      await restaurant.load(id, section.value)
  }
  return result
}
function submitCreate() {
  const name = createForm.name.trim()
  if (!name) {
    toast.warning('请填写餐厅名称')
    return
  }
  return act('create', { name, cuisineId: Number(createForm.cuisineId), avatar: Number(createForm.avatar) })
}
const availableMenu = computed(() => {
  const slot = state.value?.slots?.find((s: DishSlot) => s.slotId === pickerSlot.value)
  if (!slot)
    return []
  const query = dishSearch.value.trim().toLowerCase()
  const listed = new Set(state.value.slots.map((s: DishSlot) => s.dishId))
  return completedRecipes.value.filter(dish => (dish.isSide ? 2 : 1) === slot.kind && dish.name.toLowerCase().includes(query))
    .sort((a, b) => Number(a.levelLocked) - Number(b.levelLocked) || Number(b.mastered) - Number(a.mastered) || b.level - a.level || a.recipeId - b.recipeId)
    .map(dish => ({
      ...dish,
      reason: listed.has(dish.recipeId) ? '已上架' : dish.levelLocked ? '未解锁' : !dish.mastered ? '未掌握' : '',
    }))
})
function togglePicker(id: number, open: boolean) {
  if (!open && pickerSlot.value !== id)
    return
  pickerSlot.value = open ? id : null
  dishSearch.value = ''
}
function requestDish(slot: DishSlot, dishId: number) {
  const dish = availableMenu.value.find(item => item.recipeId === dishId && !item.reason)
  pickerSlot.value = null
  if (!dish || dishId === slot.dishId) {
    toast.warning('请选择可上架的其他菜品')
    return
  }
  if (slot.dishId) {
    pendingReplacement.value = { slot, dish, previous: CATALOG.dishes[slot.dishId] }
    return
  }
  return act('replaceDish', { slotId: slot.slotId, dishId, expectedDishId: 0 })
}
async function confirmReplacement() {
  const pending = pendingReplacement.value
  if (!pending || busy.value || loading.value)
    return
  const { slot, dish } = pending
  await act('replaceDish', { slotId: slot.slotId, dishId: dish.recipeId, expectedDishId: slot.dishId })
  if (pendingReplacement.value === pending)
    pendingReplacement.value = null
}
async function hire(candidate: any, option: any) {
  const role = Number(hireRoles[candidateKey(candidate)] || state.value?.employ?.suggestedRole || 2)
  const result = await act('hire', { staffCfgId: candidate.staffCfgId, optionId: option.optionId, role, source: candidate.type || 1, targetId: candidate.person?.uid })
  if (result)
    friendDialog.value = null
}
function selectedIngredients(recipe: any): number[] {
  return trialSelections.value[recipe.recipeId] || []
}
function researchDish(recipe: any) {
  const id = recipe.recipeId
  const suggestions = [...new Set([...(trialMatches.value[id] || []), ...(ingredients.suggestions[id] || [])])]
  trialSelections.value[id] = suggestions.filter(i => !trialMisses.value[id]?.includes(i)).slice(0, recipe.requiredCount)
  researchMode.value = true
  detailDish.value = recipe
}
function toggleIngredient(recipe: any, id: number) {
  const list = selectedIngredients(recipe)
  const next = list.includes(id) ? list.filter(x => x !== id) : [...list, id]
  if (next.length > recipe.requiredCount) {
    toast.warning(`请选择 ${recipe.requiredCount} 种食材`)
    return
  }
  trialSelections.value[recipe.recipeId] = next
}
async function trialRecipe(recipe: any, reveal = false) {
  const accountId = currentAccountId.value
  const view = section.value
  const recipeId = recipe.recipeId
  const result = reveal
    ? await act('revealRecipe', { recipeId })
    : await act('trial', { recipeId, ingredientIds: selectedIngredients(recipe) })
  const feedback = result?.trialFeedback
  if (!feedback || currentAccountId.value !== accountId || section.value !== view)
    return
  trialMatches.value[recipeId] = [...new Set([...(trialMatches.value[recipeId] || []), ...feedback.matchedIds])]
  trialMisses.value[recipeId] = [...new Set([...(trialMisses.value[recipeId] || []), ...feedback.missedIds])]
    .filter(id => !trialMatches.value[recipeId]?.includes(id))
  const latest = completedRecipes.value.find(d => d.recipeId === recipeId)
  if (latest?.canResearch)
    researchDish(latest)
}
function research(recipe: any) {
  if (!recipe?.canResearch)
    return
  return act('research', { recipeId: recipe.recipeId })
}
function claimTask(task: any) {
  if (!task?.canClaim)
    return
  return act('claimTask', { taskId: task.taskId })
}
function currencyEmoji(id: unknown): string {
  return ITEM_EMOJI[String(Number(id || 0))] || '🪙'
}
function unlockLabel(recipe: any): string {
  const level = Number(recipe?.level || 1)
  const current = Number(state.value?.info?.level || 0)
  if (recipe.levelLocked && level <= current)
    return '暂未解锁'
  if (level > current)
    return `需餐厅${level}级`
  return `Lv.${level} 解锁`
}
function switchMallTab(slotType: number) {
  if (busy.value || Number(slotType) === Number(mallSlot.value))
    return
  mallSlot.value = Number(slotType)
}
const purchase = ref<any>(null)
watch([currentAccountId, section, state, mallSlot], () => {
  purchase.value = null
}, { flush: 'sync' })

async function confirmPurchase(count: number) {
  const goods = purchase.value
  if (!goods?.canBuy || blocked.value)
    return
  const result = await act('buyMallGoods', {
    goodsId: goods.productId,
    slotType: goods.slotType,
    count: goods.isFree ? 1 : count,
    priceId: goods.price.itemId,
    price: goods.price.count,
  })
  if (result && purchase.value === goods)
    purchase.value = null
}

function mallButtonText(product: any): string {
  if (!product?.isFree)
    return '购买'
  if (product.isOwned || product.remaining === 0)
    return '已领取'
  if (product.share?.shareOnly && product.share?.status !== 2)
    return '需先分享'
  return '免费领取'
}
function recallStudy(d: any) {
  return act('recallStudy', { dispatchId: d.dispatchId })
}
async function openStudy(friend: any) {
  const result = await act('visitFriend', { gid: friend.gid, studyOnly: true })
  if (result?.visit?.gid === friend.gid && section.value === 'friends')
    friendDialog.value = { mode: '偷师', friend }
}
async function dispatchStudy(recipeId: number) {
  const gid = friendDialog.value?.friend.gid
  if (gid && await act('dispatchStudy', { gid, recipeId }))
    friendDialog.value = null
}
function chooseFurniture(item: any) {
  restaurant.clearLayoutPreview()
  selectedFurniture.value = item
  const payload = placementPayload()
  if (payload)
    return act('previewLayout', payload)
}
function isBuildLocked(item: any): boolean {
  return item.unlocked === false || Number(item.unlockRestaurantLevel || 0) > Number(state.value?.info?.level || 0)
    || Number(item.unlockDecorLevel || 0) > Number(state.value?.decor?.level || 0)
}
function lockText(item: any): string {
  const need: string[] = []
  if (Number(item.unlockRestaurantLevel || 0) > Number(state.value?.info?.level || 0))
    need.push(`餐厅 Lv.${item.unlockRestaurantLevel}`)
  if (Number(item.unlockDecorLevel || 0) > Number(state.value?.decor?.level || 0))
    need.push(`装修 Lv.${item.unlockDecorLevel}`)
  return need.join(' · ') || '未解锁'
}
function placementPayload() {
  const item = selectedFurniture.value
  const plan = furniturePlan.value
  if (!plan.length || !item)
    return null
  if (item.isSkin)
    return { skinId: item.furnitureCfgId, targetIds: plan.map(p => p.option.targetId).filter(Boolean) }
  return { placements: plan.map(({ option, instanceId }) => ({ furnitureCfgId: item.furnitureCfgId, instanceId, pos: option.pos })) }
}
async function saveLayout() {
  const payload = placementPayload()
  if (!payload || !canSaveLayout.value || blocked.value)
    return
  const item = selectedFurniture.value
  const plan = furniturePlan.value
  const accountId = currentAccountId.value
  const result = await act('saveLayout', { ...payload, quote: layoutPreview.value.quote })
  restaurant.clearLayoutPreview()
  if (result?.status !== 'confirmed' || currentAccountId.value !== accountId)
    return
  selectedFurniture.value = null
  const layout = result.snapshot?.layout || (result.refreshRequired && !error.value ? state.value?.layout : null)
  if (!layout || !plan.every(({ option, instanceId }) => placementApplied(layout, item.furnitureCfgId, option, instanceId))) {
    toast.warning('已提交装修，但未能从最新布局确认，请刷新核对后再操作')
    return
  }
  toast.success(`${item.name}已${item.isSkin ? '应用' : '摆放'} ${plan.length} 件，${result.notice}`)
}

function buffText(buff: any) {
  const labels = ['', '全店金币收入', '全店经验获取', '全店厨师效率', '全店服务员效率', '安保抓捕率', '用餐效率']
  // 安保特长的 effect_value 是增幅，客户端说明给出的是最终抓捕率。
  const guardRates: Record<number, number> = { 13: 20, 14: 30, 15: 50 }
  if (buff.type === 5 && guardRates[buff.cfgId])
    return `安保抓捕率提升至${guardRates[buff.cfgId]}%`
  const rate = Number(buff.effectValue) / 100
  return `${labels[buff.type] || buff.name || `增益 #${buff.type}`}+${rate}%`
}
function fmt(value: unknown): string {
  const n = Number(value || 0)
  return Number.isFinite(n) ? n.toLocaleString('zh-CN') : '0'
}
function fmtSec(value: unknown): string {
  const n = Number(value || 0)
  if (!n)
    return '—'
  return new Date(n * 1000).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}
function fmtRemaining(seconds: unknown): string {
  const n = Math.max(0, Number(seconds || 0))
  if (n <= 0)
    return '可召回'
  const h = Math.floor(n / 3600)
  const m = Math.floor((n % 3600) / 60)
  const s = Math.floor(n % 60)
  if (h > 0)
    return `${h}时${String(m).padStart(2, '0')}分`
  return `${m}分${String(s).padStart(2, '0')}秒`
}
function dispatchRemaining(d: any): number {
  if (d.status !== 1)
    return 0
  const delta = Math.max(0, Math.floor((nowMs.value - Number(state.value?.fetchedAt || nowMs.value)) / 1000))
  return Math.max(0, Number(d.durationSec || 0) - Number(d.elapsedSec || 0) - delta)
}
function dispatchProgress(d: any): number {
  const total = Number(d.durationSec || 0)
  if (!total)
    return 0
  return Math.min(100, Math.max(0, Math.round((total - dispatchRemaining(d)) / total * 100)))
}
function researchRemaining(recipe: any): number {
  if (recipe.status !== 4)
    return 0
  const end = Number(recipe.researchEndMs || 0)
  if (end > 0)
    return Math.max(0, Math.ceil((end - nowMs.value) / 1000))
  return Math.max(0, Number(recipe.researchRemainingSec || 0))
}
function itemName(id: unknown): string {
  return ITEM_NAMES[String(Number(id || 0))] || `道具 ${Number(id || 0)}`
}
function friendInitial(friend: any): string {
  return String(friend?.name || '?').trim().slice(0, 1) || '?'
}
function markImageFailed(key: string) {
  failedImages[key] = true
}
</script>

<template>
  <DefineCandidate v-slot="{ candidate }">
    <div class="candidate-card">
      <div class="candidate-card__info">
        <img v-if="candidate.avatar" class="employee-avatar" :src="candidate.avatar" alt="">
        <div v-else class="employee-avatar">
          {{ String(candidate.name || '候').slice(0, 1) }}
        </div>
        <div class="candidate-details">
          <div class="candidate-card__head">
            <span>{{ candidate.name }}</span>
          </div>
          <span v-for="buff in candidate.buffs" :key="buff.cfgId" class="specialty" :title="buffText(buff)">{{ buff.name }}</span>
        </div>
        <BaseSelect v-if="canHireCandidate(candidate)" v-model="hireRoles[candidateKey(candidate)]" size="small" :disabled="blocked" :options="availableRoles" aria-label="工作岗位" />
      </div>
      <div v-if="canHireCandidate(candidate)" class="candidate-card__hire">
        <RestaurantActionButton v-for="option in candidate.options" :key="option.optionId" variant="secondary" size="sm" :run="() => hire(candidate, option)">
          <span class="hire-cost">{{ option.durationSec / 3600 }}h/<img :src="itemIcon(1034)" alt="美食金币">{{ fmt(option.wage) }}</span>
        </RestaurantActionButton>
      </div>
      <span v-else class="rest-muted-text">{{ candidate.hireReason || candidate.stateName }}</span>
    </div>
  </DefineCandidate>
  <div class="page-stack restaurant-page" :class="{ 'fixed-content-page': state?.exists && section !== 'overview' && presence !== 'offline' }">
    <PurchaseDialog
      mall-typography :open="!!purchase" :goods="purchase" :pending="busy" :quantity-cap="purchase?.isFree ? 1 : 999"
      :limit-label="purchase?.limitName" @close="purchase = null" @confirm="confirmPurchase"
    />
    <PageTabs class="restaurant-tabs" :value="section" animated @update:value="selectSection">
      <NTab v-for="tab in TABS" :key="tab.key" :name="tab.key" :disabled="busy && tab.key !== section">
        <span class="inline-flex items-center gap-2"><span :class="tab.icon" />{{ tab.label }}</span>
      </NTab>
    </PageTabs>

    <EmptyState v-if="!currentAccountId" title="请先选择账号" description="在左侧选择账号后查看餐厅" icon="i-carbon-user-avatar" />

    <template v-else>
      <OfflineState v-if="presence === 'offline' || (!state && error)" :retry="reloadAccount" />
      <div v-else-if="!state && loading" class="rest-card rest-muted page-card-surface">
        正在进入餐厅场景并读取数据…
      </div>

      <RestaurantPanel v-else-if="state && !state.exists" class="create-card">
        <template #header>
          <h2 class="rest-card__title">
            开设我的餐厅
          </h2>
        </template>
        <p class="rest-muted-text">
          请先在 QQ 经典农场中解锁餐厅，再填写开店信息。
        </p>
        <div class="create-form">
          <BaseInput v-model="createForm.name" :disabled="blocked" label="餐厅名称" :maxlength="20" placeholder="比如：泉畔食坊" />
          <BaseSelect v-model="createForm.cuisineId" :disabled="blocked" label="主菜系" :options="CUISINES.map(c => ({ label: c.name, value: c.id }))" />
          <BaseSelect v-model="createForm.avatar" :disabled="blocked" label="餐厅形象" :options="AVATARS" />
        </div>
        <RestaurantActionButton variant="primary" size="sm" :run="submitCreate">
          开张
        </RestaurantActionButton>
      </RestaurantPanel>

      <template v-else-if="state">
        <!-- 概览 -->
        <template v-if="section === 'overview'">
          <section class="ov-account page-card-surface">
            <div class="ov-account__head">
              <h3 class="rest-card__title">
                餐厅 Lv.{{ state.info.level }}
                <small>{{ state.cuisineName }}</small>
              </h3>
              <div class="mall-balance ov-balances">
                <span v-for="asset in balances" :key="asset.id" class="mall-balance__item" :title="asset.label">
                  <img v-if="asset.icon && !failedImages[asset.id]" :src="asset.icon" :alt="asset.label" @error="markImageFailed(String(asset.id))">
                  <span v-else>{{ currencyEmoji(asset.id) }}</span>
                  {{ asset.amount === null ? '—' : fmt(asset.amount) }}
                </span>
              </div>
              <div class="ov-account__actions">
                <NButton v-if="opening" secondary :disabled="blocked" @click="activityDialog = 'opening'">
                  开业大吉
                </NButton>
                <NButton v-if="battlePass" secondary :disabled="blocked" @click="activityDialog = 'battlePass'">
                  爆单计划
                </NButton>
                <NButton secondary :disabled="blocked" @click="activityDialog = 'tasks'">
                  成长任务
                </NButton>
                <NButton secondary :disabled="blocked" @click="activityDialog = 'automation'">
                  餐厅设置
                </NButton>
                <RefreshButton title="刷新餐厅" :loading="refreshing" :disabled="blocked" @click="refreshManually" />
              </div>
            </div>
            <div class="ov-exp">
              <div class="ov-exp__labels">
                <span>餐厅经验</span>
                <span class="ov-exp__value">{{ experience.text }}</span>
              </div>
              <div
                class="ui-experience-track ui-progress-track" role="progressbar" aria-label="餐厅经验"
                :aria-valuenow="Math.round(experience.percent)" :aria-valuetext="experience.text"
              >
                <div class="ui-experience-fill" :style="{ width: `${experience.percent}%` }" />
              </div>
            </div>
          </section>

          <RestaurantPanel class="ov-summary">
            <template #header>
              <h3 class="rest-card__title">
                经营速览
              </h3>
              <div class="rest-actions">
                <RestaurantActionButton variant="secondary" size="sm" :run="() => act('cleanTrash', { gid: '' })">
                  清理垃圾
                </RestaurantActionButton>
                <RestaurantActionButton variant="primary" size="sm" :disabled="!lowStockSlots.length" :run="() => act('restock', { all: true })">
                  一键补货
                </RestaurantActionButton>
              </div>
            </template>
            <dl class="ov-forecast">
              <div v-for="item in overviewStats" :key="item.label">
                <dt><span :class="item.icon" aria-hidden="true" />{{ item.label }}</dt>
                <dd>{{ item.value }}</dd>
              </div>
            </dl>
            <div v-if="stockGroups.length" class="ov-stock">
              <section v-for="group in stockGroups" :key="group.kind" class="ov-stock__group">
                <h4>
                  {{ group.label }}
                  <PanelStat label="已上架" :value="group.listed" :total="group.opened" />
                </h4>
                <div v-if="!group.slots.length" class="rest-muted-text">
                  {{ group.opened ? '暂无上架菜品' : '尚未解锁' }}
                </div>
                <div v-for="slot in group.slots" :key="slot.slotId" class="ov-stock__dish">
                  <img v-if="slot.dishId" class="dish-icon dish-icon--sm" :src="slot.dishIcon" alt="">
                  <span v-else class="dish-icon dish-icon--sm"><span class="i-carbon-add" /></span>
                  <div class="ov-stock__detail">
                    <div class="ov-stock__line">
                      <span :title="slot.dishName">{{ slot.dishName }} <span v-if="slot.dishId" class="rest-muted-text">Lv.{{ CATALOG.dishes[slot.dishId]?.level ?? '—' }}</span></span>
                      <span v-if="slot.dishId" class="rest-muted-text"><span>{{ fmt(slot.stock) }}</span> / {{ fmt(slot.maxStock) }} 份</span>
                    </div>
                    <div v-if="slot.dishId && slot.maxStock" class="ui-progress-track ui-experience-track" aria-hidden="true">
                      <div class="ui-experience-fill" :style="{ width: `${Math.min(100, slot.stock / slot.maxStock * 100)}%` }" />
                    </div>
                  </div>
                  <div class="rest-actions stock-actions">
                    <RestaurantActionButton v-if="slot.dishId" size="sm" variant="secondary" :disabled="slot.stock >= slot.maxStock" :run="() => act('restock', { slotId: slot.slotId, expectedDishId: slot.dishId })">
                      补货
                    </RestaurantActionButton>
                    <NPopover trigger="click" placement="bottom-end" :style="{ padding: 0 }" :show="pickerSlot === slot.slotId" @update:show="togglePicker(slot.slotId, $event)">
                      <template #trigger>
                        <BaseButton size="sm" variant="secondary" :disabled="blocked">
                          {{ slot.dishId ? '更换' : '上架' }}
                        </BaseButton>
                      </template>
                      <div v-if="pickerSlot === slot.slotId" class="dish-picker">
                        <div class="dish-picker__search">
                          <BaseInput v-model="dishSearch" placeholder="搜索菜品名称" aria-label="搜索菜品名称" />
                        </div>
                        <div class="dish-picker__list">
                          <div v-if="!availableMenu.length" class="rest-empty">
                            没有匹配的菜品
                          </div>
                          <component
                            :is="dish.reason || blocked ? 'div' : 'button'" v-for="dish in availableMenu" :key="dish.recipeId"
                            class="dish-option" :aria-disabled="!!dish.reason || blocked"
                            @click="!blocked && !dish.reason && requestDish(slot, dish.recipeId)"
                          >
                            <img :src="dish.icon" alt="" loading="lazy">
                            <span>{{ dish.name }}</span><span>Lv.{{ dish.level }}</span>
                            <span>{{ dish.reason }}</span>
                          </component>
                        </div>
                      </div>
                    </NPopover>
                  </div>
                </div>
              </section>
            </div>
          </RestaurantPanel>

          <!-- 偷师进行中 -->
          <section v-if="activeDispatches.length" class="rest-card study-banner page-card-surface">
            <div v-for="d in activeDispatches" :key="d.dispatchId" class="study-banner__item">
              <img class="dish-icon dish-icon--sm" :src="d.dish.icon" :alt="d.dish.name" @error="markImageFailed(`study-${d.recipeId}`)">
              <div class="study-banner__body">
                <b>在 {{ d.hostName }} 的餐厅偷师「{{ d.dish.name }}」</b>
                <div class="rest-muted-text">
                  {{ d.status === 2 ? '已完成，待结算' : `剩余 ${fmtRemaining(dispatchRemaining(d))}` }} · 待结算熟练度 {{ d.pendingMastery }}/{{ d.targetMastery }}
                </div>
                <div class="ui-progress-track ui-experience-track">
                  <div class="ui-experience-fill" :style="{ width: `${dispatchProgress(d)}%` }" />
                </div>
              </div>
              <div class="study-banner__actions">
                <RestaurantActionButton variant="secondary" size="sm" :run="() => recallStudy(d)">
                  {{ d.status === 2 ? '结算' : '召回' }}
                </RestaurantActionButton>
                <BaseButton variant="secondary" size="sm" :disabled="blocked" @click="researchMode = false; detailDish = d.dish">
                  查看
                </BaseButton>
              </div>
            </div>
          </section>

          <div class="overview-workspace">
            <RunLogCard default-module="restaurant" />
          </div>
        </template>

        <!-- 装扮 -->
        <template v-else-if="section === 'personal'">
          <div class="decor-overview page-card-surface">
            <BookOverview
              embedded
              hide-title title="装扮等级"
              :badge-value="state.decor.level" badge-label="等级"
              :percent="decorPercent"
              :progress-text="`${fmt(state.decor.score)} / ${state.decor.nextLevelScore ? fmt(state.decor.nextLevelScore) : '—'}`"
              :hint="state.decor.nextLevelScore > state.decor.score ? `距下一级还差 ${fmt(state.decor.nextLevelScore - state.decor.score)} 评分` : ''"
            >
              <template #heading>
                <div v-if="state.decor.buffs?.length" class="decor-buffs">
                  <span v-for="buff in state.decor.buffs" :key="buff.type" class="ui-text-tiny-12 rounded px-1 leading-tight font-medium" :class="getPlatformClass('wx')">
                    {{ buffText(buff) }}
                  </span>
                </div>
                <span v-else class="rest-muted-text">当前等级暂无加成</span>
              </template>
            </BookOverview>
          </div>

          <!-- 建造 / 装修 -->
          <RestaurantPanel scrollable>
            <template #header>
              <h3 class="rest-card__title">
                <PanelStat label="已拥有" :value="ownedBuildCount" :total="state.build.items.length" />
              </h3>
            </template>
            <div v-if="state.buildError" class="rest-inline-error">
              家具目录读取失败：{{ state.buildError }}
            </div>
            <template #filters>
              <div class="filter-bar">
                <BaseButton
                  v-for="{ name: category, items } in furnitureGroups"
                  :key="category"
                  size="sm"
                  :aria-pressed="activeGroup?.name === category" :variant="(activeGroup?.name === category) ? 'primary' : 'secondary'"
                  :disabled="blocked"
                  @click="buildCategory = category"
                >
                  {{ category }}
                  <small>{{ items.length }}</small>
                </BaseButton>
              </div>
            </template>
            <div v-if="!buildItems.length" class="rest-empty">
              该分类暂无家具
            </div>
            <div v-else class="build-grid">
              <div v-for="item in buildItems" :key="`${item.cfgId}:${item.furnitureCfgId}`" class="build-item selection-card" :class="{ 'selection-card--selected': selectedFurniture?.cfgId === item.cfgId, 'build-item--locked': isBuildLocked(item) }">
                <div class="build-item__icon">
                  <img v-if="item.hasIcon && !failedImages[`build-${item.furnitureCfgId}`]" :src="item.furnitureIcon" :alt="item.name || item.furnitureType" loading="lazy" @error="failedImages[`build-${item.furnitureCfgId}`] = true">
                  <span v-else>🪑</span>
                </div>
                <div class="build-item__body">
                  <b>{{ item.name || item.furnitureType }} <small v-if="!item.name">#{{ item.furnitureCfgId }}</small></b>
                  <div class="rest-muted-text">
                    <template v-if="item.instanceId">
                      可用库存 {{ item.owned - item.used }} 件
                    </template>
                    <template v-else-if="item.isSkin && item.owned">
                      已解锁皮肤
                    </template>
                    <template v-else>
                      {{ fmt(item.price) }} 美食金币
                    </template>
                  </div>
                  <div class="rest-muted-text">
                    <template v-if="item.isSkin">
                      已应用 {{ item.used }} 处
                    </template>
                    <template v-else>
                      已摆放 {{ item.used }} 件<span v-if="item.limit"> · 同类上限 {{ item.limit }}</span>
                    </template>
                  </div>
                </div>
                <RestaurantActionButton variant="secondary" size="sm" :disabled="isBuildLocked(item)" :run="() => chooseFurniture(item)">
                  {{ isBuildLocked(item) ? lockText(item) : item.isSkin ? '全部换肤' : item.instanceId ? '全部摆放' : '摆放' }}
                </RestaurantActionButton>
              </div>
            </div>
          </RestaurantPanel>
        </template>

        <!-- 菜谱 -->
        <template v-else-if="section === 'recipes'">
          <!-- 菜谱列表 -->
          <RestaurantPanel scrollable>
            <template #header>
              <h3 class="rest-card__title">
                <PanelStat label="已掌握" :value="masteredRecipes.length" :total="completedRecipes.length" />
              </h3>
              <div class="kind-switch">
                <BaseButton size="sm" :aria-pressed="recipeKind === 'main'" :variant="(recipeKind === 'main') ? 'primary' : 'secondary'" :disabled="blocked" @click="recipeKind = 'main'; detailDish = null">
                  <img src="/restaurant-assets/ui/tab-main.png" alt="">主菜
                </BaseButton>
                <BaseButton size="sm" :aria-pressed="recipeKind === 'side'" :variant="(recipeKind === 'side') ? 'primary' : 'secondary'" :disabled="blocked" @click="recipeKind = 'side'; recipeCuisine = 'all'; detailDish = null">
                  <img src="/restaurant-assets/ui/tab-side.png" alt="">配餐
                </BaseButton>
              </div>
            </template>

            <template #filters>
              <div v-if="recipeKind === 'main'" class="cuisine-bar">
                <BaseButton size="sm" :aria-pressed="recipeCuisine === 'all'" :variant="(recipeCuisine === 'all') ? 'primary' : 'secondary'" :disabled="blocked" @click="recipeCuisine = 'all'">
                  全部菜系
                </BaseButton>
                <BaseButton v-for="cuisine in CUISINES" :key="cuisine.id" size="sm" :aria-pressed="recipeCuisine === cuisine.id" :variant="(recipeCuisine === cuisine.id) ? 'primary' : 'secondary'" :disabled="blocked" @click="recipeCuisine = cuisine.id">
                  {{ cuisine.name }}
                </BaseButton>
              </div>
              <div v-else class="rest-muted-text">
                配餐达到餐厅等级要求即可上架。
              </div>
            </template>
            <div class="recipe-grid">
              <div v-for="recipe in filteredRecipes" :key="recipe.recipeId" class="recipe-card" :class="{ 'recipe-card--locked': recipe.levelLocked }">
                <div class="recipe-card__top">
                  <div class="recipe-thumb">
                    <img class="recipe-card__img" :src="recipe.icon" :alt="recipe.name" loading="lazy">
                    <span v-if="recipe.levelLocked" class="recipe-lock i-carbon-locked" aria-label="未解锁" />
                  </div>
                  <div>
                    <b>{{ recipe.name }}</b>
                    <div class="rest-muted-text">
                      {{ recipe.isSide ? '配餐' : recipe.cuisineName }} · Lv.{{ recipe.level }}
                    </div>
                  </div>
                  <div class="recipe-card__actions">
                    <BaseButton size="sm" variant="secondary" :disabled="blocked" @click="researchMode = false; detailDish = recipe">
                      详情
                    </BaseButton>
                    <BaseButton v-if="recipe.canResearch && recipe.requiredCount" size="sm" variant="secondary" :disabled="blocked" @click="researchDish(recipe)">
                      研发
                    </BaseButton>
                  </div>
                </div>
                <div class="recipe-card__meta">
                  <span>售价 {{ fmt(recipe.price) }}</span>
                  <span>利润 {{ fmt(recipe.profit) }}</span>
                  <span>经验 {{ fmt(recipe.exp) }}</span>
                </div>
                <div class="recipe-card__foot">
                  <span v-if="recipe.levelLocked" class="rest-muted-text">{{ unlockLabel(recipe) }}</span>
                  <span v-else-if="recipe.researching" class="rest-tag rest-tag--warn">研发中 {{ fmtRemaining(researchRemaining(recipe)) }}</span>
                  <span v-else-if="recipe.mastered" class="rest-muted-text">已掌握 · 可上架</span>
                  <span v-else-if="recipe.canResearch" class="rest-muted-text">待研发</span>
                  <div v-else-if="recipe.proficiencyMax" class="recipe-progress rest-muted-text" title="通过偷师积累熟练度，进度满后掌握菜品">
                    待偷师 · 熟练度 {{ recipe.proficiency }}/{{ recipe.proficiencyMax }}
                    <div class="ui-progress-track ui-experience-track">
                      <div class="ui-experience-fill" :style="{ width: `${Math.min(100, recipe.proficiency / Math.max(1, recipe.proficiencyMax) * 100)}%` }" />
                    </div>
                  </div>
                  <span v-else class="rest-muted-text">未掌握</span>
                </div>
              </div>
            </div>
          </RestaurantPanel>
        </template>

        <!-- 仓库 -->
        <template v-else-if="section === 'warehouse'">
          <RestaurantPanel scrollable>
            <template #header>
              <h3 class="rest-card__title">
                <PanelStat label="已占用" :value="state.bag.usedSlots" :total="state.bag.capacity || undefined" />
              </h3>
            </template>
            <div v-if="state.bagError" class="rest-inline-error">
              仓库读取失败：{{ state.bagError }}
            </div>
            <div v-if="!state.bag.items.length" class="rest-empty">
              仓库里暂时没有餐厅道具
            </div>
            <div v-else class="warehouse-grid">
              <div v-for="item in state.bag.items" :key="item.itemId" class="warehouse-item">
                <img v-if="(itemIcon(item.itemId) || item.icon) && !failedImages[`bag-${item.itemId}`]" :src="itemIcon(item.itemId) || item.icon" :alt="item.name" @error="failedImages[`bag-${item.itemId}`] = true">
                <div v-else class="warehouse-item__fallback">
                  {{ currencyEmoji(item.itemId) }}
                </div>
                <b>{{ item.name }}</b>
                <span>×{{ fmt(item.count) }}</span>
                <BaseButton v-if="[6021, 6022, 80041, 80042, 80043, 390001].includes(item.itemId)" size="sm" variant="secondary" :disabled="blocked || item.locked || !item.count" @click="openItem(item)">
                  使用
                </BaseButton>
              </div>
            </div>
          </RestaurantPanel>
        </template>

        <!-- 商城 -->
        <template v-else-if="section === 'mall'">
          <section class="restaurant-mall panel-scroll-layout page-card-surface">
            <div class="panel-titlebar panel-titlebar--flush margin-shell">
              <div class="margin-content">
                <CommerceShopBar :currencies="mallCurrencies" :loading="loading" :disabled="blocked" refresh-label="刷新餐厅商城" @refresh="refreshManually">
                  <template #actions>
                    <BaseInput v-model="mallSearch" type="search" placeholder="关键词" />
                    <BaseSelect :model-value="mallSlot" fit-width :options="mallOptions" :disabled="blocked" @update:model-value="switchMallTab(Number($event))" />
                  </template>
                </CommerceShopBar>
              </div>
            </div>
            <div class="restaurant-mall__body panel-scroll-body">
              <div v-if="mallError" class="rest-inline-error">
                {{ mallError }}
              </div>
              <div v-if="!mallProducts.length && !mallError" class="rest-empty">
                {{ loading ? '正在读取商城商品…' : '没有匹配的商品' }}
              </div>
              <section v-else class="goods-grid">
                <article v-for="goods in mallProducts" :key="`${goods.slotType}:${goods.productId}`" class="goods-card" :class="{ 'is-unavailable': !goods.canBuy }">
                  <h3 class="goods-card__name" :title="goods.name">
                    {{ goods.name }}
                  </h3>
                  <div class="goods-card__rewards">
                    <span v-for="reward in goods.rewards" :key="reward.id" class="reward-chip" :title="reward.name">
                      <CommerceItemImage :src="reward.image" :alt="reward.name" size="md" />
                      <b>×{{ fmt(reward.count) }}</b>
                    </span>
                  </div>
                  <div class="goods-card__meta">
                    <span class="commerce-limit">{{ goods.restrictionText }}</span>
                    <span v-if="goods.discountText"> · {{ goods.discountText }}</span>
                  </div>
                  <NButton type="primary" class="goods-card__purchase" :disabled="blocked || !goods.canBuy" :title="goods.unavailableReason || goods.name" @click="purchase = goods">
                    <template v-if="!goods.isFree">
                      <CommerceItemImage :src="goods.price.image" :alt="goods.price.name" size="sm" />
                      <span>{{ formatCompactAmount(goods.price.count) }}</span>
                    </template>
                    <template v-else>
                      {{ mallButtonText(goods) }}
                    </template>
                  </NButton>
                </article>
              </section>
            </div>
          </section>
        </template>

        <template v-else-if="section === 'work'">
          <RestaurantPanel v-if="state.employ.locked" scrollable>
            <template #header>
              <h3 class="rest-card__title">
                人才市场
              </h3>
            </template>
            <div class="rest-empty">
              员工功能尚未解锁
            </div>
          </RestaurantPanel>
          <template v-else>
            <section class="rest-grid">
              <RestaurantPanel scrollable>
                <template #header>
                  <h3 class="rest-card__title">
                    <PanelStat label="店铺员工" :value="state.employees.length" :total="state.employ.capacity || undefined" />
                  </h3>
                </template>
                <div v-if="!state.employees.length" class="rest-empty">
                  暂无员工，可在下方人才市场雇佣
                </div>
                <div v-for="employee in state.employees" :key="employee.id || employee.instanceId" class="employee-row">
                  <div class="employee-avatar">
                    {{ String(employee.name || '员').slice(0, 1) }}
                  </div>
                  <div class="employee-row__body">
                    <div class="employee-identity">
                      <b>{{ employee.name }}</b>
                      <span class="ui-text-tiny-12 rounded px-1 leading-tight font-medium" :class="getPlatformClass('wx')">{{ employee.roleName }}</span>
                    </div>
                    <span v-for="b in employee.buffs || []" :key="`${employee.id}:${b.cfgId}:${b.type}`" class="rest-tag rest-tag--muted">{{ b.name }}</span>
                    <div class="rest-muted-text">
                      {{ employee.expireAt ? `到期：${fmtSec(employee.expireAt)}` : '长期雇佣' }}
                    </div>
                  </div>
                  <span class="rest-tag" :class="{ 'rest-tag--warn': employee.expired }">{{ employee.expired ? '已到期' : '在岗' }}</span>
                </div>
              </RestaurantPanel>
              <RestaurantPanel scrollable>
                <template #header>
                  <h3 class="rest-card__title">
                    我的兼职
                  </h3>
                </template>
                <div v-if="state.employ.selfJob" class="info-list">
                  <div><span>工作餐厅</span><b>{{ state.employ.selfJob.shopName || '—' }}</b></div>
                  <div><span>职位</span><b>{{ state.employ.selfJob.roleName }}</b></div>
                  <div><span>今日特长</span><span class="specialty" :title="state.employ.selfJob.buffs.map(buffText).join('、')">{{ state.employ.selfJob.specialty || '—' }}</span></div>
                  <div><span>工作时间</span><b>{{ fmtSec(state.employ.selfJob.dayStart) }} 至 {{ fmtSec(state.employ.selfJob.dayEnd) }}</b></div>
                  <div><span>预计 / 实际工资</span><b>{{ fmt(state.employ.selfJob.expectWage) }} / {{ fmt(state.employ.selfJob.actualWage) }}</b></div>
                </div>
                <div v-else class="rest-empty">
                  暂无兼职信息，可在好友的餐厅求职
                </div>
                <div v-if="state.employ.todayBuffs?.length" class="rest-muted-text">
                  今日求职特长
                  <span v-for="buff in state.employ.todayBuffs" :key="buff.cfgId" class="specialty" :title="buffText(buff)">{{ buff.name }}</span>
                </div>
                <div v-if="state.employ.activeBuffs?.length" class="rest-muted-text">
                  当前生效增益：{{ state.employ.activeBuffs.map((b: any) => b.name).join('、') }}
                </div>
              </RestaurantPanel>
            </section>

            <RestaurantPanel scrollable>
              <template #header>
                <h3 class="rest-card__title">
                  <PanelStat label="人才市场" :value="hireableCount" :total="state.candidates.length" />
                </h3>
                <div class="rest-actions">
                  <BaseButton size="sm" variant="secondary" :disabled="blocked" @click="activityDialog = 'records'">
                    雇佣记录
                  </BaseButton>
                  <RefreshButton title="刷新人才市场" :loading="refreshing" :disabled="blocked" @click="refreshManually" />
                </div>
              </template>
              <div v-if="state.candidateError" class="rest-inline-error">
                人才市场读取失败：{{ state.candidateError }}
              </div>
              <div v-else-if="!state.candidates.length" class="rest-empty">
                暂无可雇佣候选
              </div>
              <div class="candidate-grid">
                <CandidateCard v-for="candidate in state.candidates" :key="candidateKey(candidate)" :candidate="candidate" />
              </div>
            </RestaurantPanel>
          </template>
        </template>

        <!-- 好友 -->
        <template v-else-if="section === 'friends'">
          <RestaurantPanel class="restaurant-friends" scrollable>
            <template #header>
              <h3 class="rest-card__title">
                <PanelStat label="好友餐厅" :value="state.friends.length" />
              </h3>
              <div class="rest-actions">
                <span v-if="state.hostTuition?.cap" class="rest-muted-text">今日偷师收益</span>
                <RestaurantReward v-if="state.hostTuition?.cap" :reward="state.hostTuition.cap">
                  {{ fmt(state.hostTuition.earned?.amount || 0) }}/{{ fmt(state.hostTuition.cap.amount) }}
                </RestaurantReward>
                <RefreshButton title="刷新好友餐厅" :loading="refreshing" :disabled="blocked || refreshing" @click="refreshManually" />
              </div>
            </template>
            <div v-if="state.hostLearnerError" class="rest-inline-error">
              {{ state.hostLearnerError }}
            </div>
            <div v-if="!state.friends.length" class="rest-empty">
              {{ state.friendError || '暂无餐厅好友，将自动刷新' }}
            </div>
            <ul v-else class="panel-list list-divider restaurant-friend-list">
              <li v-for="friend in state.friends" :key="friend.gid" class="friend-card">
                <img v-if="friend.avatarUrl && !failedAvatars[friend.gid]" :src="friend.avatarUrl" :alt="friend.name" class="friend-card__avatar" @error="failedAvatars[friend.gid] = true">
                <div v-else class="friend-card__avatar friend-card__avatar--fallback">
                  {{ friendInitial(friend) }}
                </div>
                <div class="friend-card__body">
                  <span>{{ friend.name }}</span>
                  <span class="rest-muted-text">{{ friend.level ? `餐厅 Lv.${friend.level}` : '餐厅等级未知' }}</span>
                  <span v-if="friend.closeFriendLevel" class="rest-tag">密友 Lv.{{ friend.closeFriendLevel }}</span>
                </div>
                <div class="friend-card__actions">
                  <RestaurantActionButton :variant="friend.canMooch ? 'success' : 'secondary'" size="sm" :run="() => act('mooch', { gid: friend.gid })">
                    蹭饭
                  </RestaurantActionButton>
                  <BaseButton :variant="friend.canHire ? 'success' : 'secondary'" size="sm" :disabled="blocked" @click="friendDialog = { mode: '雇佣', friend }">
                    雇佣
                  </BaseButton>
                  <RestaurantActionButton :variant="friend.canStudy ? 'success' : 'secondary'" size="sm" :run="() => openStudy(friend)">
                    偷师
                  </RestaurantActionButton>
                  <BaseButton :variant="socialItems.length && friend.level ? 'success' : 'secondary'" size="sm" :disabled="blocked" @click="friendDialog = { mode: '使用', friend }">
                    使用
                  </BaseButton>
                  <RestaurantActionButton :variant="friend.canClean ? 'success' : 'secondary'" size="sm" :run="() => act('cleanTrash', { gid: friend.gid })">
                    清理
                  </RestaurantActionButton>
                </div>
              </li>
            </ul>
          </RestaurantPanel>
        </template>
      </template>

      <ActionConfirmDialog
        v-if="activityDialog === 'tasks'" show title="成长任务" :width="440"
        hide-confirm cancel-text="关闭" @cancel="activityDialog = null"
      >
        <div v-if="state.taskError" class="rest-inline-error">
          任务读取失败：{{ state.taskError }}
        </div>
        <div v-else-if="!restaurantTasks.length" class="rest-empty">
          暂无成长任务
        </div>
        <div v-else class="task-list panel-list has-divider">
          <div v-for="task in restaurantTasks" :key="task.taskId" class="task-row">
            <div class="task-row__main">
              <span>{{ task.desc }}</span>
              <div class="task-row__progress">
                <div class="ui-progress-track ui-experience-track">
                  <div class="ui-experience-fill" :style="{ width: `${Math.min(100, task.target ? task.progress / task.target * 100 : 0)}%` }" />
                </div>
              </div>
            </div>
            <div class="task-row__footer">
              <div class="task-row__rewards">
                <span class="rest-muted-text">{{ task.progress }}/{{ task.target }}</span>
                <RestaurantReward v-for="reward in task.rewards" :key="reward.itemId" :reward="reward" />
              </div>
              <RestaurantActionButton v-if="task.canClaim" variant="primary" size="sm" :run="() => claimTask(task)">
                领取
              </RestaurantActionButton>
              <span v-else-if="task.isClaimed" class="rest-tag rest-tag--muted">已领取</span>
              <span v-else class="rest-tag rest-tag--muted">{{ task.completed ? '待领取' : '进行中' }}</span>
            </div>
          </div>
        </div>
      </ActionConfirmDialog>

      <ActionConfirmDialog v-if="activityDialog === 'records'" show :width="460" title="雇佣记录" hide-confirm cancel-text="关闭" @cancel="activityDialog = null">
        <div v-if="!state.employ.records?.length" class="records-empty rest-muted-text">
          暂无雇佣记录
        </div>
        <div v-for="record in state.employ.records || []" :key="record.employmentId" class="rest-row">
          <div class="rest-row__dish">
            <div class="employee-avatar">
              {{ String(record.name || '员').slice(0, 1) }}
            </div>
            <div>
              <b>{{ record.name }} · {{ record.roleName }}</b>
              <div class="rest-muted-text">
                {{ fmtSec(record.startAt) }} ~ {{ fmtSec(record.endAt) }} · 工作 {{ fmt(record.workSec) }} 秒
              </div>
            </div>
          </div>
          <span class="rest-tag">员工所得 {{ fmt(record.employeeFinal) }} · 雇主返还 {{ fmt(record.employerRefund) }}</span>
        </div>
      </ActionConfirmDialog>
      <ActionConfirmDialog
        v-if="selectedFurniture && (!furniturePlan.length || layoutPreview || !busy)" show :width="330" :title="`${selectedFurniture.isSkin ? '换肤' : '摆放'} · ${selectedFurniture.name}`"
        confirm-text="确认" cancel-text="关闭" :loading="busy && !!layoutPreview" :disabled="blocked || !canSaveLayout"
        @cancel="selectedFurniture = null" @confirm="saveLayout"
      >
        <div v-if="!furniturePlan.length" class="rest-empty">
          {{ selectedFurniture.isSkin ? '没有可更换此外观的同类家具' : '当前区域没有可用位置' }}
        </div>
        <template v-else>
          <span v-if="selectedFurniture.isSkin">{{ selectedFurniture.furnitureType === '地板' ? '更换全部地板' : `全部换肤 · ${furniturePlan.length} 件` }}</span>
          <span v-else-if="inventoryIds.length">摆放库存 {{ furniturePlan.length }} / {{ inventoryIds.length }} 件</span>
          <span v-else>购买并摆放 1 件</span>
          <div v-if="layoutPreview" class="preview-box">
            <span v-if="layoutPreview.decorChange">装修评分 {{ layoutPreview.decorChange.oldScore }} → {{ layoutPreview.decorChange.newScore }}</span>
            <span>{{ layoutPreview.costs.length ? layoutPreview.costs.map((c: any) => `${c.name} × ${fmt(c.amount)}`).join('、') : '无需额外消耗' }}</span>
            <span v-if="!layoutPreview.quote">请更新并重启助手后端再保存</span>
            <span v-else-if="!canSaveLayout">仅支持使用美食金币装修</span>
          </div>
          <div v-else class="rest-muted-text">
            {{ busy ? '正在核对费用…' : error || '请关闭后重试' }}
          </div>
        </template>
      </ActionConfirmDialog>

      <RestaurantAutomation
        v-if="activityDialog === 'automation'" :key="String(currentAccountId)" :account-id="String(currentAccountId)" :friends="state.friends || []"
        @close="activityDialog = null" @saved="activityDialog = null; reload()"
      />
      <OpeningDialog
        v-if="activityDialog === 'opening' && opening" :opening="opening" :busy="busy" :loading="loading"
        @close="activityDialog = null" @claim="act('claimOpeningAll')"
      />
      <BattlePassDialog
        v-if="activityDialog === 'battlePass' && battlePass" :pass="battlePass" :busy="busy" :loading="loading"
        @close="activityDialog = null" @claim="act('claimBattlePassAll')"
      />

      <ActionConfirmDialog
        v-if="pendingReplacement" show title="确认替换菜品" :width="420" confirm-text="确认替换"
        :loading="busy" :disabled="loading" @cancel="pendingReplacement = null" @confirm="confirmReplacement"
      >
        <div class="replacement">
          <span>槽位 {{ pendingReplacement.slot.slotId }} · 当前库存 {{ pendingReplacement.slot.stock }}/{{ pendingReplacement.slot.maxStock }}</span>
          <div class="replacement-grid">
            <span>菜品</span><span>当前</span><span>替换后</span>
            <span>名称</span><b>{{ pendingReplacement.slot.dishName }}</b><b>{{ pendingReplacement.dish.name }}</b>
            <span>利润</span><span>{{ pendingReplacement.previous?.profit ?? '—' }}</span><span>{{ pendingReplacement.dish.profit }}</span>
            <span>经验</span><span>{{ pendingReplacement.previous?.exp ?? '—' }}</span><span>{{ pendingReplacement.dish.exp }}</span>
          </div>
        </div>
      </ActionConfirmDialog>

      <ActionConfirmDialog
        v-if="friendDialog && !bagItem" show :width="380" :title="`${friendDialog.mode} · ${friendDialog.friend.name}`"
        hide-confirm :loading="busy" cancel-text="关闭" @cancel="friendDialog = null"
      >
        <template v-if="friendDialog.mode === '雇佣'">
          <CandidateCard v-if="friendCandidate" :candidate="friendCandidate" />
          <span v-else>{{ state.employ.locked ? '员工功能尚未解锁' : state.candidateError || '该好友当前不在可雇佣名单中' }}</span>
        </template>
        <template v-else-if="friendDialog.mode === '偷师'">
          <span v-if="!visit?.studyCandidates?.length">暂无可偷师的菜品</span>
          <div v-for="dish in visit?.studyCandidates" :key="dish.recipeId" class="friend-choice">
            <img :src="dish.dish.icon" alt="">
            <span>{{ dish.dish.name }} · Lv.{{ dish.dish.level }}</span>
            <RestaurantActionButton variant="secondary" size="sm" :disabled="dish.cost?.itemId === 1004" :run="() => dispatchStudy(dish.recipeId)">
              偷师
            </RestaurantActionButton>
          </div>
        </template>
        <template v-else>
          <span v-if="!socialItems.length">{{ state.bagError || '没有可在好友餐厅使用的道具' }}</span>
          <div v-for="item in socialItems" :key="item.itemId" class="friend-choice">
            <img :src="itemIcon(item.itemId)" alt="">
            <span>{{ item.name }} ×{{ fmt(item.count) }}</span>
            <BaseButton variant="primary" size="sm" :disabled="blocked" @click="openItem(item, friendDialog.friend.gid)">
              使用
            </BaseButton>
          </div>
        </template>
      </ActionConfirmDialog>

      <!-- 仓库道具 -->

      <ActionConfirmDialog
        v-if="bagItem && friendDialog?.mode === '使用'" show :width="340" :title="`向 ${friendDialog.friend.name} 使用 ${bagItem.name}`" confirm-text="确认使用"
        :loading="busy" :disabled="blocked || !validUseCount" @cancel="bagItem = null" @confirm="useBagItem"
      >
        <div class="flex items-center justify-center gap-3">
          <img :src="itemIcon(bagItem.itemId)" alt="" class="h-10 w-10 object-contain">
          <span>持有 {{ fmt(bagItem.count) }} 个</span>
        </div>
        <div class="friend-use-quantity">
          <span>使用数量</span>
          <TradeQuantityInput :count="useCount" :max="bagItem.count" label="使用数量" :disabled="busy" @change="useCount = $event" />
        </div>
      </ActionConfirmDialog>
      <ActionConfirmDialog
        v-else-if="bagItem" show :width="340" :title="`使用${bagItem.name} × 1`" confirm-text="使用" :loading="busy"
        :disabled="!useTarget || blocked" @cancel="bagItem = null" @confirm="useBagItem"
      >
        <template v-if="[6021, 6022, 390001].includes(bagItem.itemId)">
          <BaseSelect v-if="useTargets.length" v-model="useTarget" filterable :options="useTargets" placeholder="选择好友餐厅" label="放置到" :disabled="blocked" />
          <span v-else>暂无好友，请先到好友页刷新</span>
        </template>
        <span v-else>消耗一份外卖，立即售卖餐品。</span>
      </ActionConfirmDialog>
      <ActionConfirmDialog
        v-if="detailDish" :show="true" :title="detailDish.name" :width="420"
        hide-confirm :loading="busy" cancel-text="关闭" @cancel="detailDish = null"
      >
        <div class="dish-detail">
          <template v-if="!researchMode">
            <div class="dish-intro">
              <img class="dish-icon dish-icon--lg" :src="detailDish.icon" :alt="detailDish.name">
              <span>{{ detailDish.typeName || (detailDish.type === 'side' ? '配餐' : '主菜') }} · {{ detailDish.cuisineName || '—' }}</span>
            </div>
            <p class="rest-muted-text">
              {{ detailDish.desc || '暂无菜品描述' }}
            </p>
            <div class="info-list info-list--compact">
              <div><span>售价</span><b>{{ fmt(detailDish.price) }}</b></div>
              <div><span>利润</span><b>{{ fmt(detailDish.profit) }}</b></div>
              <div><span>经验</span><b>{{ fmt(detailDish.exp) }}</b></div>
              <div><span>解锁等级</span><b>{{ unlockLabel(detailDish) }}</b></div>
            </div>
          </template>
          <div v-if="detailDish.canResearch" class="trial-box">
            <h4 class="rest-subtitle">
              <PanelStat label="试做配方 · 已选" :value="selectedIngredients(detailDish).length" :total="detailDish.requiredCount" />
            </h4>
            <div class="trial-chips">
              <BaseButton v-for="ing in detailDish.ingredients" :key="ing" size="sm" :variant="selectedIngredients(detailDish).includes(ing) ? 'soft-success' : 'secondary'" :aria-pressed="selectedIngredients(detailDish).includes(ing)" :disabled="blocked" @click="toggleIngredient(detailDish, ing)">
                {{ ingredients.names[ing] || itemName(ing) }}{{ trialMatches[detailDish.recipeId]?.includes(ing) ? ' ✓' : trialMisses[detailDish.recipeId]?.includes(ing) ? ' ×' : '' }}
              </BaseButton>
            </div>
            <div class="rest-muted-text">
              绿色为已选食材，推荐仅供参考。✓ 匹配，× 不匹配
            </div>
            <div class="rest-actions">
              <RestaurantActionButton variant="secondary" size="sm" :disabled="selectedIngredients(detailDish).length !== detailDish.requiredCount" :run="() => trialRecipe(detailDish)">
                试做
              </RestaurantActionButton>
              <RestaurantActionButton v-if="detailDish.trialProgress?.canReveal" variant="secondary" size="sm" :run="() => trialRecipe(detailDish, true)">
                查看正确配方
              </RestaurantActionButton>
              <RestaurantActionButton variant="primary" size="sm" :run="() => research(detailDish)">
                开始研发
              </RestaurantActionButton>
            </div>
          </div>
        </div>
      </ActionConfirmDialog>
    </template>
  </div>
</template>

<style scoped>
/* 页签传送到公共页头，分割线固定在可视区，选中条随页签滚动。 */
:global(.page-tabs.restaurant-tabs .n-tabs-nav-scroll-wrapper) {
  box-shadow: inset 0 -1px var(--n-tab-border-color);
}
:global(.page-tabs.restaurant-tabs .n-tabs-nav-scroll-content) {
  --n-tab-border-color: transparent;
}

.restaurant-page,
.dish-detail {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: var(--ui-card-grid-gap);
  font-size: var(--ui-font-size-tiny-12);
  color: var(--ui-ink);
  line-height: 1.5;
  overflow-wrap: anywhere;
  font-variant-numeric: tabular-nums;
}

.restaurant-page:not(.fixed-content-page) {
  flex: none;
}
.decor-buffs {
  display: flex;
  flex-wrap: wrap;
  gap: var(--ui-card-grid-gap);
}
.restaurant-page.fixed-content-page > .decor-overview {
  flex: none;
}
.restaurant-page.fixed-content-page > .rest-grid {
  flex: none;
  max-height: 50%;
  grid-auto-rows: minmax(0, 1fr);
}
.restaurant-page:has(.overview-workspace) {
  flex: 1 0 auto;
}
.restaurant-page:has(.overview-workspace) > :not(.overview-workspace) {
  flex-shrink: 0;
}
.rest-card,
.ov-account {
  padding: var(--ui-main-card-inset);
}
.rest-card__title,
.rest-subtitle {
  margin: 0;
  font-size: var(--ui-font-size-medium-14);
  color: var(--ui-ink);
}

.rest-card__title small,
.rest-muted-text,
.rest-muted,
.rest-empty,
.info-list span,
.recipe-card__meta,
.ov-exp__labels,
.build-item__body small {
  font-size: var(--ui-font-size-tiny-12);
  color: var(--ui-muted);
}

.rest-card__title small {
  margin-inline-start: 4px;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.rest-card__title small,
.filter-bar small,
.rest-tag {
  line-height: 1.5;
}
.filter-bar small {
  margin-inline-start: 4px;
  font-size: var(--ui-font-size-tiny-11);
}
.rest-subtitle,
.rest-row b,
.recipe-card__top b,
.build-item__body b,
.friend-card__body b,
.candidate-card__info b,
.employee-row__body b {
  font-size: var(--ui-font-size-small-13);
}

.rest-empty,
.rest-muted {
  padding: var(--ui-main-card-inset);
  text-align: center;
}

.preview-box,
.trial-box {
  border-radius: var(--ui-radius-control);
  background: var(--ui-surface-soft);
  padding: var(--ui-main-card-inset);
}

.ov-exp__value {
  color: var(--ui-primary);
}
.rest-inline-error {
  color: var(--ui-danger);
}
.create-card {
  align-self: center;
  width: min(100%, 640px);
}
.create-card :deep(.base-button) {
  align-self: flex-end;
}
.rest-actions,
.filter-bar,
.cuisine-bar,
.kind-switch,
.trial-chips,
.task-row__rewards,
.mall-balance,
.mall-balance__item,
.recipe-card__meta,
.recipe-card__foot,
.ov-exp__labels,
.rest-row,
.rest-row__dish,
.employee-row,
.candidate-card__hire,
.friend-card__actions,
.study-banner__item,
.study-banner__actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--ui-card-grid-gap);
}

.rest-row,
.ov-exp__labels,
.recipe-card__foot {
  justify-content: space-between;
}
.employee-identity,
.hire-cost {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.hire-cost {
  gap: 2px;
  font-size: var(--ui-font-size-tiny-12);
}
.hire-cost img {
  width: 15px;
  height: 15px;
}

.rest-tag {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: var(--ui-compact-field-radius);
  background: var(--ui-primary-soft);
  color: var(--ui-primary);
  font-size: var(--ui-font-size-tiny-12);
}
.rest-tag--muted {
  background: var(--ui-surface-soft);
  color: var(--ui-muted);
}
.rest-tag--warn {
  background: var(--ui-warning-soft);
  color: var(--ui-warning);
}
.replacement {
  display: grid;
  gap: var(--ui-card-grid-gap);
  font-size: var(--ui-font-size-small-13);
}
.replacement-grid {
  display: grid;
  grid-template-columns: auto repeat(2, minmax(0, 1fr));
  gap: var(--ui-card-grid-gap);
  padding: var(--ui-main-card-inset);
  text-align: center;
  background: var(--ui-bg-soft);
  border-radius: var(--ui-radius-control);
}
.replacement-grid > :nth-child(3n) {
  color: var(--ui-primary);
}
.recipe-thumb {
  position: relative;
  flex: none;
}
.recipe-card--locked img {
  filter: grayscale(1);
  opacity: 0.55;
}
.recipe-lock {
  position: absolute;
  bottom: 0;
  right: 0;
  color: var(--ui-ink);
  font-size: var(--ui-font-size-medium-14);
}
.recipe-card__actions {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.dish-intro {
  display: flex;
  align-items: center;
  gap: var(--ui-card-grid-gap);
}
.dish-detail p,
.dish-detail h4 {
  margin: 0;
}
.trial-chips {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 6px;
}
.trial-chips :deep(.n-button) {
  padding-inline: 2px;
}
.recipe-card__top > :last-child {
  margin-inline-start: auto;
}
.recipe-progress {
  display: grid;
  gap: 4px;
  width: 100%;
}
.overview-workspace,
.rest-grid,
.create-form,
.build-grid,
.recipe-grid,
.warehouse-grid,
.candidate-grid {
  display: grid;
  min-width: 0;
  gap: var(--ui-card-grid-gap);
  grid-template-columns: repeat(auto-fill, minmax(min(100%, var(--column-min, 240px)), 1fr));
}
.rest-grid,
.create-form {
  grid-template-columns: repeat(auto-fit, minmax(min(100%, var(--column-min, 300px)), 1fr));
}
.create-form {
  --column-min: 160px;
}
.warehouse-grid {
  --column-min: 112px;
}
.candidate-grid {
  --column-min: 338px;
}
.build-grid {
  --column-min: var(--ui-shop-card-min-width);
}

.overview-workspace {
  grid-template-columns: minmax(0, 1fr);
}
.overview-workspace {
  flex: 1 0 200px;
  min-height: 200px;
}
.overview-workspace :deep(.dash-logs) {
  width: 100%;
  min-width: 0;
  min-height: 0;
}
.stock-actions {
  flex-wrap: nowrap;
}
.dish-picker {
  width: min(334px, 85vw);
  display: flex;
  flex-direction: column;
  max-height: min(340px, 44vh);
  background: transparent;
}
.dish-picker__search {
  padding: var(--ui-main-card-inset);
}
.dish-picker__list {
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 0 var(--ui-main-card-inset) var(--ui-main-card-inset);
  background: transparent;
  scrollbar-color: transparent transparent;
}
.dish-picker__list::-webkit-scrollbar,
.dish-picker__list::-webkit-scrollbar-track,
.dish-picker__list::-webkit-scrollbar-thumb {
  background: transparent !important;
  box-shadow: none;
}
.dish-picker .dish-option {
  background: transparent !important;
  border: 0;
  display: grid;
  grid-template-columns: 32px 1fr auto 48px;
  align-items: center;
  width: 100%;
  text-align: start;
  gap: 8px;
  padding: 6px;
  border-radius: var(--ui-radius-control);
  font-size: var(--ui-font-size-tiny-12);
  color: var(--ui-ink);
}
.dish-picker img {
  width: 32px;
  height: 32px;
}
.dish-picker .dish-option[aria-disabled='true'] {
  background: transparent !important;
  color: var(--ui-muted) !important;
  opacity: 1 !important;
  cursor: not-allowed;
}
.dish-picker button:hover,
.dish-picker button:focus-visible {
  color: var(--ui-primary);
}
@container (max-width: 410px) {
  .ov-stock__dish {
    flex-wrap: wrap;
  }
  .ov-stock__detail {
    min-width: 68%;
  }
  .stock-actions {
    justify-content: flex-end;
    width: 100%;
  }
}
.decor-overview {
  padding: var(--ui-main-card-inset);
}
.decor-overview :deep(.book-overview--embedded) {
  grid-template-columns: 0 56px 12px minmax(0, 1fr) 0 auto 0;
}
.ov-summary {
  container-type: inline-size;
}
.ov-summary :deep(.panel-titlebar > .margin-content) {
  flex-wrap: wrap;
  gap: var(--ui-card-grid-gap);
}
.ov-summary :deep(.restaurant-panel__body) {
  padding: 0;
  gap: 0;
}
.ov-forecast,
.ov-stock,
.ov-stock__group {
  display: grid;
  gap: var(--ui-card-grid-gap);
  min-width: 0;
  font-variant-numeric: tabular-nums;
}
.ov-forecast {
  margin: 0;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  padding: var(--ui-main-card-inset);
  border-bottom: 1px solid var(--ui-border);
}
.ov-stock {
  gap: 0;
}
.ov-stock__group {
  padding: var(--ui-main-card-inset);
}
.ov-stock__group + .ov-stock__group {
  border-top: 1px solid var(--ui-border);
}
.ov-forecast dt,
.ov-stock h4,
.ov-stock__dish,
.ov-stock__line {
  display: flex;
  align-items: center;
  gap: var(--ui-card-grid-gap);
}
.ov-forecast dt {
  gap: 6px;
  color: var(--ui-muted);
}
.ov-forecast dt span {
  color: var(--ui-primary);
  font-size: var(--ui-font-size-medium-14);
}
.ov-forecast dd,
.ov-stock h4 {
  margin: 0;
  font-size: var(--ui-font-size-medium-14);
  color: var(--ui-ink);
  font-weight: 400;
}
.ov-forecast dd {
  margin-top: 4px;
}
.ov-stock__group {
  align-content: start;
}
.ov-stock h4,
.ov-stock__line {
  justify-content: space-between;
}
.ov-summary .rest-card__title {
  font-weight: 400;
}
.ov-stock__detail {
  flex: 1;
  min-width: 0;
}
.ov-stock__line {
  margin-bottom: 6px;
}
.ov-stock__line > :first-child {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.ov-stock__line > :last-child {
  flex: none;
}
.ov-stock__line .rest-muted-text span {
  color: var(--ui-ink);
}
.ov-stock .ui-experience-track {
  height: 5px;
}
.ov-stock .ui-experience-fill {
  background: var(--ui-primary);
}
@container (min-width: 820px) {
  .ov-forecast {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
  .ov-stock {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .ov-stock__group + .ov-stock__group {
    border-inline-start: 1px solid var(--ui-border);
    border-top: 0;
  }
}
.ov-balances {
  font-size: var(--ui-font-size-small-13);
  font-variant-numeric: tabular-nums;
}
.ov-balances .mall-balance__item {
  flex-wrap: nowrap;
}
.ov-account__head {
  flex-wrap: wrap;
}
.ov-account__actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  align-items: center;
  gap: var(--ui-card-grid-gap);
  margin-inline-start: auto;
}
.ov-account__head,
.recipe-card__top,
.candidate-card__head,
.build-item {
  display: flex;
  align-items: center;
  min-width: 0;
  gap: var(--ui-card-grid-gap);
}
.employee-avatar,
.friend-card__avatar,
.build-item__icon,
.dish-icon,
.recipe-card__img {
  display: grid;
  flex: none;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: var(--ui-radius-control);
  object-fit: contain;
  color: var(--ui-primary);
  font-size: var(--ui-font-size-medium-14);
}
.dish-icon--empty,
.build-item__icon > span {
  font-size: var(--ui-font-size-large-20);
}
.friend-card__avatar,
.employee-avatar {
  border-radius: 50%;
  object-fit: cover;
}
.ov-exp__labels {
  margin-bottom: var(--ui-card-grid-gap);
}
.btn-icon,
.mall-balance img,
.kind-switch img {
  width: 18px;
  height: 18px;
  object-fit: contain;
}
.btn-icon,
.kind-switch img {
  margin-inline-end: 4px;
}

.rest-card,
.ov-account,
.study-banner__body,
.task-row__main,
.trial-box,
.info-list,
.recipe-card,
.candidate-card,
.preview-box,
.friend-card__body {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: var(--ui-card-grid-gap);
}
.task-row__main,
.study-banner__body,
.friend-card__body,
.recipe-card__meta,
.mall-balance__item {
  gap: var(--ui-content-vertical-gap);
}
.info-list > div {
  display: flex;
  justify-content: space-between;
  gap: var(--ui-card-grid-gap);
}
.info-list b {
  text-align: end;
}
.rest-row__dish,
.employee-row__body,
.study-banner__body,
.build-item__body,
.friend-card__body {
  min-width: 0;
  flex: 1 1 120px;
}
.task-list {
  margin-inline: calc(-1 * var(--ui-main-card-inset));
}
.task-row {
  display: grid;
  gap: var(--ui-content-vertical-gap);
  padding: var(--ui-main-card-inset);
  font-size: var(--ui-font-size-tiny-12);
  font-weight: 400;
}
.task-row__footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--ui-card-grid-gap);
}
.task-row__footer > :last-child {
  flex: none;
}
.task-row:first-child {
  padding-top: 0;
}
.task-row:last-child {
  padding-bottom: 0;
}
.rest-row + .rest-row,
.employee-row + .employee-row,
.study-banner__item + .study-banner__item {
  margin-inline: calc(-1 * var(--ui-main-card-inset));
  padding: var(--ui-main-card-inset) var(--ui-main-card-inset) 0;
  border-top: 1px solid var(--ui-border);
}
.recipe-card,
.build-item,
.candidate-card,
.warehouse-item {
  min-width: 0;
  padding: var(--ui-main-card-inset);
  background: var(--ui-surface-solid);
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
}
.recipe-card--locked,
.build-item--locked {
  background: var(--ui-bg-soft);
}
.build-item__icon img,
.warehouse-item img {
  width: 40px;
  height: 40px;
  object-fit: contain;
}
.warehouse-item {
  display: flex;
  align-items: center;
  flex-direction: column;
  text-align: center;
  gap: var(--ui-content-vertical-gap);
}
.warehouse-item__fallback {
  font-size: var(--ui-font-size-large-30);
}
.warehouse-item > span {
  color: var(--ui-primary);
}
.dish-icon--sm {
  width: 32px;
  height: 32px;
}
.dish-icon--lg,
.recipe-card__img {
  width: 52px;
  height: 52px;
}
.recipe-card__foot,
.candidate-card__hire {
  margin-top: auto;
}
.build-item {
  flex-wrap: wrap;
}
.candidate-card__info {
  display: flex;
  align-items: center;
  gap: var(--ui-card-grid-gap);
}
.candidate-details {
  flex: 1;
  overflow-wrap: anywhere;
  display: grid;
  gap: 4px;
  min-width: 0;
}
.candidate-card__hire {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}
.candidate-card__hire :deep(.n-button) {
  padding-inline: 0;
}
.candidate-card__info > .base-field {
  width: 94px;
  flex: 0 0 94px;
}
.specialty,
.info-list .specialty {
  color: var(--ui-primary);
  cursor: help;
}
.records-empty {
  text-align: center;
  line-height: 20px;
}
.restaurant-friends :deep(.restaurant-panel__body) {
  padding: 0;
  gap: 0;
}
.restaurant-friends :deep(.panel-titlebar > .margin-content) {
  flex-wrap: wrap;
  gap: var(--ui-card-grid-gap);
}
.restaurant-friends .rest-inline-error {
  padding: var(--ui-main-card-inset);
}
.restaurant-friend-list {
  container-type: inline-size;
}
.friend-card {
  display: grid;
  align-items: center;
  grid-template-columns: 44px minmax(0, 1fr) auto;
  gap: var(--ui-card-grid-gap);
  padding: var(--ui-main-card-inset);
}
.friend-card__avatar {
  border-radius: 14px;
}
.friend-card__body {
  flex-direction: row;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  font-size: var(--ui-font-size-small-13);
}
.friend-use-quantity {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 168px);
  align-items: center;
  gap: 12px;
  font-size: var(--ui-font-size-tiny-12);
}
.friend-choice {
  display: grid;
  align-items: center;
  grid-template-columns: 32px minmax(0, 1fr) auto;
  gap: var(--ui-card-grid-gap);
  font-size: var(--ui-font-size-small-13);
}
.friend-choice img {
  width: 32px;
  height: 32px;
  object-fit: contain;
}
@container (max-width: 590px) {
  .friend-card {
    grid-template-columns: 44px minmax(0, 1fr);
  }
  .friend-card__actions {
    grid-column: 1 / -1;
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 6px;
  }
  .friend-card__actions :deep(.n-button) {
    padding-inline: 0;
  }
}
.restaurant-mall .shop-bar {
  flex: 1;
  min-width: 0;
  flex-wrap: wrap;
}
.restaurant-mall .reward-chip,
.restaurant-mall .reward-chip b {
  border: 0;
  background: transparent;
}
.restaurant-mall .reward-chip b {
  color: var(--ui-ink);
  text-shadow: 0 0 2px var(--ui-surface-solid);
}
.restaurant-mall__body {
  padding: var(--ui-main-card-inset);
}
</style>

<style scoped src="../components/commerce/mall-goods.css"></style>
