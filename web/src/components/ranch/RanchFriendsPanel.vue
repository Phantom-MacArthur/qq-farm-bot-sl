<script setup lang="ts">
import type { CareerHarvestSteal as CareerStats } from '@/components/CareerHarvestSteal.vue'
import { NButton } from 'naive-ui/es/button'
import { NDropdown } from 'naive-ui/es/dropdown'
import { NTab } from 'naive-ui/es/tabs'
import { NTooltip } from 'naive-ui/es/tooltip'
import { storeToRefs } from 'pinia'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import ActionConfirmDialog from '@/components/ActionConfirmDialog.vue'
import PageTabs from '@/components/PageTabs.vue'
import { RANCH_IMAGE, useRanchActions, useRanchClock } from '@/components/ranch/ranch-shared'
import CareerHarvestSteal from '@/components/CareerHarvestSteal.vue'
import CommerceItemImage from '@/components/commerce/CommerceItemImage.vue'
import TradeQuantityInput from '@/components/commerce/TradeQuantityInput.vue'
import RanchAnimalCard from '@/components/ranch/RanchAnimalCard.vue'
import RanchGate from '@/components/ranch/RanchGate.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import OfflineState from '@/components/ui/OfflineState.vue'
import PanelStat from '@/components/ui/PanelStat.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import { useAccountPanelPresence } from '@/composables/useReconnectRefresh'
import { useAccountStore } from '@/stores/account'
import { useFriendStore } from '@/stores/friend'
import { useRanchStore } from '@/stores/ranch'
import { useToastStore } from '@/stores/toast'
import { formatCountdown } from '@/utils/format-countdown'

const ranch = useRanchStore()
const { state, loading, refreshing, error } = storeToRefs(ranch)
const { currentAccountId } = storeToRefs(useAccountStore())
const presence = useAccountPanelPresence()
const isOffline = computed(() => presence.value === 'offline' || presence.value === 'none')
const toast = useToastStore()
const friendStore = useFriendStore()
const { disabled, request, requestDirect } = useRanchActions()
const { remainingSeconds } = useRanchClock()

const friends = ref<any[]>([])
const friendCareer = ref<Record<string, CareerStats>>({})
const listLoaded = ref(false)
const selected = ref('')
const listRefreshing = ref(false)
const refreshingDetail = ref<any>(null)
const query = ref('')
const failedAvatars = ref<Record<string, boolean>>({})
const activeTab = ref<'friends' | 'visitors' | 'blacklist'>('friends')
const showBlacklist = computed(() => activeTab.value === 'blacklist')
interface BlacklistFriend { gid: number, name: string, avatarUrl: string }
const blacklist = ref<BlacklistFriend[]>([])
const blacklistLoaded = ref(false)
const blacklistLoading = ref(false)
const blacklistSaving = ref(false)
const blacklistError = ref('')
const blacklistBusy = computed(() => blacklistLoading.value || blacklistSaving.value)
const blacklistedSet = computed(() => new Set(blacklist.value.map(item => item.gid)))
let blacklistRequest = 0
let alive = true
onBeforeUnmount(() => alive = false)

function isCurrentBlacklist(id: string, request: number) {
  return alive && id === String(currentAccountId.value || '') && request === blacklistRequest
}

function updateBlacklist(data: { entries?: BlacklistFriend[], gids: number[] }) {
  blacklist.value = data.entries ?? data.gids.map(gid => ({ gid, name: '', avatarUrl: '' }))
}

async function loadBlacklist() {
  const id = String(currentAccountId.value || '')
  if (!id || presence.value !== 'online' || blacklistBusy.value)
    return
  const request = ++blacklistRequest
  blacklistLoading.value = true
  blacklistError.value = ''
  try {
    const { data } = await api.get('/api/ranch-friend-blacklist', { headers: { 'x-account-id': id }, skipErrorToast: true } as any)
    if (!isCurrentBlacklist(id, request))
      return
    if (!data?.ok)
      throw new Error(getApiErrorMessage(data, '牧场黑名单读取失败'))
    updateBlacklist(data.data)
    blacklistLoaded.value = true
  }
  catch (cause) {
    if (isCurrentBlacklist(id, request))
      blacklistError.value = getApiErrorMessage(cause, '牧场黑名单读取失败')
  }
  finally {
    if (isCurrentBlacklist(id, request))
      blacklistLoading.value = false
  }
}

async function toggleBlacklist(gid: string | number, profile?: { name: string, avatarUrl?: string }) {
  const id = String(currentAccountId.value || '')
  if (!id || blacklistBusy.value || blacklistError.value)
    return
  const request = ++blacklistRequest
  blacklistSaving.value = true
  try {
    const blacklisted = !blacklistedSet.value.has(Number(gid))
    const { data } = await api.post('/api/ranch-friend-blacklist/toggle', {
      gid: Number(gid), blacklisted, name: profile?.name, avatarUrl: profile?.avatarUrl,
    }, { headers: { 'x-account-id': id }, skipErrorToast: true } as any)
    if (!isCurrentBlacklist(id, request))
      return
    if (!data?.ok)
      throw new Error(getApiErrorMessage(data, '牧场黑名单保存失败'))
    updateBlacklist(data.data)
    if (data.data.blacklisted && Number(selected.value) === Number(gid)) {
      selected.value = ''
    }
    if (data.data.blacklisted && Number(grassTarget.value?.gid) === Number(gid))
      grassTarget.value = null
    toast.success(data.data.blacklisted ? '已加入牧场黑名单' : '已移出牧场黑名单')
  }
  catch (cause) {
    if (isCurrentBlacklist(id, request))
      toast.error(getApiErrorMessage(cause, '牧场黑名单保存失败'))
  }
  finally {
    if (isCurrentBlacklist(id, request))
      blacklistSaving.value = false
  }
}

const deleteTarget = ref<{ gid: number, name: string, avatarUrl?: string } | null>(null)
const deletingFriend = ref(false)
watch([currentAccountId, presence, activeTab], () => { deleteTarget.value = null })

function selectFriendAction(key: string | number, friend: { gid: string | number, name?: string, avatarUrl?: string }) {
  const gid = Number(friend.gid)
  if (key === 'blacklist') {
    void toggleBlacklist(gid, { name: friend.name || '', avatarUrl: friend.avatarUrl })
  }
  else if (key === 'delete' && !disabled.value && !deletingFriend.value && Number.isSafeInteger(gid) && gid > 0) {
    deleteTarget.value = { gid, name: friend.name?.trim() || '未命名好友', avatarUrl: friend.avatarUrl }
  }
}

async function confirmDeleteFriend() {
  const target = deleteTarget.value
  const accountId = String(currentAccountId.value || '')
  if (!target || !accountId || disabled.value || deletingFriend.value)
    return

  deletingFriend.value = true
  try {
    const result = await friendStore.deleteFriend(accountId, target)
    if (!alive || accountId !== String(currentAccountId.value || ''))
      return
    if (!result?.ok) {
      toast.error(result?.message || '删除好友失败')
      return
    }

    deleteTarget.value = null
    friends.value = friends.value.filter(friend => Number(friend.gid) !== target.gid)
    if (Number(selected.value) === target.gid)
      selected.value = ''
    if (Number(grassTarget.value?.gid) === target.gid)
      grassTarget.value = null
    toast.success(result.message || `已删除好友: ${target.name}`)
  }
  finally {
    deletingFriend.value = false
  }
}

function setActiveTab(value: string) {
  if (value !== 'friends' && value !== 'visitors' && value !== 'blacklist')
    return
  activeTab.value = value
  if (showBlacklist.value)
    void loadBlacklist()
}

const blacklistItems = computed(() => blacklist.value.map(({ gid, name, avatarUrl }) => {
  const friend = friends.value.find(f => Number(f.gid) === gid) || state.value?.friends?.find((f: any) => Number(f.gid) === gid)
  const ranchName = friend?.name === '未命名好友' ? '' : friend?.name
  return { gid, name: ranchName || name || `GID ${gid}`, avatarUrl: friend?.avatarUrl || avatarUrl }
}))

const visible = computed(() => {
  const keyword = query.value.trim().toLowerCase()
  return keyword ? friends.value.filter(f => String(f.name || '').toLowerCase().includes(keyword)) : friends.value
})
const detail = computed(() => {
  if (!selected.value)
    return null
  const current = state.value?.friendRanch
  if (current?.gid === selected.value)
    return current
  return refreshingDetail.value?.gid === selected.value ? refreshingDetail.value : null
})

watch(detail, (value) => {
  if (value?.career)
    friendCareer.value[String(value.gid)] = value.career
})

watch(
  [currentAccountId, presence, activeTab, () => visible.value.map(friend => String(friend.gid || '')).join(',')],
  async ([accountId, connection, tab, gids], _previous, onCleanup) => {
    if (!accountId || connection !== 'online' || tab !== 'friends' || !gids)
      return

    const controller = new AbortController()
    onCleanup(() => controller.abort())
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
        if (!controller.signal.aborted && data.ok && data.data?.ranch && !friendCareer.value[gid])
          friendCareer.value[gid] = data.data.ranch
      }
      catch {
        // A later visit or an expanded detail can supply missing statistics.
      }
    }
  },
  { immediate: true },
)

function canHelpProduce(friend: { gid: string, canMidwife?: boolean }) {
  if (selected.value === friend.gid && detail.value)
    return detail.value.ranches.some((pen: { animals: any[] }) => pen.animals.some(animal => animal.canProduce))
  return Boolean(friend.canMidwife)
}
const detailAnimals = computed(() => (detail.value?.ranches || []).flatMap((pen: { id: string, animals: any[] }) => pen.animals.map((animal) => {
  const deadline = animal.deliveringUntilMs || animal.nextAtMs
  const remaining = deadline ? remainingSeconds(deadline) : 0
  const stage = animal.nextAtMs ? remainingSeconds(animal.nextAtMs) : null
  const duration = Number(animal.stageDurationSec)
  return {
    animal,
    penId: pen.id,
    remaining: remaining > 0 ? formatCountdown(remaining) : '',
    production: animal.productionAtMs ? remainingSeconds(animal.productionAtMs) : null,
    maturity: animal.matureAtMs ? formatCountdown(remainingSeconds(animal.matureAtMs)) : '',
    stage,
    progress: stage != null && Number.isFinite(duration) && duration > 0
      ? Math.round(Math.min(1, Math.max(0, 1 - stage / duration)) * 100)
      : null,
  }
})))

async function loadList(id: string) {
  await ranch.load(id, 'friends')
  if (id === String(currentAccountId.value || '') && state.value?.friends) {
    friends.value = state.value.friends
    listLoaded.value = true
  }
}

// 打开面板即满足“打开好友面板”任务条件：先静默上报，再读取好友列表。
async function enter(id: string) {
  const current = () => alive && presence.value === 'online' && id === String(currentAccountId.value || '')
  ranch.invalidateRanchReadRequests()
  await nextTick()
  if (!current())
    return
  const quote = await ranch.quote(id, 'reportEntry', { entry: 'friends' })
  if (quote && !quote.skipped && current())
    await ranch.execute(id, 'reportEntry', { entry: 'friends' }, quote.expected, { quiet: true })
  if (!current())
    return
  const reportError = error.value
  await loadList(id)
  if (current() && reportError && !error.value && state.value?.unlocked)
    error.value = reportError
}

watch(currentAccountId, (id, previousId) => {
  selected.value = ''
  refreshingDetail.value = null
  friends.value = []
  friendCareer.value = {}
  listLoaded.value = false
  if (id && previousId)
    activeTab.value = 'friends'
  blacklistRequest++
  blacklist.value = []
  blacklistLoaded.value = false
  blacklistError.value = ''
  blacklistLoading.value = false
  blacklistSaving.value = false
  if (!id)
    ranch.clearRanchAccountState()
}, { immediate: true })

watch([currentAccountId, presence], ([id, connection]) => {
  if (id && connection === 'online') {
    void loadBlacklist()
    void enter(String(id))
  }
  else if (connection === 'offline') {
    selected.value = ''
    ranch.clearRanchAccountState(String(id || ''))
  }
}, { immediate: true })

function onFriendRowClick(event: MouseEvent, friend: any) {
  if (event.target instanceof Element && !event.target.closest('button'))
    void toggle(friend)
}

async function toggle(friend: any) {
  const id = String(currentAccountId.value || '')
  const gid = String(friend.gid || '')
  if (!id || !gid || disabled.value || blacklistedSet.value.has(Number(gid)))
    return
  const wasSelected = selected.value === gid
  selected.value = wasSelected ? '' : gid
  if (!wasSelected)
    await ranch.load(id, 'friends', undefined, gid)
}

const grassTarget = ref<{ gid: string, facilityId: string, limit: number } | null>(null)
const grassCount = ref(1)
const loadingGrassGid = ref('')
let grassReadController: AbortController | null = null
const hasNoGrass = computed(() => state.value?.grass != null && Number(state.value.grass) === 0)

function clearGrassDialog() {
  grassReadController?.abort()
  grassReadController = null
  loadingGrassGid.value = ''
  grassTarget.value = null
}

watch([currentAccountId, presence, activeTab], clearGrassDialog)
onBeforeUnmount(clearGrassDialog)

async function openGrassDialog(friend: { gid: string }) {
  const accountId = currentAccountId.value
  const gid = String(friend.gid)
  if (!accountId || !gid || disabled.value || refreshing.value || loadingGrassGid.value || hasNoGrass.value || blacklistedSet.value.has(Number(gid)))
    return

  const controller = new AbortController()
  grassReadController = controller
  loadingGrassGid.value = gid
  try {
    const { data } = await api.get('/api/ranch', {
      params: { view: 'friends', hostGid: gid },
      headers: { 'x-account-id': accountId },
      signal: controller.signal,
      timeout: 45000,
      skipErrorToast: true,
    } as any)
    if (controller.signal.aborted || !alive || accountId !== currentAccountId.value || blacklistedSet.value.has(Number(gid)))
      return
    const friendRanch = data?.data?.friendRanch
    if (!data?.ok || String(friendRanch?.gid || '') !== gid)
      throw new Error(getApiErrorMessage(data, '无法读取好友牧草机'))
    const machine = friendRanch.feedMachine
    if (!machine) {
      toast.info('好友还没有可用的牧草机')
      return
    }
    const available = Number(friendRanch.grassAvailable) || 0
    const limit = Math.max(0, Math.floor(Math.min(available, Number(machine.capacity) - Number(machine.count), 2147483647)))
    if (!(limit > 0)) {
      toast.info(available > 0 ? '好友的牧草机已满' : '没有可赠送的牧草')
      return
    }
    grassCount.value = 1
    grassTarget.value = { gid, facilityId: String(machine.id), limit }
  }
  catch (cause) {
    if (!controller.signal.aborted && alive && accountId === currentAccountId.value)
      toast.error(getApiErrorMessage(cause, '无法读取好友牧草机'))
  }
  finally {
    if (grassReadController === controller) {
      grassReadController = null
      loadingGrassGid.value = ''
    }
  }
}

function setGrassCount(count: number) {
  grassCount.value = Math.max(1, Math.min(grassTarget.value?.limit ?? 0, Math.trunc(count) || 1))
}

function submitGrass() {
  const target = grassTarget.value
  const count = grassCount.value
  if (!target || disabled.value || blacklistedSet.value.has(Number(target.gid)) || count < 1 || count > target.limit)
    return
  grassTarget.value = null
  void request('addGrass', { hostGid: target.gid, facilityId: target.facilityId, count }, {
    costItems: [{ id: 7001, count: String(count) }],
    rewards: [],
  })
}

async function reloadList() {
  const id = String(currentAccountId.value || '')
  if (!id || disabled.value || listRefreshing.value)
    return
  const expandedGid = selected.value
  refreshingDetail.value = detail.value
  listRefreshing.value = true
  try {
    void loadBlacklist()
    await loadList(id)
    if (expandedGid && id === String(currentAccountId.value || '') && selected.value === expandedGid)
      await ranch.load(id, 'friends', undefined, expandedGid)
  }
  finally {
    refreshingDetail.value = null
    listRefreshing.value = false
  }
}

function putMosquito(friend: { gid: string }) {
  const hostGid = String(friend.gid || '')
  if (!hostGid || disabled.value || refreshing.value || blacklistedSet.value.has(Number(hostGid)))
    return
  void requestDirect('putMosquito', { hostGid })
}
</script>

<template>
  <div class="friends friends-page page-stack">
    <PageTabs :value="activeTab" @update:value="setActiveTab">
      <NTab name="friends">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-user-multiple" />牧场好友</span>
      </NTab>
      <NTab name="visitors">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-recently-viewed" />最近访客</span>
      </NTab>
      <NTab name="blacklist">
        <span class="inline-flex items-center gap-2">
          <span class="i-carbon-rule-cancelled" />黑名单
          <span v-if="blacklist.length" class="ui-text-tiny-12 text-red-500">{{ blacklist.length }}</span>
        </span>
      </NTab>
    </PageTabs>

    <section class="friends-card panel-scroll-layout page-card-surface rounded-2xl margin-shell"><span class="margin-content">
      <header class="friends-head panel-titlebar shrink-0 margin-shell" aria-label="牧场好友页面操作栏"><span class="margin-content">
        <span class="friends__count">
          <template v-if="activeTab === 'visitors'">最近访客</template>
          <PanelStat v-else-if="showBlacklist" label="黑名单" :value="blacklist.length" />
          <PanelStat v-else label="好友" :value="visible.length" :total="visible.length !== friends.length ? friends.length : undefined" />
        </span>
        <div v-if="activeTab !== 'visitors'" class="page-toolbar__actions friends-toolbar">
          <BaseInput v-if="!showBlacklist" v-model="query" type="search" :search-text-width="8" placeholder="关键词" clearable />
          <RefreshButton
            :title="showBlacklist ? '刷新黑名单' : '刷新好友列表'"
            :loading="showBlacklist ? blacklistLoading : listRefreshing || (loading && !selected)"
            :disabled="presence !== 'online' || (showBlacklist ? blacklistBusy : listRefreshing || (disabled && !loading))"
            @click="showBlacklist ? loadBlacklist() : reloadList()"
          />
        </div>
      </span></header>

      <div class="panel-scroll-body panel-scroll-body--bleed friend-list-body panel-end-space">
        <EmptyState v-if="!currentAccountId" title="请先选择账号" description="添加并选择账号后查看好友" icon="i-carbon-user-avatar" />
        <OfflineState v-else-if="isOffline" />
        <div v-else-if="showBlacklist" class="blacklist">
          <p v-if="blacklistLoading" class="ui-text-medium-14 text-gray-500" role="status">
            读取黑名单中…
          </p>
          <OfflineState v-else-if="blacklistError && !blacklistLoaded" :retry="loadBlacklist" />
          <div v-else-if="!blacklistItems.length" class="blacklist-empty">
            <div class="i-carbon-user-x-ray ui-text-large-36 text-gray-300 dark:text-gray-500" />
            <span class="text-gray-500 dark:text-gray-400">暂无黑名单好友</span>
          </div>
          <ul v-else class="blacklist__list panel-list list-divider">
            <li v-for="item in blacklistItems" :key="item.gid" class="blacklist__item margin-shell"><span class="margin-content">
              <div class="friend-avatar">
                <img v-if="item.avatarUrl" :src="item.avatarUrl" alt="" loading="lazy">
                <span v-else class="i-carbon-user" />
              </div>
              <div class="min-w-0 flex-1">
                <strong class="block truncate ui-text-medium-14">{{ item.name }}</strong>
              </div>
              <NButton size="small" secondary :disabled="blacklistBusy" @click="toggleBlacklist(item.gid)">
                移出黑名单
              </NButton>
            </span></li>
          </ul>
        </div>

        <p v-else-if="activeTab === 'visitors'" class="friends__visitor-notice" role="status">
          牧场访客记录暂不可用
        </p>

        <RanchGate v-else @retry="reloadList">
          <div v-if="loading && !listLoaded" class="friends__loading" role="status" aria-label="正在读取好友">
            <span class="ui-loading-ring" />
          </div>
          <EmptyState v-else-if="listLoaded && !friends.length" class="friends__empty" title="暂无好友" description="添加游戏好友后可以互相拜访牧场" icon="i-carbon-user-multiple" />
          <EmptyState v-else-if="listLoaded && !visible.length" class="friends__empty" title="没有匹配的好友" description="换个好友名称试试" icon="i-carbon-search" />

          <ul v-else class="friends__list panel-list list-divider">
            <li v-for="friend in visible" :key="friend.gid" class="friend-card margin-shell" :class="{ 'is-expanded': selected === friend.gid, 'is-blacklisted': blacklistedSet.has(Number(friend.gid)) }"><span class="margin-content">
              <div class="friend-row" @click="onFriendRowClick($event, friend)">
                <div class="friend-open">
                  <NTooltip :disabled="!friendCareer[friend.gid]">
                    <template #trigger>
                      <span class="friend-avatar">
                        <img v-if="friend.avatarUrl && !failedAvatars[friend.gid]" :src="friend.avatarUrl" alt="" loading="lazy" @error="failedAvatars[friend.gid] = true">
                        <span v-else class="i-carbon-user" />
                      </span>
                    </template>
                    <CareerHarvestSteal :career="friendCareer[friend.gid]" variant="totals" />
                  </NTooltip>
                  <span class="friend-main">
                    <span class="friend-name-row">
                      <span class="friend-name" :title="friend.name">{{ friend.name }}</span>
                      <NTooltip v-if="friendCareer[friend.gid]">
                        <template #trigger>
                          <span class="friend-career-ratio">
                            <CareerHarvestSteal :career="friendCareer[friend.gid]" variant="ratio" />
                          </span>
                        </template>
                        <CareerHarvestSteal :career="friendCareer[friend.gid]" variant="totals" />
                      </NTooltip>
                    </span>
                    <span v-if="blacklistedSet.has(Number(friend.gid))" class="friend-tags">
                      <span class="f-tag f-tag--blocked">已拉黑</span>
                    </span>
                    <span v-else-if="friend.level > 0 || (selected === friend.gid && detail?.level > 0)" class="friend-tags">
                      <span class="f-tag f-tag--level">(Lv.{{ friend.level > 0 ? friend.level : detail.level }})</span>
                    </span>
                  </span>
                </div>
                <div class="friend-actions">
                  <span v-if="!blacklistedSet.has(Number(friend.gid)) && (canHelpProduce(friend) || friend.canSteal || friend.canHelp)" class="friend-tags ui-text-tiny-12">
                    <span v-if="canHelpProduce(friend)">可帮生产</span>
                    <span v-if="friend.canSteal">可收取</span>
                    <span v-if="friend.canHelp">可清理</span>
                  </span>
                  <NButton v-if="canHelpProduce(friend)" size="small" secondary type="primary" :disabled="disabled || refreshing || blacklistedSet.has(Number(friend.gid))" @click="requestDirect('produceFriend', { hostGid: friend.gid })">
                    <template #icon><span class="i-carbon-circle-dash" /></template>
                    帮忙生产
                  </NButton>
                  <NButton size="small" secondary :type="selected === friend.gid && detail?.canSteal ? 'primary' : 'default'" :disabled="disabled || refreshing || blacklistedSet.has(Number(friend.gid))" @click="request('steal', { hostGid: friend.gid }, 'immediate')">
                    <template #icon><span class="i-carbon-shopping-bag" /></template>
                    偷取
                  </NButton>
                  <NButton size="small" secondary :type="selected === friend.gid && detail?.cleanableHazards ? 'primary' : 'default'" :disabled="disabled || refreshing || blacklistedSet.has(Number(friend.gid))" @click="request('cleanFriend', { hostGid: friend.gid })">
                    <template #icon><span class="i-carbon-clean" /></template>
                    清理
                  </NButton>
                  <NButton size="small" secondary :disabled="disabled || refreshing || blacklistedSet.has(Number(friend.gid))" @click="putMosquito(friend)">
                    <template #icon><span class="i-carbon-debug" /></template>
                    捣乱
                  </NButton>
                  <NButton
                    size="small" secondary
                    :aria-busy="loadingGrassGid === String(friend.gid)"
                    :disabled="disabled || refreshing || !!loadingGrassGid || hasNoGrass || blacklistedSet.has(Number(friend.gid))"
                    :title="hasNoGrass ? '没有可赠送的牧草' : undefined"
                    @click="openGrassDialog(friend)"
                  >
                    <template #icon><span class="i-carbon-wheat" /></template>
                    送草
                  </NButton>
                  <NDropdown
                    trigger="click"
                    placement="bottom-end"
                    :options="[{
                      key: 'blacklist',
                      label: blacklistedSet.has(Number(friend.gid)) ? '移出黑名单' : '加入黑名单',
                      disabled: blacklistBusy || !!blacklistError,
                      props: blacklistedSet.has(Number(friend.gid)) ? undefined : { style: { '--n-font-size': 'var(--ui-font-size-small-13)' } },
                    }, {
                      key: 'delete',
                      label: '删除好友',
                      disabled: disabled || deletingFriend,
                      props: { style: { color: 'var(--ui-danger)', '--n-font-size': 'var(--ui-font-size-small-13)' } },
                    }]"
                    @select="selectFriendAction($event, friend)"
                  >
                    <NButton size="small" quaternary circle title="更多操作" aria-label="更多操作">
                      <template #icon><span class="i-carbon-overflow-menu-horizontal" /></template>
                    </NButton>
                  </NDropdown>
                  <span class="layout-flex-spacer" aria-hidden="true" />
                  <NButton class="friend-expand" size="small" quaternary circle :aria-expanded="selected === friend.gid" :aria-label="`${selected === friend.gid ? '收起' : '展开'}${friend.name}的牧场`" :disabled="disabled || blacklistedSet.has(Number(friend.gid))" @click="toggle(friend)">
                    <template #icon><span class="friend-chevron i-carbon-chevron-down" /></template>
                  </NButton>
                </div>
              </div>

              <div v-if="selected === friend.gid" class="friend-detail">
                <div v-if="refreshing && !detail" class="flex justify-center py-6" role="status" aria-label="正在读取好友牧场">
                  <span class="ui-loading-ring text-green-600" />
                </div>
                <template v-else-if="detail">
                  <div v-if="detail.notice" class="friend-detail__notice-slot">
                    <p class="friend-detail__notice" role="alert">{{ detail.notice }}</p>
                  </div>
                  <div v-if="detailAnimals.length" class="friend-animals">
                    <RanchAnimalCard
                      v-for="entry in detailAnimals" :key="`${entry.penId}:${entry.animal.id}`" :animal="entry.animal"
                      crop-layout friend actionable :disabled="disabled"
                      :remaining="entry.remaining" :production-remaining-seconds="entry.production"
                      :maturity-remaining="entry.maturity" :progress="entry.progress" :stage-remaining-seconds="entry.stage"
                      @stroke="request('stroke', { hostGid: friend.gid, ranchId: entry.penId, animalId: entry.animal.id })"
                    />
                  </div>
                </template>
                <div v-else-if="error" class="friend-detail__notice-slot">
                  <p class="friend-detail__notice" role="alert">{{ error }}</p>
                </div>
              </div>
            </span></li>
          </ul>
        </RanchGate>
      </div>
    </span></section>
    <ActionConfirmDialog
      :show="!!deleteTarget"
      title="删除好友"
      :message="deleteTarget ? `确定删除好友 ${deleteTarget.name} 吗？这会解除游戏好友关系，并将该好友加入本地黑名单。` : ''"
      :loading="deletingFriend"
      :disabled="disabled"
      danger
      @confirm="confirmDeleteFriend"
      @cancel="deleteTarget = null"
    />
    <ActionConfirmDialog
      :show="!!grassTarget"
      title="送草"
      :disabled="disabled || grassCount > (grassTarget?.limit ?? 0)"
      @cancel="grassTarget = null"
      @confirm="submitGrass"
    >
      <div v-if="grassTarget" class="grass-preview">
        <CommerceItemImage :src="RANCH_IMAGE(7001)" alt="牧草" size="sm" />
      </div>
      <div class="grass-quantity">
        <span>数量</span>
        <TradeQuantityInput
          :count="grassCount"
          :max="grassTarget?.limit ?? 0"
          :disabled="disabled"
          label="牧草数量"
          @change="setGrassCount"
        />
      </div>
    </ActionConfirmDialog>
  </div>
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

.friend-animals {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(132px, 1fr));
  gap: 8px;
}

.friends {
  display: flex;
  min-width: 0;
  min-height: 0;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 12px;
}

.friends-card {
  --panel-pad: var(--ui-main-card-inset);
  --inset-top: var(--panel-pad); --inset-right: var(--panel-pad); --inset-bottom: 0px; --inset-left: var(--ui-main-card-inset);
  overflow: clip;
}

.friends__visitor-notice {
  padding: 12px var(--panel-pad) 0 var(--ui-main-card-inset);
  color: var(--ui-muted);
  text-align: center;
}

.friends-head,
.friends-toolbar {
  flex-wrap: nowrap;
}

.friends__count {
  display: flex;
  min-height: var(--ui-content-titlebar-control-height-34);
  flex: none;
  align-items: center;
  color: var(--ui-muted);
  font-size: var(--ui-font-size-small-13);
  white-space: nowrap;
}

.friends__loading,
.friends__empty {
  padding-inline: var(--ui-main-card-inset) var(--panel-pad);
}

.friends__loading {
  display: grid;
  min-height: 240px;
  place-items: center;
  color: var(--ui-primary);
  font-size: var(--ui-font-size-large-15);
}

.friends__list {
  width: 100%;
}

.friend-card {
  min-width: 0;
}

.friend-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px;
  cursor: pointer;
}

.friend-open {
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr);
  align-items: center;
  gap: 14px;
  min-width: 0;
  text-align: left;
}

.friend-blacklist-btn:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--ui-primary) 55%, transparent);
  outline-offset: 2px;
}

.friend-blacklist-btn:disabled {
  cursor: default;
}

.friend-avatar {
  display: grid;
  width: 44px;
  height: 44px;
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
  min-height: 48px;
}

.friend-name-row {
  display: flex;
  min-width: 0;
  align-items: baseline;
  gap: 8px;
  line-height: 20px;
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

.f-tag--level {
  color: var(--ui-ink);
  font-weight: var(--fw-600);
}

.f-tag--blocked {
  color: var(--ui-danger);
  background: var(--ui-danger-soft);
  font-weight: var(--fw-600);
}

.friend-blacklist-btn {
  height: 22px;
  padding: 0 10px;
  border: 1px solid color-mix(in srgb, var(--ui-danger) 35%, transparent);
  border-radius: 7px;
  color: var(--ui-danger);
  background: var(--ui-danger-soft);
  font-size: var(--ui-font-size-tiny-12);
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 0.15s ease;
}

.friend-blacklist-btn:hover {
  background: color-mix(in srgb, var(--ui-danger) 18%, transparent);
}

.friend-blacklist-btn.is-out {
  color: var(--ui-primary);
  border-color: color-mix(in srgb, var(--ui-primary) 35%, transparent);
  background: var(--ui-primary-soft);
}

.friend-blacklist-btn.is-out:hover {
  background: color-mix(in srgb, var(--ui-primary) 18%, transparent);
}

.friend-card.is-blacklisted {
  opacity: 0.72;
}

.blacklist {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.blacklist-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding-block-start: 12px;
}

.blacklist > :not(.blacklist__list) {
  padding-inline: var(--ui-main-card-inset) var(--panel-pad);
}

.blacklist__item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px var(--panel-pad) 10px var(--ui-main-card-inset);
}

.friend-chevron {
  justify-self: end;
  color: var(--ui-subtle);
  font-size: var(--ui-font-size-large-15);
  transition: transform 0.2s ease;
}

.friend-card.is-expanded .friend-chevron {
  transform: rotate(180deg);
}

.friend-detail {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.friend-animals {
  padding-block-start: 12px;
}

.friend-detail__notice-slot {
  padding: 8px 12px;
}

.friend-detail__notice {
  margin: 0;
  border-radius: 10px;
  color: var(--ui-danger);
  background: var(--ui-danger-soft);
  font-size: var(--ui-font-size-small-13);
}

@media (max-width: 767px) {
  .friend-row {
    grid-template-columns: minmax(0, 1fr);
  }

  .friend-actions {
    flex-wrap: wrap;
  }

  .friend-open {
    grid-template-columns: 40px minmax(0, 1fr);
    gap: 8px;
  }

  .friend-avatar {
    width: 40px;
    height: 40px;
    border-radius: 12px;
  }



}
</style>
