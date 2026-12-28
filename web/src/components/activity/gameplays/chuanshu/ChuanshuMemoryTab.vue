<script setup lang="ts">
import CommerceItemImage from '@/components/commerce/CommerceItemImage.vue'
import CollectionMaterialList from '@/components/illustrated/CollectionMaterialList.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import TravelItemIcon from './TravelItemIcon.vue'
import type { TravelActivityDto, TravelCardDto, TravelCardHolderDto, TravelCollectionDto, TravelDiaryDto } from '@/stores/travel'
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { travelAsset } from './assets'
import TradeDialogActions from '@/components/commerce/TradeDialogActions.vue'

const LOCK_ICON = travelAsset('img_petTravelMap_locking1')

const props = defineProps<{
  loadedDiaries?: TravelDiaryDto[]
  activity: TravelActivityDto | null
  /** 好友持卡缓存（cardId → 好友列表），由页面按需拉取 */
  cardHolders?: Record<string, TravelCardHolderDto[]>
  pending?: Record<string, boolean>
  /** memory = 明信片册/文创藏品；diary = 拆出来的游历日记页（结构共用，样式不必复制） */
  section?: 'memory' | 'diary'
}>()
const emit = defineEmits<{
  'unlock-card': [string]
  'load-holders': [string]
  'gift-card': [string, string]
  'request-card': [string, string]
  'claim-gift': [string]
  'claim-progress': [number]
  'open-rewards': []
  'agree-request': [string]
  'decline-request': [string]
}>()

/** 旅行纪念两个分册：明信片册 / 文创藏品（游戏里就是这两个 tab） */
const tab = ref<'cards' | 'collections'>('cards')
const rewardsDialog = ref<HTMLDialogElement | null>(null)
const fragmentsDialog = ref<HTMLDialogElement | null>(null)

function showRewards() {
  rewardsDialog.value?.showModal()
  emit('open-rewards')
}
const rewards = computed(() => props.activity?.collection.rewards ?? [])
/** 点开的明信片：只存 id，详情从最新 activity 里取，解锁成功后能立刻变成「已收录」 */
const pickedCardId = ref('')
const pickedCollectionId = ref('')
const socialMode = ref<'gift' | 'request' | null>(null)
const socialUid = ref('')
const detailOverlay = ref<HTMLElement | null>(null)

function openSocial(mode: 'gift' | 'request') {
  socialUid.value = ''
  socialMode.value = mode
  const card = pickedCard.value
  if (card && !props.cardHolders?.[card.id] && !holdersLoading.value)
    emit('load-holders', card.id)
}

function openCard(card: TravelCardDto) {
  socialMode.value = null
  pickedCardId.value = card.id
  pickedCollectionId.value = ''
  // 每张卡只查一次好友持卡，缓存由 store 持有
  if (!props.cardHolders?.[card.id])
    emit('load-holders', card.id)
}
function openCollection(item: TravelCollectionDto) {
  pickedCollectionId.value = item.id
  pickedCardId.value = ''
}
/** 点开的游历日记：存下标，配合 diaries 做上一封/下一封 */
const diaryIndex = ref(-1)
const diaries = computed<TravelDiaryDto[]>(() => props.loadedDiaries ?? props.activity?.diaries ?? [])
function openDiary(index: number) {
  diaryIndex.value = index
  pickedCardId.value = ''
  pickedCollectionId.value = ''
}
function stepDiary(step: number) {
  const next = diaryIndex.value + step
  if (next >= 0 && next < diaries.value.length)
    diaryIndex.value = next
}
function closeDetail() {
  socialMode.value = null
  pickedCardId.value = ''
  pickedCollectionId.value = ''
  diaryIndex.value = -1
}
function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape')
    closeDetail()
}
onMounted(() => window.addEventListener('keydown', onKeydown))
onUnmounted(() => window.removeEventListener('keydown', onKeydown))
/** 列表与详情共用卡面图片的加载失败状态。 */
const failedCards = ref(new Set<string>())
function markFailed(id: string) {
  failedCards.value = new Set(failedCards.value).add(id)
}
const cards = computed<TravelCardDto[]>(() => props.activity?.collection.cards ?? [])
const pickedCard = computed<TravelCardDto | null>(() => (
  pickedCardId.value ? cards.value.find(card => card.id === pickedCardId.value) ?? null : null
))
const pickedDiary = computed<TravelDiaryDto | null>(() => diaries.value[diaryIndex.value] ?? null)
const diaryRewards = computed(() => {
  const cardsById = new Map(cards.value.map(card => [card.id, card]))
  return (pickedDiary.value?.rewards ?? []).map((item, index) => {
    const card = cardsById.get(item.id)
    const name = item.id === '1103' || item.name === '探险经验' ? '经验' : card?.name || item.name || item.id
    return {
      key: `${item.id}-${index}`,
      name,
      count: item.count,
      image: card?.image ? travelAsset(card.image) : item.image,
      postcard: !!card,
    }
  })
})
/** 日记时间：服务端给 Unix 秒，按浏览器本地时区显示成 2026.12.11 18:20 */
function diaryTime(ts: number) {
  if (!ts)
    return ''
  const date = new Date(ts * 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}.${pad(date.getMonth() + 1)}.${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}
const collections = computed(() => props.activity?.collections ?? [])
const pickedCollection = computed(() => collections.value.find(item => item.id === pickedCollectionId.value))
const collectionQualities: Record<number, { label: string, accent: string }> = {
  1: { label: '普通', accent: 'var(--ui-primary)' },
  2: { label: '稀有', accent: 'var(--ui-blue)' },
  3: { label: '珍品', accent: 'var(--ui-violet)' },
  4: { label: '天工', accent: 'var(--ui-warning)' },
}
const pickedCollectionQuality = computed(() => collectionQualities[pickedCollection.value?.rarity ?? 0])
const cardChip = computed(() => props.activity?.cardChip ?? null)
/** 每日赠送 / 索要剩余次数（GetDailyQuota：{giveLeft:3, askLeft:1}） */
const quota = computed(() => props.activity?.cardQuota ?? null)
const fragmentCount = computed(() => cardChip.value?.count ?? 0)
const costRange = computed(() => {
  const min = cardChip.value?.minCost ?? 0
  const max = cardChip.value?.maxCost ?? 0
  if (!min)
    return ''
  return min === max ? `${min} 个` : `${min}~${max} 个`
})
/** 当前弹层这张卡的好友持卡列表 */
const holders = computed<TravelCardHolderDto[]>(() => {
  const card = pickedCard.value
  if (!card)
    return []
  return props.cardHolders?.[card.id] ?? []
})
const holdersLoading = computed(() => !!pickedCard.value && !!props.pending?.[`cardHolders:${pickedCard.value.id}`])
const socialRows = computed(() => socialMode.value === 'request' ? holders.value.filter(row => (row.count ?? 0) > 0) : holders.value)
const socialOptions = computed(() => socialRows.value.map(row => ({
  label: `${row.name || holderName(row.uid)} · ${row.count == null ? '持有数量未知' : `持有 ${row.count} 张`}`,
  value: row.uid,
})))
const socialPlaceholder = computed(() => {
  const loaded = !!pickedCard.value && !!props.cardHolders?.[pickedCard.value.id]
  if (loaded && !holdersLoading.value && !socialOptions.value.length)
    return socialMode.value === 'request' ? '暂时没有好友持有这张明信片' : '暂无可赠送的好友'
  return socialMode.value === 'gift' ? '搜索赠送好友' : '搜索持卡好友'
})
const socialPending = computed(() => !!(props.pending?.giftCard || props.pending?.requestCard))
const inbox = computed(() => props.activity?.cardInbox ?? [])

function submitSocial(uid: string) {
  const card = pickedCard.value
  if (!card || socialPending.value || !socialRows.value.some(row => row.uid === uid))
    return
  if (socialMode.value === 'gift')
    emit('gift-card', uid, card.id)
  else if (socialMode.value === 'request')
    emit('request-card', uid, card.id)
  socialMode.value = null
}
const unlocking = computed(() => !!props.pending?.unlockCard)

/** 好友昵称：从同游邀请列表里按 uid 找，找不到就显示 uid 尾号 */
function holderName(uid: string) {
  const sent = props.activity?.invites?.sent ?? []
  const received = props.activity?.invites?.received ?? []
  const hit = [...sent, ...received].find(row => row.uid === uid)
  return hit?.nickname || `好友 ${String(uid).slice(-4)}`
}

function canUnlock(card: TravelCardDto) {
  return !card.owned && card.cost > 0 && fragmentCount.value >= card.cost
}
function fragPercent(card: TravelCardDto) {
  if (card.owned)
    return 100
  if (!card.cost)
    return 0
  return Math.min(100, Math.round((fragmentCount.value / card.cost) * 100))
}
const RARITY_TONE: Record<number, string> = {
  1: 'sand',
  2: 'jade',
  3: 'amber',
  4: 'violet',
  5: 'crimson',
}

function tone(card: TravelCardDto) {
  return RARITY_TONE[card.rarity] || 'sand'
}

function artStyle(card: TravelCardDto) {
  return {
    '--card-tone': `var(--chuanshu-${tone(card)})`,
  }
}

function stars(count: number) {
  return '★'.repeat(Math.max(1, Math.min(5, count || 1)))
}
</script>

<template>
  <div class="memory" :class="{ 'memory--fixed-toolbar': section === 'memory' || section === 'diary' }">
    <!-- 游历日记拆成独立 tab 后的专属视图；详情弹层在底部共用 -->
    <div v-if="section === 'diary'" class="memory__diary memory__scroll panel-scroll-body pet-travel__body--outer-scrollbar" tabindex="0" aria-label="日记列表">
      <aside class="memory__side">
        <section class="panel">
          <div v-if="diaries.length" class="diary-list">
            <button
              v-for="(diary, index) in diaries"
              :key="diary.createdAt"
              type="button"
              class="diary"
              @click="openDiary(index)"
            >
              <span class="diary__body">
                <span class="diary__title">{{ diary.text || `${diary.city || '川蜀'}的一页` }}</span>
                <span class="diary__meta">
                  <em v-if="diary.together" class="diary__tag">同游</em>
                  <span>{{ diaryTime(diary.createdAt) }}</span>
                </span>
              </span>
              <span v-if="diary.state >= 1" class="diary__stamp">已查看</span>
            </button>
          </div>
          <div v-else class="diary-empty">
            <b>还没有日记</b>
            <p>宠物第一次归家后，旅行足迹会出现在这里。</p>
          </div>
        </section>
      </aside>
    </div>

    <template v-if="section !== 'diary'">
    <div class="memory__toolbar">
      <div class="memory__tabs" role="tablist">
        <button
          type="button"
          role="tab"
          :aria-selected="tab === 'cards'"
          class="memory__tab"
          :class="{ 'memory__tab--on': tab === 'cards' }"
          @click="tab = 'cards'"
        >
          明信片册
        </button>
        <button
          type="button"
          role="tab"
          :aria-selected="tab === 'collections'"
          class="memory__tab"
          :class="{ 'memory__tab--on': tab === 'collections' }"
          @click="tab = 'collections'"
        >
          文创藏品
        </button>
      </div>
      <div class="memory__actions">
        <button
          type="button" class="memory__toolbar-button" aria-haspopup="dialog"
          @click="showRewards"
        >
          <span class="i-carbon-gift" aria-hidden="true" />
          收集奖励
        </button>
        <button
          type="button" class="memory__toolbar-button" aria-haspopup="dialog"
          @click="fragmentsDialog?.showModal()"
        >
          <span class="i-carbon-inventory-management" aria-hidden="true" />
          碎片管理
        </button>
      </div>
    </div>

    <div class="memory__scroll panel-scroll-body pet-travel__body--outer-scrollbar" tabindex="0" aria-label="纪念册内容">
    <details v-if="tab === 'cards' && inbox.length" class="holders">
      <summary>明信片收件箱（{{ inbox.length }}）</summary>
      <ul class="holders__list">
        <li v-for="row in inbox" :key="row.message" class="holders__row">
          <span class="holders__name">{{ row.nickname || row.uid }}{{ row.kind === 1 ? '赠送了' : '索要' }}「{{ cards.find(card => card.id === row.cardId)?.name || row.cardId }}」</span>
          <BaseButton v-if="row.kind === 1" size="sm" variant="outline" :disabled="!!pending?.claimCardGift" @click="emit('claim-gift', row.message)">领取</BaseButton>
          <template v-else-if="row.kind === 2">
            <BaseButton size="sm" variant="outline" :disabled="!!pending?.agreeCard || (activity?.cardQuota?.giveLeft ?? 0) <= 0" @click="emit('agree-request', row.message)">赠送</BaseButton>
            <BaseButton size="sm" variant="outline" :disabled="!!pending?.declineCard" @click="emit('decline-request', row.message)">谢绝</BaseButton>
          </template>
        </li>
      </ul>
    </details>
    <section v-if="tab === 'cards'" class="panel">
        <div class="cards">
          <article
            v-for="card in cards"
            :key="card.id"
            class="card"
            :class="{ 'card--owned': card.owned }"
            role="button"
            tabindex="0"
            @click="openCard(card)"
            @keydown.enter="openCard(card)"
            @keydown.space.prevent="openCard(card)"
          >
            <div class="card__art" :style="artStyle(card)">
              <img
                v-if="card.image && !failedCards.has(card.id)"
                class="card__art-img"
                :src="travelAsset(card.image)"
                alt=""
                loading="lazy"
                @error="markFailed(card.id)"
              >
              <span v-else class="postcard-lock"><img :src="LOCK_ICON" alt=""></span>
              <span class="card__stars">{{ stars(card.star) }}</span>
            </div>
            <div class="card__meta">
              <b :title="card.name">{{ card.name }}</b>
              <span class="card__city" :title="card.city || '四川'">{{ card.city || '四川' }}</span>
              <span v-if="!card.owned" class="card__state">
                <img v-if="cardChip?.image" :src="travelAsset(cardChip.image)" alt="">
                <span>{{ card.cost }}</span>
              </span>
            </div>
          </article>
          <div v-if="!cards.length" class="empty">
            还没有拿到图鉴数据
          </div>
        </div>
    </section>

    <section v-else class="panel panel--collections">
        <div v-if="collections.length" class="collects">
          <article
            v-for="item in collections"
            :key="item.id"
            class="collect"
            :class="{ 'collect--owned': item.activated }"
            :style="item.rarityColor ? { '--collect-tone': `#${item.rarityColor}` } : null"
            role="button"
            tabindex="0"
            @click="openCollection(item)"
            @keydown.enter="openCollection(item)"
            @keydown.space.prevent="openCollection(item)"
          >
            <div class="collect__art">
              <img v-if="item.image" :src="travelAsset(item.image)" alt="" loading="lazy">
            </div>
            <b class="collect__name">{{ item.name }}</b>
            <small class="collect__state">{{ item.activated ? (item.count > 1 ? `已收录 ×${item.count}` : '已收录') : item.owned ? '待激活' : '未收集' }}</small>
          </article>
        </div>
        <div v-else class="empty">
          还没有藏品数据
        </div>
    </section>

    </div>

    <dialog
      ref="rewardsDialog"
      class="rewards-dialog"
      aria-label="收集奖励"
      @click.self="rewardsDialog?.close()"
    >
      <div class="rewards-dialog__body">
        <ul v-if="rewards.length" class="rewards">
          <li
            v-for="row in rewards"
            :key="row.target"
            class="rewards__row"
            :class="{ 'rewards__row--bear-reward': row.item.name === '熊有成竹' }"
          >
            <div class="rewards__text">
              <TravelItemIcon :image="row.item.image" :name="row.item.name" />
              <small>×{{ row.item.count }}</small>
            </div>
            <div class="rewards__need">
              <b>{{ row.target }} 种</b>
            </div>
            <div class="rewards__action">
              <BaseButton
                v-if="row.state === 'claimable'"
                size="sm"
                variant="outline"
                :disabled="!!pending?.claimBookProgress"
                @click="emit('claim-progress', row.target)"
              >
                {{ pending?.claimBookProgress ? '领取中' : '领取' }}
              </BaseButton>
              <BaseButton v-else size="sm" variant="outline" disabled>
                {{ row.state === 'claimed' ? '已领取' : '未达成' }}
              </BaseButton>
            </div>
          </li>
        </ul>
        <p v-else class="empty">暂无收集奖励</p>
      </div>
    </dialog>

    <dialog
      ref="fragmentsDialog" class="rewards-dialog fragments-dialog" aria-label="碎片管理"
      @click.self="fragmentsDialog?.close()"
    >
      <div class="rewards-dialog__body fragments-dialog__body">
        <div v-if="cardChip" class="chip">
          <img v-if="cardChip.image" class="chip__art" :src="travelAsset(cardChip.image)" alt="">
          <div class="chip__text">
            <b>{{ cardChip.name }}</b>
            <small>{{ cardChip.desc || '用于解锁川蜀明信片。' }}</small>
          </div>
        </div>
        <dl v-if="cardChip" class="fragments-dialog__details">
          <div><dt>持有碎片</dt><dd>{{ fragmentCount }}</dd></div>
          <div v-if="costRange"><dt>单张解锁所需</dt><dd>{{ costRange }}</dd></div>
          <div v-if="quota"><dt>今日剩余赠送次数</dt><dd>{{ quota.giveLeft }}</dd></div>
          <div v-if="quota"><dt>今日剩余索要次数</dt><dd>{{ quota.askLeft }}</dd></div>
        </dl>
        <p v-else>暂无碎片数据</p>
        <p v-if="cardChip && !quota">今日额度暂未获取</p>
      </div>
    </dialog>

    <!-- 明信片详情：文案 / 碎片解锁 / 好友持卡 -->
    <Teleport to="body">
      <div v-if="pickedCard || pickedCollection" ref="detailOverlay" class="sview" @click.self="closeDetail">
        <div
          v-if="pickedCard"
          class="sview__card sview__card--card"
          role="dialog"
          aria-modal="true"
          :aria-label="pickedCard.name"
        >
          <div class="sview__art sview__art--card" :class="{ 'is-locked': !pickedCard.owned }">
            <img
              v-if="pickedCard.image && !failedCards.has(pickedCard.id)"
              :src="travelAsset(pickedCard.image)"
              alt=""
              @error="markFailed(pickedCard.id)"
            >
            <span v-else class="postcard-lock"><img :src="LOCK_ICON" alt=""></span>
            <span class="sview__star">{{ stars(pickedCard.star) }}</span>
          </div>
          <div class="sview__body">
            <h3>{{ pickedCard.name }}</h3>
            <p class="sview__desc">
              {{ pickedCard.desc || '这张明信片还没有配文案。' }}
            </p>

            <div class="frag">
              <div v-if="pickedCard.owned" class="frag__remaining">
                <span>剩余碎片</span>
                <img v-if="cardChip?.image" :src="travelAsset(cardChip.image)" alt="">
                <span>{{ fragmentCount }}</span>
              </div>
              <div v-else class="frag__head">
                <span title="通用碎片，所有明信片共用">卡牌碎片 · 川蜀</span>
                <span>{{ fragmentCount }}/{{ pickedCard.cost }}</span>
              </div>
              <div class="frag__bar">
                <i :style="{ width: `${fragPercent(pickedCard)}%` }" :class="{ 'frag__fill--ok': pickedCard.owned || canUnlock(pickedCard) }" />
              </div>
            </div>

            <div class="postcard-actions">
              <div class="acts" :class="{ 'postcard-actions__hidden': socialMode }" :inert="!!socialMode">
                <BaseButton size="sm" variant="outline" :disabled="pickedCard.count <= 1 || !quota?.giveLeft || socialPending" @click="openSocial('gift')">
                  赠送{{ quota ? `(余${quota.giveLeft})` : '' }}
                </BaseButton>
                <BaseButton size="sm" variant="outline" :disabled="!quota?.askLeft || socialPending" @click="openSocial('request')">
                  索要{{ quota ? `(余${quota.askLeft})` : '' }}
                </BaseButton>
                <BaseButton
                  v-if="!pickedCard.owned" size="sm" variant="primary"
                  :loading="unlocking" :disabled="unlocking || !canUnlock(pickedCard)"
                  @click="emit('unlock-card', pickedCard.id)"
                >
                  碎片合成
                </BaseButton>
              </div>
              <div class="postcard-social" :class="{ 'postcard-actions__hidden': !socialMode }" :inert="!socialMode">
                <BaseSelect
                  v-model="socialUid"
                  :to="detailOverlay || 'body'"
                  :options="socialOptions"
                  :loading="holdersLoading"
                  :placeholder="socialPlaceholder"
                  filterable
                  :aria-label="socialMode === 'gift' ? '选择赠送好友' : '选择索要好友'"
                />
                <TradeDialogActions flush :loading="socialPending" :disabled="!socialUid"
                  @confirm="submitSocial(socialUid)" @cancel="socialMode = null" />
              </div>
            </div>
          </div>
        </div>

        <div v-else-if="pickedCollection" class="sview__card sview__card--card sview__card--collection" role="dialog" aria-modal="true" :aria-label="pickedCollection.name">
          <div
            class="sview__art"
            :style="pickedCollection.rarityColor ? { '--collect-tone': `#${pickedCollection.rarityColor}` } : null"
          >
            <img v-if="pickedCollection.image" :src="travelAsset(pickedCollection.image)" alt="">
          </div>
          <div class="sview__body">
            <h3 class="sview__collection-name">
              {{ pickedCollection.name }}
              <b
                v-if="pickedCollectionQuality"
                class="sview__collection-quality"
                :style="{ '--quality-accent': pickedCollectionQuality.accent }"
              >{{ pickedCollectionQuality.label }}</b>
            </h3>
            <p v-if="pickedCollection.effectDesc" class="sview__effect">
              {{ pickedCollection.effectDesc }}
            </p>
            <p class="sview__desc">
              {{ pickedCollection.desc || '暂无藏品描述。' }}
            </p>
            <p v-if="pickedCollection.city !== '熊猫基地'" class="sview__desc">
              {{ pickedCollection.wayDesc || '川蜀旅途中随机获得' }}
            </p>
            <div v-if="pickedCollection.nextStarCosts?.length" class="sview__collection-materials">
              <strong>{{ pickedCollection.activated ? '升至下一星需要' : '激活需要' }}</strong>
              <CollectionMaterialList :costs="pickedCollection.nextStarCosts" icon-only compact-gold />
            </div>
          </div>
        </div>
      </div>
    </Teleport>
    </template>

    <!-- 游历日记详情：正文 + 本次收获 + 上一封/下一封（游戏里就是翻页的结算单） -->
    <Teleport to="body">
      <div v-if="pickedDiary" class="dview" @click.self="closeDetail">
        <div class="dview__card" role="dialog" aria-modal="true" aria-label="游历日记">
          <header class="dview__head">
            <h3>游历日记</h3>
          </header>
          <div class="dview__meta divider-top">
            <span>{{ pickedDiary.city || '川蜀' }}</span>
            <span>{{ pickedDiary.dateText || diaryTime(pickedDiary.createdAt) }}</span>
            <span v-if="pickedDiary.weather">{{ pickedDiary.weather }}</span>
            <span v-if="pickedDiary.dogName">{{ pickedDiary.dogName }}</span>
            <em v-if="pickedDiary.together" class="dview__tag">同游 · {{ pickedDiary.companionName }}</em>
          </div>
          <p class="dview__text">
            <template v-for="(seg, i) in pickedDiary.segments" :key="i">
              <b v-if="seg.bold" :style="seg.color ? { color: seg.color } : undefined">{{ seg.text }}</b>
              <span v-else :style="seg.color ? { color: seg.color } : undefined">{{ seg.text }}</span>
            </template>
          </p>
          <div class="dview__loot divider-top">
            <h4>本次收获</h4>
            <ul v-if="diaryRewards.length">
              <li v-for="item in diaryRewards" :key="item.key" :title="`${item.name} ×${item.count}`" :aria-label="`${item.name} ×${item.count}`">
                <CommerceItemImage
                  class="dview__loot-icon"
                  :class="{ 'dview__loot-icon--postcard': item.postcard }"
                  :src="item.image"
                  alt=""
                  size="sm"
                  :fit-visible-pixels="!item.postcard"
                  :visible-area-ratio="item.postcard ? undefined : 0.45"
                />
                <small>×{{ item.count }}</small>
              </li>
            </ul>
            <p v-else class="dview__loot-empty">
              这一封没有记录奖励
            </p>
          </div>
          <footer class="dview__foot divider-top">
            <BaseButton size="sm" variant="outline" :disabled="diaryIndex <= 0" @click="stepDiary(-1)">
              上一封
            </BaseButton>
            <span>{{ diaryIndex + 1 }} / {{ diaries.length }}</span>
            <BaseButton size="sm" variant="outline" :disabled="diaryIndex >= diaries.length - 1" @click="stepDiary(1)">
              下一封
            </BaseButton>
          </footer>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.postcard-actions { display: grid; }
.postcard-actions > * { grid-area: 1 / 1; align-self: start; }
.postcard-actions__hidden { visibility: hidden; }
.postcard-social { display: grid; min-width: 0; gap: 6px; }
.memory {
  --chuanshu-sand: #c9a36a;
  --chuanshu-jade: #5f9a86;
  --chuanshu-amber: #cf8b3f;
  --chuanshu-violet: #8a7cb8;
  --chuanshu-crimson: #c1605a;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.memory__toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}
.memory--fixed-toolbar {
  flex: 1 1 auto;
  min-height: 0;
}
.memory--fixed-toolbar .memory__toolbar {
  flex: none;
}
.memory__scroll {
  --floating-scrollbar-bottom-inset: 0px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.memory__scroll > * {
  flex: none;
}
.memory__tabs {
  display: inline-flex;
  gap: 4px;
  padding: 3px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  background: var(--ui-surface-soft);
}
.memory__tab {
  padding: 5px 16px;
  border: none;
  border-radius: 999px;
  font-size: var(--ui-font-size-tiny-12);
  font-weight: 400;
  color: var(--ui-muted);
  background: transparent;
  cursor: pointer;
  transition: color 0.15s ease, background 0.15s ease;
}
.memory__tab:hover {
  color: var(--ui-ink);
}
.memory__tab--on {
  color: var(--chuanshu-accent);
  background: var(--ui-surface-solid);
  box-shadow: 0 1px 3px rgb(0 0 0 / 8%);
}
.memory__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
}
.memory__toolbar-button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  background: var(--ui-surface-solid);
  color: var(--ui-muted);
  font-size: var(--ui-font-size-tiny-12);
  line-height: 1.25;
  white-space: nowrap;
  cursor: pointer;
}
.memory__toolbar-button:hover {
  border-color: var(--ui-border-strong);
  color: var(--ui-ink);
}
.memory__toolbar-button > span {
  flex: none;
  font-size: var(--ui-font-size-large-15);
}
.memory__side {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}
.panel {
  padding: 16px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface-solid);
  box-shadow: var(--ui-shadow-sm);
}
.memory__diary .panel,
.panel--collections {
  padding: 12px;
}
.cards {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
  gap: 12px;
}
.card {
  overflow: hidden;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface-solid);
  transition: transform 0.16s ease, box-shadow 0.16s ease;
}
.card:hover {
  transform: translateY(-2px);
  box-shadow: var(--ui-shadow-md);
}
.card__art {
  position: relative;
  aspect-ratio: 16 / 11;
  overflow: hidden;
  background:
    radial-gradient(circle at 26% 22%, color-mix(in srgb, var(--card-tone) 45%, transparent), transparent 62%),
    linear-gradient(150deg, color-mix(in srgb, var(--card-tone) 24%, var(--ui-surface-solid)), var(--ui-surface-soft));
}
.card__art-img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.card__stars {
  position: absolute;
  top: 8px;
  right: 9px;
  padding: 1px 7px;
  border-radius: 999px;
  font-size: var(--ui-font-size-tiny-10);
  letter-spacing: 1px;
  color: #fff;
  background: color-mix(in srgb, var(--card-tone) 82%, #000 6%);
}
.card--owned .card__art {
  filter: none;
}
.card:not(.card--owned) .card__art-img {
  filter: grayscale(1) saturate(0.3) opacity(0.68);
}
.card__meta {
  display: flex;
  flex-wrap: nowrap;
  align-items: baseline;
  gap: 6px;
  padding: 9px 11px 11px;
  min-width: 0;
  white-space: nowrap;
  overflow-wrap: anywhere;
}
.card__meta b {
  line-height: 16px;
  flex: none;
  white-space: nowrap;
  font-size: var(--ui-font-size-small-13);
  color: var(--ui-ink);
}
.card__city {
  display: inline-flex;
  align-items: flex-end;
  min-height: 16px;
  flex: 1 1 auto;
  font-size: var(--ui-font-size-tiny-11);
  line-height: 16px;
  color: var(--ui-muted);
}
.card__state {
  display: inline-flex;
  align-items: center;
  min-height: 16px;
  flex: none;
  gap: 4px;
  color: var(--ui-subtle);
  font-size: var(--ui-font-size-tiny-11);
  line-height: 16px;
}
.card__state img {
  display: block;
  width: 1.2em;
  height: 1.2em;
  object-fit: contain;
}
.card__state > span {
  line-height: 16px;
}
.rewards-dialog {
  position: fixed;
  inset: 0;
  width: min(286px, calc(100% - 24px));
  max-height: calc(100dvh - 32px);
  margin: 0;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  padding: 0;
  border: 1px solid var(--ui-border);
  border-radius: 18px;
  color: var(--ui-ink);
  background: var(--ui-surface-solid);
  box-shadow: 0 24px 64px rgb(0 0 0 / 26%);
  font-size: var(--ui-font-size-tiny-12);
}
.rewards-dialog__body {
  padding: 12px;
}
.rewards-dialog::backdrop {
  background: rgb(18 22 20 / 46%);
}
.rewards {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.rewards__row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 0;
}
.rewards__text {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1;
  min-width: 0;
}
.rewards__text .travel-item-icon {
  flex: none;
}
.rewards__row--bear-reward .travel-item-icon {
  width: auto;
  height: 35px;
}
.rewards__text small {
  font-size: inherit;
  color: var(--ui-muted);
}
.rewards__need {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 1px;
  flex: none;
}
.rewards__action {
  display: flex;
  flex: 0 0 72px;
  align-items: center;
  justify-content: center;
}
.rewards__action button {
  width: 100%;
}
.rewards__action button:disabled {
  color: var(--ui-subtle);
}
.diary-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 12px;
  border: 1px dashed var(--ui-border-strong);
  border-radius: 11px;
  text-align: center;
}
.diary-empty b {
  font-size: var(--ui-font-size-small-13);
  color: var(--ui-ink);
}
.diary-empty p {
  margin: 0;
  font-size: var(--ui-font-size-tiny-11);
  color: var(--ui-subtle);
}
.empty {
  padding: 28px 12px;
  font-size: var(--ui-font-size-tiny-12);
  color: var(--ui-subtle);
  text-align: center;
}
@media (max-width: 1080px) {
  .memory {
    grid-template-columns: minmax(0, 1fr);
  }
}
.fragments-dialog {
  width: min(320px, calc(100% - 24px));
}
.fragments-dialog__body,
.fragments-dialog__details {
  display: grid;
  gap: 12px;
}
.fragments-dialog__details,
.fragments-dialog__details dd,
.fragments-dialog__body p {
  margin: 0;
}
.fragments-dialog__details > div,
.chip {
  display: flex;
  align-items: center;
  gap: 8px;
}
.fragments-dialog__details > div {
  justify-content: space-between;
}
.fragments-dialog__details dt,
.fragments-dialog__body p,
.chip__text small {
  color: var(--ui-muted);
}
.fragments-dialog__details dd {
  color: var(--ui-primary);
  font-variant-numeric: tabular-nums;
}
.chip__art {
  width: 34px;
  height: 34px;
  flex: none;
  object-fit: contain;
}
.chip__text {
  display: grid;
  gap: 4px;
  min-width: 0;
}
.chip__text small {
  font-size: inherit;
}
.collects {
  display: grid;
  grid-template-columns: repeat(6, minmax(84px, 1fr));
  gap: 12px;
  overflow-x: auto;
}
.collect {
  --collect-tone: var(--chuanshu-accent);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 12px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface-soft);
  transition: border-color 0.15s ease;
}
.collect:hover {
  border-color: color-mix(in srgb, var(--collect-tone) 40%, var(--ui-border));
}
.collect__art {
  display: grid;
  place-items: center;
  width: 100%;
  aspect-ratio: 1 / 1;
  border-radius: 10px;
  overflow: hidden;
}
.collect__art img {
  width: 88%;
  height: 88%;
  object-fit: contain;
}
.collect__name {
  font-size: var(--ui-font-size-small-13);
  font-weight: 400;
  color: var(--ui-ink);
}
.collect__state {
  font-size: var(--ui-font-size-tiny-11);
  color: var(--ui-subtle);
}
.collect--owned {
  border-color: color-mix(in srgb, var(--collect-tone) 46%, var(--ui-border));
  background: color-mix(in srgb, var(--collect-tone) 10%, var(--ui-surface-solid));
}
.collect--owned .collect__state {
  color: #2f7a5a;
}
.collect:not(.collect--owned) .collect__art img {
  filter: grayscale(0.85) opacity(0.55);
}
.collect {
  cursor: pointer;
}
.collect:focus-visible {
  outline: 2px solid var(--collect-tone);
  outline-offset: -2px;
}
/* 藏品详情弹层：Teleport 到 body，取不到页面的 --chuanshu-* 变量，这里直接给 fallback */
.sview {
  position: fixed;
  inset: 0;
  z-index: 1200;
  display: grid;
  place-items: center;
  padding: 20px;
  background: rgb(18 22 20 / 46%);
  backdrop-filter: blur(3px);
  animation: sview-fade 0.16s ease-out;
}
.sview__card {
  --collect-tone: var(--chuanshu-accent, #c96a35);
  position: relative;
  display: flex;
  width: min(600px, 100%);
  max-height: calc(100vh - 40px);
  overflow: hidden;
  border: 1px solid var(--ui-border);
  border-radius: 18px;
  background: var(--ui-surface-solid);
  box-shadow: 0 24px 64px rgb(0 0 0 / 26%);
  animation: sview-pop 0.18s ease-out;
}
.sview__art {
  position: relative;
  display: grid;
  place-items: center;
  flex: none;
  width: 210px;
  background:
    radial-gradient(circle at 50% 42%, color-mix(in srgb, var(--collect-tone) 30%, transparent), transparent 68%),
    linear-gradient(160deg, color-mix(in srgb, var(--collect-tone) 14%, var(--ui-surface-soft)), var(--ui-surface-soft));
}
.sview__art img {
  width: 84%;
  height: 84%;
  object-fit: contain;
  filter: drop-shadow(0 10px 18px color-mix(in srgb, var(--collect-tone) 26%, transparent));
}
.sview__star {
  position: absolute;
  bottom: 12px;
  left: 50%;
  transform: translateX(-50%);
  padding: 2px 10px;
  border-radius: 999px;
  font-size: var(--ui-font-size-tiny-11);
  letter-spacing: 2px;
  color: #fff;
  background: color-mix(in srgb, var(--collect-tone) 78%, #000 8%);
}
.sview__body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  flex: 1;
  min-width: 0;
  padding: 12px;
  overflow-y: auto;
}
.sview__body h3 {
  font-weight: 400;
  color: var(--ui-ink);
  letter-spacing: 0.5px;
}
.sview__effect {
  margin: 0;
  font-size: var(--ui-font-size-tiny-12);
  font-weight: 400;
  color: color-mix(in srgb, var(--collect-tone) 78%, var(--ui-ink));
}
.sview__desc {
  line-height: 1.7;
  color: var(--ui-muted);
}
@keyframes sview-fade {
  from { opacity: 0; }
}
@keyframes sview-pop {
  from { opacity: 0; transform: translateY(8px) scale(0.985); }
}
@media (max-width: 640px) {
  .sview__card {
    flex-direction: column;
  }
  .sview__art {
    width: 100%;
    height: 190px;
  }
}
/* 明信片详情：竖版卡面 + 碎片进度 + 好友持卡 */
.card {
  cursor: pointer;
}
.card:focus-visible {
  outline: 2px solid var(--card-tone);
  outline-offset: 2px;
}
.sview__card--card {
  width: min(380px, calc(100vw - 32px));
}
.sview__card--card :deep(.n-button) {
  font-size: var(--ui-font-size-tiny-12);
  font-weight: 400;
}
.sview__card--card .sview__art {
  width: 128px;
  min-height: min(176px, calc(100dvh - 40px));
}

.sview__card--collection .sview__art {
  min-height: 0;
}

.sview__card--collection .sview__art img {
  position: absolute;
  inset: 8%;
}
.sview__card--card .sview__body {
  gap: 8px;
  padding: 12px;
  font-size: var(--ui-font-size-tiny-12);
}
.sview__card--card .sview__body h3 {
  margin: 0;
  font-size: var(--ui-font-size-medium-14);
}
.sview__card--card .sview__desc {
  margin: 0;
  font-size: inherit;
}
.sview__collection-name {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
}
.sview__collection-quality {
  padding: 0 6px;
  border-radius: 5px;
  color: var(--quality-accent);
  background: color-mix(in srgb, var(--quality-accent) 13%, transparent);
  font-size: var(--ui-font-size-tiny-12);
  font-weight: var(--fw-600);
  line-height: 18px;
  letter-spacing: normal;
}
.sview__collection-materials {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.sview__collection-materials > strong {
  color: var(--ui-ink);
  font-size: var(--ui-font-size-small-13);
  font-weight: var(--fw-600);
}
.sview__art--card img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: contain;
  filter: none;
}
.sview__art--card.is-locked img {
  filter: grayscale(1) saturate(0.32) opacity(0.46);
}
.postcard-lock {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
}
.postcard-lock img,
.sview__art--card.is-locked .postcard-lock img {
  position: static;
  width: 44px;
  height: 44px;
  object-fit: contain;
  filter: none;
}
.frag {
  display: flex;
  flex-direction: column;
  gap: 6px;
  flex: none;
  font-size: var(--ui-font-size-tiny-11);
}
.frag__remaining {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
  color: var(--ui-muted);
}
.frag__remaining img {
  width: 16px;
  height: 16px;
  object-fit: contain;
}
.frag__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 4px;
  color: var(--ui-muted);
}
.frag__bar {
  flex: none;
  height: 4px;
  border-radius: 999px;
  overflow: hidden;
  background: var(--ui-surface-soft);
}
.frag__bar i {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #c9a36a, #cf8b3f);
  transition: width 0.3s ease;
}
.frag__bar .frag__fill--ok {
  background: linear-gradient(90deg, #6aa05a, #3f7d46);
}
.acts {
  display: flex;
  align-items: center;
  flex-wrap: nowrap;
  gap: 6px;
}
.holders {
  padding: 9px 11px;
  border: 1px solid var(--ui-border);
  border-radius: 11px;
  background: var(--ui-surface-soft);
}
.holders__list {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding-block-start: 7px;
  list-style: none;
}
.holders__row {
  display: flex;
  align-items: center;
  gap: 7px;
}
.holders__name {
  flex: 1;
  min-width: 0;
  font-size: var(--ui-font-size-tiny-12);
  color: var(--ui-ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
@media (max-width: 640px) {
  .sview__card--card .sview__art {
    width: 100%;
    height: min(152px, 28dvh);
    min-height: 0;
  }
}

/* 独立日记页：宽屏排成两列，窄屏回到单列 */
.memory__diary .diary-list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
}
@media (max-width: 640px) {
  .memory__diary .diary-list {
    grid-template-columns: minmax(0, 1fr);
  }
}

/* ── 游历日记列表 ───────────────────────────────────────── */
.diary-list {
  gap: 12px;
}
.diary {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  padding: 12px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: transparent;
  text-align: left;
  cursor: pointer;
  transition: border-color 0.16s ease;
}
.diary:hover {
  border-color: var(--ui-border-strong);
}
.diary__body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
  flex: 1;
}
.diary__title {
  font-size: var(--ui-font-size-small-13);
  font-weight: 400;
  color: var(--ui-ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.diary__meta {
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: var(--ui-font-size-tiny-11);
  color: var(--ui-muted);
}
.diary__tag {
  padding: 1px 6px;
  border-radius: 999px;
  font-size: var(--ui-font-size-tiny-10);
  font-style: normal;
  color: #6f57ad;
  background: color-mix(in srgb, #8b74c9 16%, transparent);
}
.diary__stamp {
  flex: none;
  padding: 3px 7px;
  border: 1px solid color-mix(in srgb, #c08a52 46%, transparent);
  border-radius: 50%;
  font-size: var(--ui-font-size-tiny-9);
  line-height: 1.1;
  color: color-mix(in srgb, #b07b42 82%, transparent);
  transform: rotate(-9deg);
}

/* 游历日记详情 */
.dview {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: grid;
  place-items: center;
  padding: 12px;
  background: rgb(28 20 12 / 56%);
  backdrop-filter: blur(3px);
}
.dview__card {
  display: grid;
  gap: 8px;
  width: min(430px, 100%);
  max-height: min(88dvh, calc(100dvh - 24px));
  overflow-y: auto;
  padding-block: 12px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface-solid);
  box-shadow: 0 22px 60px rgb(40 26 10 / 34%);
}
.dview__card > * {
  padding-inline: 12px;
}
.dview__head {
  display: flex;
  align-items: center;
  justify-content: center;
}
.dview__head h3 {
  font-size: var(--ui-font-size-large-15);
  font-weight: 400;
  letter-spacing: 1px;
  color: var(--ui-ink);
}
.dview__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
  padding-block-start: 8px;
  font-size: var(--ui-font-size-tiny-11);
  color: var(--ui-muted);
}
.dview__tag {
  padding: 1px 7px;
  border-radius: 999px;
  font-style: normal;
  color: var(--ui-ink);
  background: color-mix(in srgb, #8b74c9 16%, transparent);
}
.dview__text {
  font-size: var(--ui-font-size-small-13);
  line-height: 1.55;
  color: var(--ui-text);
  white-space: pre-wrap;
}
.dview__loot {
  display: grid;
  gap: 6px;
  padding-block-start: 8px;
}
.dview__loot h4 {
  font-size: var(--ui-font-size-tiny-12);
  font-weight: 400;
  color: var(--ui-ink);
}
.dview__loot ul {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  list-style: none;
}
.dview__loot li {
  display: flex;
  align-items: center;
  gap: 6px;
  min-block-size: 36px;
  padding: 3px 6px;
  border: 1px solid var(--ui-border);
  border-radius: 9px;
}
.dview__loot .dview__loot-icon {
  inline-size: 30px;
  block-size: 30px;
  border: 0;
  background: transparent;
}
.dview__loot-icon--postcard :deep(img) {
  inline-size: 100%;
  block-size: 100%;
  object-fit: contain;
}
.dview__loot small {
  flex: none;
  font-size: var(--ui-font-size-tiny-12);
  color: var(--ui-muted);
}
.dview__loot-empty {
  font-size: var(--ui-font-size-tiny-11);
  color: var(--ui-muted);
}
.dview__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-block-start: 8px;
}
.dview__foot > span {
  font-size: var(--ui-font-size-tiny-11);
  color: var(--ui-muted);
}
b, strong, h2, h3, h4, h5, dt, button { font-weight: 400; }
</style>
