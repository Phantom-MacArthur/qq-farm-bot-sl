<script setup lang="ts">
import TravelItemIcon from './TravelItemIcon.vue'
import type { TravelActivityDto, TravelCardDto, TravelCardHolderDto, TravelCollectionDto, TravelDiaryDto } from '@/stores/travel'
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { travelAsset } from './assets'

const props = defineProps<{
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
}>()

/** 旅行纪念两个分册：明信片册 / 文创藏品（游戏里就是这两个 tab） */
const tab = ref<'cards' | 'collections'>('cards')
const rewardsDialog = ref<HTMLDialogElement | null>(null)
const fragmentsDialog = ref<HTMLDialogElement | null>(null)
const rewards = computed(() => props.activity?.collection.rewards ?? [])
/** 点开的明信片：只存 id，详情从最新 activity 里取，解锁成功后能立刻变成「已收录」 */
const pickedCardId = ref('')
/** 点开的藏品：详情弹层（描述 + 效果 + 获取途径） */
const pickedCollection = ref<TravelCollectionDto | null>(null)
function openCard(card: TravelCardDto) {
  pickedCardId.value = card.id
  pickedCollection.value = null
  // 每张卡只查一次好友持卡，缓存由 store 持有
  if (!props.cardHolders?.[card.id])
    emit('load-holders', card.id)
}
function openCollection(item: TravelCollectionDto) {
  pickedCollection.value = item
  pickedCardId.value = ''
}
/** 点开的游历日记：存下标，配合 diaries 做上一封/下一封 */
const diaryIndex = ref(-1)
const diaries = computed<TravelDiaryDto[]>(() => props.activity?.diaries ?? [])
function openDiary(index: number) {
  diaryIndex.value = index
  pickedCardId.value = ''
  pickedCollection.value = null
}
function stepDiary(step: number) {
  const next = diaryIndex.value + step
  if (next >= 0 && next < diaries.value.length)
    diaryIndex.value = next
}
function closeDetail() {
  pickedCardId.value = ''
  pickedCollection.value = null
  diaryIndex.value = -1
}
function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape')
    closeDetail()
}
onMounted(() => window.addEventListener('keydown', onKeydown))
onUnmounted(() => window.removeEventListener('keydown', onKeydown))
/** 加载失败的卡面回落到首字水印，避免出现裂图 */
const failedCards = ref(new Set<string>())
function markFailed(id: string) {
  failedCards.value = new Set(failedCards.value).add(id)
}
/** 日记顶部的官方场景插画：extraRes 的 petTravelRecord/topBg（小狗、行李箱、车站） */
const DIARY_ART = travelAsset('img_petTravelRecord_topBg')
/**
 * 奖励图标是服务端 itemDto 给的完整 URL（/game-config/seed_images_named/...），
 * 不是 travelAsset 的图名；个别道具没有图标文件，加载失败就回落成首字文字牌。
 */
const failedLoot = ref(new Set<string>())
function lootKey(item: { id: string }, index: number) {
  return `${item.id}-${index}`
}
function markLootFailed(item: { id: string }, index: number) {
  failedLoot.value = new Set(failedLoot.value).add(lootKey(item, index))
}

const cards = computed<TravelCardDto[]>(() => props.activity?.collection.cards ?? [])
const pickedCard = computed<TravelCardDto | null>(() => (
  pickedCardId.value ? cards.value.find(card => card.id === pickedCardId.value) ?? null : null
))
const pickedDiary = computed<TravelDiaryDto | null>(() => diaries.value[diaryIndex.value] ?? null)
/** 日记时间：服务端给 Unix 秒，按浏览器本地时区显示成 2026.12.11 18:20 */
function diaryTime(ts: number) {
  if (!ts)
    return ''
  const date = new Date(ts * 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}.${pad(date.getMonth() + 1)}.${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}
const collections = computed(() => props.activity?.collections ?? [])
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
const holdersLoading = computed(() => !!props.pending?.cardHolders)
const unlocking = computed(() => !!props.pending?.unlockCard)

/** 好友头像占位色：按 uid 取一个稳定色，列表里不至于全一个样 */
const HOLDER_TONES = ['#8a7cb8', '#5f9a86', '#cf8b3f', '#c1605a', '#6a8fb8']
function holderTone(uid: string) {
  const sum = String(uid).split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0)
  return HOLDER_TONES[sum % HOLDER_TONES.length]
}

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
  if (!card.cost)
    return 0
  return Math.min(100, Math.round((fragmentCount.value / card.cost) * 100))
}
function unlockLabel(card: TravelCardDto) {
  if (card.owned)
    return '已收录'
  if (!card.cost)
    return '不可解锁'
  if (fragmentCount.value < card.cost)
    return `还差 ${card.cost - fragmentCount.value} 个碎片`
  return `解锁（${card.cost} 碎片）`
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
  const initial = card.name.slice(0, 1)
  return {
    '--card-tone': `var(--chuanshu-${tone(card)})`,
    '--card-initial': `"${initial}"`,
  }
}

function stars(count: number) {
  return '★'.repeat(Math.max(1, Math.min(5, count || 1)))
}
</script>

<template>
  <div class="memory">
    <!-- 游历日记拆成独立 tab 后的专属视图；详情弹层在底部共用 -->
    <div v-if="section === 'diary'" class="memory__diary">
      <aside class="memory__side">
        <section class="panel">
          <header class="panel__head panel__head--tight">
            <div class="panel__title">
              <h3>游历日记</h3>
            </div>
            <span class="panel__count">{{ diaries.length }} 条</span>
          </header>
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
          @click="rewardsDialog?.showModal()"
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
              <span v-else class="card__watermark" />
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
            :class="{ 'collect--owned': item.owned }"
            :style="item.rarityColor ? { '--collect-tone': `#${item.rarityColor}` } : null"
            role="button"
            tabindex="0"
            @click="openCollection(item)"
            @keydown.enter="openCollection(item)"
            @keydown.space.prevent="openCollection(item)"
          >
            <div class="collect__art">
              <img v-if="item.image" :src="travelAsset(item.image)" alt="" loading="lazy">
              <span v-else class="collect__mark">藏</span>
            </div>
            <b class="collect__name">{{ item.name }}</b>
            <small class="collect__state">{{ item.owned ? (item.count > 1 ? `已收录 ×${item.count}` : '已收录') : '未收集' }}</small>
          </article>
        </div>
        <div v-else class="empty">
          还没有藏品数据
        </div>
    </section>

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
              <small>{{ row.state === 'claimable' ? '可领取' : '未达成' }}</small>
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
      <div v-if="pickedCard || pickedCollection" class="sview" @click.self="closeDetail">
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
            <span v-else class="collect__mark">片</span>
            <span class="sview__star">{{ stars(pickedCard.star) }}</span>
          </div>
          <div class="sview__body">
            <div class="sview__tags">
              <span class="sview__tag">{{ pickedCard.city || '四川' }}</span>
              <span class="sview__tag sview__tag--soft">{{ pickedCard.owned ? '已收录' : '未收录' }}</span>
            </div>
            <h3>{{ pickedCard.name }}</h3>
            <p class="sview__desc">
              {{ pickedCard.desc || '这张明信片还没有配文案。' }}
            </p>

            <!-- 碎片进度：碎片是「卡牌碎片·川蜀」这一种通用道具，任意卡共用；
                 所以每张卡看到的是同一个持有数，左边写清「解锁这张卡要多少」。
                 已收录的卡不再显示这一块——否则「持有 1 / 解锁需 20」会被读成这张卡还差多少。 -->
            <div v-if="!pickedCard.owned" class="frag">
              <div class="frag__head">
                <span title="通用碎片，所有明信片共用">卡牌碎片 · 川蜀</span>
                <span><b>持有 {{ fragmentCount }}</b> / 解锁需 {{ pickedCard.cost || '—' }}</span>
              </div>
              <div class="frag__bar">
                <i :style="{ width: `${fragPercent(pickedCard)}%` }" :class="{ 'frag__fill--ok': canUnlock(pickedCard) }" />
              </div>
            </div>

            <div class="acts">
              <button
                type="button"
                class="act act--main"
                :disabled="!canUnlock(pickedCard) || unlocking"
                @click="emit('unlock-card', pickedCard.id)"
              >
                {{ unlocking ? '解锁中…' : unlockLabel(pickedCard) }}
              </button>
              <!-- 索要要选好友后由游戏内发出，抓包还没拿到提交方法，先置灰避免误发 -->
              <button
                type="button"
                class="act act--ghost"
                disabled
                aria-describedby="travel-card-ask-note"
              >
                索要{{ quota ? `（余 ${quota.askLeft}）` : '' }}
              </button>
              <small id="travel-card-ask-note">索要功能暂未开放</small>
            </div>

            <!-- 好友持卡：谁有这张卡，索要前先看这里。
                 2026-12-12 实测：40 张卡都返回同一批 23 人、每人 count 恒为 1，
                 服务端明显没按卡区分「持有几张」，所以这里不再展示 ×N（会误导成「每人只有 1 张」）。 -->
            <div class="holders">
              <div class="holders__head">
                <span>好友持卡</span>
                <b v-if="!holdersLoading">{{ holders.length }} 人</b>
                <b v-else>查询中…</b>
              </div>
              <ul v-if="holders.length" class="holders__list">
                <li v-for="row in holders" :key="row.uid" class="holders__row">
                  <span class="holders__avatar" :style="{ background: holderTone(row.uid) }">{{ holderName(row.uid).slice(0, 1) }}</span>
                  <span class="holders__name">{{ holderName(row.uid) }}</span>
                  <span class="holders__count">持卡</span>
                </li>
              </ul>
              <p v-else-if="!holdersLoading" class="holders__empty">
                暂时没有好友持有这张明信片
              </p>
            </div>

            <p class="sview__quota">
              今日还可赠送 {{ quota?.giveLeft ?? '—' }} · 索要 {{ quota?.askLeft ?? '—' }}
            </p>
          </div>
        </div>

        <div v-else-if="pickedCollection" class="sview__card" role="dialog" aria-modal="true" :aria-label="pickedCollection.name">
          <button type="button" class="sview__close" aria-label="关闭" @click="closeDetail">
            ×
          </button>
          <div
            class="sview__art"
            :style="pickedCollection.rarityColor ? { '--collect-tone': `#${pickedCollection.rarityColor}` } : null"
          >
            <img v-if="pickedCollection.image" :src="travelAsset(pickedCollection.image)" alt="">
            <span v-else class="collect__mark">藏</span>
            <span class="sview__star">{{ stars(pickedCollection.rarity) }}</span>
          </div>
          <div class="sview__body">
            <div class="sview__tags">
              <span class="sview__tag">{{ pickedCollection.series || '蜀不胜数' }}</span>
              <span class="sview__tag sview__tag--soft">{{ pickedCollection.owned ? '已收录' : '未收集' }}</span>
            </div>
            <h3>{{ pickedCollection.name }}</h3>
            <p v-if="pickedCollection.effectDesc" class="sview__effect">
              {{ pickedCollection.effectDesc }}
            </p>
            <p class="sview__desc">
              {{ pickedCollection.desc || '暂无藏品描述。' }}
            </p>
            <dl class="sview__rows">
              <div>
                <dt>获取途径</dt>
                <dd>{{ pickedCollection.wayDesc || '川蜀旅途中随机获得' }}</dd>
              </div>
              <div>
                <dt>陈列位置</dt>
                <dd>珍藏室 · {{ pickedCollection.series || '蜀不胜数' }}系列</dd>
              </div>
              <div v-if="pickedCollection.owned">
                <dt>持有数量</dt>
                <dd>{{ pickedCollection.count }} 件</dd>
              </div>
            </dl>
          </div>
        </div>
      </div>
    </Teleport>
    </template>

    <!-- 游历日记详情：正文 + 本次收获 + 上一封/下一封（游戏里就是翻页的结算单） -->
    <Teleport to="body">
      <div v-if="pickedDiary" class="dview" @click.self="closeDetail">
        <div class="dview__card" role="dialog" aria-modal="true" aria-label="游历日记">
          <div class="dview__art">
            <img :src="DIARY_ART" alt="宠物们带着行囊在车站等候出发">
          </div>
          <button type="button" class="dview__close" aria-label="关闭" @click="closeDetail">
            ×
          </button>
          <header class="dview__head">
            <h3>游历日记</h3>
          </header>
          <div class="dview__meta">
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
          <div class="dview__loot">
            <h4>本次收获</h4>
            <ul v-if="pickedDiary.rewards.length">
              <li v-for="(item, i) in pickedDiary.rewards" :key="lootKey(item, i)" :title="`${item.name || item.id} ×${item.count}`">
                <img
                  v-if="item.image && !failedLoot.has(lootKey(item, i))"
                  :src="item.image"
                  alt=""
                  loading="lazy"
                  @error="markLootFailed(item, i)"
                >
                <span v-else class="dview__loot-mark">{{ (item.name || item.id).slice(0, 1) }}</span>
                <b>{{ item.name || item.id }}</b>
                <small>×{{ item.count }}</small>
              </li>
            </ul>
            <p v-else class="dview__loot-empty">
              这一封没有记录奖励
            </p>
          </div>
          <footer class="dview__foot">
            <button type="button" :disabled="diaryIndex <= 0" @click="stepDiary(-1)">
              上一封
            </button>
            <span>{{ diaryIndex + 1 }} / {{ diaries.length }}</span>
            <button type="button" :disabled="diaryIndex >= diaries.length - 1" @click="stepDiary(1)">
              下一封
            </button>
          </footer>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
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
  font-size: 12px;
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
  font-size: 12px;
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
  font-size: 16px;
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
.panel__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}
.panel__head--tight {
  margin-bottom: 12px;
}
.memory__diary .panel,
.panel--collections {
  padding: 12px;
}
.panel__title h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 400;
  color: var(--ui-ink);
}
.panel__stat {
  display: flex;
  align-items: center;
  gap: 3px;
  color: var(--ui-muted);
}
.panel__stat b {
  font-size: 19px;
  font-weight: 400;
  color: var(--ui-ink);
}
.panel__stat i {
  font-style: normal;
  font-size: 12px;
}
.panel__stat span,
.panel__count {
  font-size: 12px;
  color: var(--ui-muted);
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
.card__watermark {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  font-size: 44px;
  font-weight: 400;
  color: color-mix(in srgb, var(--card-tone) 42%, transparent);
  content: '';
}
.card__watermark::after {
  content: var(--card-initial);
  letter-spacing: 2px;
  text-shadow: 0 2px 8px color-mix(in srgb, var(--card-tone) 26%, transparent);
}
.card__stars {
  position: absolute;
  top: 8px;
  right: 9px;
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 10px;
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
  align-items: flex-end;
  gap: 6px;
  padding: 9px 11px 11px;
  min-width: 0;
  white-space: nowrap;
  overflow-wrap: anywhere;
}
.card__meta b {
  flex: none;
  white-space: nowrap;
  font-size: 13px;
  color: var(--ui-ink);
}
.card__city {
  display: inline-flex;
  align-items: flex-end;
  min-height: 16px;
  flex: none;
  font-size: 11px;
  line-height: 16px;
  color: var(--ui-muted);
}
.card__state {
  display: inline-flex;
  align-items: flex-end;
  min-height: 16px;
  flex: none;
  gap: 4px;
  flex: none;
  color: var(--ui-subtle);
  margin-inline-start: auto;
  font-size: 11px;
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
  width: min(200px, calc(100% - 24px));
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
  font-size: 12px;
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
  gap: 10px;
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
.rewards__need small {
  font-size: inherit;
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
  font-size: 12.5px;
  color: var(--ui-ink);
}
.diary-empty p {
  margin: 0;
  font-size: 11px;
  color: var(--ui-subtle);
}
.empty {
  padding: 28px 12px;
  font-size: 12px;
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
.collect__mark {
  font-size: 22px;
  font-weight: 400;
  color: color-mix(in srgb, var(--collect-tone) 60%, var(--ui-subtle));
}
.collect__name {
  font-size: 12.5px;
  font-weight: 400;
  color: var(--ui-ink);
}
.collect__state {
  font-size: 10.5px;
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
.sview__close {
  position: absolute;
  top: 10px;
  right: 10px;
  z-index: 2;
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border: 1px solid var(--ui-border);
  border-radius: 50%;
  font-size: 17px;
  line-height: 1;
  color: var(--ui-muted);
  background: color-mix(in srgb, var(--ui-surface-solid) 82%, transparent);
  cursor: pointer;
}
.sview__close:hover {
  color: var(--ui-ink);
  border-color: var(--ui-border-strong);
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
  font-size: 11px;
  letter-spacing: 2px;
  color: #fff;
  background: color-mix(in srgb, var(--collect-tone) 78%, #000 8%);
}
.sview__body {
  display: flex;
  flex-direction: column;
  gap: 8px;
  flex: 1;
  min-width: 0;
  padding: 22px 22px 20px;
  overflow-y: auto;
}
.sview__tags {
  display: flex;
  gap: 6px;
}
.sview__tag {
  padding: 2px 9px;
  border-radius: 999px;
  font-size: 10.5px;
  color: color-mix(in srgb, var(--collect-tone) 86%, #000 10%);
  background: color-mix(in srgb, var(--collect-tone) 14%, transparent);
}
.sview__tag--soft {
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
}
.sview__body h3 {
  margin: 2px 0 0;
  font-size: 19px;
  font-weight: 400;
  color: var(--ui-ink);
  letter-spacing: 0.5px;
}
.sview__effect {
  margin: 0;
  font-size: 12px;
  font-weight: 400;
  color: color-mix(in srgb, var(--collect-tone) 78%, var(--ui-ink));
}
.sview__desc {
  margin: 2px 0 4px;
  font-size: 12.5px;
  line-height: 1.7;
  color: var(--ui-muted);
}
.sview__rows {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 10px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 11px;
  background: var(--ui-surface-soft);
}
.sview__rows > div {
  display: flex;
  align-items: baseline;
  gap: 10px;
}
.sview__rows dt {
  flex: none;
  width: 60px;
  font-size: 11px;
  color: var(--ui-subtle);
}
.sview__rows dd {
  margin: 0;
  font-size: 12px;
  color: var(--ui-ink);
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
.sview__card--card .sview__art {
  width: 232px;
  min-height: min(309px, calc(100dvh - 40px));
}
.sview__card--card .sview__body {
  gap: 12px;
  padding: 12px;
  font-size: 11.5px;
}
.sview__card--card .sview__body h3 {
  margin: 0;
  font-size: 16px;
}
.sview__card--card .sview__desc {
  margin: 0;
  font-size: inherit;
}
.sview__art--card img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  filter: none;
}
.sview__art--card.is-locked img {
  filter: grayscale(1) saturate(0.32) opacity(0.46);
}
.frag {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  flex: none;
  height: 25px;
  font-size: 10.5px;
}
.frag__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 4px;
  color: var(--ui-muted);
}
.frag__head b {
  font-size: inherit;
  font-variant-numeric: tabular-nums;
  color: var(--ui-primary);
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
  flex-wrap: wrap;
  gap: 12px;
}
.acts small {
  font-size: 10.5px;
  color: var(--ui-muted);
}
.act {
  flex: 1;
  padding: 9px 10px;
  border: 1px solid transparent;
  border-radius: 10px;
  font: inherit;
  font-size: 11.5px;
  font-weight: 400;
  cursor: pointer;
  transition: filter 0.15s ease;
}
.act--main {
  color: #fff;
  background: linear-gradient(135deg, #4e9b5f, #3c7d4b);
}
.act--main:hover:not(:disabled) {
  filter: brightness(1.06);
}
.act--main:disabled {
  color: var(--ui-subtle);
  background: var(--ui-surface-soft);
  border-color: var(--ui-border);
  cursor: not-allowed;
}
.act--ghost {
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
  border-color: var(--ui-border);
}
.act--ghost:disabled {
  opacity: 0.62;
  cursor: not-allowed;
}
.holders {
  padding: 9px 11px;
  border: 1px solid var(--ui-border);
  border-radius: 11px;
  background: var(--ui-surface-soft);
}
.holders__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  font-size: 11px;
  color: var(--ui-subtle);
}
.holders__head b {
  font-size: inherit;
  color: var(--ui-ink);
}
.holders__list {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin: 7px 0 0;
  padding: 0;
  list-style: none;
}
.holders__row {
  display: flex;
  align-items: center;
  gap: 7px;
}
.holders__avatar {
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  flex: none;
  border-radius: 50%;
  font-size: 10px;
  font-weight: 400;
  color: #fff;
}
.holders__name {
  flex: 1;
  min-width: 0;
  font-size: 11.5px;
  color: var(--ui-ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.holders__count {
  font-size: 11px;
  color: var(--ui-muted);
}
.holders__empty {
  margin: 7px 0 0;
  font-size: 11px;
  color: var(--ui-subtle);
}
.sview__quota {
  margin: 0;
  font-size: 10.5px;
  color: var(--ui-subtle);
}
@media (max-width: 640px) {
  .sview__card--card .sview__art {
    width: 100%;
    height: min(190px, 32dvh);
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
  font-size: 12.5px;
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
  font-size: 10.5px;
  color: var(--ui-muted);
}
.diary__tag {
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 9.5px;
  font-style: normal;
  color: #6f57ad;
  background: color-mix(in srgb, #8b74c9 16%, transparent);
}
.diary__stamp {
  flex: none;
  padding: 3px 7px;
  border: 1px solid color-mix(in srgb, #c08a52 46%, transparent);
  border-radius: 50%;
  font-size: 8.5px;
  line-height: 1.1;
  color: color-mix(in srgb, #b07b42 82%, transparent);
  transform: rotate(-9deg);
}

/* ── 游历日记详情（Teleport 到 body，用固定色） ───────────── */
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
  position: relative;
  display: grid;
  gap: 12px;
  width: min(430px, 100%);
  max-height: 88vh;
  overflow-y: auto;
  padding: 12px;
  border: 1px solid #e6d5b6;
  border-radius: 18px;
  background:
    radial-gradient(circle at 100% 0%, rgb(255 244 214 / 90%), transparent 46%),
    linear-gradient(180deg, #fffdf6, #fbf2df);
  box-shadow: 0 22px 60px rgb(40 26 10 / 34%);
}
/* 官方场景插画：铺满卡片顶部，底部用纸色渐变收口 */
.dview__art {
  position: relative;
  height: 126px;
  margin: -12px -12px 0;
  overflow: hidden;
  background: #f3dfba;
}
.dview__art img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center 58%;
}
.dview__art::after {
  content: '';
  position: absolute;
  inset: auto 0 0;
  height: 28px;
  background: linear-gradient(180deg, transparent, #fffdf6);
}
.dview__close {
  position: absolute;
  z-index: 2;
  top: 12px;
  right: 12px;
  width: 26px;
  height: 26px;
  border: none;
  border-radius: 50%;
  font-size: 16px;
  line-height: 1;
  color: #fff;
  background: #c0653f;
  cursor: pointer;
}
.dview__head {
  display: flex;
  align-items: center;
  justify-content: center;
  padding-bottom: 12px;
  border-bottom: 1px dashed #e3cfae;
}
.dview__head h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 400;
  letter-spacing: 1px;
  color: #7a5230;
}
.dview__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  font-size: 10.5px;
  color: #9b8464;
}
.dview__tag {
  padding: 1px 7px;
  border-radius: 999px;
  font-style: normal;
  color: #6f57ad;
  background: color-mix(in srgb, #8b74c9 16%, transparent);
}
.dview__text {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.9;
  color: #5b4a33;
  white-space: pre-wrap;
}
.dview__loot {
  padding-top: 12px;
  border-top: 1px dashed #e3cfae;
}
.dview__loot h4 {
  margin: 0 0 12px;
  font-size: 11.5px;
  font-weight: 400;
  color: #7a5230;
}
.dview__loot ul {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(112px, 1fr));
  gap: 12px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.dview__loot li {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 5px 7px;
  border-radius: 9px;
  background: #fff8e9;
  border: 1px solid #eddfc4;
}
.dview__loot img,
.dview__loot-mark {
  width: 24px;
  height: 24px;
  flex: none;
  border-radius: 6px;
  object-fit: contain;
  background: #f2e6cf;
}
/* 没有图标文件的道具用首字文字牌兜底，不出现裂图 */
.dview__loot-mark {
  display: grid;
  place-items: center;
  font-size: 11px;
  font-weight: 400;
  color: #8a6a43;
}
.dview__loot b {
  flex: 1;
  min-width: 0;
  font-size: 10.5px;
  font-weight: 400;
  color: #5b4a33;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dview__loot small {
  flex: none;
  font-size: 10px;
  color: #a08a6b;
}
.dview__loot-empty {
  margin: 0;
  font-size: 11px;
  color: #b39a76;
}
.dview__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-top: 12px;
  border-top: 1px dashed #e3cfae;
}
.dview__foot button {
  padding: 6px 16px;
  border: 1px solid #dcc6a2;
  border-radius: 999px;
  font-size: 11.5px;
  color: #7a5230;
  background: linear-gradient(180deg, #fffaf0, #f4e7cd);
  cursor: pointer;
}
.dview__foot button:disabled {
  color: #c3b39a;
  background: #f6efe1;
  cursor: not-allowed;
}
.dview__foot span {
  font-size: 10.5px;
  color: #a08a6b;
}
b, strong, h2, h3, h4, h5, dt, button { font-weight: 400; }
</style>
