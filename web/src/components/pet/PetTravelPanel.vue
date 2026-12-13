<script setup lang="ts">
import type { ActivityTabKey } from '@/stores/activity-center'
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import { ChuanshuMapTab, ChuanshuMemoryTab, ChuanshuTripTab } from '@/components/activity/gameplays/chuanshu'
import { usePanelFloatingScrollbars } from '@/composables/useFloatingScrollbar'
import { useAccountStore } from '@/stores/account'
import { useTravelStore } from '@/stores/travel'

type TravelTab = Extract<ActivityTabKey, 'trip' | 'map' | 'memory'> | 'coop' | 'diary'

const accountStore = useAccountStore()
const travelStore = useTravelStore()
const { currentAccountId } = storeToRefs(accountStore)
const { activity, loading, error, pending } = storeToRefs(travelStore)

/** 接受邀请后待出发的同游伙伴：服务端没有独立的「接受」接口，出发时把 uid + 邀请码一起带上即可。 */
const companion = ref<{ uid: string, inviteCode: string, nickname: string } | null>(null)

const TABS: Array<{ key: TravelTab, label: string }> = [
  { key: 'trip', label: '出发' },
  { key: 'coop', label: '同游' },
  { key: 'map', label: '地图' },
  { key: 'diary', label: '日记' },
  { key: 'memory', label: '纪念册' },
]

const activeTab = ref<TravelTab>('trip')
const travelPanel = ref<HTMLElement | null>(null)
usePanelFloatingScrollbars(travelPanel)

function accountId() {
  return String(currentAccountId.value || '')
}

const pendingMap = computed<Record<string, boolean>>(() => pending.value ?? {})

async function refresh() {
  const id = accountId()
  if (!id)
    return
  await travelStore.load(id, true)
}

async function checkDepartureStatus() {
  const id = accountId()
  const loaded = await travelStore.load(id, true)
  if (id !== accountId() || activeTab.value !== 'trip')
    return undefined
  return loaded ? activity.value : null
}

refresh()

watch(currentAccountId, () => {
  companion.value = null
  activeTab.value = 'trip'
  void refresh()
})

function place(input: { foodId: string, foodCount?: number, toyId: string, dogId: string, companionUid?: string, inviteCode?: string }) {
  const id = accountId()
  travelStore.place(id, input).then((result) => {
    if (result && id === accountId())
      companion.value = null
  }).catch(() => {})
}
/**
 * 出发前要收回看家的狗再出发。
 * 守护与旅行只对**同一只狗**互斥（抓包「看护和收回.har」：另一只狗在旅行时
 * 仍可对空闲狗 DeployDog），所以只有当选中的出游狗就是看家那只时才需要
 * WithdrawDog → PlaceItem；否则直接出发，别把用户正在看家的狗收掉。
 */
async function recallAndPlace(input: { foodId: string, foodCount?: number, toyId: string, dogId: string, companionUid?: string, inviteCode?: string }) {
  const id = accountId()
  const guardId = String(activity.value?.guardDogId || '')
  if (guardId && guardId === String(input.dogId)) {
    // mutate 失败返回 null（并已弹失败 toast），收回没成功就别继续出发
    const withdrawn = await travelStore.withdrawGuardDog(id)
    if (!withdrawn || id !== accountId())
      return
  }
  place(input)
}
/** 行囊食物购买：在弹层确认份数后提交。 */
function buyFood(input: { goodsId: string, count: number }) {
  travelStore.buyFood(accountId(), input)
}
/** 领取宠物寄回的信件奖励（ClaimLetter），成功后 store 会刷新。 */
function claimLetter() {
  travelStore.claimLetter(accountId())
}
/** 归家后的游历结算（ClaimSettle）：点领取把本次旅行奖励与游历经验入账。 */
function claimSettle() {
  travelStore.claimSettle(accountId())
}
/** 启用看护：另一只狗在旅行中也能启用空闲的这只（守护与旅行只对同一只狗互斥）。 */
function deployDog(dogId: string) {
  if (!dogId)
    return
  travelStore.deployGuardDog(accountId(), dogId)
}
/** 收回守护中的宠物犬，收回后同一只狗才能出门旅行。 */
function withdrawDog() {
  travelStore.withdrawGuardDog(accountId())
}
/** 明信片：用卡牌碎片解锁 / 查好友持卡（CardBookService） */
function unlockCard(cardId: string) {
  if (!cardId)
    return
  travelStore.unlockCard(accountId(), cardId)
}
function loadCardHolders(cardId: string) {
  if (!cardId)
    return
  travelStore.loadCardHolders(accountId(), cardId)
}
function joinPartner(partner: { uid: string, inviteCode: string, nickname: string }) {
  companion.value = partner
  activeTab.value = 'trip'
}
function unjoinPartner() {
  companion.value = null
}
function invite(uid: string) {
  travelStore.sendInvite(accountId(), uid)
}
function accept(uid: string) {
  travelStore.replyInvite(accountId(), uid, true)
}
function reject(uid: string) {
  travelStore.replyInvite(accountId(), uid, false)
}
function claimInitial() {
  travelStore.claimInitial(accountId())
}
</script>

<template>
  <div ref="travelPanel" class="pet-travel">
    <nav class="pet-travel__tabs" role="tablist">
      <button
        v-for="tab in TABS"
        :key="tab.key"
        type="button"
        role="tab"
        class="pet-travel__tab"
        :class="{ 'pet-travel__tab--on': activeTab === tab.key }"
        :aria-selected="activeTab === tab.key"
        @click="activeTab = tab.key"
      >
        {{ tab.label }}
      </button>
    </nav>

    <div v-if="!currentAccountId" class="pet-travel__state">
      请先选择账号
    </div>
    <div v-else-if="loading && !activity" class="pet-travel__state">
      正在读取旅行状态…
    </div>
    <div v-else-if="error && !activity" class="pet-travel__state pet-travel__state--error">
      <span>{{ error }}</span>
      <button type="button" @click="refresh">
        重试
      </button>
    </div>

    <div
      v-else
      class="pet-travel__body panel-scroll-body panel-end-space"
      tabindex="0"
      aria-label="宠物旅行内容"
    >
      <ChuanshuTripTab
        v-if="activeTab === 'trip' || activeTab === 'coop'"
        :section="activeTab === 'coop' ? 'coop' : 'main'"
        :activity="activity"
        :pending="pendingMap"
        :companion="companion"
        :letter-log="travelStore.letterLog"
        :check-departure-status="checkDepartureStatus"
        @place="place"
        @recall-place="recallAndPlace"
        @invite="invite"
        @accept="accept"
        @reject="reject"
        @join="joinPartner"
        @unjoin="unjoinPartner"
        @initial="claimInitial"
        @withdraw-dog="withdrawDog"
        @deploy-dog="deployDog"
        @claim-letter="claimLetter"
        @claim-settle="claimSettle"
        @buy-food="buyFood"
      />
      <ChuanshuMapTab v-else-if="activeTab === 'map'" :activity="activity" />
      <ChuanshuMemoryTab
        v-else-if="activeTab === 'memory' || activeTab === 'diary'"
        :section="activeTab === 'diary' ? 'diary' : 'memory'"
        :activity="activity"
        :card-holders="travelStore.cardHolders"
        :pending="pendingMap"
        @unlock-card="unlockCard"
        @load-holders="loadCardHolders"
      />
    </div>
  </div>
</template>

<style scoped>
.pet-travel {
  display: flex;
  min-width: 0;
  min-height: 0;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 12px;
  color: var(--ui-ink);
}
.pet-travel__tabs {
  flex: 0 0 auto;
  display: flex;
  gap: 4px;
  padding: 0 2px;
  border-bottom: 1px solid var(--ui-border);
  overflow-x: auto;
  scrollbar-width: none;
}
.pet-travel__tabs::-webkit-scrollbar {
  display: none;
}
.pet-travel__tab {
  position: relative;
  padding: 9px 14px 10px;
  border: none;
  font-size: 12.5px;
  color: var(--ui-muted);
  background: transparent;
  cursor: pointer;
  white-space: nowrap;
}
.pet-travel__tab:hover {
  color: var(--ui-ink);
}
.pet-travel__tab--on {
  color: var(--ui-ink);
  font-weight: 400;
}
.pet-travel__tab--on::after {
  content: '';
  position: absolute;
  left: 14px;
  right: 14px;
  bottom: -1px;
  height: 2px;
  border-radius: 2px;
  background: var(--ui-primary);
}
.pet-travel__state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 48px 16px;
  font-size: 12.5px;
  color: var(--ui-muted);
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface);
}
.pet-travel__state--error {
  color: var(--ui-danger);
}
.pet-travel__state button {
  padding: 5px 14px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  font-size: 11.5px;
  color: var(--ui-ink);
  background: var(--ui-surface-solid);
  cursor: pointer;
}
.pet-travel__body {
  margin-inline-end: calc(-1 * var(--panel-pad, 12px));
  padding-inline-end: var(--panel-pad, 12px);
  min-width: 0;
  flex-direction: column;
  gap: 12px;
}
b, strong, h2, h3, h4, h5, dt, button { font-weight: 400; }
</style>
