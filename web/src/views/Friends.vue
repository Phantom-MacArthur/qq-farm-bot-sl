<script setup lang="ts">
import type { FriendInteractionItemDto, FriendInteractionResultDto } from '@/stores/friend'
import { useIntervalFn } from '@vueuse/core'
import { NButton } from 'naive-ui/es/button'
import { NDropdown } from 'naive-ui/es/dropdown'
import { NPagination } from 'naive-ui/es/pagination'
import { NTab } from 'naive-ui/es/tabs'
import { NTooltip } from 'naive-ui/es/tooltip'
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import CareerHarvestSteal from '@/components/CareerHarvestSteal.vue'
import CloseFriendPanel from '@/components/CloseFriendPanel.vue'
import ActionConfirmDialog from '@/components/ActionConfirmDialog.vue'
import LandCard from '@/components/farm/FarmLandCard.vue'
import PageTabs from '@/components/PageTabs.vue'
import PanelStat from '@/components/ui/PanelStat.vue'
import { usePathTab } from '@/router/usePathTab'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import BaseTextarea from '@/components/ui/BaseTextarea.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import OfflineState from '@/components/ui/OfflineState.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import { useAccountPanelPresence } from '@/composables/useReconnectRefresh'
import { useAccountStore } from '@/stores/account'
import { useFriendStore } from '@/stores/friend'
import { useToastStore } from '@/stores/toast'
import { formatCompactAmount, formatNumber } from '@/utils/format-number'
import { interactionItemTargetReason } from '@/utils/interaction-item-rules'

const accountStore = useAccountStore()
const friendStore = useFriendStore()
const toast = useToastStore()
const { currentAccountId, currentAccount } = storeToRefs(accountStore)
const {
  friends,
  loading,
  friendsListState,
  friendsError,
  friendsLoaded,
  friendLands,
  friendLandsLoading,
  friendLandsError,
  friendLandsLoaded,
  friendCareer,
  blacklist,
  blacklistLoaded,
  blacklistError,
  interactRecords,
  interactLoaded,
  interactLoading,
  interactError,
  interactionItems,
  interactionItemsError,
  interactionUsePending,
  interactionUseError,
  knownFriendGids,
  knownFriendSettings,
  knownFriendSettingsLoading,
  knownFriendSettingsSaving,
} = storeToRefs(friendStore)
const isQqAccount = computed(() => {
  const acc = currentAccount.value
  if (!acc)
    return false
  const platform = String(acc.platform || 'qq').toLowerCase()
  return platform === 'qq'
})
const presence = useAccountPanelPresence()
const isOffline = computed(() => presence.value === 'offline')
const currentAccountRunning = computed(() => presence.value === 'online')

const knownFriendGidCount = computed(() => knownFriendGids.value.length)
const knownFriendGidSet = computed(() => new Set(knownFriendGids.value.map(Number)))
const friendGidSet = computed(() => new Set(friends.value.map(f => Number(f.gid))))
const blacklistGidSet = computed(() => new Set(blacklist.value.map(item => Number(item.gid))))
const showGidListModal = ref(false)
const gidSearchKeyword = ref('')

const filteredKnownFriendGids = computed(() => {
  const keyword = gidSearchKeyword.value.trim().toLowerCase()
  const list = knownFriendGids.value.map(gid => ({
    gid: Number(gid),
    synced: friendGidSet.value.has(Number(gid)),
    name: friends.value.find(friend => Number(friend.gid) === Number(gid))?.name || '未命名好友',
  }))
  if (!keyword)
    return list
  return list.filter(item => item.name.toLowerCase().includes(keyword))
})

const syncedGidCount = computed(() => filteredKnownFriendGids.value.filter(item => item.synced).length)
const unsyncedGidCount = computed(() => filteredKnownFriendGids.value.filter(item => !item.synced).length)
const canRemoveUnsynced = computed(() => !loading.value && ['ready', 'partial'].includes(friendsListState.value))
const friendListNotice = computed(() => {
  if (friendsListState.value === 'error')
    return `好友详情读取失败：${friendsError.value}。已导入的 GID 和已有详情保留。`
  if (friendsListState.value === 'partial') {
    return isQqAccount.value
      ? '部分好友详情暂未返回。游戏漏回的好友会在 30 分钟后补查一次，仍未返回就暂停巡查。重新登录或手动刷新好友列表后再查。'
      : '部分好友详情暂未返回，已保留现有名单。'
  }
  return ''
})

async function handleRemoveGidFromList(gid: number) {
  if (!currentAccountId.value)
    return
  await friendStore.removeKnownFriendGid(currentAccountId.value, gid)
}

function handleRemoveUnsyncedGids() {
  const accountId = currentAccountId.value
  if (!accountId || !canRemoveUnsynced.value)
    return
  const unsyncedGids = filteredKnownFriendGids.value.filter(item => !item.synced).map(item => item.gid)
  if (unsyncedGids.length === 0) {
    toast.info('没有未同步的好友记录')
    return
  }
  confirmAction(`确定从已导入的名单移除这 ${unsyncedGids.length} 个未返回详情的 GID 吗？`, async () => {
    if (accountId !== currentAccountId.value || !canRemoveUnsynced.value)
      return
    const remaining = unsyncedGids.filter(gid => !friendGidSet.value.has(gid))
    const result = await friendStore.removeUnsyncedKnownFriendGids(accountId, remaining)
    if (result.ok && result.removedCount > 0)
      toast.success(`已删除 ${result.removedCount} 个未同步的 GID`)
  })
}

function openGidListModal() {
  gidSearchKeyword.value = ''
  showGidListModal.value = true
}

const TABS = [
  { key: 'friends', label: '好友列表', icon: 'i-carbon-user-multiple' },
  { key: 'closefriends', label: '密友', icon: 'i-carbon-friendship' },
  { key: 'blacklist', label: '黑名单', icon: 'i-carbon-rule-cancelled' },
  { key: 'visitors', label: '最近访客', icon: 'i-carbon-recently-viewed' },
] as const

type TabKey = typeof TABS[number]['key']

const activeTab = usePathTab<TabKey>('friends')
const firstReadRetry = computed(() => {
  if (activeTab.value === 'visitors')
    return interactError.value && !interactLoaded.value ? refreshInteractRecords : undefined
  if (activeTab.value === 'blacklist')
    return blacklistError.value && !blacklistLoaded.value ? refreshBlacklist : undefined
  return friendsError.value && !friendsLoaded.value ? refreshFriendsAndExpandedLands : undefined
})
const friendsLoadedAccount = ref('')
const blacklistLoadedAccount = ref('')
const blacklistRefreshing = ref(false)
const interactRecordsLoadedAccount = ref('')

function setActiveTab(value: string) {
  if (TABS.some(tab => tab.key === value)) {
    activeTab.value = value as TabKey
  }
}

watch(activeTab, loadTabData)

const showConfirm = ref(false)
const confirmMessage = ref('')
const confirmLoading = ref(false)
const pendingAction = ref<(() => Promise<any>) | null>(null)
const avatarErrorKeys = ref<Set<string>>(new Set())
const searchKeyword = ref('')
const localKnownFriendGidSyncCooldownSec = ref<number | string>('')
const localFriendsListCacheTtlSec = ref<number | string>('')
const settingsBusy = computed(() => !knownFriendSettings.value || knownFriendSettingsLoading.value || knownFriendSettingsSaving.value)
const settingsChanged = computed(() => knownFriendSettings.value && (
  localKnownFriendGidSyncCooldownSec.value !== knownFriendSettings.value.knownFriendGidSyncCooldownSec
  || localFriendsListCacheTtlSec.value !== knownFriendSettings.value.friendsListCacheTtlSec
))
const showBatchAddGidModal = ref(false)
const batchGidInput = ref('')
const interactFilter = ref('all')
const interactFilterOptions = [
  { label: '全部', value: 'all' },
  { label: '偷菜', value: 'steal' },
  { label: '帮忙', value: 'help' },
  { label: '捣乱', value: 'bad' },
]

function confirmAction(msg: string, action: () => Promise<any>) {
  confirmMessage.value = msg
  pendingAction.value = action
  showConfirm.value = true
}

async function onConfirm() {
  if (pendingAction.value) {
    try {
      confirmLoading.value = true
      await pendingAction.value()
    }
    catch (e: any) {
      toast.error(getApiErrorMessage(e, '操作失败'))
    }
    finally {
      confirmLoading.value = false
      pendingAction.value = null
      showConfirm.value = false
    }
  }
  else {
    showConfirm.value = false
  }
}

const expandedFriends = ref<Set<string>>(new Set())
const friendsRefreshing = ref(false)
const selectedInteractionItemId = ref('')
const selectedInteractionLandIds = ref<Record<string, string[]>>({})
const lastInteractionResults = ref<Record<string, FriendInteractionResultDto[]>>({})
const currentPage = ref(1)
const pageSize = 25

const selectedInteractionItem = computed<FriendInteractionItemDto | null>(() => {
  return interactionItems.value.find(item => String(item.itemId) === selectedInteractionItemId.value) || null
})

const sortedFriends = computed(() => {
  return [...friends.value].sort((a: any, b: any) => {
    const levelA = Number(a?.level || 0)
    const levelB = Number(b?.level || 0)
    return levelB - levelA
  })
})

const filteredFriends = computed(() => {
  const keyword = searchKeyword.value.trim().toLowerCase()
  const list = sortedFriends.value
  if (!keyword)
    return list

  return list.filter((friend: any) => {
    const name = String(friend?.name || '').toLowerCase()
    const uin = String(friend?.uin || '')
    return name.includes(keyword) || uin.includes(keyword)
  })
})

const totalPages = computed(() => Math.ceil(filteredFriends.value.length / pageSize) || 1)

const paginatedFriends = computed(() => {
  const start = (currentPage.value - 1) * pageSize
  const end = start + pageSize
  return filteredFriends.value.slice(start, end)
})

// 好友上场宠物徽标：后端按天缓存，进好友农场时顺手更新，另有每日同步补齐，展示不触发任何请求
const PET_BADGE_CLASSES: Record<string, string> = {
  protect: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/20 dark:text-emerald-300',
  other: 'bg-sky-50 text-sky-700 dark:bg-sky-900/20 dark:text-sky-300',
  none: 'bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-300',
  unknown: 'bg-gray-100 text-gray-400 dark:bg-gray-700 dark:text-gray-400',
}

function buildFriendPetBadge(friend: any) {
  const state = String(friend?.petState || 'unknown')
  const name = String(friend?.pet?.name || '').trim()
  const image = String(friend?.pet?.image || '')
  const badgeClass = PET_BADGE_CLASSES[state] || PET_BADGE_CLASSES.unknown
  if (state === 'protect')
    return { state, text: name || '护主犬', title: '看家宠物：护主犬（经验满仍会帮忙）', image, class: badgeClass }
  if (state === 'other')
    return { state, text: name || '未知宠物', title: `看家宠物：${name || '未知'}`, image, class: badgeClass }
  if (state === 'none')
    return { state, text: '无宠物', title: '今天已确认：好友没有上场看家宠物', image: '', class: badgeClass }
  return { state, text: '宠物待确认', title: '今天还没进过这位好友的农场，宠物信息由每日同步补齐', image: '', class: badgeClass }
}

const friendPetBadges = computed(() => {
  const map: Record<string, ReturnType<typeof buildFriendPetBadge>> = {}
  for (const friend of friends.value)
    map[String(friend?.gid ?? '')] = buildFriendPetBadge(friend)
  return map
})

function friendPetBadge(friend: any) {
  return friendPetBadges.value[String(friend?.gid ?? '')] || buildFriendPetBadge(friend)
}

watch(searchKeyword, () => {
  currentPage.value = 1
})

const filteredInteractRecords = computed(() => {
  if (interactFilter.value === 'all')
    return interactRecords.value

  const actionTypeMap: Record<string, number> = {
    steal: 1,
    help: 2,
    bad: 3,
  }
  const targetActionType = actionTypeMap[interactFilter.value] || 0
  return interactRecords.value.filter((record: any) => Number(record?.actionType) === targetActionType)
})

const visibleInteractRecords = computed(() => filteredInteractRecords.value.slice(0, 50))

function friendKey(friendId: unknown) {
  return String(friendId || '')
}

watch(
  [currentAccountId, currentAccountRunning, activeTab, () => paginatedFriends.value.map(friend => friendKey(friend.gid)).join(',')],
  async ([accountId, running, tab, gids], _previous, onCleanup) => {
    if (!accountId || !running || tab !== 'friends' || !gids)
      return
    const controller = new AbortController()
    onCleanup(() => controller.abort())

    // One career request at a time so opening the list does not flood the game gateway.
    for (const gid of gids.split(',')) {
      if (controller.signal.aborted)
        break
      if (!gid || friendCareer.value[gid])
        continue
      try {
        const { data } = await api.get('/api/career', {
          headers: { 'x-account-id': accountId },
          params: { gid },
          signal: controller.signal,
          skipErrorToast: true,
        } as any)
        if (!controller.signal.aborted && data.ok && data.data && !friendCareer.value[gid])
          friendCareer.value = { ...friendCareer.value, [gid]: data.data }
      }
      catch {
        // Leave unreported statistics blank and let the next page visit retry.
      }
    }
  },
  { immediate: true },
)

function interactionSelectionKey(friendId: unknown, itemId: unknown = selectedInteractionItemId.value) {
  return `${String(itemId || '')}:${friendKey(friendId)}`
}

function toggleInteractionItem(itemId: unknown) {
  const nextItemId = String(itemId || '')
  selectedInteractionItemId.value = selectedInteractionItemId.value === nextItemId ? '' : nextItemId
}

function selectedInteractionIds(friendId: unknown, itemId: unknown = selectedInteractionItemId.value) {
  return selectedInteractionLandIds.value[interactionSelectionKey(friendId, itemId)] || []
}

function usedInteractionIdSet(friendId: unknown, itemId: unknown = selectedInteractionItemId.value) {
  if (!currentAccountId.value || !itemId)
    return new Set<string>()
  return new Set(friendStore.getInteractionUsedLandIds(currentAccountId.value, itemId, friendKey(friendId)))
}

function hasConfirmedInteractionEffect(land: any, itemId: unknown = selectedInteractionItemId.value) {
  const normalizedItemId = String(itemId || '')
  return !!normalizedItemId && (Array.isArray(land?.interactionEffects) ? land.interactionEffects : [])
    .some((effect: any) => effect?.confirmed && String(effect?.itemId || '') === normalizedItemId)
}

function isInteractionLandCandidate(land: any) {
  if (selectedInteractionItem.value?.targetKind === 'farm')
    return false
  return !!selectedInteractionItem.value
    && !interactionItemTargetReason(selectedInteractionItem.value.itemId, land)
}

function isInteractionLandSelected(friendId: unknown, land: any) {
  return selectedInteractionIds(friendId).includes(String(land?.id || ''))
}

function isInteractionLandDisabled(friendId: unknown, land: any) {
  const item = selectedInteractionItem.value
  return !item
    || item.count < 1
    || interactionUsePending.value
    || !isInteractionLandCandidate(land)
    || hasConfirmedInteractionEffect(land, item.itemId)
    || usedInteractionIdSet(friendId, item.itemId).has(String(land?.id || ''))
}

function interactionLandSelectionLabel(friendId: unknown, land: any) {
  const landId = String(land?.id || '')
  if (hasConfirmedInteractionEffect(land))
    return '已生效'
  if (usedInteractionIdSet(friendId).has(landId))
    return '本次已用'
  return selectedInteractionItem.value
    ? interactionItemTargetReason(selectedInteractionItem.value.itemId, land)
    : ''
}

function setSelectedInteractionIds(friendId: unknown, ids: string[], itemId: unknown = selectedInteractionItemId.value) {
  const key = interactionSelectionKey(friendId, itemId)
  selectedInteractionLandIds.value = {
    ...selectedInteractionLandIds.value,
    [key]: [...new Set(ids.map(String))].sort((left, right) => Number(left) - Number(right)),
  }
}

function toggleInteractionLand(friendId: unknown, land: any) {
  const item = selectedInteractionItem.value
  if (!item || isInteractionLandDisabled(friendId, land))
    return
  const landId = String(land?.id || '')
  const next = new Set(selectedInteractionIds(friendId, item.itemId))
  if (next.has(landId)) {
    next.delete(landId)
  }
  else {
    if (next.size >= item.count) {
      toast.info(`当前只有 ${item.count} 个${item.name}`)
      return
    }
    next.add(landId)
  }
  setSelectedInteractionIds(friendId, [...next], item.itemId)
}

function selectAllInteractionLands(friendId: unknown) {
  const item = selectedInteractionItem.value
  if (!item)
    return
  const key = friendKey(friendId)
  const used = usedInteractionIdSet(key, item.itemId)
  const candidates = (friendLands.value[key] || [])
    .filter(land => isInteractionLandCandidate(land) && !hasConfirmedInteractionEffect(land, item.itemId) && !used.has(String(land.id)))
    .sort((left, right) => Number(left.id) - Number(right.id))
    .slice(0, item.count)
    .map(land => String(land.id))
  setSelectedInteractionIds(key, candidates, item.itemId)
}

function requestUseInteractionItem(friend: any) {
  const accountId = currentAccountId.value
  const item = selectedInteractionItem.value
  if (!accountId || !item)
    return
  const key = friendKey(friend?.gid)
  const landIds = selectedInteractionIds(key, item.itemId)
  if (landIds.length === 0)
    return
  const friendName = String(friend?.name || '未命名好友')
  const saleConditionWarning = item.saleConditionSatisfiedCount > 0
    ? `该道具库存中有 ${item.saleConditionSatisfiedCount} 个已满足游戏配置的出售条件，可能已过活动或有效期，`
    : ''
  confirmAction(
    `${saleConditionWarning}将在 ${friendName} 的 ${landIds.length} 块土地上按编号依次使用“${item.name}”。若期间作物状态发生变化，部分地块可能使用失败；是否继续？`,
    async () => {
      const result = await friendStore.useInteractionItemBatch(accountId, key, item.itemId, landIds)
      if (!result)
        throw new Error(interactionUseError.value || `${item.name}使用失败`)
      lastInteractionResults.value = {
        ...lastInteractionResults.value,
        [interactionSelectionKey(key, item.itemId)]: result.results || [],
      }
      const used = new Set(result.usedLandIds || [])
      setSelectedInteractionIds(key, landIds.filter(landId => !used.has(landId)), item.itemId)
      const successCount = Number(result.successCount || 0)
      const failureCount = Number(result.failureCount || 0)
      if (successCount > 0 && failureCount === 0)
        toast.success(result.message || `已按顺序使用 ${successCount} 个${item.name}`)
      else if (successCount > 0)
        toast.warning(result.message || `成功 ${successCount} 块，跳过 ${failureCount} 块`)
      else
        toast.warning(result.message || `所选地块当前均不可使用${item.name}`)
      return result
    },
  )
}

function interactionFailures(friendId: unknown) {
  const results = lastInteractionResults.value[interactionSelectionKey(friendId)] || []
  return results.filter(result => !result.ok)
}

async function loadData() {
  const accountId = currentAccountId.value
  if (!accountId || !currentAccountRunning.value || activeTab.value !== 'friends' || friendsLoadedAccount.value === accountId)
    return

  friendsLoadedAccount.value = accountId
  avatarErrorKeys.value.clear()
  await friendStore.fetchFriends(accountId)
}

function loadTabData() {
  const accountId = currentAccountId.value
  if (!accountId || !currentAccountRunning.value)
    return

  if (activeTab.value === 'friends')
    void loadData()
  if (activeTab.value === 'blacklist' && blacklistLoadedAccount.value !== accountId) {
    blacklistLoadedAccount.value = accountId
    void friendStore.fetchBlacklist(accountId)
  }
  if (activeTab.value === 'visitors' && interactRecordsLoadedAccount.value !== accountId) {
    interactRecordsLoadedAccount.value = accountId
    void friendStore.fetchInteractRecords(accountId)
  }
}

function requestUseFarmInteractionItem(friend: any) {
  const accountId = currentAccountId.value
  const item = selectedInteractionItem.value
  if (!accountId || !item || item.targetKind !== 'farm' || item.count < 1)
    return
  const key = friendKey(friend?.gid)
  const name = String(friend?.name || '未命名好友')
  confirmAction(`确定在 ${name} 的农场放出 1 个“${item.name}”吗？`, async () => {
    const result = await friendStore.useFarmInteractionItem(accountId, key, item.itemId)
    if (!result)
      throw new Error(interactionUseError.value || `${item.name}使用失败`)
    // 服务端业务拒绝（例如好友农场同类道具已达同时在场上限）仍是 HTTP 200，必须看 successCount。
    if (Number(result.successCount) <= 0)
      throw new Error(result.message || `${item.name}使用失败`)
    toast.success(result.message || `已在${name}的农场使用${item.name}`)
    return result
  })
}
useIntervalFn(() => {
  for (const gid of expandedFriends.value) {
    for (const land of friendLands.value[gid] || []) {
      if (land.matureInSec > 0)
        land.matureInSec--
    }
  }
}, 1000)

watch(currentAccountId, () => {
  expandedFriends.value.clear()
  selectedInteractionItemId.value = ''
  selectedInteractionLandIds.value = {}
  lastInteractionResults.value = {}
  friendsLoadedAccount.value = ''
  blacklistLoadedAccount.value = ''
  interactRecordsLoadedAccount.value = ''
  showGidListModal.value = false
  showBatchAddGidModal.value = false
  batchGidInput.value = ''
  friendStore.resetInteractionState()
  friendStore.resetFriendLandState()
})

watch(interactionItems, (items) => {
  if (!items.some(item => String(item.itemId) === selectedInteractionItemId.value))
    selectedInteractionItemId.value = ''
}, { immediate: true })

async function handleRefreshFriends() {
  if (currentAccountId.value)
    await friendStore.fetchFriends(currentAccountId.value, true)
}

async function refreshFriendLands(friendId: unknown) {
  const accountId = currentAccountId.value
  const key = friendKey(friendId)
  if (!accountId || !currentAccountRunning.value || !key || friendLandsLoading.value[key])
    return
  await friendStore.fetchFriendLands(accountId, key)
}

async function refreshFriendsAndExpandedLands() {
  const accountId = currentAccountId.value
  if (!accountId || !currentAccountRunning.value || friendsRefreshing.value)
    return

  friendsRefreshing.value = true
  try {
    await handleRefreshFriends()
    if (accountId === currentAccountId.value && currentAccountRunning.value) {
      for (const gid of expandedFriends.value)
        await refreshFriendLands(gid)
    }
  }
  finally {
    friendsRefreshing.value = false
  }
}

function onFriendRowClick(event: MouseEvent, friendId: string) {
  if (event.target instanceof Element && !event.target.closest('button'))
    toggleFriend(friendId)
}

function toggleFriend(friendId: string) {
  const key = friendKey(friendId)
  if (expandedFriends.value.has(key)) {
    expandedFriends.value.delete(key)
    setSelectedInteractionIds(key, [])
  }
  else {
    expandedFriends.value.clear()
    selectedInteractionLandIds.value = {}
    expandedFriends.value.add(key)
    if (currentAccountId.value && currentAccountRunning.value) {
      void Promise.allSettled([
        friendLandsError.value[key] ? undefined : refreshFriendLands(key),
        friendStore.fetchInteractionItems(currentAccountId.value),
      ])
    }
  }
}

const runningFriendOps = new Set<string>()

async function handleOp(friendId: string, type: 'steal' | 'farming' | 'bad' | 'helpHarvest' | 'helpPlant', e: Event) {
  e.stopPropagation()
  const accountId = currentAccountId.value
  if (!accountId)
    return

  const key = JSON.stringify([accountId, friendId, type])
  if (runningFriendOps.has(key))
    return
  const opNames = {
    steal: '偷取',
    farming: '一键务农',
    bad: '捣乱',
    helpHarvest: '帮收',
    helpPlant: '帮种',
  }

  const run = async () => {
    if (runningFriendOps.has(key))
      return
    runningFriendOps.add(key)
    try {
      if (type === 'bad')
        toast.info('已在捣乱中，间隔较长，请稍后返回好友土地查看')
      const result = await friendStore.operate(accountId, friendId, type)
      if (!result?.ok)
        toast.error(result?.message || `${opNames[type]}失败`)
      else if (type !== 'bad')
        toast.success(result.message || `${opNames[type]}完成`)
    }
    finally {
      runningFriendOps.delete(key)
    }
  }
  if (type === 'helpPlant')
    confirmAction('确定帮种吗？此操作会消耗自己背包里的种子。', run)
  else
    await run()
}

async function handleToggleBlacklist(friend: any, e: Event) {
  e.stopPropagation()
  if (!currentAccountId.value)
    return
  await friendStore.toggleBlacklist(currentAccountId.value, Number(friend.gid), {
    name: friend.name === '未命名好友' ? friend.remark : friend.name || friend.remark,
    avatarUrl: friend.avatarUrl,
  })
}

async function handleDeleteFriend(friend: any, e: Event) {
  e.stopPropagation()
  if (!currentAccountId.value)
    return
  const gid = Number(friend?.gid) || 0
  const name = String(friend?.name || '未命名好友').trim()
  confirmAction(
    `确定删除好友 ${name} 吗？这会真正解除游戏好友关系且不可恢复，并加入本地黑名单。之后自动偷菜、帮忙、捣乱和自动同意申请都会跳过该好友。`,
    async () => {
      const result = await friendStore.deleteFriend(currentAccountId.value!, {
        gid,
        name: friend?.name,
        avatarUrl: friend?.avatarUrl,
      })
      if (result?.ok) {
        expandedFriends.value.delete(String(gid))
        toast.success(result.message || `已删除好友: ${name}`)
      }
      else {
        toast.error(result?.message || '删除好友失败')
      }
      return result
    },
  )
}

const FRIEND_ACTION_TAGS = [
  { key: 'stealNum', kind: 'steal', label: '可偷', icon: 'i-carbon-wheat' },
  { key: 'dryNum', kind: 'water', label: '缺水', icon: 'i-carbon-rain-drop' },
  { key: 'weedNum', kind: 'weed', label: '杂草', icon: 'i-carbon-clean' },
  { key: 'insectNum', kind: 'bug', label: '虫害', icon: 'i-carbon-debug' },
] as const

// 只展示有数量的可操作状态，“无操作”不再逐行占位。
function friendActionTags(friend: any) {
  const plant = friend?.plant || {}
  return FRIEND_ACTION_TAGS
    .map(tag => ({ ...tag, count: Number(plant[tag.key]) || 0 }))
    .filter(tag => tag.count > 0)
}

function friendCanSteal(friend: any) {
  return Number(friend?.plant?.stealNum) > 0
}

function friendNeedsCare(friend: any) {
  const plant = friend?.plant || {}
  return Number(plant.dryNum) > 0 || Number(plant.weedNum) > 0 || Number(plant.insectNum) > 0
}

function friendMoreOptions(friend: any) {
  const blocked = blacklistGidSet.value.has(Number(friend.gid))
  const options: any[] = [
    { key: 'blacklist', label: blocked ? '移出黑名单' : '加入黑名单', props: blocked ? undefined : { style: { '--n-font-size': 'var(--ui-font-size-small-13)' } } },
  ]
  if (isQqAccount.value && knownFriendGidSet.value.has(Number(friend.gid)))
    options.push({ key: 'unsync', label: '移出同步列表' })
  options.push(
    { type: 'divider', key: 'divider' },
    { key: 'delete', label: '删除好友', disabled: !currentAccountRunning.value, props: { style: { color: 'var(--ui-danger)', '--n-font-size': 'var(--ui-font-size-small-13)' } } },
  )
  return options
}

function handleFriendMore(key: string, friend: any) {
  const event = { stopPropagation() {} } as Event
  if (key === 'blacklist')
    handleToggleBlacklist(friend, event)
  else if (key === 'unsync')
    handleRemoveKnownFriendGid(friend, event)
  else if (key === 'delete')
    handleDeleteFriend(friend, event)
}

function getFriendLevel(friend: any) {
  const level = Number.parseInt(String(friend?.level ?? ''), 10)
  if (!Number.isFinite(level) || level <= 0)
    return 0
  return level
}

function getCloseFriendLevel(friend: any) {
  const level = Number(friend?.closeFriendLevel ?? friend?.closeFriend?.relationLevel ?? 0)
  if (!Number.isFinite(level) || level <= 0)
    return 0
  return Math.trunc(level)
}

function closeFriendTitle(friend: any) {
  const level = getCloseFriendLevel(friend)
  const relation = String(friend?.closeFriendTypeName || '').trim()
  const remark = String(friend?.closeFriendRemark || '').trim()
  return `密友${relation ? `（${remark || relation}）` : ''} ${level} 级`
}

function closeFriendHelpDisabled(friend: any, kind: 'helpHarvest' | 'helpPlant') {
  const setting = friend?.closeFriendPrivilegeSetting || friend?.closeFriend?.privilegeSetting
  if (kind === 'helpHarvest') {
    return setting?.disableHelpHarvest === true || friend?.closeFriendCanHelpHarvest === false
  }
  return setting?.disableHelpPlant === true || friend?.closeFriendCanHelpPlant === false
}

function closeFriendHelpDisabledTitle(friend: any, kind: 'helpHarvest' | 'helpPlant') {
  return closeFriendHelpDisabled(friend, kind)
    ? `对方已关闭${kind === 'helpHarvest' ? '帮收' : '帮种'}权限`
    : ''
}

function getFriendGold(friend: any) {
  const gold = Number.parseInt(String(friend?.gold ?? ''), 10)
  if (!Number.isFinite(gold) || gold < 0)
    return 0
  return gold
}

function formatFriendGold(value: unknown) {
  const gold = Number.parseInt(String(value ?? ''), 10)
  if (!Number.isFinite(gold) || gold < 0)
    return '0'
  // 标签里用紧凑写法，完整数值放在 title 中。
  return formatCompactAmount(gold)
}

function getFriendAvatar(friend: any) {
  return String(friend?.avatarUrl || friend?.avatar_url || '').trim()
}

function getFriendAvatarKey(friend: any) {
  const key = String(friend?.gid || friend?.uin || '').trim()
  return key || String(friend?.name || '').trim()
}

function canShowFriendAvatar(friend: any) {
  const key = getFriendAvatarKey(friend)
  if (!key)
    return false
  return !!getFriendAvatar(friend) && !avatarErrorKeys.value.has(key)
}

function handleFriendAvatarError(friend: any) {
  const key = getFriendAvatarKey(friend)
  if (!key)
    return
  avatarErrorKeys.value.add(key)
}

async function handleRemoveFromBlacklist(gid: number) {
  if (!currentAccountId.value)
    return
  await friendStore.toggleBlacklist(currentAccountId.value, gid)
}

async function refreshInteractRecords() {
  if (!currentAccountId.value)
    return
  await friendStore.fetchInteractRecords(currentAccountId.value)
}

async function refreshBlacklist() {
  if (!currentAccountId.value || blacklistRefreshing.value)
    return
  blacklistRefreshing.value = true
  try {
    await friendStore.fetchBlacklist(currentAccountId.value)
  }
  finally {
    blacklistRefreshing.value = false
  }
}

function getInteractAvatar(record: any) {
  return String(record?.avatarUrl || '').trim()
}

function getInteractAvatarKey(record: any) {
  const key = String(record?.visitorGid || record?.key || record?.nick || '').trim()
  return key ? `interact:${key}` : ''
}

function canShowInteractAvatar(record: any) {
  const key = getInteractAvatarKey(record)
  if (!key)
    return false
  return !!getInteractAvatar(record) && !avatarErrorKeys.value.has(key)
}

function handleInteractAvatarError(record: any) {
  const key = getInteractAvatarKey(record)
  if (!key)
    return
  avatarErrorKeys.value.add(key)
}

function getInteractBadgeClass(actionType: number) {
  if (Number(actionType) === 1)
    return 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300'
  if (Number(actionType) === 2)
    return 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-300'
  if (Number(actionType) === 3)
    return 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300'
  return 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300'
}

function formatInteractTime(timestamp: number) {
  const ts = Number(timestamp) || 0
  if (!ts)
    return '--'

  const date = new Date(ts)
  const now = new Date()
  const diff = now.getTime() - date.getTime()
  const minute = 60 * 1000
  const hour = 60 * minute

  if (diff >= 0 && diff < minute)
    return '刚刚'
  if (diff >= minute && diff < hour)
    return `${Math.floor(diff / minute)} 分钟前`

  const sameDay = now.getFullYear() === date.getFullYear()
    && now.getMonth() === date.getMonth()
    && now.getDate() === date.getDate()

  if (sameDay) {
    return `今天 ${date.toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })}`
  }

  if (now.getFullYear() === date.getFullYear()) {
    return `${date.getMonth() + 1}-${date.getDate()} ${date.toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })}`
  }

  return date.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

async function handleRemoveKnownFriendGid(friend: any, e: Event) {
  e.stopPropagation()
  const accountId = currentAccountId.value
  if (!accountId)
    return
  const gid = Number(friend?.gid) || 0
  const name = String(friend?.name || '未命名好友').trim()
  confirmAction(
    `确定将 ${name} 移出同步列表吗？后续如果最近访客再次命中，该好友仍可被自动同步回来。`,
    async () => {
      if (currentAccountId.value !== accountId || !await friendStore.removeKnownFriendGid(accountId, gid))
        return
      await refreshFriendsAfterKnownGidChange()
      toast.success(`已移出同步列表: ${name}`)
    },
  )
}

async function refreshFriendsAfterKnownGidChange() {
  if (!currentAccountId.value)
    return
  await friendStore.fetchFriends(currentAccountId.value, true)
}

async function handleSaveKnownFriendSettings() {
  const accountId = currentAccountId.value
  if (!accountId || settingsBusy.value || !settingsChanged.value)
    return
  const cooldownSec = Number(localKnownFriendGidSyncCooldownSec.value)
  const cacheTtlSec = Number(localFriendsListCacheTtlSec.value)
  if (!Number.isInteger(cooldownSec) || cooldownSec < 30 || cooldownSec > 86400) {
    toast.error('访客检测入库冷却须填写 30 至 86400 的整数秒数')
    return
  }
  if (!Number.isInteger(cacheTtlSec) || cacheTtlSec < 10 || cacheTtlSec > 86400) {
    toast.error('好友列表缓存须填写 10 至 86400 的整数秒数')
    return
  }
  const saved = await friendStore.saveKnownFriendSettings(accountId, {
    knownFriendGidSyncCooldownSec: cooldownSec,
    friendsListCacheTtlSec: cacheTtlSec,
  })
  if (saved && currentAccountId.value === accountId) {
    resetSettingsDraft()
    toast.success('设置已保存')
  }
}

function resetSettingsDraft() {
  localKnownFriendGidSyncCooldownSec.value = knownFriendSettings.value?.knownFriendGidSyncCooldownSec ?? ''
  localFriendsListCacheTtlSec.value = knownFriendSettings.value?.friendsListCacheTtlSec ?? ''
}

async function refreshKnownFriendSettings(accountId: string) {
  if (await friendStore.fetchKnownFriendSettings(accountId) && accountId === currentAccountId.value)
    resetSettingsDraft()
}

const knownFriendSettingsRefreshing = ref(false)
async function refreshKnownFriendSettingsOnDemand() {
  const accountId = currentAccountId.value
  if (!accountId || knownFriendSettingsLoading.value || knownFriendSettingsRefreshing.value)
    return

  knownFriendSettingsRefreshing.value = true
  try {
    await friendStore.fetchKnownFriendSettings(accountId)
  }
  finally {
    knownFriendSettingsRefreshing.value = false
  }
}

watch(() => isQqAccount.value ? currentAccountId.value : '', (accountId) => {
  if (accountId)
    void refreshKnownFriendSettings(accountId)
}, { immediate: true })

watch(() => !!knownFriendSettings.value, resetSettingsDraft, { immediate: true })

function parseBatchGids(input: string): number[] {
  const text = String(input || '').trim()
  if (!text)
    return []
  const gids: number[] = []
  const parts = text.split(/[,，\s]+/).map(s => s.trim()).filter(Boolean)
  for (const part of parts) {
    const num = Number.parseInt(part, 10)
    if (Number.isFinite(num) && num > 0 && !gids.includes(num)) {
      gids.push(num)
    }
  }
  return gids
}

async function handleBatchAddKnownFriendGids() {
  if (!currentAccountId.value)
    return
  const gids = parseBatchGids(batchGidInput.value)
  if (gids.length === 0) {
    toast.error('请输入有效的好友导入数据')
    return
  }
  const result = await friendStore.batchAddKnownFriendGids(currentAccountId.value, gids)
  if (result.ok) {
    batchGidInput.value = ''
    showBatchAddGidModal.value = false
    await refreshFriendsAfterKnownGidChange()
    toast.success(`已批量添加 ${result.addedCount} 条好友记录`)
  }
}

let offlineAccountId = ''
watch([currentAccountId, presence], ([id, next], [previousId]) => {
  if (id !== previousId)
    offlineAccountId = ''
  if (next !== 'online') {
    friendsLoadedAccount.value = ''
    blacklistLoadedAccount.value = ''
    interactRecordsLoadedAccount.value = ''
    if (next === 'offline') {
      offlineAccountId = id
      friendStore.resetFriendLandState()
    }
    return
  }
  if (offlineAccountId !== id) {
    loadTabData()
    return
  }
  offlineAccountId = ''
  if (activeTab.value === 'friends') {
    friendsLoadedAccount.value = id
    void handleRefreshFriends()
  }
  else if (activeTab.value === 'visitors') {
    interactRecordsLoadedAccount.value = id
    void refreshInteractRecords()
  }
  else if (activeTab.value === 'blacklist') {
    blacklistLoadedAccount.value = id
    void refreshBlacklist()
  }
  // 确认恢复在线后重读仍展开的好友土地。
  for (const gid of expandedFriends.value)
    void refreshFriendLands(gid)
  if (expandedFriends.value.size)
    void friendStore.fetchInteractionItems(id)
}, { immediate: true })
</script>

<template>
  <div class="page-stack friends-page">
    <PageTabs :value="activeTab" @update:value="setActiveTab">
      <NTab v-for="tab in TABS" :key="tab.key" :name="tab.key">
        <span class="inline-flex items-center gap-2">
          <span :class="tab.icon" />
          {{ tab.label }}
          <span v-if="tab.key === 'blacklist' && blacklist.length > 0" class="ui-text-tiny-12 text-red-500">
            {{ blacklist.length }}
          </span>
        </span>
      </NTab>
    </PageTabs>

    <CloseFriendPanel v-if="activeTab === 'closefriends'" />
    <section v-else class="friends-card page-card-surface rounded-2xl panel-scroll-layout margin-shell"><span class="margin-content">
      <header class="friends-head panel-titlebar shrink-0 margin-shell" aria-label="好友页面操作栏"><span class="margin-content">
        <span class="friends-head__summary">
          <PanelStat v-if="activeTab === 'friends'" label="好友" :value="filteredFriends.length" :total="filteredFriends.length !== friends.length ? friends.length : undefined" />
          <PanelStat v-else-if="activeTab === 'blacklist'" label="黑名单" :value="blacklist.length" />
          <PanelStat v-else label="访客记录" :value="visibleInteractRecords.length" />
        </span>
        <div v-if="activeTab === 'friends'" class="page-toolbar__actions friends-toolbar">
          <BaseInput
            v-model="searchKeyword"
            type="search"
            :search-text-width="8"
            placeholder="关键词"
            clearable
          />
          <RefreshButton
            title="刷新好友列表"
            :loading="loading || friendsRefreshing"
            :disabled="!currentAccountId || !currentAccountRunning || loading || friendsRefreshing"
            @click="refreshFriendsAndExpandedLands"
          />
        </div>
        <div v-else-if="activeTab === 'visitors'" class="page-toolbar__actions friends-toolbar">
          <BaseSelect
            v-model="interactFilter"
            :options="interactFilterOptions"
            fit-width
            aria-label="访客类型筛选"
          />
          <RefreshButton
            title="刷新最近访客"
            :loading="interactLoading"
            :disabled="!currentAccountId || !currentAccountRunning || interactLoading"
            @click="refreshInteractRecords"
          />
        </div>
        <div v-else-if="activeTab === 'blacklist'" class="page-toolbar__actions friends-toolbar">
          <RefreshButton
            title="刷新黑名单"
            :loading="blacklistRefreshing"
            :disabled="!currentAccountId || !currentAccountRunning || blacklistRefreshing"
            @click="refreshBlacklist"
          />
        </div>
      </span></header>

      <div class="panel-scroll-body panel-scroll-body--bleed friend-list-body panel-end-space">
      <EmptyState v-if="!currentAccountId" class="friends-empty" title="请先选择账号" description="添加并选择账号后查看好友" icon="i-carbon-user-avatar" />

      <OfflineState v-else-if="isOffline" />

      <div v-else-if="loading || interactLoading || presence === 'unknown'" class="flex justify-center py-12">
        <span class="ui-loading-ring" aria-hidden="true" />
      </div>

      <OfflineState v-else-if="firstReadRetry" :retry="firstReadRetry" />

      <template v-else>
        <div v-if="activeTab === 'friends'" class="friends-tab">
          <p v-if="friendListNotice" role="status" class="ui-text-medium-14 text-amber-700 dark:text-amber-300">{{ friendListNotice }}</p>
          <div v-if="currentAccountId && isQqAccount" class="border page-card-surface border-amber-200 rounded-2xl bg-white shadow-md dark:border-amber-700/50 dark:bg-gray-800 margin-shell"><span class="margin-content layout-inset-3 friend-sync-content">
            <div class="flex flex-row items-start justify-between gap-3">
              <div class="grid gap-1">
                <div class="flex items-center gap-2">
                  <h3 class="known-friend-sync-title text-gray-700 font-semibold dark:text-gray-200">
                    QQ 好友自动同步
                  </h3>
                  <NButton
                    text
                    type="primary"
                    size="tiny"
                    @click="openGidListModal"
                  >
                    {{ knownFriendGidCount }} 条好友记录
                  </NButton>
                </div>
                <p class="ui-text-medium-14 text-gray-500 dark:text-gray-400">
                  系统会自动从最近访客补充 QQ 好友记录，并移除已确认失效的记录。
                </p>
              </div>
              <div class="flex shrink-0 gap-2">
                <RefreshButton
                  size="small"
                  title="刷新 QQ 好友自动同步设置"
                  :loading="knownFriendSettingsRefreshing"
                  :disabled="knownFriendSettingsLoading || knownFriendSettingsRefreshing"
                  @click="refreshKnownFriendSettingsOnDemand"
                />
                <BaseButton
                  variant="primary"
                  size="sm"
                  :loading="knownFriendSettingsSaving"
                  @click="handleSaveKnownFriendSettings"
                >
                  保存设置
                </BaseButton>
                <BaseButton
                  variant="secondary"
                  size="sm"
                  @click="showBatchAddGidModal = true"
                >
                  批量导入好友
                </BaseButton>
              </div>
            </div>

            <div class="grid grid-cols-2 gap-3">
              <BaseInput
                v-model.number="localKnownFriendGidSyncCooldownSec"
                type="number"
                label="访客检测入库冷却（秒）"
                :min="10"
              />
              <BaseInput
                v-model.number="localFriendsListCacheTtlSec"
                type="number"
                label="好友列表缓存（秒）"
                :min="10"
              />
            </div>
          </span></div>

          <div v-if="friends.length === 0" class="page-card-surface rounded-2xl bg-white text-center text-gray-500 shadow-md dark:bg-gray-800 margin-shell"><span class="margin-content layout-inset-8">
            暂无好友或数据加载失败
          </span></div>

          <template v-else>
            <ul class="friend-list panel-list list-divider">
              <li
                v-for="friend in paginatedFriends"
                :key="friend.gid"
                class="friend-item margin-shell"
                :class="{ 'is-expanded': expandedFriends.has(String(friend.gid)), 'is-blocked': blacklistGidSet.has(Number(friend.gid)) }"
              ><span class="margin-content">
                <div
                  class="friend-row"
                  @click="onFriendRowClick($event, friend.gid)"
                >
                  <NTooltip :disabled="!friendCareer[friend.gid]">
                    <template #trigger>
                      <div class="friend-avatar">
                        <img
                          v-if="canShowFriendAvatar(friend)"
                          :src="getFriendAvatar(friend)"
                          alt=""
                          loading="lazy"
                          @error="handleFriendAvatarError(friend)"
                        >
                        <span v-else class="i-carbon-user" />
                      </div>
                    </template>
                    <CareerHarvestSteal :career="friendCareer[friend.gid]" variant="totals" />
                  </NTooltip>

                  <div class="friend-main">
                    <div class="friend-name-row">
                      <span class="friend-name" :title="friend.name">{{ friend.name }}</span>
                      <span v-if="getCloseFriendLevel(friend) > 0" class="f-tag f-tag--close-friend" :title="closeFriendTitle(friend)">密友 Lv.{{ getCloseFriendLevel(friend) }}</span>
                      <NTooltip v-if="friendCareer[friend.gid]">
                        <template #trigger>
                          <span class="friend-career-ratio">
                            <CareerHarvestSteal :career="friendCareer[friend.gid]" variant="ratio" />
                          </span>
                        </template>
                        <CareerHarvestSteal :career="friendCareer[friend.gid]" variant="totals" />
                      </NTooltip>
                      <span v-if="blacklistGidSet.has(Number(friend.gid))" class="f-tag f-tag--blocked">已屏蔽</span>
                    </div>
                    <div class="friend-tags">
                      <span v-if="getFriendLevel(friend) > 0" class="f-tag f-tag--level">Lv.{{ getFriendLevel(friend) }}</span>
                      <span class="f-tag" :class="`f-tag--pet-${friendPetBadge(friend).state}`" :title="friendPetBadge(friend).title">
                        <img v-if="friendPetBadge(friend).image" :src="friendPetBadge(friend).image" alt="" loading="lazy">
                        <span v-else class="i-carbon-dog-walker" />
                        {{ friendPetBadge(friend).state === 'unknown' ? '宠物未知' : friendPetBadge(friend).text }}
                      </span>
                      <span v-if="getFriendGold(friend) > 0" class="f-tag f-tag--gold" :title="`金币 ${formatNumber(getFriendGold(friend))}`">
                        <span class="i-fas-coins" />{{ formatFriendGold(friend.gold) }}
                      </span>
                      <span
                        v-for="tag in friendActionTags(friend)"
                        :key="tag.kind"
                        class="f-tag"
                        :class="`f-tag--${tag.kind}`"
                      >
                        <span :class="tag.icon" />{{ tag.label }} {{ tag.count }}
                      </span>
                    </div>
                  </div>

                  <div class="friend-actions">
                    <NButton size="small" :type="friendCanSteal(friend) ? 'primary' : 'default'" secondary @click="handleOp(friend.gid, 'steal', $event)">
                      <template #icon>
                        <span class="i-carbon-shopping-bag" />
                      </template>
                      偷取
                    </NButton>
                    <NButton size="small" :type="friendNeedsCare(friend) ? 'primary' : 'default'" secondary @click="handleOp(friend.gid, 'farming', $event)">
                      <template #icon>
                        <span class="i-carbon-sprout" />
                      </template>
                      务农
                    </NButton>
                    <NButton size="small" secondary @click="handleOp(friend.gid, 'bad', $event)">
                      <template #icon>
                        <span class="i-carbon-debug" />
                      </template>
                      捣乱
                    </NButton>
                    <NDropdown trigger="click" placement="bottom-end" :options="friendMoreOptions(friend)" @select="(key: string) => handleFriendMore(key, friend)">
                      <NButton size="small" quaternary circle title="更多操作" aria-label="更多操作">
                        <template #icon>
                          <span class="i-carbon-overflow-menu-horizontal" />
                        </template>
                      </NButton>
                    </NDropdown>
                    <span class="layout-flex-spacer" aria-hidden="true" />
                    <template v-if="getCloseFriendLevel(friend) >= 4">
                      <NButton
                        size="small"
                        secondary
                        :disabled="closeFriendHelpDisabled(friend, 'helpHarvest')"
                        :title="closeFriendHelpDisabledTitle(friend, 'helpHarvest') || '帮密友收获成熟作物'"
                        @click="handleOp(friend.gid, 'helpHarvest', $event)"
                      >
                        <template #icon>
                          <span class="i-carbon-wheat" />
                        </template>
                        帮收
                      </NButton>
                      <NButton
                        size="small"
                        secondary
                        :disabled="closeFriendHelpDisabled(friend, 'helpPlant')"
                        :title="closeFriendHelpDisabledTitle(friend, 'helpPlant') || '帮密友空地播种（消耗自己背包种子）'"
                        @click="handleOp(friend.gid, 'helpPlant', $event)"
                      >
                        <template #icon>
                          <span class="i-carbon-sprout" />
                        </template>
                        帮种
                      </NButton>
                    </template>
                    <NButton class="friend-expand" size="small" quaternary circle :aria-expanded="expandedFriends.has(String(friend.gid))" :aria-label="`${expandedFriends.has(String(friend.gid)) ? '收起' : '展开'}${friend.name}的土地`" @click="toggleFriend(friend.gid)">
                      <template #icon><span class="friend-chevron i-carbon-chevron-down" /></template>
                    </NButton>
                  </div>
                </div>

                <div v-if="expandedFriends.has(String(friend.gid))" class="friend-lands">
                  <div v-if="friendLandsLoading[friend.gid]" class="flex justify-center py-6">
                    <div class="ui-loading-ring text-green-600" />
                  </div>
                  <OfflineState v-else-if="friendLandsError[friend.gid]" class="offline-state--inline" />
                  <EmptyState v-else-if="!friendLandsLoaded[friend.gid]" bare title="尚未读取土地" icon="i-carbon-data-view-alt">
                    <NButton size="small" secondary @click="refreshFriendLands(friend.gid)">
                      读取土地
                    </NButton>
                  </EmptyState>
                  <template v-else>
                    <div v-if="interactionItemsError || interactionItems.length" class="border border-amber-200 rounded-xl bg-amber-50/80 margin-shell dark:border-amber-800 dark:bg-amber-950/25"><span class="margin-content layout-inset-3 friend-interaction-content">
                      <div v-if="interactionItemsError" class="flex flex-wrap items-center justify-between gap-2 ui-text-medium-14 text-red-600 dark:text-red-300">
                        <span>{{ interactionItemsError }}</span>
                        <NButton size="small" secondary type="error" @click="currentAccountId && friendStore.fetchInteractionItems(currentAccountId)">
                          重新读取
                        </NButton>
                      </div>
                      <template v-else-if="interactionItems.length > 0">
                        <div class="flex flex-row items-start justify-between gap-3">
                          <div class="min-w-0 flex flex-1 flex-col gap-2">
                            <div class="flex items-center gap-2 ui-text-medium-14 text-amber-950 font-bold dark:text-amber-100">
                              <span class="i-carbon-game-console" />
                              特殊互动道具
                              <span class="ui-text-tiny-12 text-amber-700 font-normal dark:text-amber-300">普通种草、放虫仍由“捣乱”自动化处理</span>
                            </div>
                            <div class="flex flex-wrap gap-2">
                              <button
                                v-for="item in interactionItems"
                                :key="item.itemId"
                                type="button"
                                class="flex items-center gap-2 border rounded-lg bg-white px-2.5 py-2 text-left transition dark:bg-gray-900"
                                :class="selectedInteractionItemId === item.itemId
                                  ? 'border-amber-500 ring-2 ring-amber-200 dark:ring-amber-800'
                                  : 'border-amber-200 hover:border-amber-400 dark:border-amber-800'"
                                :aria-pressed="selectedInteractionItemId === item.itemId"
                                @click="toggleInteractionItem(item.itemId)"
                              >
                                <img :src="item.image" alt="" class="h-8 w-8 object-contain">
                                <span>
                                  <span class="block ui-text-medium-14 text-gray-800 font-semibold dark:text-gray-100">{{ item.name }}</span>
                                  <span class="block ui-text-tiny-12 text-amber-700 dark:text-amber-300">库存 {{ item.count }}</span>
                                </span>
                              </button>
                            </div>
                            <div v-if="selectedInteractionItem" class="grid gap-1 ui-text-tiny-12 text-amber-800 dark:text-amber-200">
                              {{ selectedInteractionItem.description || '选择土地后按编号依次使用。' }}
                              <div v-if="selectedInteractionItem.saleConditionSatisfiedCount > 0" class="text-red-700 font-medium dark:text-red-300">
                                其中 {{ selectedInteractionItem.saleConditionSatisfiedCount }} 个已满足游戏配置中的出售条件，可能已过活动或有效期，使用时可能失败。
                              </div>
                              <div class="text-gray-600 dark:text-gray-300">
                                仅可选择生长期作物。
                              </div>
                            </div>
                          </div>
                          <div class="max-w-72 flex shrink-0 flex-wrap justify-end gap-2">
                            <NButton v-if="selectedInteractionItem?.targetKind !== 'farm'" size="small" secondary :disabled="!selectedInteractionItem || interactionUsePending" @click="selectAllInteractionLands(friend.gid)">
                              全选可用
                            </NButton>
                            <NButton v-if="selectedInteractionItem?.targetKind !== 'farm'" size="small" secondary :disabled="selectedInteractionIds(friend.gid).length === 0 || interactionUsePending" @click="setSelectedInteractionIds(friend.gid, [])">
                              清空
                            </NButton>
                            <NButton v-if="selectedInteractionItem?.targetKind !== 'farm'" type="warning" size="small" :loading="interactionUsePending" :disabled="!selectedInteractionItem || selectedInteractionIds(friend.gid).length === 0" @click="requestUseInteractionItem(friend)">
                              按顺序使用 {{ selectedInteractionIds(friend.gid).length || '' }} 个
                            </NButton>
                            <NButton v-else type="warning" size="small" :loading="interactionUsePending" :disabled="!selectedInteractionItem || selectedInteractionItem.count < 1" @click="requestUseFarmInteractionItem(friend)">
                              在此农场使用
                            </NButton>
                          </div>
                        </div>
                        <div v-if="interactionFailures(friend.gid).length > 0" class="rounded-lg bg-white/75 px-3 py-2 ui-text-tiny-12 text-red-700 dark:bg-gray-900/60 dark:text-red-300">
                          <div class="pb-1 font-semibold">
                            未成功的地块
                          </div>
                          <div v-for="result in interactionFailures(friend.gid)" :key="`${result.landId}:${result.message}`">
                            第 {{ result.landId }} 块：{{ result.message }}
                          </div>
                        </div>
                      </template>
                    </span></div>

                    <div v-if="selectedInteractionItem?.targetKind === 'farm'" class="py-3 text-center text-gray-500">
                      当前道具作用于好友农场整体，无需选择地块
                    </div>
                    <div v-else-if="!friendLands[friend.gid] || friendLands[friend.gid]?.length === 0" class="py-3 text-center text-gray-500">
                      该好友当前没有可展示的土地
                    </div>
                    <div v-else class="grid grid-cols-4 gap-2">
                      <LandCard
                        v-for="land in friendLands[friend.gid]"
                        :key="land.id"
                        :land="land"
                        :selectable="!!selectedInteractionItem"
                        :selected="isInteractionLandSelected(friend.gid, land)"
                        :selection-disabled="isInteractionLandDisabled(friend.gid, land)"
                        :selection-label="interactionLandSelectionLabel(friend.gid, land)"
                        @select="toggleInteractionLand(friend.gid, land)"
                      />
                    </div>
                  </template>
                </div>
              </span></li>
            </ul>

            <!-- 分页控件 -->
            <div v-if="filteredFriends.length > pageSize" class="flex flex-wrap items-center justify-center gap-2">
              <NPagination v-model:page="currentPage" :page-count="totalPages" />
              <span class="ui-text-medium-14 text-gray-500 dark:text-gray-400">
                共 {{ filteredFriends.length }} 位好友
              </span>
            </div>
          </template>
        </div>

        <div v-else-if="activeTab === 'blacklist'" class="blacklist-tab">
          <div v-if="blacklist.length === 0" class="blacklist-empty">
            <div class="i-carbon-user-x-ray ui-text-large-36 text-gray-300 dark:text-gray-500" />
            <span class="text-gray-500 dark:text-gray-400">暂无黑名单好友</span>
          </div>

          <ul v-else class="panel-list list-divider">
            <li
              v-for="item in blacklist"
              :key="item.gid"
              class="blacklist-row margin-shell"
            >
              <div class="margin-content">
                <div class="flex items-center gap-3">
                  <div class="friend-avatar shrink-0">
                    <img
                      v-if="item.avatarUrl"
                      :src="item.avatarUrl"
                      class="h-full w-full object-cover"
                      loading="lazy"
                      @error="($event.target as HTMLImageElement).style.display = 'none'"
                    >
                    <span v-else class="i-carbon-user text-gray-400" />
                  </div>
                  <div>
                    <span class="font-medium">{{ item.name || `GID ${item.gid}` }}</span>
                  </div>
                </div>
                <NButton
                  type="error"
                  secondary
                  size="small"
                  @click="handleRemoveFromBlacklist(item.gid)"
                >
                  移出黑名单
                </NButton>
              </div>
            </li>
          </ul>
        </div>

        <div v-else-if="activeTab === 'visitors'" class="visitors-tab">
          <div v-if="!!interactError" class="rounded-lg bg-red-50 px-3 py-6 text-center ui-text-medium-14 text-red-600 dark:bg-red-900/20 dark:text-red-300">
            {{ interactError }}
          </div>

          <div v-if="visibleInteractRecords.length === 0" class="page-card-surface rounded-2xl bg-white text-center text-gray-500 shadow-md dark:bg-gray-800 margin-shell"><span class="margin-content layout-inset-8">
            <div class="pb-3 ui-text-large-36 text-gray-300">
              👀
            </div>
            暂无访客记录
          </span></div>

          <ul v-else class="visitor-list panel-list list-divider">
            <li
              v-for="record in visibleInteractRecords"
              :key="record.key"
              class="visitor-row margin-shell"
            ><span class="margin-content">
              <div class="friend-avatar visitor-row__avatar">
                <img
                  v-if="canShowInteractAvatar(record)"
                  :src="getInteractAvatar(record)"
                  loading="lazy"
                  @error="handleInteractAvatarError(record)"
                >
                <span v-else class="i-carbon-user ui-text-large-20" />
              </div>
              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-2 pb-1">
                  <span class="max-w-full truncate ui-text-large-15 text-gray-800 font-medium leading-6 dark:text-gray-100">
                    {{ record.nick || '未命名访客' }}
                  </span>
                  <span
                    class="rounded-full px-2 py-0.5 ui-text-tiny-12 font-medium"
                    :class="getInteractBadgeClass(record.actionType)"
                  >
                    {{ record.actionLabel }}
                  </span>
                  <span v-if="record.level" class="rounded bg-gray-100 px-2 py-0.5 ui-text-tiny-12 text-gray-500 dark:bg-gray-700 dark:text-gray-300">
                    Lv.{{ record.level }}
                  </span>
                </div>
                <div class="ui-text-medium-14 text-gray-600 dark:text-gray-300">
                  {{ record.actionDetail || record.actionLabel }}
                </div>
              </div>
              <time class="visitor-row__time">{{ formatInteractTime(record.serverTimeMs) }}</time>
            </span></li>
          </ul>

        </div>
      </template>
      </div>
    </span></section>

    <ActionConfirmDialog
      :show="showConfirm"
      :loading="confirmLoading"
      title="确认操作"
      :message="confirmMessage"
      @confirm="onConfirm"
      @cancel="!confirmLoading && (showConfirm = false)"
    />

    <ActionConfirmDialog
      :show="showBatchAddGidModal"
      title="批量导入好友"
      :width="460"
      message="支持一行一个或用逗号、空格分隔，提交时自动去重。"
      :loading="knownFriendSettingsSaving"
      :disabled="!batchGidInput.trim()"
      @confirm="handleBatchAddKnownFriendGids"
      @cancel="showBatchAddGidModal = false"
    >
      <BaseTextarea
        v-model="batchGidInput"
        :rows="8"
        aria-label="好友导入数据"
        placeholder="每行一条好友记录，或用逗号、空格分隔"
      />
    </ActionConfirmDialog>

    <ActionConfirmDialog
      :show="showGidListModal"
      title="已导入的好友"
      :width="680"
      flush-body
      :loading="knownFriendSettingsSaving"
      @confirm="showGidListModal = false"
      @cancel="showGidListModal = false"
    >
      <p class="gid-list-summary ui-text-tiny-12 text-[var(--ui-muted)]">
        共 {{ knownFriendGidCount }} 个，已同步 {{ syncedGidCount }} 个，未同步 {{ unsyncedGidCount }} 个。
      </p>
      <div class="gid-list-toolbar">
        <BaseInput v-model="gidSearchKeyword" placeholder="关键词" aria-label="搜索好友昵称" clearable />
        <BaseButton
          variant="danger"
          :loading="knownFriendSettingsSaving"
          :disabled="!canRemoveUnsynced || unsyncedGidCount === 0"
          @click="handleRemoveUnsyncedGids"
        >
          删除未同步 {{ unsyncedGidCount }}
        </BaseButton>
      </div>
      <div class="gid-list-scroll" role="region" aria-label="导入好友列表" tabindex="0">
        <div v-if="filteredKnownFriendGids.length === 0" class="py-8 text-center text-gray-500 dark:text-gray-400">
          暂无数据
        </div>
        <div v-else class="gid-list-grid">
          <div
            v-for="item in filteredKnownFriendGids"
            :key="item.gid"
            class="flex items-center justify-between border rounded-lg p-2"
            :class="item.synced
              ? 'border-green-200 bg-green-50 dark:border-green-800 dark:bg-green-900/20'
              : 'border-red-200 bg-red-50 dark:border-red-800 dark:bg-red-900/20'"
          >
            <div class="min-w-0">
              <div class="truncate ui-text-medium-14 font-mono">
                {{ item.name }}
              </div>
              <div class="ui-text-tiny-12" :class="item.synced ? 'text-green-600' : 'text-red-600'">
                {{ item.synced ? '已同步' : '未同步' }}
              </div>
            </div>
            <NButton
              quaternary
              circle
              type="error"
              size="small"
              :disabled="knownFriendSettingsSaving"
              aria-label="删除好友记录"
              @click="handleRemoveGidFromList(item.gid)"
            >
              <span class="i-carbon-trash-can" />
            </NButton>
          </div>
        </div>
      </div>
    </ActionConfirmDialog>
  </div>
</template>

<style scoped>
.known-friend-sync-title {
  font-size: var(--ui-font-size-medium-14);
  line-height: 1.75rem;
}
/* overflow: clip 只裁圆角、不形成滚动容器。 */
.friends-card {
  --panel-pad: var(--ui-main-card-inset);
  display: flex;
  flex-direction: column;
  --inset-top: var(--panel-pad); --inset-right: var(--panel-pad); --inset-bottom: 0px; --inset-left: var(--ui-main-card-inset);
  overflow: clip;
}

/* 正文铺满卡片，独立卡片、空态和分页仍与工具栏内容对齐。 */
.friends-tab,
.visitors-tab {
  display: grid;
  grid-template-columns: var(--ui-main-card-inset) minmax(0, 1fr) var(--panel-pad);
  row-gap: 12px;
}

.friends-tab > *,
.visitors-tab > * {
  grid-column: 2;
}

.friends-tab > .panel-list,
.visitors-tab > .panel-list {
  grid-column: 1 / -1;
}

.friends-tab:has(> :first-child:not(.panel-list)),
.visitors-tab:has(> :first-child:not(.panel-list)) {
  padding-block-start: var(--panel-pad);
}
.friends-empty {
  padding-inline: var(--ui-main-card-inset) var(--panel-pad);
}

.blacklist-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.blacklist-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding-block-start: 12px;
}

/* 三个页签只切换栏内内容，底色、圆角、留白和分隔线沿用全局标题栏模板。 */
.friends-head,
.friends-toolbar {
  flex-wrap: nowrap;
}

/* 统计文案保持与统一工具栏控件相同的行高，切页不跳动。 */
.friends-head__summary {
  display: flex;
  flex: none;
  min-height: var(--ui-content-titlebar-control-height-34);
  align-items: center;
  white-space: nowrap;
}

.friend-sync-content,
.friend-interaction-content {
  display: grid;
  gap: 12px;
}

.friend-list {
  container: friend-list / inline-size;
}

.friend-item {
  min-width: 0;
}

.friend-item.is-blocked .friend-avatar,
.friend-item.is-blocked .friend-main {
  opacity: 0.5;
}

.friend-row {
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr) auto;
  align-items: center;
  gap: 14px;
  cursor: pointer;
}


.friend-avatar {
  width: 44px;
  height: 44px;
  display: grid;
  overflow: hidden;
  place-items: center;
  border-radius: 14px;
  color: var(--ui-subtle);
  background: var(--ui-surface-soft);
  font-size: var(--ui-font-size-large-15);
}

.friend-avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.friend-main {
  min-width: 0;
}

.friend-name-row {
  display: flex;
  min-width: 0;
  align-items: baseline;
  gap: 8px;
}

.friend-name {
  min-width: 0;
  overflow: hidden;
  color: var(--ui-ink);
  font-size: var(--ui-font-size-large-15);
  font-weight: var(--fw-400);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.friend-career-ratio {
  flex: none;
}

.friend-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding-block-start: 6px;
}

/* 标签统一规格：中性信息用灰底，可操作状态用各自的颜色。 */
.f-tag {
  height: 22px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0 8px;
  border-radius: 7px;
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
  font-size: var(--ui-font-size-tiny-12);
  line-height: 1;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.f-tag img {
  width: 14px;
  height: 14px;
  object-fit: contain;
}

.f-tag > span {
  font-size: var(--ui-font-size-tiny-12);
}

.f-tag--level {
  color: var(--ui-ink);
  font-weight: var(--fw-600);
}

.f-tag--close-friend {
  color: var(--ui-violet);
  background: var(--ui-violet-soft);
  font-weight: var(--fw-600);
}

.f-tag--pet-unknown {
  color: var(--ui-subtle);
  background: transparent;
  box-shadow: inset 0 0 0 1px var(--ui-border);
}

.f-tag--pet-protect {
  color: var(--ui-violet);
  background: var(--ui-violet-soft);
}

.f-tag--gold {
  color: var(--ui-warning);
  background: var(--ui-warning-soft);
}

.f-tag--blocked {
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
}

.f-tag--steal {
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
  font-weight: var(--fw-600);
}

.f-tag--water {
  color: var(--ui-blue);
  background: var(--ui-blue-soft);
  font-weight: var(--fw-600);
}

.f-tag--weed {
  color: #8a6b1f;
  background: var(--ui-warning-soft);
  font-weight: var(--fw-600);
}

.f-tag--bug {
  color: var(--ui-danger);
  background: var(--ui-danger-soft);
  font-weight: var(--fw-600);
}

.dark .f-tag--weed {
  color: #e2c36d;
}

.friend-chevron {
  justify-self: end;
  color: var(--ui-subtle);
  font-size: var(--ui-font-size-large-15);
  transition: transform 0.2s ease;
}

.friend-item.is-expanded .friend-chevron {
  transform: rotate(180deg);
}

@container friend-list (max-width: 440px) {
  .friend-row {
    grid-template-columns: 44px minmax(0, 1fr);
  }

  .friend-actions {
    grid-area: 2 / 1 / 3 / -1;
    flex-wrap: wrap;
  }
}

.friend-lands {
  display: grid;
  row-gap: 12px;
  padding-block-start: 12px;
}

.visitor-row {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  --inset-top: 12px; --inset-right: var(--panel-pad); --inset-bottom: 12px; --inset-left: var(--ui-main-card-inset);
  overflow-wrap: anywhere;
}

.visitor-row__avatar {
  flex: none;
  width: 40px;
  height: 40px;
  border-radius: 999px;
  font-size: var(--ui-font-size-large-15);
}

.visitor-row__time {
  flex: none;
  color: var(--ui-subtle);
  font-size: var(--ui-font-size-tiny-12);
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.gid-list-summary,
.gid-list-toolbar,
.gid-list-scroll {
  padding-inline: 12px;
}

.gid-list-summary {
  text-align: center;
}

.gid-list-toolbar {
  display: grid;
  grid-template-columns: minmax(min(100%, 160px), 1fr) auto;
  gap: 12px;
}

.gid-list-scroll {
  max-height: min(56vh, 520px);
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--ui-muted) transparent;
}

.gid-list-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 180px), 1fr));
  gap: 12px;
}

@media (max-width: 420px) {
  .gid-list-toolbar {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
