<script setup lang="ts">
import type { ActivityTabKey } from '@/stores/activity-center'
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import { ChuanshuMapTab, ChuanshuMemoryTab, ChuanshuTripTab } from '@/components/activity/gameplays/chuanshu'
import PetTravelSettings from '@/components/pet/PetTravelSettings.vue'
import { usePanelFloatingScrollbars } from '@/composables/useFloatingScrollbar'
import { useAccountStore } from '@/stores/account'
import { useTravelStore } from '@/stores/travel'

type TravelTab = Extract<ActivityTabKey, 'trip' | 'map' | 'memory'> | 'coop' | 'diary' | 'settings'

const accountStore = useAccountStore()
const travelStore = useTravelStore()
const { currentAccountId, currentAccount } = storeToRefs(accountStore)
const { activity, loading, error, pending } = storeToRefs(travelStore)

/** 接受邀请后待出发的同游伙伴：服务端没有独立的「接受」接口，出发时把 uid + 邀请码一起带上即可。 */
const companion = ref<{ uid: string, inviteCode: string, nickname: string } | null>(null)

const TABS: Array<{ key: TravelTab, label: string }> = [
  { key: 'trip', label: '出发' },
  { key: 'coop', label: '同游' },
  { key: 'map', label: '地图' },
  { key: 'diary', label: '日记' },
  { key: 'memory', label: '纪念册' },
  { key: 'settings', label: '设置' },
]

const activeTab = ref<TravelTab>('trip')
const travelPanel = ref<HTMLElement | null>(null)
usePanelFloatingScrollbars(travelPanel, panel => (
  panel.classList.contains('pet-travel__body--outer-scrollbar')
    ? panel.closest<HTMLElement>('.pet-panel-card') ?? panel.parentElement
    : panel.parentElement
))

function accountId() {
  return String(currentAccountId.value || '')
}

const pendingMap = computed<Record<string, boolean>>(() => pending.value ?? {})

async function refresh() {
  const id = accountId()
  const tab = activeTab.value
  if (!id || tab === 'settings')
    return
  if (travelStore.loadedAccountId !== id) {
    await travelStore.load(id, true)
    return
  }
  const stillRelevant = () => activeTab.value === tab && accountId() === id
  const section = tab === 'map' || tab === 'memory' || tab === 'diary' ? 'memory' : 'trip'
  await travelStore.loadSection(id, section, stillRelevant)
  if (tab === 'coop' && stillRelevant())
    await travelStore.loadInvites(id, stillRelevant)
}

async function checkDepartureStatus() {
  const id = accountId()
  const stillRelevant = () => activeTab.value === 'trip' && accountId() === id
  const loaded = travelStore.loadedAccountId === id
    ? await travelStore.loadSection(id, 'trip', stillRelevant)
    : await travelStore.load(id, true)
  if (!stillRelevant())
    return undefined
  return loaded ? activity.value : null
}

void travelStore.load(accountId())

watch(activeTab, () => {
  if (travelStore.loadedAccountId === accountId())
    void refresh()
})

watch(currentAccountId, (nextId) => {
  companion.value = null
  activeTab.value = 'trip'
  // 切换账号时同步清空上一账号的页面快照，再为新账号发起全量初始化。
  void travelStore.load(String(nextId || ''), true)
}, { flush: 'sync' })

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
/** 明信片社交：求卡 / 赠送 / 收取赠卡 / 同意求卡 / 谢绝求卡 / 标为已读 */
function requestCard(uid: string, cardId: string) {
  if (!uid || !cardId)
    return
  travelStore.requestCard(accountId(), uid, cardId)
}
function giftCard(uid: string, cardId: string) {
  if (!uid || !cardId)
    return
  travelStore.giftCard(accountId(), uid, cardId)
}
function claimBookProgress(target: number) {
  const id = accountId()
  if (id)
    void travelStore.claimBookProgress(id, target)
}

function refreshCollectionRewards() {
  const id = accountId()
  if (id)
    void travelStore.loadSection(id, 'memory')
}

function claimCardGift(message: string) {
  if (!message)
    return
  travelStore.claimCardGift(accountId(), message)
}
function agreeCardRequest(message: string) {
  if (!message)
    return
  travelStore.agreeCardRequest(accountId(), message)
}
function declineCardRequest(message: string) {
  if (!message)
    return
  travelStore.declineCardRequest(accountId(), message)
}
function markCardsRead(ids: string[]) {
  if (!ids?.length)
    return
  travelStore.markCardsRead(accountId(), ids)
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
  travelStore.replyInvite(accountId(), uid)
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

    <div v-if="!currentAccountId || (activeTab !== 'settings' && !activity)" class="pet-travel__state-layout">
      <div v-if="!currentAccountId" class="pet-travel__state">
        请先选择账号
      </div>
      <div v-else-if="loading || !error" class="pet-travel__state" role="status">
        <span class="sr-only">正在读取旅行状态…</span>
        <div class="pet-travel__skeleton" aria-hidden="true">
          <span />
          <span />
        </div>
      </div>
      <div v-else class="pet-travel__state pet-travel__state--error">
        <span>{{ error }}</span>
        <button type="button" @click="refresh">
          重试
        </button>
      </div>
    </div>

    <div
      v-else
      class="pet-travel__body"
      :class="{
        'panel-scroll-body panel-end-space': activeTab !== 'memory' && activeTab !== 'diary',
        'pet-travel__body--coop': activeTab === 'coop',
        'pet-travel__body--outer-scrollbar': activeTab === 'map',
        'pet-travel__body--memory': activeTab === 'memory' || activeTab === 'diary',
      }"
      tabindex="0"
      aria-label="宠物旅行内容"
    >
      <ChuanshuTripTab
        v-if="activeTab === 'trip' || activeTab === 'coop'"
        :section="activeTab === 'coop' ? 'coop' : 'main'"
        :activity="activity"
        :pending="pendingMap"
        :companion="companion"
        :self-avatar="currentAccount?.avatar"
        :self-name="currentAccount?.nick || currentAccount?.name"
        :letter-log="travelStore.letterLog"
        :check-departure-status="checkDepartureStatus"
        @place="place"
        @recall-place="recallAndPlace"
        @invite="invite"
        @accept="accept"
        @join="joinPartner"
        @unjoin="unjoinPartner"
        @withdraw-dog="withdrawDog"
        @deploy-dog="deployDog"
        @claim-letter="claimLetter"
        @claim-settle="claimSettle"
        @buy-food="buyFood"
      />
      <ChuanshuMapTab v-else-if="activeTab === 'map'" :activity="activity" />
      <PetTravelSettings v-else-if="activeTab === 'settings'" :key="currentAccountId" :account-id="currentAccountId" />
      <ChuanshuMemoryTab
        v-else-if="activeTab === 'memory' || activeTab === 'diary'"
        :section="activeTab === 'diary' ? 'diary' : 'memory'"
        :key="currentAccountId"
        :activity="activity"
        :card-holders="travelStore.cardHolders"
        :pending="pendingMap"
        @unlock-card="unlockCard"
        @load-holders="loadCardHolders"
        @request-card="requestCard"
        @gift-card="giftCard"
        @claim-gift="claimCardGift"
        @claim-progress="claimBookProgress"
        @open-rewards="refreshCollectionRewards"
        @agree-request="agreeCardRequest"
        @decline-request="declineCardRequest"
        @mark-read="markCardsRead"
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
  padding: var(--ui-main-card-inset) var(--ui-main-card-inset) 0;
  color: var(--ui-ink);
}
.pet-travel__tabs {
  flex: 0 0 auto;
  display: flex;
  gap: 4px;
  border-bottom: 1px solid var(--ui-border);
  overflow-x: auto;
  scrollbar-width: none;
}
.pet-travel__tabs::-webkit-scrollbar {
  display: none;
}
.pet-travel__tab {
  position: relative;
  padding: 0 14px 10px;
  border: none;
  font-size: var(--ui-font-size-small-13);
  color: var(--ui-muted);
  background: transparent;
  cursor: pointer;
  white-space: nowrap;
}
.pet-travel__tab:first-child {
  padding-inline-start: 0;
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
.pet-travel__tab--on:first-child::after {
  left: 0;
}
.pet-travel__state-layout {
  padding-bottom: var(--ui-main-card-inset);
}
.pet-travel__state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 48px 16px;
  font-size: var(--ui-font-size-small-13);
  color: var(--ui-muted);
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface);
}
.pet-travel__state--error {
  color: var(--ui-danger);
}
.pet-travel__state:has(.pet-travel__skeleton) {
  align-items: stretch;
  padding: 16px;
}
.pet-travel__skeleton {
  display: grid;
  gap: 12px;
}
.pet-travel__skeleton span {
  height: 12px;
  border-radius: var(--ui-radius-control);
  background: var(--ui-border);
}
.pet-travel__skeleton span:first-child {
  width: 96px;
  height: 30px;
}
.pet-travel__state button {
  padding: 5px 14px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  font-size: var(--ui-font-size-tiny-12);
  color: var(--ui-ink);
  background: var(--ui-surface-solid);
  cursor: pointer;
}
.pet-travel__body {
  min-width: 0;
  flex-direction: column;
  gap: 12px;
}
.pet-travel__body--memory {
  display: flex;
  flex: 1 1 auto;
  min-height: 0;
  padding-block-end: var(--ui-main-card-inset);
}
.pet-travel__body--coop {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr) 12px;
  row-gap: 0;
  align-self: stretch;
}
.pet-travel__body--coop > :first-child {
  min-width: 0;
  min-height: 0;
}
b, strong, h2, h3, h4, h5, dt, button { font-weight: 400; }
</style>
