<script setup lang="ts">
import { useIntervalFn } from '@vueuse/core'
import { NButton } from 'naive-ui/es/button'
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import { getApiErrorMessage } from '@/api'
import ConfirmModal from '@/components/ConfirmModal.vue'
import SaleDialog from '@/components/commerce/SaleDialog.vue'
import BagItemCard from '@/components/ui/BagItemCard.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import OfflineState from '@/components/ui/OfflineState.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import { useAccountPanelPresence } from '@/composables/useReconnectRefresh'
import { useAccountStore } from '@/stores/account'
import { useFarmStore } from '@/stores/farm'
import { useBagStore } from '@/stores/bag'
import { usePetStore } from '@/stores/pet'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'
import { formatNumber } from '@/utils/format-number'

const { active = true } = defineProps<{ active?: boolean }>()
const accountStore = useAccountStore()
const bagStore = useBagStore()
const petStore = usePetStore()
const statusStore = useStatusStore()
const toastStore = useToastStore()

const { currentAccountId } = storeToRefs(accountStore)
const { items, loading: bagLoading, originalItems, loadedAccountId: bagLoadedAccountId, fetchError: bagError } = storeToRefs(bagStore)
const { snapshot: petSnapshot, activeDog, error: petError } = storeToRefs(petStore)
const { loading: statusLoading, error: statusError } = storeToRefs(statusStore)

const presence = useAccountPanelPresence()
const isOffline = computed(() => presence.value === 'offline')
const isConnected = computed(() => presence.value === 'online')
const firstReadFailed = computed(() => (
  (!!bagError.value || (presence.value === 'unknown' && !!statusError.value && !statusLoading.value))
  && bagLoadedAccountId.value !== currentAccountId.value
))

const imageErrors = ref<Record<string, boolean>>({})

type CategoryValue = 'all' | 'fruit' | 'mutant' | 'seed' | 'tool'

const CATEGORY_OPTIONS: { label: string, value: CategoryValue }[] = [
  { label: '全部', value: 'all' },
  { label: '果实', value: 'fruit' },
  { label: '超变果实', value: 'mutant' },
  { label: '种子', value: 'seed' },
  { label: '道具', value: 'tool' },
]

const DOG_FOOD_DURATIONS = new Map<number, number>([
  [90004, 86400],
  [90005, 3 * 86400],
  [90006, 5 * 86400],
])

const selectedCategory = ref<CategoryValue>('all')
const searchKeyword = ref('')

const CATEGORY_APPEARANCE = {
  fruit: { categoryLabel: '果实', categoryTone: 'danger' },
  mutant: { categoryLabel: '超变', categoryTone: 'warning' },
  seed: { categoryLabel: '种子', categoryTone: 'primary' },
  tool: { categoryLabel: '道具', categoryTone: 'blue' },
} as const

type ItemActionKey = 'use' | 'sell' | 'view'

// 主操作排在第一位直接显示，其余收进“更多”菜单，底栏宽度不随操作数量变化。
function itemActions(item: any) {
  const actions: Array<{ key: ItemActionKey, label: string, title: string, primary?: boolean }> = []
  if (canUse(item))
    actions.push({ key: 'use', label: '使用', title: '选择使用数量', primary: true })
  if (canSell(item))
    actions.push({ key: 'sell', label: '出售', title: '选择出售数量' })
  if (canView(item))
    actions.push({ key: 'view', label: '赠送', title: '查看赠送信息' })
  return actions
}

function runItemAction(key: ItemActionKey, item: any) {
  if (key === 'use')
    handleUseClick(item)
  else if (key === 'sell')
    handleSellClick(item)
  else
    handleViewClick(item)
}

function useSuccessMessage(item: any, count: number, result: any) {
  const rewards = result?.rewards || []
  return [11, 33].includes(Number(item.itemType)) && rewards.length
    ? `获得：${rewards.map((reward: any) => `${reward.name} ×${formatNumber(reward.count)}`).join('、')}`
    : `已使用 ${item.name || `物品${item.id}`} ×${count}`
}

function getItemCategory(item: any): Exclude<CategoryValue, 'all'> {
  const itemType = Number(item?.itemType || 0)
  if (itemType === 6)
    return 'fruit'
  if (itemType === 17)
    return 'mutant'
  if (itemType === 5)
    return 'seed'
  return 'tool'
}

// 分类与名称搜索叠加筛选，与图鉴「道具」页一致；批量操作只作用于当前筛选结果。
const filteredItems = computed(() => {
  const keyword = searchKeyword.value.trim().toLowerCase()
  return items.value.filter((item: any) => (
    (selectedCategory.value === 'all' || getItemCategory(item) === selectedCategory.value)
    && (!keyword || String(item.name || '').toLowerCase().includes(keyword))
  ))
})

const confirmModal = ref({
  show: false,
  title: '',
  message: '',
  type: 'primary' as 'primary' | 'danger',
  loading: false,
  action: '' as 'sell' | 'use' | 'batchSell' | 'batchLock' | 'batchUnlock' | 'batchUse',
  item: null as any,
  useCount: 1,
  selectedItems: [] as any[],
})

const isSaleConfirmation = computed(() => confirmModal.value.action === 'sell' || confirmModal.value.action === 'batchSell')
const saleLines = computed(() => {
  const { action, item, selectedItems } = confirmModal.value
  if (action === 'sell' && item) {
    const count = originalItems.value.filter(entry => itemKey(entry) === itemKey(item) && entry.locked !== true)
      .reduce((sum, entry) => sum + (Number(entry.count) || 0), 0)
    return [{ item, count }]
  }
  if (action !== 'batchSell')
    return []

  const lines = new Map<string, { item: any, count: number }>()
  const catalog = new Map(items.value.map(item => [itemKey(item), item]))
  for (const entry of selectedItems) {
    const key = itemKey(entry)
    const line = lines.get(key) ?? { item: catalog.get(key) ?? entry, count: 0 }
    line.count += Number(entry.count) || 0
    lines.set(key, line)
  }
  return [...lines.values()]
})
const saleMax = computed(() => confirmModal.value.action === 'sell' ? (saleLines.value[0]?.count ?? 0) : undefined)
const saleItems = computed(() => saleLines.value.filter(line => line.count > 0).map(({ item, count }) => ({
  id: itemKey(item),
  name: item.name || `物品${item.id}`,
  image: item.image,
  count,
})))
const saleProceeds = computed(() => {
  const totals = new Map<number, { id: number, name: string, image?: string, count: number }>()
  for (const { item, count } of saleLines.value) {
    const value = Number(item.price) * (saleMax.value === undefined ? count : 1)
    if (!Number.isFinite(value) || value <= 0)
      continue
    const id = Number(item.priceId) || 1001
    const total = totals.get(id) ?? { ...saleCurrency(item), count: 0 }
    total.count += value
    totals.set(id, total)
  }
  return [...totals.values()]
})

const viewModal = ref({
  show: false,
  item: null as any,
})

function isDogFood(item: any) {
  return DOG_FOOD_DURATIONS.has(Number(item?.id || 0))
}

function isFertilizer(item: any) {
  const interactionType = String(item?.interactionType || '').trim().toLowerCase()
  return interactionType === 'fertilizer' || interactionType === 'fertilizerpro'
}

function dogFoodMaxUseCount(item: any) {
  const inventory = Math.max(0, Math.trunc(Number(item?.count || 0)))
  const duration = DOG_FOOD_DURATIONS.get(Number(item?.id || 0)) || 0
  if (!duration || !petSnapshot.value)
    return inventory
  const currentDuration = Math.max(0, Number(petSnapshot.value.protectDuration || 0))
  const maxDuration = Math.max(currentDuration, Number(petSnapshot.value.maxProtectDuration || 30 * 86400))
  return Math.max(0, Math.min(inventory, Math.floor((maxDuration - currentDuration) / duration)))
}

const maxUseCount = computed(() => {
  const item = confirmModal.value.item
  const count = isDogFood(item) ? dogFoodMaxUseCount(item) : Number(item?.count || 1)
  return Math.max(1, count)
})

function setUseCount(value: unknown) {
  const count = Math.trunc(Number(value) || 1)
  confirmModal.value.useCount = Math.max(1, Math.min(count, maxUseCount.value))
}

type BatchAction = 'sell' | 'lock' | 'unlock' | 'use' | 'plant'

const batchAction = ref<BatchAction | null>(null)
const batchMode = computed(() => batchAction.value !== null)
const multiSelectEnabled = ref(false)
const selectedForBatch = ref<Set<string>>(new Set())
const batchSellResult = ref<{ gold: number, goldBean: number } | null>(null)

const selectedBatchCount = computed(() => {
  return selectedForBatch.value.size
})

const batchActionLabel = computed(() => {
  if (batchAction.value === 'sell')
    return '出售'
  if (batchAction.value === 'lock')
    return '锁定'
  if (batchAction.value === 'unlock')
    return '解锁'
  return '使用'
})

const confirmButtonText = computed(() => {
  if (confirmModal.value.action === 'batchLock')
    return '确认锁定'
  if (confirmModal.value.action === 'batchUnlock')
    return '确认解锁'
  if (confirmModal.value.action === 'batchUse')
    return '确认使用'
  if (confirmModal.value.action === 'use' && isDogFood(confirmModal.value.item))
    return '确认喂食'
  return '确认使用'
})

function mutantTypeLabel(item: any) {
  const names = Array.isArray(item?.mutantTypeNames) ? item.mutantTypeNames.map(String).filter(Boolean) : []
  if (names.length)
    return names.join(' + ')
  const effects = Array.isArray(item?.mutantEffects) ? item.mutantEffects.map((effect: any) => String(effect?.name || '')).filter(Boolean) : []
  if (effects.length)
    return effects.join(' + ')
  const ids = Array.isArray(item?.mutantTypes) ? item.mutantTypes : []
  return ids.join(' + ')
}

function saleCurrency(item: { priceId?: number, priceUnit?: string }) {
  const id = Number(item.priceId) || 1001
  switch (id) {
    case 1001: return { id, name: '金币', image: '/game-config/resource-icons/gold.png' }
    case 1002: return { id, name: '点券', image: '/game-config/resource-icons/coupon.png' }
    case 1005: return { id, name: '金豆豆', image: '/game-config/resource-icons/gold-bean.png' }
    default: return { id, name: item.priceUnit || '货币' }
  }
}

function canSell(item: any) {
  return item?.sellable === true && item?.locked !== true
}

// 卡片只提示例外状态；可否出售由底栏有无「出售」操作体现，不再重复写「可出售/不可出售」。
function getSellStatusText(item: any) {
  if (item?.locked === true)
    return '已锁定'
  if (!canSell(item) && item?.sellStatus === 'conditional')
    return '条件出售'
  return ''
}

function canBatchSell(item: any) {
  return canSell(item) && Number(item.count || 0) > 0
}

function canUse(item: any) {
  const itemType = Number(item?.itemType || 0)
  return ([11, 33].includes(itemType) || isDogFood(item) || isFertilizer(item)) && item?.locked !== true
}

function isLockable(item: any) {
  return [17, 6, 5].includes(Number(item?.itemType || 0))
}

function canLock(item: any) {
  return isLockable(item) && item?.locked !== true
}

function canUnlock(item: any) {
  return isLockable(item) && item?.locked === true
}

function canBatchUse(item: any) {
  return canUse(item)
    && Number(item?.count || 0) > 0
    && (!isDogFood(item) || dogFoodMaxUseCount(item) > 0)
}

function isBatchEligible(item: any) {
  if (batchAction.value === 'sell')
    return canBatchSell(item)
  if (batchAction.value === 'lock')
    return canLock(item)
  if (batchAction.value === 'unlock')
    return canUnlock(item)
  if (batchAction.value === 'use')
    return canBatchUse(item)
  return false
}

function canView(item: any) {
  return item?.viewable === true && !!item?.sourceInfo
}

function handleViewClick(item: any) {
  viewModal.value = { show: true, item }
}

function closeViewModal() {
  viewModal.value.show = false
}

function formatSentAt(value: unknown) {
  const timestamp = Number(value || 0)
  if (timestamp <= 0)
    return '未记录'
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(timestamp * 1000))
}

function viewDescription(item: any) {
  const senderName = String(item?.sourceInfo?.senderName || '好友')
  const description = String(item?.description || '')
  return description ? description.replace('{0}', senderName) : `${senderName}赠送的鹊羽香囊`
}

function sachetMessage(messageTextId: unknown) {
  const id = Number(messageTextId || 0)
  return id > 0 ? `寄语编号 ${id}` : '未记录'
}

function itemKey(item: any) {
  return String(item?.key || item?.groupKey || item?.id || '')
}

function toggleBatchSelection(item: any) {
  if (!isBatchEligible(item))
    return
  const key = itemKey(item)
  if (selectedForBatch.value.has(key))
    selectedForBatch.value.delete(key)
  else
    selectedForBatch.value.add(key)
}

function handleSellClick(item: any) {
  if (batchMode.value) {
    toggleBatchSelection(item)
    return
  }
  confirmModal.value = {
    show: true,
    title: `出售“${item.name || `物品${item.id}`}”`,
    message: '',
    type: 'danger',
    loading: false,
    action: 'sell',
    item,
    useCount: 1,
    selectedItems: [],
  }
}

async function handleUseClick(item: any) {
  if (isDogFood(item)) {
    const accountId = String(currentAccountId.value || '')
    const hasCurrentSnapshot = petStore.accountId === accountId && !!petSnapshot.value
    const loaded = hasCurrentSnapshot || await petStore.fetchPetInfo(accountId)
    if (!loaded || !petSnapshot.value) {
      toastStore.error(petError.value || '读取宠物看护时间失败')
      return
    }
    if (!activeDog.value) {
      toastStore.warning('请先在宠物页选择一只已获得的宠物上场')
      return
    }
    if (dogFoodMaxUseCount(item) <= 0) {
      toastStore.warning('当前看护时间已接近 30 天上限，无法再使用这份狗粮')
      return
    }
  }
  confirmModal.value = {
    show: true,
    title: `${isDogFood(item) ? '喂食' : '使用'}${item.name || `物品${item.id}`}`,
    message: '',
    type: 'primary',
    loading: false,
    action: 'use',
    item,
    useCount: 1,
    selectedItems: [],
  }
}

async function handleConfirm(saleCount?: number) {
  const { action, item, selectedItems, useCount } = confirmModal.value
  if (!currentAccountId.value || !isConnected.value)
    return

  confirmModal.value.loading = true
  try {
    if (action === 'sell' && item) {
      if (saleCount === undefined || !Number.isSafeInteger(saleCount) || saleCount < 1)
        return

      let remaining = saleCount
      const sellItems = []
      for (const entry of originalItems.value) {
        if (itemKey(entry) !== itemKey(item) || entry.locked === true)
          continue
        const count = Math.min(remaining, Number(entry.count) || 0)
        if (count <= 0)
          continue
        sellItems.push({ id: entry.id, count, uid: entry.uid || 0 })
        remaining -= count
        if (remaining === 0)
          break
      }

      if (remaining > 0) {
        toastStore.warning('可出售库存已变化，请重新选择数量')
        return
      }

      const res = await bagStore.sellItems(currentAccountId.value, sellItems)
      if (res.ok) {
        toastStore.success(`已出售 ${item.name || `物品${item.id}`}`)
        await loadBag()
      }
      else {
        toastStore.error(`出售失败: ${res.error || '未知错误'}`)
      }
    }
    else if (action === 'batchSell' && selectedItems) {
      const itemsToSell = selectedItems.map((it: any) => ({ id: it.id, count: it.count, uid: it.uid || 0 }))

      if (itemsToSell.length === 0) {
        toastStore.error('未找到可出售的物品')
        return
      }

      const res = await bagStore.sellItems(currentAccountId.value, itemsToSell)
      if (res.ok) {
        let totalGold = 0
        let totalGoldBean = 0
        for (const si of selectedItems) {
          const fi = filteredItems.value.find((f: any) => itemKey(f) === itemKey(si))
          if (fi) {
            const price = Number(fi.price) || 0
            const count = Number(si.count) || 0
            const priceId = Number(fi.priceId) || 0
            if (priceId === 1005) {
              totalGoldBean += price * count
            }
            else {
              totalGold += price * count
            }
          }
        }
        batchSellResult.value = { gold: totalGold, goldBean: totalGoldBean }
        toastStore.success(`已批量出售 ${selectedItems.length} 种物品，获得 ${totalGold} 金币, ${totalGoldBean} 金豆豆`)
        selectedForBatch.value.clear()
        batchAction.value = null
        await loadBag()
      }
      else {
        toastStore.error(`批量出售失败: ${res.error || '未知错误'}`)
      }
    }
    else if ((action === 'batchLock' || action === 'batchUnlock') && selectedItems) {
      const locked = action === 'batchLock'
      const itemUids = selectedItems
        .map((it: any) => Number(it.uid || 0))
        .filter((uid: number) => Number.isSafeInteger(uid) && uid > 0)
      if (itemUids.length === 0) {
        toastStore.error('未找到可操作的物品 UID')
        return
      }
      const res = await bagStore.setItemsLocked(currentAccountId.value, itemUids, locked)
      if (res.ok) {
        toastStore.success(`已${locked ? '锁定' : '解锁'} ${Number(res.data?.changed || itemUids.length)} 种物品`)
        selectedForBatch.value.clear()
        batchAction.value = null
        await loadBag()
      }
      else {
        toastStore.error(`${locked ? '锁定' : '解锁'}失败: ${res.error || '未知错误'}`)
      }
    }
    else if (action === 'batchUse' && selectedItems) {
      let successCount = 0
      let usedItemCount = 0
      const failures: string[] = []
      for (const selectedItem of selectedItems) {
        const count = isDogFood(selectedItem)
          ? dogFoodMaxUseCount(selectedItem)
          : Math.max(0, Math.trunc(Number(selectedItem.count) || 0))
        if (count <= 0) {
          failures.push(`${selectedItem.name || `物品${selectedItem.id}`}: 当前可使用数量为 0`)
          continue
        }
        try {
          if (isDogFood(selectedItem)) {
            const result = await petStore.useDogFood(
              currentAccountId.value,
              Number(selectedItem.id),
              count,
              Number(selectedItem.uid) || 0,
            )
            if (!result) {
              failures.push(`${selectedItem.name || `物品${selectedItem.id}`}: ${petError.value || '使用失败'}`)
              continue
            }
          }
          else {
            const res = await bagStore.useItem(
              currentAccountId.value,
              Number(selectedItem.id),
              count,
              Number(selectedItem.uid) || 0,
            )
            if (!res.ok) {
              failures.push(`${selectedItem.name || `物品${selectedItem.id}`}: ${res.error || '使用失败'}`)
              continue
            }
          }
          successCount++
          usedItemCount += count
        }
        catch (cause: any) {
          failures.push(`${selectedItem.name || `物品${selectedItem.id}`}: ${getApiErrorMessage(cause, '使用失败')}`)
        }
      }

      selectedForBatch.value.clear()
      batchAction.value = null
      await loadBag()
      if (failures.length) {
        const details = failures.slice(0, 3).join('；')
        const remaining = failures.length > 3 ? `；另有 ${failures.length - 3} 种失败` : ''
        toastStore.warning(`成功使用 ${successCount} 种、${usedItemCount} 个；失败 ${failures.length} 种：${details}${remaining}`)
      }
      else {
        toastStore.success(`已批量使用 ${successCount} 种物品，共 ${usedItemCount} 个`)
      }
    }
    else if (action === 'use' && item) {
      const useLimit = isDogFood(item) ? dogFoodMaxUseCount(item) : Number(item.count || 1)
      if (useLimit <= 0) {
        toastStore.warning('当前看护时间已接近 30 天上限，无法再使用这份狗粮')
        return
      }
      const count = Math.max(1, Math.min(Math.trunc(Number(useCount) || 1), useLimit))
      if (isDogFood(item)) {
        const result = await petStore.useDogFood(currentAccountId.value, Number(item.id), count, Number(item.uid) || 0)
        if (result) {
          toastStore.success(`已喂食 ${item.name || `狗粮${item.id}`} ×${count}，看护时间已增加`)
          await loadBag()
        }
        else {
          toastStore.error(`喂食失败: ${petError.value || '未知错误'}`)
        }
      }
      else {
        const res = await bagStore.useItem(currentAccountId.value, Number(item.id), count, Number(item.uid) || 0)
        if (res.ok) {
          toastStore.success(useSuccessMessage(item, count, res.data))
          await loadBag()
        }
        else {
          toastStore.error(`使用失败: ${res.error || '未知错误'}`)
        }
      }
    }
  }
  catch (e: any) {
    const message = getApiErrorMessage(e, '未知错误')
    toastStore.error(`操作失败: ${message}`)
  }
  finally {
    confirmModal.value.loading = false
    confirmModal.value.show = false
  }
}

function handleCancel() {
  confirmModal.value.show = false
}

function toggleBatchMode(action: BatchAction) {
  batchAction.value = action
  selectedForBatch.value.clear()
  batchSellResult.value = null
  selectAllEligible()
}

function toggleMultiSelect() {
  multiSelectEnabled.value = !multiSelectEnabled.value
  selectedForBatch.value.clear()
  batchSellResult.value = null
  batchAction.value = multiSelectEnabled.value ? 'use' : null
  if (multiSelectEnabled.value)
    selectAllEligible()
}

const batchEligibleCount = computed(() => filteredItems.value.filter((item: any) => isBatchEligible(item)).length)
function selectAllEligible() {
  selectedForBatch.value.clear()
  for (const item of filteredItems.value) {
    if (isBatchEligible(item)) {
      selectedForBatch.value.add(itemKey(item))
    }
  }
}

function handleBatchSellClick() {
  const sellableItems = filteredItems.value.filter((item: any) => canBatchSell(item))
  if (sellableItems.length === 0) {
    toastStore.warning('没有可批量出售的物品')
    return
  }
  const selectedList = Array.from(selectedForBatch.value)
  if (selectedList.length === 0) {
    toastStore.warning('请先选择要出售的物品')
    return
  }

  const itemsToSell = originalItems.value
    .filter((it: any) => selectedList.includes(itemKey(it)))

  confirmModal.value = {
    show: true,
    title: '批量出售',
    message: '',
    type: 'danger',
    loading: false,
    action: 'batchSell',
    item: null,
    useCount: 1,
    selectedItems: itemsToSell,
  }
}

function handleBatchLockClick(locked: boolean) {
  const selectedList = Array.from(selectedForBatch.value)
  if (selectedList.length === 0) {
    toastStore.warning(`请先选择要${locked ? '锁定' : '解锁'}的物品`)
    return
  }
  const selectedItems = filteredItems.value.filter((item: any) => (
    selectedList.includes(itemKey(item)) && (locked ? canLock(item) : canUnlock(item))
  ))
  if (selectedItems.length === 0) {
    toastStore.warning(`没有可${locked ? '锁定' : '解锁'}的物品`)
    return
  }
  confirmModal.value = {
    show: true,
    title: `批量${locked ? '锁定' : '解锁'}`,
    message: `确定要${locked ? '锁定' : '解锁'}选中的 ${selectedItems.length} 种物品吗?`,
    type: 'primary',
    loading: false,
    action: locked ? 'batchLock' : 'batchUnlock',
    item: null,
    useCount: 1,
    selectedItems,
  }
}

async function handleBatchUseClick() {
  const selectedList = Array.from(selectedForBatch.value)
  if (selectedList.length === 0) {
    toastStore.warning('请先选择要使用的物品')
    return
  }
  const selectedItems = filteredItems.value.filter((item: any) => (
    selectedList.includes(itemKey(item)) && canBatchUse(item)
  ))
  if (selectedItems.length === 0) {
    toastStore.warning('没有可使用的物品')
    return
  }

  const dogFoodItems = selectedItems.filter(isDogFood)
  if (dogFoodItems.length) {
    const accountId = String(currentAccountId.value || '')
    const hasCurrentSnapshot = petStore.accountId === accountId && !!petSnapshot.value
    const loaded = hasCurrentSnapshot || await petStore.fetchPetInfo(accountId)
    if (!loaded || !petSnapshot.value) {
      toastStore.error(petError.value || '读取宠物看护时间失败')
      return
    }
    if (!activeDog.value) {
      toastStore.warning('请先在宠物页选择一只已获得的宠物上场')
      return
    }
    if (dogFoodItems.some(item => dogFoodMaxUseCount(item) <= 0)) {
      toastStore.warning('当前看护时间已接近 30 天上限，无法使用所选狗粮')
      return
    }
  }

  const totalCount = selectedItems.reduce((sum: number, item: any) => {
    const count = isDogFood(item) ? dogFoodMaxUseCount(item) : Number(item.count || 0)
    return sum + Math.max(0, Math.trunc(count))
  }, 0)
  confirmModal.value = {
    show: true,
    title: '批量使用',
    message: `确定逐项使用选中的 ${selectedItems.length} 种物品吗？共使用最多 ${totalCount} 个；狗粮受 30 天看护时长上限限制。`,
    type: 'primary',
    loading: false,
    action: 'batchUse',
    item: null,
    useCount: 1,
    selectedItems,
  }
}

const planting = ref(false)
const farmStore = useFarmStore()

async function plantEmptyLands() {
  const accountId = currentAccountId.value
  if (!accountId || planting.value || !isConnected.value) return
  planting.value = true
  try {
    const result = await farmStore.operate(accountId, 'plant_empty')
    if (accountId === currentAccountId.value) {
      if (result?.hadWork) toastStore.success(`已种植 ${result.counts.plant} 块土地`)
      else toastStore.info('当前没有可按策略种植的空地')
      await bagStore.fetchBag(accountId)
    }
  }
  catch (error) {
    if (accountId === currentAccountId.value)
      toastStore.error(getApiErrorMessage(error, '种植失败'))
  }
  finally {
    planting.value = false
  }
}

function handleBatchActionClick() {
  if (batchAction.value === 'sell')
    handleBatchSellClick()
  else if (batchAction.value === 'lock')
    handleBatchLockClick(true)
  else if (batchAction.value === 'unlock')
    handleBatchLockClick(false)
  else if (batchAction.value === 'use')
    void handleBatchUseClick()
}

async function loadBag() {
  const accountId = currentAccountId.value
  if (!accountId)
    return
  if (presence.value === 'unknown')
    await statusStore.fetchStatus(accountId)
  if (accountId === currentAccountId.value && isConnected.value) {
    imageErrors.value = {}
    await bagStore.fetchBag(accountId)
  }
}

/** 只有用户点击刷新才让图标转圈；动作后的自动重载和 60 秒轮询不碰按钮，避免刷新图标闪烁。 */
const manualRefreshing = ref(false)

async function refreshBagOnDemand() {
  if (manualRefreshing.value)
    return

  manualRefreshing.value = true
  try {
    await loadBag()
  }
  finally {
    manualRefreshing.value = false
  }
}

watch(currentAccountId, () => {
  multiSelectEnabled.value = false
  batchAction.value = null
  selectedForBatch.value.clear()
})

// 首次确认在线或重连时直接读背包，不等轮询。
watch([currentAccountId, presence, () => active], ([id, next, visible]) => {
  if (next === 'offline')
    confirmModal.value.show = false
  if (visible && id && next === 'unknown' && !statusLoading.value)
    void statusStore.fetchStatus(id)
  if (visible && next === 'online') {
    imageErrors.value = {}
    void bagStore.fetchBag(id)
  }
}, { immediate: true })

// 筛选结果变化时重置批量选择，避免被搜索隐藏的物品仍留在已选集合里被一并处理。
watch([selectedCategory, searchKeyword], () => {
  selectedForBatch.value.clear()
  batchAction.value = multiSelectEnabled.value ? (batchAction.value || 'sell') : null
  if (multiSelectEnabled.value)
    selectAllEligible()
})

useIntervalFn(() => active && void loadBag(), 60000)
</script>

<template>
  <div class="panel-fill">
    <!-- 标题栏始终渲染，离线/出错只替换下方内容，与任务页、宠物页一致 -->
    <div class="min-w-0 flex flex-col bag-panel-card page-card-surface rounded-2xl panel-scroll-layout margin-shell"><span class="margin-content">
      <div class="bag-toolbar panel-titlebar shrink-0 margin-shell"><span class="margin-content">
        <BaseInput v-model="searchKeyword" type="search" clearable placeholder="输入名称搜索" />
        <BaseSelect v-model="selectedCategory" :options="CATEGORY_OPTIONS" fit-width aria-label="背包分类" />
        <div class="page-toolbar__actions bag-toolbar__actions">
          <NButton
            class="panel-multiselect-toggle"
            size="medium"
            :type="multiSelectEnabled ? 'default' : 'primary'"
            :secondary="!multiSelectEnabled"
            :disabled="!isConnected || firstReadFailed"
            :aria-label="multiSelectEnabled ? '取消' : '多选'"
            :title="multiSelectEnabled ? '取消' : '多选'"
            @click="toggleMultiSelect"
          >
            <span class="i-carbon-checkbox-checked" />
            <span class="panel-multiselect-toggle__label">{{ multiSelectEnabled ? '取消' : '多选' }}</span>
          </NButton>
          <RefreshButton
            title="刷新背包"
            size="medium"
            :loading="manualRefreshing"
            :disabled="!isConnected || firstReadFailed"
            @click="refreshBagOnDemand"
          />
        </div>
      </span></div>

      <div class="bag-body panel-scroll-body panel-scroll-body--bleed panel-end-space">
        <EmptyState v-if="!currentAccountId" bare title="请先选择账号" icon="i-carbon-user-avatar" />
        <OfflineState v-else-if="isOffline" />
        <OfflineState
          v-else-if="firstReadFailed"
          :title="bagError || statusError || '背包读取失败'"
          :retry="refreshBagOnDemand"
        />

      <div v-else-if="(bagLoading && bagLoadedAccountId !== currentAccountId) || presence === 'unknown'" class="flex justify-center py-12">
        <span class="ui-loading-ring" />
      </div>

      <template v-else>
        <div v-if="multiSelectEnabled" class="farm-selection-setup">
          <div class="farm-selection-row">
            <div class="farm-mode-switch" role="group" aria-label="多选操作类型">
              <button type="button" :aria-pressed="batchAction === 'use'" @click="toggleBatchMode('use')">
                <span class="i-carbon-play" aria-hidden="true" />使用</button>
              <button type="button" :aria-pressed="batchAction === 'plant'" @click="toggleBatchMode('plant')">
                <span class="i-carbon-sprout" aria-hidden="true" />种植
              </button>
              <button type="button" :aria-pressed="batchAction === 'lock'" @click="toggleBatchMode('lock')">
                <span class="i-carbon-locked" aria-hidden="true" />锁定</button>
              <button type="button" :aria-pressed="batchAction === 'unlock'" @click="toggleBatchMode('unlock')">
                <span class="i-carbon-unlocked" aria-hidden="true" />解锁</button>
              <button type="button" :aria-pressed="batchAction === 'sell'" @click="toggleBatchMode('sell')">
                <span class="i-carbon-shopping-cart-arrow-down" aria-hidden="true" />出售</button>
            </div>
            <NButton v-if="batchAction === 'plant'" type="primary" :loading="planting" @click="plantEmptyLands">
              按策略种植空地
            </NButton>
            <div v-else-if="batchMode" class="farm-selectbar" role="toolbar" aria-label="所选物品操作">
              <div class="farm-selectbar__info" role="status" aria-live="polite">
                <span>已选 <b>{{ selectedBatchCount }}/{{ batchEligibleCount }}</b></span>
                <span class="farm-selectbar__links">
                  <button type="button" @click="selectAllEligible">全选</button>
                  <button type="button" @click="selectedForBatch.clear()">清空</button>
                </span>
              </div>
              <NButton
                :type="batchAction === 'sell' ? 'error' : 'primary'"
                :disabled="selectedBatchCount === 0"
                @click="handleBatchActionClick"
              >
                <span v-if="batchAction === 'sell'" class="i-carbon-shopping-cart-arrow-down" />
                <span v-else-if="batchAction === 'lock'" class="i-carbon-locked" />
                <span v-else-if="batchAction === 'unlock'" class="i-carbon-unlocked" />
                <span v-else class="i-carbon-play" />
                {{ batchActionLabel }}
              </NButton>
            </div>
          </div>
        </div>

        <EmptyState v-if="!filteredItems.length" bare :title="searchKeyword.trim() ? '没有匹配的物品' : items.length ? '这个分类暂无物品' : '背包暂无物品'" icon="i-carbon-box" />
        <div v-else :key="selectedCategory" role="region" aria-label="背包物品列表" tabindex="0">
          <div class="bag-item-grid">
            <BagItemCard
              v-for="item in filteredItems"
              :key="itemKey(item)"
              v-bind="CATEGORY_APPEARANCE[getItemCategory(item)]"
              :prices="item.price > 0 ? [{ ...saleCurrency(item), count: Number(item.price).toLocaleString('zh-CN') }] : undefined"
              :name="item.name || `物品${item.id}`"
              :image="item.image"
              :image-failed="imageErrors[itemKey(item)]"
              :locked="item.locked"
              :detail="mutantTypeLabel(item) ? `变异 · ${mutantTypeLabel(item)}` : undefined"
              :detail-title="`变异类型：${mutantTypeLabel(item)}`"
              :quantity="formatNumber(item.count)"
              :duration="item.hoursText"
              :actions="itemActions(item)"
              :selecting="batchMode"
              :selectable="isBatchEligible(item)"
              :selected="selectedForBatch.has(itemKey(item))"
              @action="runItemAction($event.key, item)"
              @toggle="toggleBatchSelection(item)"
              @image-error="imageErrors[itemKey(item)] = true"
            >
              <template #meta>
                <span v-if="getSellStatusText(item)" :class="{ 'is-locked': item.locked }" :title="item.sellCondition || ''">
                  {{ getSellStatusText(item) }}
                </span>
              </template>
            </BagItemCard>
          </div>
        </div>
      </template>
      </div>
    </span></div>

    <SaleDialog
      :open="confirmModal.show && isSaleConfirmation"
      :title="confirmModal.title"
      :items="saleItems"
      :proceeds="saleProceeds"
      :max="saleMax"
      :pending="confirmModal.loading"
      @confirm="handleConfirm"
      @close="handleCancel"
    />
    <ConfirmModal
      :show="confirmModal.show && !isSaleConfirmation"
      :title="confirmModal.title"
      :message="confirmModal.message"
      :type="confirmModal.type"
      :loading="confirmModal.loading"
      :confirm-text="confirmButtonText"
      @confirm="handleConfirm"
      @cancel="handleCancel"
    >
      <div v-if="confirmModal.action === 'use' && confirmModal.item" class="use-quantity-hint">
        <template v-if="isDogFood(confirmModal.item)">
          <span>受 30 天上限影响，本次最多可喂食</span>
          <strong>{{ maxUseCount }}</strong>
          <span>个</span>
        </template>
        <template v-else>
          <span>当前拥有</span>
          <strong>{{ maxUseCount }}</strong>
          <span>个，请选择本次使用数量</span>
        </template>
      </div>
      <div v-if="confirmModal.action === 'use' && confirmModal.item" class="use-quantity-slot"><div class="use-quantity">
        <span>使用数量</span>
        <div class="use-stepper">
          <BaseInput type="number"
            :model-value="confirmModal.useCount" aria-label="使用数量"
            :min="1"
            :max="maxUseCount"
            :disabled="confirmModal.loading"
            @update:model-value="value => setUseCount(Number(value) || 1)"
          />
          <NButton size="small" :disabled="confirmModal.loading || confirmModal.useCount >= maxUseCount" @click="setUseCount(maxUseCount)">
            全部
          </NButton>
        </div>
      </div></div>
    </ConfirmModal>

    <ConfirmModal
      :show="viewModal.show"
      title="香囊寄语"
      :message="viewDescription(viewModal.item)"
      confirm-text="关闭"
      is-alert
      @confirm="closeViewModal"
      @cancel="closeViewModal"
    >
      <div v-if="viewModal.item?.sourceInfo" class="sachet-detail">
        <div class="sachet-detail__row">
          <span>赠送人</span>
          <strong>{{ viewModal.item.sourceInfo.senderName || '未知好友' }}</strong>
        </div>
        <div class="sachet-detail__row">
          <span>赠送时间</span>
          <strong>{{ formatSentAt(viewModal.item.sourceInfo.sentAt) }}</strong>
        </div>
        <div class="sachet-detail__message">
          <span>好友寄语</span>
          <strong>{{ sachetMessage(viewModal.item.sourceInfo.messageTextId) }}</strong>
        </div>
      </div>
    </ConfirmModal>
  </div>
</template>

<style scoped>
.is-locked {
  color: var(--ui-warning);
}

.bag-panel-card {
  --bag-panel-pad: 12px;
  --inset-top: var(--bag-panel-pad); --inset-right: var(--bag-panel-pad); --inset-bottom: 0px; --inset-left: var(--bag-panel-pad);
}

.bag-body {
  display: grid;
  grid-template-columns: var(--bag-panel-pad) minmax(0, 1fr) var(--bag-panel-pad);
  align-content: start;
}

.bag-body > *,
.bag-body::before,
.bag-body::after {
  grid-column: 2;
}

.farm-selection-setup {
  display: grid;
  gap: 12px;
  padding-block-end: 12px;
}

.farm-selection-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.farm-mode-switch {
  display: flex;
  width: fit-content;
  max-width: 100%;
  min-width: 0;
  flex: 0 1 auto;
  flex-wrap: wrap;
  gap: 3px;
  padding: 3px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface-soft);
}

.farm-mode-switch button {
  display: inline-flex;
  width: 76px;
  min-width: 0;
  flex: 0 0 76px;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 7px 6px;
  border-radius: 9px;
  color: var(--ui-muted);
  font-size: var(--ui-font-size-small-13);
  line-height: 18px;
  white-space: nowrap;
}

.farm-mode-switch button[aria-pressed='true'] {
  color: var(--ui-primary);
  background: var(--ui-surface-strong);
  box-shadow: 0 1px 4px rgba(32, 58, 43, 0.08);
  font-weight: var(--fw-650);
}

.farm-mode-switch button:focus-visible,
.farm-selectbar__links button:focus-visible {
  outline: 2px solid var(--ui-primary);
  outline-offset: 2px;
}

.farm-selectbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px 12px;
}

.farm-selectbar__info {
  display: flex;
  min-width: 0;
  flex: none;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  color: var(--ui-muted);
  font-size: var(--ui-font-size-small-13);
  white-space: nowrap;
}

.farm-selectbar__info b {
  color: var(--ui-ink);
  font-weight: var(--fw-700);
  font-variant-numeric: tabular-nums;
}

.farm-selectbar__links {
  display: inline-flex;
  flex: none;
  gap: 14px;
}

.farm-selectbar__links button {
  color: var(--ui-primary);
  font-size: var(--ui-font-size-tiny-12);
  transition:
    transform 120ms ease,
    color 120ms ease;
}

.farm-selectbar__links button:active {
  transform: scale(0.92);
}

.farm-mode-switch button:disabled,
.farm-selectbar__links button:disabled {
  color: var(--ui-subtle);
  cursor: not-allowed;
}

.farm-selectbar :deep(.n-button) {
  min-width: 64px;
  height: var(--ui-content-item-control-height-30);
  flex: none;
  border-radius: 10px;
}

/* 格式走全局 .panel-titlebar：左侧搜索与分类筛选（同图鉴「道具」页），
   按钮组走全局 .page-toolbar__actions 推到最右（与宠物页一致），刷新键排在最后。 */
.bag-toolbar {
  flex-wrap: nowrap;
}

.bag-toolbar + .panel-scroll-body:not(:has(> :is(.offline-state, .empty-state):first-child))::before {
  content: '';
  display: block;
  block-size: 12px;
}

.bag-toolbar__actions {
  flex: 1 1 auto;
  justify-content: flex-end;
  flex-wrap: nowrap;
}

.bag-toolbar__actions :deep(.n-button) {
  width: auto;
  flex: 0 0 auto;
}

.bag-toolbar__actions :deep(.n-button__content) {
  gap: 4px;
  white-space: nowrap;
}

@container (max-width: 700px) {
  /* 刷新键只负责收起文案，图标等距、宽度由全局 .panel-refresh 模板算 */
  .bag-toolbar__actions {
    --refresh-label: none;
  }
}

.use-quantity {
  grid-row: 2;
  padding: 14px;
  border: 1px solid var(--n-border-color);
  border-radius: 8px;
  background: var(--n-color);
}
.use-quantity-slot {
  display: grid;
  grid-template-rows: 1rem auto 1.5rem;
}

.use-quantity-hint {
  display: flex;
  align-items: baseline;
  justify-content: center;
  gap: 4px;
  padding-block-start: 0.9rem;
  color: var(--n-text-color-2);
  font-size: var(--ui-font-size-small-13);
  line-height: 1.5;
  text-align: center;
}

.use-quantity-hint strong {
  color: var(--theme-primary, #438d63);
  font-size: var(--ui-font-size-large-15);
  line-height: 1;
}

.use-quantity > span {
  display: block;
  padding-block-end: 8px;
  font-size: var(--ui-font-size-tiny-12);
  font-weight: var(--fw-700);
}

.use-stepper {
  display: grid;
  grid-template-columns: max-content auto;
  justify-content: start;
  gap: 8px;
  align-items: center;
}

.sachet-detail {
  display: grid;
  gap: 10px;
  padding-block: 0.75rem 1.25rem;
}

.sachet-detail__row {
  display: grid;
  grid-template-columns: 76px minmax(0, 1fr);
  align-items: baseline;
  gap: 12px;
  padding: 10px 0;
  border-bottom: 1px solid var(--n-border-color);
}

.sachet-detail__row span,
.sachet-detail__message span {
  color: var(--n-text-color-3);
  font-size: var(--ui-font-size-tiny-12);
  font-weight: var(--fw-700);
}

.sachet-detail__row strong {
  min-width: 0;
  overflow-wrap: anywhere;
}

.sachet-detail__message {
  display: grid;
  gap: 8px;
  padding: 14px;
  border: 1px solid color-mix(in srgb, var(--theme-primary, #3b82f6) 28%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--theme-primary, #3b82f6) 7%, var(--n-color));
}

.sachet-detail__message strong {
  color: var(--n-text-color);
  font-size: var(--ui-font-size-large-15);
  line-height: 1.55;
}
</style>
