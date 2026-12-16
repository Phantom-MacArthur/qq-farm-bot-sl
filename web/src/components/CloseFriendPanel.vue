<script setup lang="ts">
import type { CloseFriendDto, CloseFriendRelationOptionDto } from '@/stores/close-friend'
import { useResizeObserver } from '@vueuse/core'
import { NButton } from 'naive-ui/es/button'
import { NModal } from 'naive-ui/es/modal'
import { NPopconfirm } from 'naive-ui/es/popconfirm'
import { NSelect } from 'naive-ui/es/select'
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import { getApiErrorMessage } from '@/api'
import ConfirmModal from '@/components/ConfirmModal.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import OfflineState from '@/components/ui/OfflineState.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import { useAccountStore } from '@/stores/account'
import { useCloseFriendStore } from '@/stores/close-friend'
import { useToastStore } from '@/stores/toast'

const accountStore = useAccountStore()
const closeFriendStore = useCloseFriendStore()
const toast = useToastStore()

const { currentAccountId, currentAccount } = storeToRefs(accountStore)
const currentAccountRunning = computed(() => !!currentAccount.value?.running)
const { overview, loading, error, options } = storeToRefs(closeFriendStore)

const avatarErrors = ref<Set<string>>(new Set())

const friends = computed(() => overview.value?.friends?.friends ?? [])
const friendContent = ref<HTMLElement | null>(null)
const friendList = ref<HTMLElement | null>(null)
const compactFriends = ref(false)
const applications = computed(() => overview.value?.applications?.applications ?? [])
const candidates = computed(() => overview.value?.candidates?.candidates ?? [])
const interactions = computed(() => overview.value?.interactions?.interactions ?? [])
const unreadApplications = computed(() => overview.value?.applications?.unreadCount ?? 0)

function updateFriendsLayout() {
  const list = friendList.value
  if (!list?.clientWidth)
    return

  // 横排内容溢出时切换为两行，宽屏下让进度条占满剩余空间。
  list.setAttribute('data-measuring', '')
  compactFriends.value = Array.from(list.children).some(row => row.scrollWidth > row.clientWidth)
  list.removeAttribute('data-measuring')
}

useResizeObserver(friendList, updateFriendsLayout)
useResizeObserver(friendContent, () => {
  const content = friendContent.value
  if (content) {
    const gutterWidth = content.offsetWidth - content.clientWidth
    content.style.setProperty('--cf-scrollbar-width', `${gutterWidth}px`)
  }
})
watch(friends, updateFriendsLayout, { flush: 'post' })

/** 额度按「密友 + 互动道具」维度查询，每个密友各一份。 */
const weeklies = computed(() => overview.value?.weeklies ?? [])

function weeklyFor(gid: string) {
  const target = String(gid)
  return weeklies.value.find(item => String(item.gid) === target) || null
}

function weeklyDepleted(gid: string) {
  const w = weeklyFor(gid)
  return !!w && w.remaining <= 0
}

/**
 * 亲密度进度：抓包里 f7(已获) + f8(还差) 三个样本恒为 500
 * （100+400、230+270、370+130），所以 f8 是「本级还差」，分母必须是两者之和。
 * 旧写法取 max(intimacy, next) 会把 370/130 算成 100%。
 */
function intimacyTotal(friend: CloseFriendDto) {
  const intimacy = Number(friend.intimacy) || 0
  const next = Number(friend.intimacyNext) || 0
  if (next <= 0)
    return intimacy
  return intimacy + next
}

function intimacyPercent(friend: CloseFriendDto) {
  const total = intimacyTotal(friend)
  if (total <= 0)
    return 0
  return Math.max(0, Math.min(100, Math.round((friend.intimacy / total) * 100)))
}

function formatTime(seconds: number) {
  if (!seconds)
    return '-'
  const date = new Date(seconds * 1000)
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  const dd = String(date.getDate()).padStart(2, '0')
  const hh = String(date.getHours()).padStart(2, '0')
  const mi = String(date.getMinutes()).padStart(2, '0')
  return `${mm}-${dd} ${hh}:${mi}`
}

function formatNumber(value: number) {
  return Number(value || 0).toLocaleString('zh-CN')
}

/** 关系类型名由服务端下发（后端 closeFriendOptions），这里只做兜底显示。 */
function relationLabel(type: number, name: string) {
  if (name)
    return name
  return type > 0 ? `类型 ${type}` : '未知关系'
}

/** 密友列表与互动记录共用：「兄弟 1 级」；设置过称谓时用称谓替代关系名，与游戏内一致。 */
function relationText(item: { relationType: number; relationTypeName: string; relationLevel: number; remark?: string }) {
  const base = relationBase(item)
  return item.relationLevel > 0 ? `${base} ${item.relationLevel} 级` : base
}

/** 只取称谓 / 关系名：列表里等级由亲密度旁的胶囊单独显示，不在同一行写两遍。 */
function relationBase(item: { relationType: number; relationTypeName: string; remark?: string }) {
  return item.remark || relationLabel(item.relationType, item.relationTypeName)
}

function canShowAvatar(key: string, url: string) {
  return !!url && !avatarErrors.value.has(key)
}

function onAvatarError(key: string) {
  avatarErrors.value = new Set([...avatarErrors.value, key])
}

/**
 * 互动记录已读：服务端只按页标记（抓包 `08 01`），进页面时有未读就自动标一次，
 * 让「互助记录」那个一直挂着的未读徽章归零。每个账号只自动标一次，失败静默不打扰。
 */
const autoMarkedUnread = ref<Set<string>>(new Set())

async function markInteractionsViewedIfNeeded() {
  const acc = String(currentAccountId.value || '')
  const unread = Number(overview.value?.interactions?.unread) || 0
  if (!acc || unread <= 0 || autoMarkedUnread.value.has(acc))
    return
  autoMarkedUnread.value = new Set(autoMarkedUnread.value).add(acc)
  try {
    await closeFriendStore.markInteractionsViewed(Number(overview.value?.interactions?.page) || 1)
  }
  catch {
    // 已读标记是锦上添花，失败不弹错；标记后概览会强制刷新，unread 归零即不再触发。
  }
}

async function load(force = false) {
  if (!currentAccountId.value || !currentAccountRunning.value)
    return
  avatarErrors.value = new Set()
  // 选项是全局配置，取一次即可（内部已做幂等）。
  closeFriendStore.fetchOptions()
  await closeFriendStore.fetchOverview(currentAccountId.value, force)
  if (error.value)
    toast.error(error.value)
  void markInteractionsViewedIfNeeded()
}

// ============ 写操作 ============
// 协议已用 TSDK 还原：申请 / 接受 / 拒绝 / 解除都只发目标 GID，
// 申请多一个关系类型，改称谓多一个字符串。
const busyGid = ref('')
const remarkModal = ref<{ open: boolean; gid: string; name: string; value: string; relationType: number }>({
  open: false,
  gid: '',
  name: '',
  value: '',
  relationType: 3,
})

/** 建立关系弹窗：关系类型来自服务端下发的选项，默认兄弟（唯一确证值）。 */
const relationModal = ref<{ open: boolean; gid: string; name: string; type: number }>({
  open: false,
  gid: '',
  name: '',
  type: 3,
})

const remarkSelectOptions = computed(() =>
  remarkOptionsOf(remarkModal.value.relationType).map(value => ({ label: value, value })),
)

/**
 * 选项接口失败时的兜底。顺序与映射来自客户端配置表 FriendIntimacyRelation：
 * 1 恋人 / 2 姐妹 / 3 兄弟 / 4 农友（恋人上限 1 人，其余各 5 人）。
 */
const FALLBACK_RELATIONS: CloseFriendRelationOptionDto[] = [
  { type: 1, name: '恋人', verified: true, maxCount: 1, minIntimacy: 100 },
  { type: 2, name: '姐妹', verified: true, maxCount: 5, minIntimacy: 100 },
  { type: 3, name: '兄弟', verified: true, maxCount: 5, minIntimacy: 100 },
  { type: 4, name: '农友', verified: true, maxCount: 5, minIntimacy: 100 },
]

const relationOptions = computed<CloseFriendRelationOptionDto[]>(() =>
  options.value?.relations?.length ? options.value.relations : FALLBACK_RELATIONS,
)

/**
 * 关系图标取自游戏内密友面板贴图（gui/texture/friendintimacy）。
 * 恋人和姐妹使用独立插画。
 */
const RELATION_ICONS: Record<number, string> = {
  1: '/friend-assets/relation-lover.png',
  2: '/friend-assets/relation-sister.png',
}

function relationIcon(type: number) {
  return RELATION_ICONS[Number(type)] || ''
}

/** 称谓按关系类型取；4 种关系各 8 项，由 FriendIntimacyRemark 配置表下发。 */
function remarkOptionsOf(relationType: number): string[] {
  const group = options.value?.remarks?.find(item => Number(item.relationType) === Number(relationType))
  return group?.options ?? []
}

async function runAction(gid: string, action: () => Promise<void>, okText: string) {
  if (busyGid.value)
    return
  busyGid.value = gid
  try {
    await action()
    toast.success(okText)
  }
  catch (cause: any) {
    toast.error(cause?.message || '操作失败')
  }
  finally {
    busyGid.value = ''
  }
}

/**
 * 互动记录领奖。
 *
 * ClaimCloseFriendReward 回包是空 body，服务端也不下发「已领取」标记，
 * 所以用「gid + 记录时间戳」在本地记住已领过的记录，避免同一按钮被连点重复请求。
 */
const claimedKeys = ref<Set<string>>(new Set())
const unavailableRewardLevels = ref(new Set<string>())

function rewardKey(gid: string, level: number, accountId = currentAccountId.value) {
  return JSON.stringify([accountId, gid, level])
}

function noClaimableReward(cause: unknown) {
  const message = getApiErrorMessage(cause, '')
  return /(?:没有|暂无|无)可领取|奖励已领取|已领取过/.test(message)
}

function canClaimLevelReward(friend: CloseFriendDto) {
  return friend.relationLevel > 1 && friend.rewardClaimable && !unavailableRewardLevels.value.has(rewardKey(friend.gid, friend.relationLevel || 1))
}
const claimingKey = ref('')

function interactionKey(item: { gid: string; createdAt: number }) {
  return `${item.gid}-${item.createdAt}`
}

function isClaimed(item: { gid: string; createdAt: number; relationLevel?: number }) {
  const level = item.relationLevel || 1
  return claimedKeys.value.has(interactionKey(item))
    || unavailableRewardLevels.value.has(rewardKey(item.gid, level))
    || friends.value.some(friend => friend.gid === item.gid && (friend.claimedLevel || 0) >= level)
}

async function claimReward(item: { gid: string; createdAt: number; eventType: number; relationLevel?: number }) {
  const key = interactionKey(item)
  if (claimingKey.value || isClaimed(item))
    return
  const level = item.relationLevel || 1
  const levelKey = rewardKey(item.gid, level)
  claimingKey.value = key
  try {
    // 必须带上要领取的关系等级：只发 1 级时 2 级以后的奖励会被服务端拒绝（抓包确认）。
    const friend = friends.value.find(friend => friend.gid === item.gid)
    const result = await closeFriendStore.claimReward(item.gid, level, friend?.claimedLevel)
    claimedKeys.value.add(key)
    unavailableRewardLevels.value.add(levelKey)
    if (result?.rewards?.length)
      toast.success(`已领取 ${level} 级奖励`)
  }
  catch (cause: any) {
    if (noClaimableReward(cause)) {
      unavailableRewardLevels.value.add(levelKey)
      await load(true)
    }
    else {
      toast.error(cause?.message || '领奖失败')
    }
  }
  finally {
    claimingKey.value = ''
  }
}

/** 关系等级高于「已领取等级」时，密友卡片上直接给一个领奖按钮。 */
async function claimLevelReward(friend: CloseFriendDto) {
  const level = friend.relationLevel || 1
  if (busyGid.value || !canClaimLevelReward(friend))
    return
  const key = rewardKey(friend.gid, level)
  busyGid.value = friend.gid
  try {
    const result = await closeFriendStore.claimReward(friend.gid, level, friend.claimedLevel)
    unavailableRewardLevels.value.add(key)
    if (result?.rewards?.length)
      toast.success(`${relationBase(friend)} ${level} 级奖励已领取`)
  }
  catch (cause: any) {
    if (noClaimableReward(cause)) {
      unavailableRewardLevels.value.add(key)
      await load(true)
    }
    else {
      toast.error(cause?.message || '领奖失败')
    }
  }
  finally {
    busyGid.value = ''
  }
}

function applyFriend(gid: string, relationType: number) {
  const name = relationOptions.value.find(item => item.type === relationType)?.name || `类型 ${relationType}`
  return runAction(gid, () => closeFriendStore.apply(gid, relationType), `已发送「${name}」关系申请`)
}

function openRelation(gid: string, name: string) {
  if (busyGid.value)
    return
  relationModal.value = { open: true, gid, name, type: 3 }
}

function closeRelation() {
  relationModal.value = { ...relationModal.value, open: false }
}

async function confirmRelation() {
  const { gid, type } = relationModal.value
  closeRelation()
  await applyFriend(gid, type)
}

function acceptFriend(gid: string) {
  return runAction(gid, () => closeFriendStore.accept(gid), '已接受密友申请')
}

function rejectFriend(gid: string) {
  return runAction(gid, () => closeFriendStore.reject(gid), '已拒绝密友申请')
}

const dissolveTarget = ref<{ gid: string; name: string } | null>(null)

function askDissolve(gid: string, name: string) {
  if (busyGid.value)
    return
  dissolveTarget.value = { gid, name }
}

async function confirmDissolve() {
  const target = dissolveTarget.value
  if (!target)
    return
  await dissolveFriend(target.gid)
  dissolveTarget.value = null
}

function dissolveFriend(gid: string) {
  return runAction(gid, () => closeFriendStore.dissolve(gid), '已解除密友关系')
}

function openRemark(gid: string, name: string, current: string, relationType: number) {
  if (busyGid.value)
    return
  // 称谓必须是服务端下发选项里的某一个，旧值不在列表内就回落到第一项。
  const allowed = remarkOptionsOf(relationType)
  const value = allowed.includes(current) ? current : (allowed[0] ?? '')
  remarkModal.value = { open: true, gid, name, value, relationType }
}

function closeRemark() {
  remarkModal.value = { ...remarkModal.value, open: false }
}

function saveRemark() {
  const { gid, value, relationType } = remarkModal.value
  const remark = String(value || '').trim()
  if (!gid)
    return
  if (!remarkOptionsOf(relationType).includes(remark)) {
    toast.error('请从服务端下发的称谓选项里选择')
    return
  }
  closeRemark()
  return runAction(gid, () => closeFriendStore.setRemark(gid, remark), `称谓已改为「${remark}」`)
}

watch([currentAccountId, currentAccountRunning], ([id, running], [previousId]) => {
  if (id && running)
    void load(id === previousId)
  else
    closeFriendStore.reset()
}, { immediate: true })
</script>

<template>
  <section class="close-friend page-card-surface panel-scroll-layout">
      <header class="cf-summary panel-titlebar panel-titlebar--flush" aria-label="密友概览">
        <div class="cf-summary__content">
          <img class="cf-summary__emblem" src="/friend-assets/badge-heart.png" alt="" width="32" height="25">
          <span class="cf-summary__item">
            <span class="cf-summary__icon i-carbon-friendship" />
            <strong>{{ friends.length }}</strong> 密友
          </span>
          <span class="cf-summary__item" :class="{ 'is-warn': unreadApplications > 0 }">
            <span class="cf-summary__icon i-carbon-user-follow" />
            待处理 <strong>{{ applications.length }}</strong> 条<template v-if="unreadApplications"> · {{ unreadApplications }} 未读</template>
          </span>
          <span class="cf-summary__item">
            <span class="cf-summary__icon i-carbon-user-multiple" />
            可建立 <strong>{{ candidates.length }}</strong> 人
          </span>
          <RefreshButton
            class="cf-summary__refresh"
            :loading="loading"
            :disabled="loading || !currentAccountId || !currentAccountRunning"
            title="重新读取密友数据"
            @click="load(true)"
          />
        </div>
      </header>

      <div ref="friendContent" class="cf-content panel-scroll-body panel-end-space">
        <EmptyState v-if="!currentAccountId" title="请先选择账号" description="选择账号后读取密友数据" icon="i-carbon-user-avatar" bare />
        <OfflineState v-else-if="!currentAccountRunning" />
        <EmptyState v-else-if="loading && !overview" title="正在读取" description="正在向游戏服务端拉取密友数据…" icon="ui-loading-ring" bare />

        <template v-else>
          <!-- 密友关系 -->
          <section class="cf-card">
            <header class="cf-card__head">
              <img class="cf-card__icon" src="/friend-assets/icon-relation.png" alt="" width="26" height="26">
              <h3>密友关系</h3>
              <span class="cf-badge" :class="{ 'cf-badge--muted': friends.length === 0 }">{{ friends.length }} 人</span>
            </header>

            <p v-if="overview?.friendsError" class="cf-error">{{ overview.friendsError }}</p>
            <p v-else-if="friends.length === 0" class="cf-muted">还没有建立任何密友关系。</p>

            <ul v-else ref="friendList" class="cf-friend-list" :class="{ 'cf-friend-list--compact': compactFriends }">
              <li v-for="friend in friends" :key="friend.gid" class="cf-friend">
                <div class="cf-avatar" :class="{ 'is-empty': !canShowAvatar(friend.gid, friend.avatarUrl) }">
                  <img
                    v-if="canShowAvatar(friend.gid, friend.avatarUrl)"
                    :src="friend.avatarUrl"
                    alt=""
                    loading="lazy"
                    @error="onAvatarError(friend.gid)"
                  >
                  <span v-else class="i-carbon-user" />
                </div>

                <div class="cf-friend__identity">
                  <div class="cf-friend__name">
                    <strong>{{ friend.name || `GID:${friend.gid}` }}</strong>
                    <span v-if="friend.level > 0" class="cf-level">Lv.{{ friend.level }}</span>
                  </div>
                  <div class="cf-friend__gid">GID {{ friend.gid }}</div>
                  <div class="cf-friend__tags">
                    <span class="cf-relation" :class="`cf-relation--${friend.relationType}`">{{ relationBase(friend) }}</span>
                  </div>
                </div>

                <div class="cf-friend__intimacy">
                  <div class="cf-intimacy-line">
                    <img class="cf-heart" src="/friend-assets/icon-heart.png" alt="" width="16" height="13">
                    <strong>{{ formatNumber(friend.intimacy) }}/{{ formatNumber(intimacyTotal(friend)) }}</strong>
                    <span v-if="friend.relationLevel > 0" class="cf-level cf-level--relation">{{ friend.relationLevel }} 级</span>
                  </div>
                  <div class="cf-meter" :title="`亲密度 ${formatNumber(friend.intimacy)} / ${formatNumber(intimacyTotal(friend))}`">
                    <div class="cf-meter__fill" :style="{ width: `${intimacyPercent(friend)}%` }">
                      <span class="cf-meter__shine" />
                    </div>
                  </div>
                  <div
                    v-if="weeklyFor(friend.gid)"
                    class="cf-intimacy__foot"
                    :class="{ 'is-depleted': weeklyDepleted(friend.gid) }"
                  >
                    本周剩余 {{ formatNumber(weeklyFor(friend.gid)!.remaining) }} / {{ formatNumber(weeklyFor(friend.gid)!.limit) }}
                  </div>
                </div>

                <div class="cf-friend__stats">
                  <div class="cf-stat">
                    <span class="cf-stat__label">天数</span>
                    <span class="cf-stat__value">{{ formatNumber(friend.stats.days) }}</span>
                  </div>
                  <div class="cf-stat">
                    <span class="cf-stat__label">道具互动</span>
                    <span class="cf-stat__value">{{ formatNumber(friend.stats.itemInteractions) }}</span>
                  </div>
                  <div class="cf-stat">
                    <span class="cf-stat__label">摘取</span>
                    <span class="cf-stat__value">{{ formatNumber(friend.stats.stolenCrops) }}</span>
                  </div>
                  <div class="cf-stat">
                    <span class="cf-stat__label">打理</span>
                    <span class="cf-stat__value">{{ formatNumber(friend.stats.farmTended) }}</span>
                  </div>
                </div>

                <div class="cf-friend__ops">
                  <NButton v-if="canClaimLevelReward(friend)" size="small" type="primary" :loading="busyGid === friend.gid" :disabled="!!busyGid" @click="claimLevelReward(friend)">
                    领 {{ friend.relationLevel }} 级奖
                  </NButton>
                  <NButton
                    size="small"
                    secondary
                    :disabled="!!busyGid"
                    @click="openRemark(friend.gid, friend.name, friend.remark, friend.relationType)"
                  >
                    改称谓
                  </NButton>
                  <NButton
                    size="small"
                    secondary
                    type="error"
                    :loading="busyGid === friend.gid"
                    :disabled="!!busyGid && busyGid !== friend.gid"
                    @click="askDissolve(friend.gid, friend.name)"
                  >
                    解除
                  </NButton>
                </div>
              </li>
            </ul>
          </section>

          <!-- 收到的申请 -->
          <section class="cf-card">
            <header class="cf-card__head">
              <img class="cf-card__icon" src="/friend-assets/icon-apply.png" alt="" width="26" height="26">
              <h3>收到的密友申请</h3>
              <span v-if="unreadApplications" class="cf-badge cf-badge--warn">{{ unreadApplications }} 条未读</span>
              <span class="cf-badge" :class="{ 'cf-badge--muted': applications.length === 0 }">{{ applications.length }} 条</span>
            </header>

            <p v-if="overview?.applicationsError" class="cf-error">{{ overview.applicationsError }}</p>
            <p v-else-if="applications.length === 0" class="cf-muted">当前没有待处理的密友申请。</p>

            <ul v-else class="cf-rows">
              <li v-for="app in applications" :key="app.gid" class="cf-row">
                <div class="cf-avatar cf-avatar--sm" :class="{ 'is-empty': !canShowAvatar(`app-${app.gid}`, app.avatarUrl) }">
                  <img
                    v-if="canShowAvatar(`app-${app.gid}`, app.avatarUrl)"
                    :src="app.avatarUrl"
                    alt=""
                    loading="lazy"
                    @error="onAvatarError(`app-${app.gid}`)"
                  >
                  <span v-else class="i-carbon-user" />
                </div>
                <div class="cf-row__main">
                  <div class="cf-friend__name">
                    <strong>{{ app.name || `GID:${app.gid}` }}</strong>
                    <span v-if="app.level > 0" class="cf-level">Lv.{{ app.level }}</span>
                    <span v-if="app.unread" class="cf-dot" title="未读" />
                  </div>
                  <p class="cf-line">
                    想成为<em>{{ relationLabel(app.relationType, app.relationTypeName) }}</em>
                    <span class="cf-time">{{ formatTime(app.createdAt) }}</span>
                  </p>
                </div>
                <div class="cf-row__ops">
                  <NButton size="tiny" type="primary" secondary :loading="busyGid === app.gid" :disabled="!!busyGid" @click="acceptFriend(app.gid)">
                    接受
                  </NButton>
                  <NPopconfirm @positive-click="rejectFriend(app.gid)">
                    <template #trigger>
                      <NButton size="tiny" quaternary :disabled="!!busyGid">拒绝</NButton>
                    </template>
                    拒绝 {{ app.name || `GID:${app.gid}` }} 的密友申请？
                  </NPopconfirm>
                </div>
              </li>
            </ul>
          </section>

          <!-- 可建立关系 -->
          <section class="cf-card">
            <header class="cf-card__head">
              <img class="cf-card__icon" src="/friend-assets/icon-add.png" alt="" width="26" height="26">
              <h3>可建立关系的好友</h3>
              <span class="cf-badge" :class="{ 'cf-badge--muted': candidates.length === 0 }">{{ candidates.length }} 人</span>
            </header>

            <p v-if="overview?.candidatesError" class="cf-error">{{ overview.candidatesError }}</p>
            <p v-else-if="candidates.length === 0" class="cf-muted">当前没有可建立关系的好友。</p>

            <ul v-else class="cf-rows">
              <li v-for="cand in candidates" :key="cand.gid" class="cf-row">
                <div class="cf-avatar cf-avatar--sm" :class="{ 'is-empty': !canShowAvatar(`cand-${cand.gid}`, cand.avatarUrl) }">
                  <img
                    v-if="canShowAvatar(`cand-${cand.gid}`, cand.avatarUrl)"
                    :src="cand.avatarUrl"
                    alt=""
                    loading="lazy"
                    @error="onAvatarError(`cand-${cand.gid}`)"
                  >
                  <span v-else class="i-carbon-user" />
                </div>
                <div class="cf-row__main">
                  <div class="cf-friend__name">
                    <strong>{{ cand.name || `GID:${cand.gid}` }}</strong>
                    <span v-if="cand.level > 0" class="cf-level">Lv.{{ cand.level }}</span>
                  </div>
                  <p class="cf-line">
                    <img class="cf-heart" src="/friend-assets/icon-heart.png" alt="" width="16" height="13">
                    亲密度 <strong>{{ cand.intimacy }}</strong>
                  </p>
                </div>
                <div class="cf-row__ops">
                  <NButton size="tiny" secondary :loading="busyGid === cand.gid" :disabled="!!busyGid" @click="openRelation(cand.gid, cand.name)">
                    建立关系
                  </NButton>
                </div>
              </li>
            </ul>
          </section>

          <!-- 互助记录 -->
          <section class="cf-card">
            <header class="cf-card__head">
              <img class="cf-card__icon" src="/friend-assets/icon-share.png" alt="" width="26" height="26">
              <h3>互助记录</h3>
              <span class="cf-badge" :class="{ 'cf-badge--muted': interactions.length === 0 }">{{ interactions.length }} 条</span>
            </header>

            <p v-if="overview?.interactionsError" class="cf-error">{{ overview.interactionsError }}</p>
            <p v-else-if="interactions.length === 0" class="cf-muted">还没有互助记录。</p>

            <ul v-else class="cf-rows">
              <li v-for="(item, index) in interactions" :key="`${item.gid}-${item.createdAt}-${index}`" class="cf-row">
                <div class="cf-avatar cf-avatar--sm" :class="{ 'is-empty': !canShowAvatar(`inter-${item.gid}-${index}`, item.avatarUrl) }">
                  <img
                    v-if="canShowAvatar(`inter-${item.gid}-${index}`, item.avatarUrl)"
                    :src="item.avatarUrl"
                    alt=""
                    loading="lazy"
                    @error="onAvatarError(`inter-${item.gid}-${index}`)"
                  >
                  <span v-else class="i-carbon-user" />
                </div>
                <div class="cf-row__main">
                  <div class="cf-friend__name">
                    <strong>{{ item.name || `GID:${item.gid}` }}</strong>
                    <span class="cf-relation" :class="`cf-relation--${item.relationType}`">{{ relationText(item) }}</span>
                  </div>
                  <p class="cf-line">
                    {{ item.eventLabel || `事件 ${item.eventType}` }}
                    <span v-if="item.intimacy > 0" class="cf-muted">· 亲密度 {{ item.intimacy }}</span>
                  </p>
                </div>
                <span class="cf-row__time">{{ formatTime(item.createdAt) }}</span>
                <NButton
                  v-if="!isClaimed(item)"
                  size="tiny"
                  secondary
                  class="cf-claim button-has-icon"
                  type="primary"
                  :loading="claimingKey === interactionKey(item)"
                  :disabled="!!claimingKey && claimingKey !== interactionKey(item)"
                  @click="claimReward(item)"
                >
                  <template #icon>
                    <img src="/friend-assets/icon-heart.png" alt="" width="13" height="11">
                  </template>
                  领奖
                </NButton>
              </li>
            </ul>
          </section>


          <NModal
            :show="remarkModal.open"
            preset="card"
            :closable="false"
            aria-label="修改称谓"
            content-style="padding: 0"
            footer-style="padding: 0"
            :style="{ width: '420px', maxWidth: '92vw' }"
            :bordered="false"
            @update:show="(value: boolean) => { if (!value) closeRemark() }"
          >
            <div class="cf-modal-body">
              <p class="cf-muted">
                称谓是固定选项（与游戏内「选择称谓」一致），选项由服务端下发，不能自由填写。
                当前对象：{{ remarkModal.name || remarkModal.gid }}
              </p>
              <NSelect
                v-model:value="remarkModal.value"
                :options="remarkSelectOptions"
                :style="{ width: '100%' }"
                :disabled="remarkSelectOptions.length === 0"
                placeholder="选择一个称谓"
              />
              <p v-if="remarkSelectOptions.length" class="cf-tip">
                可选：{{ remarkSelectOptions.map(item => item.label).join(' / ') }}
              </p>
              <p v-else class="cf-tip">该关系类型暂时没有可用的称谓选项。</p>
            </div>
            <template #footer>
              <div class="cf-remark-actions">
                <NButton size="small" type="primary" :disabled="remarkSelectOptions.length === 0" @click="saveRemark">保存</NButton>
                <NButton size="small" secondary @click="closeRemark">取消</NButton>
              </div>
            </template>
          </NModal>

          <NModal
            :show="relationModal.open"
            preset="card"
            :closable="false"
            aria-label="建立关系"
            content-style="padding: 0"
            footer-style="padding: 0"
            :style="{ width: '440px', maxWidth: '92vw' }"
            :bordered="false"
            @update:show="(value: boolean) => { if (!value) closeRelation() }"
          >
            <div class="cf-modal-body">
              <p class="cf-muted">
                选择要与 {{ relationModal.name || relationModal.gid }} 建立的关系，选项由服务端下发。
              </p>
              <div class="cf-relation-picker">
                <button
                  v-for="option in relationOptions"
                  :key="option.type"
                  type="button"
                  class="cf-relation-option"
                  :class="{ 'is-active': relationModal.type === option.type }"
                  @click="relationModal.type = option.type"
                >
                  <img
                    v-if="relationIcon(option.type)"
                    class="cf-relation-option__ico"
                    :src="relationIcon(option.type)"
                    alt=""
                  >
                  <span class="cf-relation-option__text">
                    <span class="cf-relation-option__name">{{ option.name }}</span>
                    <span class="cf-relation-option__meta">
                      最多 {{ option.maxCount }} 位 · 需亲密度 {{ option.minIntimacy }}
                    </span>
                  </span>
                </button>
              </div>
              <p class="cf-tip">四种关系均需亲密度达到门槛才可建立，人数上限取自客户端配置表。</p>
            </div>
            <template #footer>
              <div class="cf-remark-actions">
                <NButton size="small" type="primary" @click="confirmRelation">发送申请</NButton>
                <NButton size="small" secondary @click="closeRelation">取消</NButton>
              </div>
            </template>
          </NModal>

          <ConfirmModal
            :show="!!dissolveTarget"
            title="解除密友关系"
            compact
            type="danger"
            confirm-text="解除"
            :loading="!!dissolveTarget && busyGid === dissolveTarget.gid"
            :message="`确定要解除与 ${dissolveTarget?.name || `GID:${dissolveTarget?.gid}`} 的密友关系吗？\n解除后亲密度与互助记录会一并失效，需要重新申请并对方同意才能恢复。`"
            @confirm="confirmDissolve"
            @cancel="dissolveTarget = null"
          />
        </template>
      </div>
  </section>
</template>

<style scoped>
/*
 * 配色来自游戏内密友面板贴图（gui/texture/friendintimacy 图集）：
 * 粉 #e8749a、橘 #f0a875、奶油 #fff7ee。只作用于密友区域，
 * 不覆盖全局 --ui-primary，避免整站变粉。
 */
.close-friend {
  --cf-pink: #e8749a;
  --cf-pink-deep: #cf5d80;
  --cf-pink-soft: rgba(232, 116, 154, 0.1);
  --cf-peach: #f0a875;
  --cf-cream: #fff8f0;
  --cf-line: rgba(206, 148, 118, 0.18);
  --cf-glow: rgba(244, 176, 160, 0.3);
  display: flex;
  min-width: 0;
  flex-direction: column;
}

.dark .close-friend {
  --cf-pink: #f090b0;
  --cf-pink-deep: #f7b3c8;
  --cf-pink-soft: rgba(240, 144, 176, 0.14);
  --cf-peach: #eaa87c;
  --cf-cream: rgba(240, 144, 176, 0.07);
  --cf-line: rgba(240, 144, 176, 0.16);
  --cf-glow: rgba(240, 144, 176, 0.2);
}

/* ---- 顶部概览条 ---- */
.cf-summary {
  display: grid;
  grid-template-columns: 12px minmax(0, 1fr) 12px;
  grid-template-rows: 12px auto 12px;
  gap: 0;
}

.cf-summary__content {
  grid-area: 2 / 2;
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: nowrap;
  white-space: nowrap;
}

.cf-content {
  display: grid;
  grid-template-columns: 12px minmax(0, 1fr) max(0px, calc(12px - var(--cf-scrollbar-width, 0px)));
  align-content: start;
  row-gap: 12px;
  scrollbar-gutter: stable;
  scrollbar-width: thin;
}

:global(.liquid-layout:has(.friends-page .close-friend)) {
  min-width: 640px;
}

.cf-content > .cf-card,
.cf-content > :deep(.empty-state) {
  grid-column: 2;
}

.cf-content:has(> .cf-card)::before,
.cf-content::after {
  content: '';
  grid-column: 2;
}

.cf-content::after {
  block-size: 0;
}

/* 游戏内密友贴图（粉心 + 星光），纯装饰。 */
.cf-summary__emblem {
  flex: 0 0 auto;
  width: 32px;
  height: 25px;
  object-fit: contain;
  filter: drop-shadow(0 2px 3px var(--cf-glow));
}

.cf-summary__item {
  display: inline-flex;
  flex: none;
  align-items: baseline;
  gap: 4px;
  color: var(--ui-muted);
  font-size: var(--ui-font-size-tiny-12);
  font-variant-numeric: tabular-nums;
}

.cf-summary__item + .cf-summary__item {
  gap: 8px;
}

.cf-summary__item + .cf-summary__item::before {
  content: '';
  align-self: stretch;
  border-inline-start: 1px solid var(--ui-border);
}

.cf-summary__item strong {
  color: var(--ui-ink);
  font-size: var(--ui-font-size-small-13);
  font-weight: var(--fw-400);
}

.cf-summary__item.is-warn strong {
  color: var(--ui-warning);
}

.cf-summary__icon {
  align-self: center;
  color: var(--cf-pink);
  font-size: var(--ui-font-size-small-13);
}

.cf-summary__content::after {
  content: '';
  flex: 1;
}

.cf-summary__refresh {
  --refresh-label: inline;
  flex: none;
  order: 1;
}

/* ---- 卡片 ---- */
.cf-card {
  font-size: var(--ui-font-size-tiny-12);
  font-weight: var(--fw-400);
  display: grid;
  grid-template-columns: 12px minmax(0, 1fr) 12px;
  border: 1px solid var(--cf-line);
  border-radius: var(--ui-radius-card);
  background: linear-gradient(180deg, var(--cf-cream) 0, var(--ui-surface) 88px);
  box-shadow: var(--ui-shadow-sm);
}

.cf-card :is(h3, strong) {
  font-size: inherit;
  font-weight: inherit;
}

.cf-card :deep(.n-button) {
  font-size: inherit;
  font-weight: inherit;
}

.cf-card__head {
  grid-column: 1 / -1;
  display: grid;
  grid-template-columns: 4px auto minmax(0, 1fr) auto 4px;
  align-items: center;
  gap: 8px;
  min-block-size: 48px;
  border-bottom: 1px solid var(--cf-line);
}

.cf-card__head::before,
.cf-card__head::after {
  content: '';
}

.cf-card__head h3 {
  flex: 1;
  min-width: 0;
  margin: 0;
  color: var(--ui-ink);
}

.cf-card__icon {
  flex: 0 0 auto;
  width: 26px;
  height: 26px;
  object-fit: contain;
  filter: drop-shadow(0 1px 2px rgba(96, 56, 44, 0.14));
}

.cf-badge {
  min-inline-size: 34px;
  text-align: center;
  border-radius: 999px;
  background: var(--cf-pink-soft);
  color: var(--cf-pink-deep);
  font-variant-numeric: tabular-nums;
}

.cf-badge--muted {
  background: color-mix(in srgb, var(--ui-muted) 14%, transparent);
  color: var(--ui-muted);
}

.cf-badge--warn {
  background: color-mix(in srgb, var(--ui-warning) 16%, transparent);
  color: var(--ui-warning);
}

/* ---- 密友行式布局 ---- */
.cf-friend-list {
  grid-column: 1 / -1;
  --cf-meter-min-width: 200px;
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
}

.cf-friend {
  display: grid;
  grid-template-columns: 0 46px 160px minmax(var(--cf-meter-min-width), 1fr) max-content max-content 0;
  grid-template-rows: 12px auto 12px;
  grid-template-areas:
    '. . . . . . .'
    '. avatar identity intimacy stats ops .'
    '. . . . . . .';
  align-items: center;
  column-gap: 12px;
}

.cf-friend + .cf-friend {
  border-block-start: 1px solid var(--cf-line);
}

.cf-friend > .cf-avatar { grid-area: avatar; }
.cf-friend__identity { grid-area: identity; }
.cf-friend__intimacy { grid-area: intimacy; }
.cf-friend__stats {
  grid-area: stats;
  align-self: center;
}
.cf-friend__ops { grid-area: ops; }

/* 头像外圈是粉→橘渐变描边，贴近游戏内密友头像框的观感。 */
.cf-avatar {
  flex: 0 0 auto;
  width: 46px;
  height: 46px;
  display: grid;
  place-items: center;
  border-radius: 14px;
  background: linear-gradient(145deg, var(--cf-pink), var(--cf-peach));
  box-shadow: 0 2px 7px var(--cf-glow);
}

.cf-avatar--sm {
  width: 38px;
  height: 38px;
  border-radius: 12px;
}

.cf-avatar img {
  width: calc(100% - 4px);
  height: calc(100% - 4px);
  border-radius: 12px;
  background: var(--ui-surface-solid, #fff);
  object-fit: cover;
}

.cf-avatar--sm img {
  border-radius: 10px;
}

.cf-avatar.is-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  color: #fff;
}

.cf-friend__identity {
  display: grid;
  gap: 4px;
  min-width: 0;
  max-width: 200px;
}

.cf-friend__name {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  color: var(--ui-ink);
}

.cf-friend__name strong {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cf-friend__gid {
  color: var(--ui-muted);
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.2px;
}

.cf-friend__tags {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.cf-friend__intimacy {
  display: grid;
  gap: 6px;
  width: 100%;
  min-width: 0;
}

.cf-intimacy-line {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  color: var(--ui-ink);
  font-variant-numeric: tabular-nums;
}

.cf-intimacy-line strong {
  color: var(--cf-pink-deep);
  letter-spacing: 0.2px;
}

.cf-heart {
  flex: 0 0 auto;
  width: 16px;
  height: 13px;
  object-fit: contain;
}

/* 本周额度脚注：贴在进度条下方，和参考图一致。 */
.cf-intimacy__foot {
  color: var(--ui-muted);
  font-variant-numeric: tabular-nums;
}

.cf-intimacy__foot.is-depleted {
  color: var(--ui-warning);
}

.cf-meter {
  inline-size: 100%;
  position: relative;
  height: 8px;
  overflow: hidden;
  border-radius: 999px;
  background: color-mix(in srgb, var(--cf-pink) 13%, transparent);
  box-shadow: inset 0 1px 2px rgba(120, 60, 60, 0.1);
}

/* 粉→橘果冻条：游戏内亲密度条的配色，末端加深，条内再加一层反光。 */
.cf-meter__fill {
  position: relative;
  height: 100%;
  min-width: 3px;
  overflow: hidden;
  border-radius: 999px;
  background: linear-gradient(90deg, var(--cf-peach), var(--cf-pink) 58%, var(--cf-pink-deep));
  box-shadow: 0 0 8px color-mix(in srgb, var(--cf-pink) 45%, transparent);
  transition: width 0.35s cubic-bezier(0.4, 0, 0.2, 1);
}

.cf-meter__shine {
  position: absolute;
  top: 1px;
  right: 6px;
  left: 4px;
  height: 3px;
  border-radius: 999px;
  background: linear-gradient(90deg, rgba(255, 255, 255, 0.72), rgba(255, 255, 255, 0.04));
}

.cf-friend__stats {
  display: grid;
  grid-template-columns: repeat(4, max-content);
  column-gap: 12px;
  align-items: stretch;
  justify-self: stretch;
  width: 100%;
}

.cf-stat {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-width: 0;
}

.cf-stat + .cf-stat::before {
  content: '';
  position: absolute;
  inset-block: 0;
  inset-inline-start: -6px;
  border-inline-start: 1px solid color-mix(in srgb, var(--ui-border) 70%, transparent);
}

.cf-stat__label {
  color: var(--ui-muted);
  line-height: 1.2;
  white-space: nowrap;
}

.cf-stat__value {
  color: var(--ui-ink);
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.2px;
  line-height: 1.2;
  white-space: nowrap;
}

.cf-friend__ops {
  display: flex;
  gap: 6px;
  justify-content: flex-end;
}

/* ---- 通用紧凑行 ---- */
.cf-rows {
  grid-column: 1 / -1;
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
}

.cf-row {
  display: grid;
  grid-template-columns: 2px auto minmax(0, 1fr) auto auto 2px;
  align-items: center;
  gap: 10px;
  min-block-size: 54px;
  border-top: 1px solid color-mix(in srgb, var(--ui-border) 70%, transparent);
}

.cf-row > :first-child {
  grid-column-start: 2;
}

.cf-row:first-child {
  border-top: 0;
}

.cf-row__main {
  min-width: 0;
  flex: 1;
}

.cf-row__ops {
  display: flex;
  gap: 2px;
  flex: 0 0 auto;
}

.cf-row__time {
  flex: 0 0 auto;
  color: var(--ui-muted);
  font-variant-numeric: tabular-nums;
}

/* 领奖按钮固定在行尾，不参与收缩，长昵称先省略。 */
.cf-claim {
  flex: 0 0 auto;
}

.cf-claim :deep(.n-button__icon) {
  display: inline-flex;
  align-items: center;
}

.cf-level {
  min-inline-size: 42px;
  text-align: center;
  border-radius: 6px;
  background: color-mix(in srgb, var(--ui-muted) 14%, transparent);
  color: var(--ui-muted);
  font-variant-numeric: tabular-nums;
}

/* 关系等级：奶油胶囊 + 粉字，和「玩家 Lv.」的灰胶囊区分开。 */
.cf-level--relation {
  border: 1px solid color-mix(in srgb, var(--cf-peach) 46%, transparent);
  border-radius: 999px;
  background: linear-gradient(180deg, var(--ui-surface-solid, #fff), var(--cf-cream));
  color: var(--cf-pink-deep);
  line-height: 1.55;
  box-shadow: 0 1px 2px var(--cf-glow);
}

/* 关系标签按类型上色：恋人粉、姐妹紫、兄弟蓝、农友绿，扫一眼就能区分。 */
.cf-relation {
  --cf-tag: var(--cf-pink);
  --cf-tag-ink: var(--cf-pink-deep);
  min-inline-size: 36px;
  text-align: center;
  border: 1px solid color-mix(in srgb, var(--cf-tag) 26%, transparent);
  border-radius: 999px;
  background: color-mix(in srgb, var(--cf-tag) 12%, transparent);
  color: var(--cf-tag-ink);
}

.cf-relation--1 { --cf-tag: #e8749a; --cf-tag-ink: #c9527a; }
.cf-relation--2 { --cf-tag: #b06abd; --cf-tag-ink: #8f4d9c; }
.cf-relation--3 { --cf-tag: #5b8fc9; --cf-tag-ink: #3f72a8; }
.cf-relation--4 { --cf-tag: #4f9b6a; --cf-tag-ink: #377a51; }

.dark .cf-relation--1 { --cf-tag: #f090b0; --cf-tag-ink: #f7b3c8; }
.dark .cf-relation--2 { --cf-tag: #c99ad6; --cf-tag-ink: #dcb6e6; }
.dark .cf-relation--3 { --cf-tag: #82b6d6; --cf-tag-ink: #a8cde4; }
.dark .cf-relation--4 { --cf-tag: #6cc2a1; --cf-tag-ink: #96d6bd; }

.cf-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--ui-danger, #e5484d);
}

.cf-line {
  display: flex;
  align-items: center;
  gap: 4px;
  margin: 0;
  color: var(--ui-muted);
  line-height: 1.5;
}

.cf-line em {
  color: var(--cf-pink-deep);
  font-style: normal;
}

.cf-time {
  flex: 1;
  text-align: end;
  color: var(--ui-muted);
  font-variant-numeric: tabular-nums;
}

.cf-remark-actions {
  display: grid;
  grid-template-columns: minmax(12px, 1fr) max-content 8px max-content 12px;
  grid-template-rows: auto 12px;
}

.cf-remark-actions > :first-child {
  grid-area: 1 / 2;
}

.cf-remark-actions > :last-child {
  grid-area: 1 / 4;
}

/* ---- 建立关系：关系类型选择 ---- */
.cf-relation-picker {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.cf-relation-option {
  display: grid;
  grid-template-columns: 0 auto minmax(0, 1fr) 0;
  align-items: center;
  gap: 10px;
  min-block-size: 52px;
  border: 1px solid var(--cf-line);
  border-radius: 12px;
  background: var(--ui-surface-solid, #fff);
  color: inherit;
  cursor: pointer;
  text-align: left;
  transition: border-color 0.15s, background 0.15s, box-shadow 0.15s;
}

.cf-relation-option > :first-child {
  grid-column-start: 2;
}

.cf-relation-option:hover {
  border-color: color-mix(in srgb, var(--cf-pink) 42%, transparent);
}

.cf-relation-option.is-active {
  border-color: var(--cf-pink);
  background: color-mix(in srgb, var(--cf-pink) 8%, transparent);
  box-shadow: 0 2px 8px var(--cf-glow);
}

.cf-relation-option__ico {
  flex: 0 0 auto;
  width: 38px;
  height: 38px;
  object-fit: contain;
}

.cf-relation-option__text {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 2px;
}

.cf-relation-option__name {
  color: var(--ui-ink);
  font-size: var(--ui-font-size-small-13);
  font-weight: var(--fw-400);
}

.cf-relation-option__meta {
  color: var(--ui-muted);
  font-size: var(--ui-font-size-tiny-11);
  font-variant-numeric: tabular-nums;
}

/* ---- 空态与错误 ---- */
.cf-muted {
  margin: 0;
  color: var(--ui-muted);
  font-size: var(--ui-font-size-tiny-12);
  line-height: 1.7;
}

.cf-tip {
  margin: 0;
  color: var(--ui-subtle, var(--ui-muted));
  font-size: var(--ui-font-size-tiny-11);
  line-height: 1.6;
}

.cf-error {
  margin: 0;
  color: var(--ui-danger, #e5484d);
  font-size: var(--ui-font-size-tiny-12);
  line-height: 1.6;
}

.cf-card > :is(.cf-muted, .cf-error, .cf-tip) {
  grid-column: 2;
  min-block-size: 44px;
  align-content: center;
}

.cf-modal-body {
  display: grid;
  grid-template-columns: 12px minmax(0, 1fr) 12px;
  row-gap: 12px;
}

.cf-modal-body::before,
.cf-modal-body::after {
  content: '';
  grid-column: 2;
}

.cf-modal-body > * {
  grid-column: 2;
}

.cf-friend-list--compact:not([data-measuring]) {
  .cf-friend {
    grid-template-columns: 0 46px minmax(0, 1fr) auto 0;
    grid-template-rows: 4px auto auto auto 4px;
    grid-template-areas:
      '. . . . .'
      '. avatar identity ops .'
      '. intimacy intimacy intimacy .'
      '. stats stats stats .'
      '. . . . .';
    gap: 8px 12px;
  }

  .cf-friend__stats {
    align-self: end;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    column-gap: 0;
    width: 100%;
  }

  .cf-stat + .cf-stat::before {
    inset-inline-start: 0;
  }
}
</style>
