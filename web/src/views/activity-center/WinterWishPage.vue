<script setup lang="ts">
import { NModal } from 'naive-ui/es/modal'
import { NPopover } from 'naive-ui/es/popover'
import { storeToRefs } from 'pinia'
import { computed, onMounted, ref, watch } from 'vue'
import ActivityHeader from '@/components/activity/ActivityHeader.vue'
import ActivityShell from '@/components/activity/ActivityShell.vue'
import CommerceItemImage from '@/components/commerce/CommerceItemImage.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import api from '@/api'
import { useAccountStore } from '@/stores/account'
import { useToastStore } from '@/stores/toast'
import { formatRewardAmount } from '@/utils/format-number'

const emit = defineEmits<{ back: [] }>()
const accountStore = useAccountStore()
const toast = useToastStore()
const { currentAccountId } = storeToRefs(accountStore)

type TabKey = 'wish' | 'shop' | 'share' | 'rules'

const activeTab = ref<TabKey>('wish')
const showOwnedRewards = ref(false)
const wishHistory = ref<Array<{
  id: string
  timestamp: number
  items: Array<{ id: string, image: string, name: string, count: number }>
}>>([])
const wishHistoryLoading = ref(false)
const wishHistoryError = ref(false)
let wishHistoryRequest = 0
const wishHistoryTime = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'medium' })
const data = ref<any>(null)
const loading = ref(false)
const error = ref('')
const notice = ref('')
const pending = ref<Record<string, boolean>>({})
const logs = ref<any[]>([])
const logsLoading = ref(false)
const logsTab = ref(0)
const logsLoaded = ref(false)
const shareCode = ref('')
const resolveCode = ref('')
const resolveBusy = ref(false)
const resolveOutcome = ref<any>(null)
const copiedCode = ref('')

const tabs: Array<{ key: TabKey, label: string, icon: string }> = [
  { key: 'wish', label: '雪乡祈愿', icon: '❄' },
  { key: 'shop', label: '兑换商店', icon: '✦' },
  { key: 'share', label: '有福同享', icon: '❤' },
  { key: 'rules', label: '活动规则', icon: '?' },
]

function accountId() {
  return String(currentAccountId.value || '')
}

function headers() {
  return { 'x-account-id': accountId(), skipErrorToast: true } as any
}

function unwrap(response: any) {
  const body = response?.data
  if (body?.ok === false) {
    const err = new Error(body.error || body.message || '操作失败') as Error & { code?: string }
    err.code = body.errorCode || body.error_code || body.code
    throw err
  }
  return body?.data !== undefined ? body.data : body
}

function errorText(err: any) {
  if (!err) return '操作失败'
  if (typeof err === 'string') return err
  return String(err.response?.data?.error || err.response?.data?.message || err.message || '操作失败')
}

function remainingText() {
  const start = Number(data.value?.startTime || 0)
  const end = Number(data.value?.endTime || 0)
  if (!start || !end) return ''
  const fmt = (sec: number) => {
    const date = new Date(sec * 1000)
    return `${date.getMonth() + 1}/${date.getDate()}`
  }
  return `${fmt(start)}—${fmt(end)}`
}

const wish = computed(() => data.value?.wish || null)
const shop = computed(() => data.value?.shop || null)
const share = computed(() => data.value?.share || null)
const randomDrop = computed<any[]>(() => data.value?.randomDrop || [])
const ticketIcon = computed(() => wish.value?.ticketImage || '/activity-assets/winter-wish/icon_skinLottery_ticket.png')
const stardustIcon = computed(() => wish.value?.stardustImage || shop.value?.currencies?.[0]?.image || '/activity-assets/winter-wish/icon_skinLottery_storeCost.png')

const headerCurrency = computed(() => activeTab.value === 'shop'
  ? { name: '星尘', image: stardustIcon.value, count: shop.value?.currencies?.[0]?.count ?? wish.value?.stardustBalance }
  : { name: '祈愿券', image: ticketIcon.value, count: wish.value?.ticketBalance })

const normalPoolGroups = computed(() => {
  const entries = (wish.value?.pool?.normal || [])
  const map = new Map<number, any[]>()
  for (const row of entries) {
    const list = map.get(row.rarity) || []
    list.push(row)
    map.set(row.rarity, list)
  }
  return [...map.entries()].sort((a, b) => b[0] - a[0]).map(([rarity, rows]) => ({ rarity, rows }))
})

const specialPool = computed(() => (wish.value?.pool?.special || []))

const specialPercent = computed(() => {
  const progress = Number(wish.value?.specialProgress ?? 0)
  return Math.max(0, Math.min(100, (progress % 10) * 10))
})

const drawDisabledReason = computed(() => {
  if (!data.value) return '活动数据未加载'
  if (!data.value.active) return '活动未开放或已结束'
  if (!wish.value) return '祈愿数据不可用'
  if (wish.value.dailyLimit > 0 && wish.value.dailyWishCount >= wish.value.dailyLimit) return '今日祈愿次数已达上限'
  if (wish.value.ticketBalance < 10) return '祈愿券不足（单抽需 10 张）'
  return ''
})

const drawTenDisabledReason = computed(() => {
  if (!data.value) return '活动数据未加载'
  if (!data.value.active) return '活动未开放或已结束'
  if (!wish.value) return '祈愿数据不可用'
  if (wish.value.dailyLimit > 0 && wish.value.dailyWishCount >= wish.value.dailyLimit) return '今日祈愿次数已达上限'
  if (wish.value.ticketBalance < 100) return '祈愿券不足（十连需 100 张）'
  if (wish.value.dailyLimit > 0 && Number(wish.value.dailyRemaining ?? 0) < 10) return '今日剩余祈愿次数不足 10 次'
  return ''
})

const availableShareGifts = computed(() => (share.value?.itemLinks || []).filter((row: any) => {
  const limit = Number(row.claimLimit || 0)
  return (!limit || Number(row.claimedCount || 0) < limit) && row.itemUid && String(row.itemUid) !== '0'
}))

const shareDisabledReason = computed(() => {
  if (!data.value) return '活动数据未加载'
  if (!data.value.active) return '活动未开放或已结束'
  if (!share.value) return '分享数据不可用'
  if (!availableShareGifts.value.length) return '暂无可分享的有福同享礼包，每购买 50 张祈愿券可获得 1 个'
  return ''
})

function rarityClass(rarity: number) {
  if (rarity >= 5) return 'rarity-5'
  if (rarity === 4) return 'rarity-4'
  if (rarity === 3) return 'rarity-3'
  return 'rarity-1'
}

function rarityStars(rarity: number) {
  return '★'.repeat(Math.max(1, Math.min(5, Number(rarity) || 1)))
}

async function refresh() {
  if (!accountId()) return
  loading.value = true
  error.value = ''
  try {
    const response = await api.get('/api/activity-center/winter-wish', { headers: headers() } as any)
    data.value = unwrap(response)
    if (activeTab.value === 'share' && !logsLoaded.value) void loadLogs()
  } catch (err: any) {
    error.value = errorText(err)
  } finally {
    loading.value = false
  }
}

async function drawWish(count: number) {
  const id = accountId()
  if (!id || pending.value.draw) return
  pending.value = { ...pending.value, draw: true }
  error.value = ''
  notice.value = ''
  try {
    const response = await api.post('/api/activity-center/winter-wish/draw', { count }, { headers: headers() } as any)
    if (id !== accountId()) return
    const result = unwrap(response)
    if (showOwnedRewards.value) void openWishHistory()
    const rewards = new Map<string, number>()
    for (const item of [...(result.rewards || []), ...(result.dropRewards || [])])
      rewards.set(item.name, (rewards.get(item.name) || 0) + Number(item.count))
    const names = Array.from(rewards, ([name, quantity]) => `${name}×${quantity}`)
    toast.success(names.length ? `祈愿获得 ${names.join('、')}` : '祈愿完成', 5000)
    if (result.activity) data.value = result.activity
    else await refresh()
  } catch (err: any) {
    error.value = errorText(err)
  } finally {
    pending.value = { ...pending.value, draw: false }
  }
}

async function openWishHistory() {
  if (!accountId()) return
  const request = ++wishHistoryRequest
  showOwnedRewards.value = true
  wishHistoryLoading.value = true
  wishHistoryError.value = false
  try {
    const response = await api.get('/api/activity-center/winter-wish/history', { headers: headers() })
    if (request !== wishHistoryRequest) return
    const records = unwrap(response)
    if (!Array.isArray(records)) throw new Error('祈愿记录读取失败')
    wishHistory.value = records
  } catch {
    if (request === wishHistoryRequest) wishHistoryError.value = true
  } finally {
    if (request === wishHistoryRequest) wishHistoryLoading.value = false
  }
}

async function exchangeGoods(goods: any) {
  const key = `exchange:${goods.id}`
  if (!accountId() || pending.value[key]) return
  pending.value = { ...pending.value, [key]: true }
  error.value = ''
  notice.value = ''
  try {
    const response = await api.post('/api/activity-center/winter-wish/exchange', { goodsId: goods.id, count: 1 }, { headers: headers() } as any)
    const result = unwrap(response)
    if (result.activity) data.value = result.activity
    else await refresh()
    notice.value = result.message || `兑换成功：${goods.name}`
  } catch (err: any) {
    error.value = errorText(err)
  } finally {
    pending.value = { ...pending.value, [key]: false }
  }
}

async function operateShare(action: 'share' | 'milestones') {
  const key = `share:${action}`
  if (!accountId() || pending.value[key]) return
  pending.value = { ...pending.value, [key]: true }
  error.value = ''
  notice.value = ''
  try {
    const response = await api.post(`/api/activities/share-reward/2026122204/${action}`, {}, { headers: headers() } as any)
    const result = unwrap(response)
    const names = (result?.rewards || []).map((item: any) => `${item.name}×${item.count}`)
    if (action === 'share') {
      const code = String(result?.result?.shareCode || '')
      if (code) shareCode.value = code
      notice.value = code ? '已生成分享码，复制发给好友即可领取' : '已生成有福同享礼包分享，好友领取后可获得福气值'
    } else {
      notice.value = names.length ? `领取成功：${names.join('、')}` : '领取成功'
    }
    await refresh()
    await loadLogs()
  } catch (err: any) {
    error.value = errorText(err)
  } finally {
    pending.value = { ...pending.value, [key]: false }
  }
}

async function claimFriendShare() {
  const code = resolveCode.value.trim()
  if (!accountId() || resolveBusy.value) return
  if (!code) {
    error.value = '请输入好友分享码'
    return
  }
  resolveBusy.value = true
  error.value = ''
  notice.value = ''
  try {
    const response = await api.post('/api/activities/share-reward/2026122204/resolve', { code }, { headers: headers() } as any)
    const result = unwrap(response)
    const detail = result?.result || {}
    const message = String(result?.message || detail.message || '已提交领取')
    resolveOutcome.value = {
      message,
      result: detail.result,
      host: detail.host || null,
      rewards: result?.rewards || [],
      daily: detail.daily || null,
      grantedScore: detail.grantedScore || 0,
    }
    notice.value = message
    resolveCode.value = ''
    if (result.activity) data.value = result.activity
    else await refresh()
    await loadLogs()
  } catch (err: any) {
    error.value = errorText(err)
  } finally {
    resolveBusy.value = false
  }
}

function selectAll(event: Event) {
  const el = event.target as HTMLInputElement | null
  el?.select()
}

async function copyText(value: string, key = '') {
  const text = String(value || '').trim()
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const el = document.createElement('textarea')
    el.value = text
    el.style.position = 'fixed'
    el.style.opacity = '0'
    document.body.appendChild(el)
    el.select()
    try { document.execCommand('copy') } catch {}
    document.body.removeChild(el)
  }
  copiedCode.value = key || text
  notice.value = '分享码已复制，发给好友即可领取'
  window.setTimeout(() => {
    if (copiedCode.value === (key || text)) copiedCode.value = ''
  }, 1800)
}

async function loadLogs(tab = logsTab.value) {
  if (!accountId() || logsLoading.value) return
  logsTab.value = tab
  logsLoading.value = true
  try {
    const response = await api.post('/api/activities/share-reward/2026122204/logs', { tab }, { headers: headers() } as any)
    const result = unwrap(response)
    logs.value = result?.result?.logs || []
    logsLoaded.value = true
  } catch (err: any) {
    error.value = errorText(err)
  } finally {
    logsLoading.value = false
  }
}

function switchTab(tab: TabKey) {
  activeTab.value = tab
  if (tab === 'share' && !logsLoaded.value) void loadLogs()
}

function formatTime(sec: any) {
  const n = Number(sec || 0)
  if (!n) return ''
  const date = new Date(n < 1e12 ? n * 1000 : n)
  return `${date.getMonth() + 1}/${date.getDate()} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

function milestoneStateText(state: number) {
  if (state === 3) return '已领取'
  if (state === 2) return '可领取'
  return '未达成'
}

function percent(value: number) {
  return `${(Number(value || 0) * 100).toFixed(value >= 0.01 ? 1 : 2)}%`
}

onMounted(refresh)
watch(currentAccountId, () => {
  wishHistoryRequest++
  wishHistory.value = []
  showOwnedRewards.value = false
  data.value = null
  logs.value = []
  logsLoaded.value = false
  logsTab.value = 0
  shareCode.value = ''
  resolveCode.value = ''
  resolveOutcome.value = null
  void refresh()
})
</script>

<template>
  <ActivityShell class="winter-wish-shell" theme="day">
    <div class="activity-center winter-wish">
      <ActivityHeader
        :title="data?.title || '雪乡围炉'"
        :remaining="remainingText()"
        :balance="String(headerCurrency.count ?? '--')"
        :currency-image="headerCurrency.image"
        :currency-name="headerCurrency.name"
        :loading="loading"
        follow-theme
        show-refresh
        show-refresh-label
        toast-anchor
        @back="emit('back')"
        @refresh="refresh"
      >
        <template #before-refresh>
          <BaseButton v-if="data && activeTab === 'wish'" variant="secondary" size="sm" @click="openWishHistory">
            <span class="i-carbon-task" aria-hidden="true" />
            祈愿记录
          </BaseButton>
        </template>
      </ActivityHeader>

      <div v-if="!currentAccountId" class="activity-state detail-state">
        <strong>请先选择账号</strong><span>活动数据按当前账号加载</span>
      </div>
      <div v-else-if="loading && !data" class="activity-state detail-state">
        <div class="activity-spinner" /><strong>正在加载雪乡围炉活动</strong>
      </div>
      <div v-else-if="data" class="wish-page">
        <nav class="page-card-surface wish-tabs" role="tablist">
          <BaseButton
            v-for="tab in tabs"
            :key="tab.key"
            size="sm"
            class="wish-tab" :class="{ 'wish-tab--draw': tab.key === 'wish' }"
            role="tab"
            :aria-selected="activeTab === tab.key"
            :variant="activeTab === tab.key ? 'primary' : 'secondary'"
            @click="switchTab(tab.key)"
          >
            <span class="wish-tabs__icon">{{ tab.icon }}</span>{{ tab.label }}
          </BaseButton>
        </nav>

        <div v-if="error || notice" class="wish-banner" :class="{ success: notice && !error }" role="status">
          <span>{{ error || notice }}</span>
          <BaseButton v-if="error" size="sm" :disabled="loading" @click="refresh" variant="secondary">重试</BaseButton>
        </div>

        <main class="wish-content" :class="{ 'wish-draw-content': activeTab === 'wish' }">
          <!-- 祈愿 -->
          <template v-if="activeTab === 'wish'">
            <section class="page-card-surface wish-panel wish-console">
              <div class="wish-ribbon">
                <span>雪乡祈愿</span>
              </div>
              <div class="wish-console__body">
                <div class="wish-stats">
                  <div class="wish-stat">
                    <span>每日祈愿</span>
                    <strong>{{ wish?.dailyWishCount ?? 0 }}<small>/{{ wish?.dailyLimit || '不限' }}</small></strong>
                  </div>
                  <div class="wish-stat">
                    <span>累计祈愿</span>
                    <strong>{{ wish?.totalWishCount ?? 0 }}</strong>
                  </div>
                  <div class="wish-stat">
                    <span>我的祈愿券</span>
                    <strong><img :src="ticketIcon" alt="">{{ wish?.ticketBalance ?? 0 }}</strong>
                  </div>
                </div>

                <div class="special-progress">
                  <div class="special-progress__track">
                    <div class="special-progress__bar" :style="{ width: `${specialPercent}%` }" />
                  </div>
                  <span class="special-progress__count">{{ wish?.specialProgress ?? 0 }}/10</span>
                  <NPopover trigger="click" placement="top-end">
                    <template #trigger>
                      <button type="button" class="ui-info-button" aria-label="特殊祈愿说明">
                        <span class="i-carbon-information" aria-hidden="true" />
                      </button>
                    </template>
                    <span class="ui-text-tiny-12">每累计祈愿 10 次，额外赠送 1 次特殊祈愿</span>
                  </NPopover>
                </div>

                <div class="wish-actions">
                  <BaseButton
                    v-for="option in [{ count: 1, cost: 10, reason: drawDisabledReason }, { count: 10, cost: 100, reason: drawTenDisabledReason }]"
                    :key="option.count"
                    size="sm"
                    variant="primary"
                    class="goods-card__purchase wish-action"
                    :disabled="!!option.reason || pending.draw"
                    :title="option.reason || `消耗祈愿券 ×${option.cost}`"
                    @click="drawWish(option.count)"
                  >
                    <span>祈愿 {{ option.count }} 次</span>
                    <CommerceItemImage :src="ticketIcon" alt="祈愿券" size="sm" />
                    <span>{{ option.cost }}</span>
                  </BaseButton>
                </div>
                <p v-if="pending.draw" class="wish-pending">正在进行祈愿，请稍候…</p>
                <p v-else-if="drawDisabledReason" class="wish-reason">{{ drawDisabledReason }}</p>
                <p v-else class="wish-rule-tip">
                  未使用的祈愿券活动结束后保留，可下期继续使用。
                </p>
              </div>
            </section>

            <section class="page-card-surface wish-panel">
              <div class="wish-ribbon"><span>祈愿奖池</span></div>
              <div v-for="group in normalPoolGroups" :key="group.rarity" class="pool-group">
                <h4 class="pool-title" :class="rarityClass(group.rarity)">
                  <span class="pool-title__stars">{{ rarityStars(group.rarity) }}</span>
                  {{ group.rarity }} 星奖励
                </h4>
                <div class="reward-grid">
                  <div v-for="row in group.rows" :key="row.goodsId" class="reward-card" :class="rarityClass(row.rarity)">
                    <div class="reward-card__icon">
                      <img v-if="row.reward?.image" :src="row.reward.image" alt="">
                      <span v-else>{{ String(row.reward?.name || '?').slice(0, 1) }}</span>
                      <span class="reward-count">×{{ row.reward?.count || 1 }}</span>
                    </div>
                    <strong :title="row.reward?.name">{{ row.reward?.name || `物品 #${row.reward?.id}` }}</strong>
                    <small>{{ percent(row.probability) }}</small>
                  </div>
                </div>
              </div>
              <template v-if="specialPool.length">
                <h4 class="pool-title pool-title--special">✦ 特殊祈愿奖池（每累计 10 次额外赠送）</h4>
                <div class="reward-grid">
                  <div v-for="row in specialPool" :key="row.goodsId" class="reward-card special" :class="rarityClass(row.rarity)">
                    <div class="reward-card__icon">
                      <img v-if="row.reward?.image" :src="row.reward.image" alt="">
                      <span v-else>{{ String(row.reward?.name || '?').slice(0, 1) }}</span>
                      <span class="reward-count">×{{ row.reward?.count || 1 }}</span>
                    </div>
                    <strong :title="row.reward?.name">{{ row.reward?.name || `物品 #${row.reward?.id}` }}</strong>
                    <small>{{ percent(row.probability) }}</small>
                  </div>
                </div>
              </template>
            </section>

            <section v-if="randomDrop.length" class="page-card-surface wish-panel">
              <div class="wish-ribbon"><span>雪乡变异</span></div>
              <div v-for="row in randomDrop" :key="row.id" class="drop-row">
                <div class="drop-row__main">
                  <img v-if="row.gainItem?.image" :src="row.gainItem.image" alt="">
                  <div>
                    <strong :title="row.gainItem?.name">{{ row.gainItem?.name }} ×{{ row.gainItem?.count }}</strong>
                    <p :title="row.desc">{{ row.desc }}</p>
                  </div>
                </div>
                <span class="drop-count">今日 {{ row.dropCount }}/{{ row.dailyLimit }}</span>
              </div>
            </section>
          </template>

          <!-- 兑换商店 -->
          <template v-else-if="activeTab === 'shop'">
            <section v-if="shop?.goods?.length" class="goods-grid" aria-label="兑换商品" aria-live="polite">
              <article v-for="goods in shop.goods" :key="goods.id" class="goods-card">
                <h3 class="goods-card__name" :title="goods.desc ? `${goods.name} — ${goods.desc}` : goods.name">
                  {{ goods.name }}
                </h3>
                <div class="goods-card__rewards">
                  <span v-for="(item, index) in goods.items" :key="index" class="reward-chip" :title="item.name">
                    <CommerceItemImage :src="item.image" :alt="item.name" />
                    <b>×{{ item.count }}</b>
                  </span>
                </div>
                <div class="goods-card__meta">
                  <span v-if="goods.blockedByOwnership" class="commerce-limit">已拥有</span>
                  <span v-else-if="goods.limitReached" class="commerce-limit">已兑换</span>
                  <span v-else-if="goods.remaining != null" class="commerce-limit">限购 {{ goods.purchasedCount }}/{{ goods.purchaseLimit }}</span>
                  <span v-else class="commerce-limit">不限购</span>
                  <p v-if="goods.bonusNeed > 0 && goods.bonusRewards?.length" class="bonus-tip">
                    每兑换 {{ goods.bonusNeed }} 次赠送 {{ goods.bonusRewards.map((r: any) => `${r.name}×${r.count}`).join('、') }}（{{ goods.bonusProgress }}/{{ goods.bonusNeed }}）
                  </p>
                </div>
                <BaseButton
                  size="sm"
                  variant="primary"
                  class="goods-card__purchase"
                  :loading="pending[`exchange:${goods.id}`]"
                  :disabled="!goods.exchangeable || !goods.affordable"
                  :title="goods.blockedByOwnership ? '已拥有，不可重复兑换' : goods.limitReached ? '已达限购上限' : !goods.affordable ? '货币不足' : '兑换'"
                  :aria-label="`兑换 ${goods.name}`"
                  @click="exchangeGoods(goods)"
                >
                  <span v-for="(cost, index) in goods.costs" :key="index" class="goods-price" :title="cost.name">
                    <CommerceItemImage :src="cost.image || (String(cost.id) === '1055' ? stardustIcon : ticketIcon)" :alt="cost.name" size="sm" />
                    <span>{{ cost.count }}</span>
                  </span>
                  <span v-if="!goods.costs.length">兑换</span>
                </BaseButton>
              </article>
            </section>
            <p v-else class="logs-empty">暂无可兑换商品</p>
          </template>

          <!-- 有福同享 -->
          <template v-else-if="activeTab === 'share'">
            <section class="page-card-surface wish-panel share-panel">
              <header class="share-panel__head">
                <div class="share-panel__title">
                  <h3>分享礼包</h3>
                  <NPopover trigger="click" placement="bottom-start" :style="{ maxWidth: 'min(320px, calc(100vw - 32px))' }">
                    <template #trigger>
                      <button type="button" class="ui-info-button" aria-label="查看礼包分享规则">
                        <span class="i-carbon-information" aria-hidden="true" />
                      </button>
                    </template>
                    <ul class="share-help ui-text-tiny-12">
                      <li>每购买 50 张祈愿券可获得 1 个礼包。</li>
                      <li>好友领取后，你获得 1 点福气值，好友随机获得 1～3 张祈愿券。</li>
                      <li>单个礼包最多可被 5 位好友领取。</li>
                    </ul>
                  </NPopover>
                </div>
                <BaseButton
                  size="sm"
                  variant="primary"
                  :loading="pending['share:share']"
                  :disabled="!!shareDisabledReason"
                  :title="shareDisabledReason"
                  @click="operateShare('share')"
                >
                  生成分享码
                </BaseButton>
              </header>

              <div class="share-summary">
                <div class="share-stat"><span>福气值</span><strong>{{ share?.score ?? 0 }}</strong></div>
                <div class="share-stat">
                  <span>可分享礼包</span><strong>{{ availableShareGifts.length }}</strong>
                </div>
                <div class="share-stat">
                  <span>好友领取</span><strong>{{ share?.poolClaimedCount ?? 0 }}/{{ share?.poolClaimLimit ?? 0 }}</strong>
                </div>
              </div>

              <div v-if="shareCode" class="share-form">
                <input class="share-code-input" aria-label="我的分享码" readonly :value="shareCode" @focus="selectAll" />
                <BaseButton size="sm" variant="secondary" @click="copyText(shareCode, 'mine')">
                  {{ copiedCode === 'mine' ? '已复制' : '复制分享码' }}
                </BaseButton>
              </div>
            </section>

            <section class="page-card-surface wish-panel share-panel">
              <header class="share-panel__head">
                <div class="share-panel__title">
                  <h3>领取好友礼包</h3>
                  <NPopover trigger="click" placement="bottom-start">
                    <template #trigger>
                      <button type="button" class="ui-info-button" aria-label="查看好友礼包领取规则">
                        <span class="i-carbon-information" aria-hidden="true" />
                      </button>
                    </template>
                    <span class="ui-text-tiny-12">每人每日最多领取 {{ share?.claimLimit ?? 3 }} 次。</span>
                  </NPopover>
                </div>
                <span class="share-quota" :class="{ 'is-full': share?.canResolve === false }">
                  今日 {{ resolveOutcome?.daily?.claimedCount ?? share?.claimedCount ?? 0 }}/{{ resolveOutcome?.daily?.claimLimit ?? share?.claimLimit ?? 0 }}
                </span>
              </header>

              <form class="share-form" @submit.prevent="claimFriendShare">
                <input
                  v-model="resolveCode"
                  class="share-code-input"
                  type="text"
                  aria-label="好友分享码"
                  placeholder="输入好友分享码"
                  autocomplete="off"
                  spellcheck="false"
                >
                <BaseButton
                  type="submit"
                  size="sm"
                  variant="primary"
                  :loading="resolveBusy"
                  :disabled="!resolveCode.trim() || share?.canResolve === false"
                >
                  领取礼包
                </BaseButton>
              </form>
              <div
                v-if="resolveOutcome"
                class="share-result"
                :class="{
                  'is-success': resolveOutcome.result === 2,
                  'is-warn': resolveOutcome.result === 3 || resolveOutcome.result === 4,
                  'is-normal': resolveOutcome.result === 1 || resolveOutcome.result === 5,
                }"
              >
                <div class="share-result__head">
                  <span>{{ resolveOutcome.message }}</span>
                  <small v-if="resolveOutcome.host?.name">来自 {{ resolveOutcome.host.name }}</small>
                </div>
                <div v-if="(resolveOutcome.rewards || []).length" class="share-result__rewards">
                  <span v-for="(item, idx) in resolveOutcome.rewards" :key="idx" class="share-result__reward">
                    <img v-if="item.image" :src="item.image" alt="">
                    {{ item.name }}×{{ item.count }}
                  </span>
                </div>
              </div>
            </section>

            <section class="page-card-surface wish-panel share-panel">
              <header class="share-panel__head">
                <h3>福气值奖励</h3>
                <BaseButton
                  size="sm"
                  variant="primary"
                  :loading="pending['share:milestones']"
                  :disabled="!share?.canClaimMilestones"
                  @click="operateShare('milestones')"
                >
                  领取奖励
                </BaseButton>
              </header>
              <div class="milestone-grid">
                <div v-for="row in share?.milestones || []" :key="row.id" class="milestone-card" :class="{ claimed: row.state === 3, claimable: row.state === 2 }">
                  <span class="milestone-threshold">福气值 {{ row.threshold }}</span>
                  <div class="milestone-rewards">
                    <span v-for="(reward, idx) in row.rewards" :key="idx">
                      <img v-if="reward.image" :src="reward.image" alt="">
                      {{ reward.name }}×{{ reward.count }}
                    </span>
                  </div>
                  <small>{{ milestoneStateText(row.state) }}</small>
                </div>
              </div>
            </section>

            <section class="page-card-surface wish-panel share-panel">
              <div class="share-panel__head">
                <h3>领取记录</h3>
                <div class="logs-tabs">
                  <BaseButton size="sm" :variant="logsTab === 0 ? 'primary' : 'secondary'" @click="loadLogs(0)">我领取的</BaseButton>
                  <BaseButton size="sm" :variant="logsTab === 1 ? 'primary' : 'secondary'" @click="loadLogs(1)">我分享的</BaseButton>
                </div>
              </div>
              <p v-if="logsLoading" class="logs-empty">加载中…</p>
              <p v-else-if="!logs.length" class="logs-empty">暂无领取记录</p>
              <ul v-else class="logs-list">
                <li v-for="row in logs" :key="row.seq">
                  <span class="logs-actor">{{ row.actor?.name || '玩家' }}</span>
                  <span v-if="row.score" class="logs-score">福气值 +{{ row.score }}</span>
                  <BaseButton
                    v-if="logsTab === 1 && row.shareCode"
                    size="sm"
                    variant="secondary"
                    @click="copyText(row.shareCode, `log:${row.seq}`)"
                  >
                    {{ copiedCode === `log:${row.seq}` ? '已复制' : '复制分享码' }}
                  </BaseButton>
                  <time>{{ formatTime(row.created_at) }}</time>
                </li>
              </ul>
            </section>
          </template>

          <!-- 规则 -->
          <template v-else>
            <section class="page-card-surface wish-panel">
              <ul class="rule-list">
                <li v-for="(line, idx) in data.rules || []" :key="idx" :class="{ 'rule-heading': line.startsWith('【') }">{{ line }}</li>
              </ul>
              <p v-if="!(data.rules || []).length" class="logs-empty">暂无活动规则文本</p>
            </section>
          </template>
        </main>
      </div>
      <div v-else class="activity-state detail-state">
        <strong>活动数据加载失败</strong><span>{{ error || '请稍后重试' }}</span>
        <BaseButton size="sm" @click="refresh" variant="primary">重试</BaseButton>
      </div>
    </div>
    <NModal v-model:show="showOwnedRewards">
      <section class="reward-history page-card-surface" role="dialog" aria-modal="true" aria-label="祈愿记录">
        <header class="reward-history__titlebar panel-titlebar panel-titlebar--flush">
          <div class="reward-history__header">
            <h2>祈愿记录</h2>
            <button type="button" class="ui-close-button" aria-label="关闭" @click="showOwnedRewards = false">
              <span class="i-carbon-close" aria-hidden="true" />
            </button>
          </div>
        </header>
        <p v-if="wishHistoryLoading" class="reward-history__message" role="status">正在读取祈愿记录…</p>
        <p v-else-if="wishHistoryError" class="reward-history__message" role="status">
          祈愿记录读取失败
          <BaseButton variant="secondary" size="sm" @click="openWishHistory">重试</BaseButton>
        </p>
        <p v-else-if="!wishHistory.length" class="reward-history__message reward-history__message--empty">暂无祈愿记录</p>
        <ul v-else class="reward-history__list panel-list list-divider dialog-scroll">
          <li v-for="entry in wishHistory" :key="entry.id">
            <div class="reward-history__row">
              <span v-if="entry.items.length" class="reward-history__items">
                <span v-for="(item, index) in entry.items" :key="`${item.id}-${index}`" class="reward-history__item">
                  <img v-if="item.image" :src="item.image" alt="" width="18" height="18">
                  {{ item.name }} ×{{ formatRewardAmount(Number(item.id), item.count) }}
                </span>
              </span>
              <span v-else>暂无奖励明细</span>
              <time v-if="entry.timestamp > 0" :datetime="new Date(entry.timestamp).toISOString()">{{ wishHistoryTime.format(entry.timestamp) }}</time>
              <span v-else class="wish-rule-tip">时间未知</span>
            </div>
          </li>
        </ul>
      </section>
    </NModal>
  </ActivityShell>
</template>

<style scoped src="../../components/commerce/mall-goods.css"></style>

<style scoped src="../../components/reward-history.css"></style>

<style scoped>
.winter-wish-shell.activity-shell {
  font-family: inherit;
}
.winter-wish {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 12px;
  color: var(--ui-ink);
  background: var(--ui-bg);
  font-size: var(--ui-font-size-small-13);
}
.winter-wish :deep(.activity-header) {
  position: relative;
  flex: none;
  min-height: 48px;
  height: auto;
  padding: 8px 12px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface);
}
.winter-wish :deep(.activity-header h1) {
  font-size: var(--ui-font-size-medium-14);
}
.winter-wish :deep(.activity-header__back) {
  font-size: var(--ui-font-size-small-13);
}
.winter-wish :deep(.activity-header__balance) {
  border-radius: var(--ui-radius-control);
}
.winter-wish .detail-state {
  position: relative;
  inset: auto;
  flex: 1;
  min-height: 0;
}
.wish-page {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 12px;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--ui-border-strong) transparent;
}
.wish-page > * {
  flex-shrink: 0;
}
.wish-tabs {
  display: flex;
  gap: 8px;
  padding: 6px;
}
.wish-tab {
  flex: 1;
  min-width: 0;
}
.wish-tabs__icon {
  font-size: var(--ui-font-size-small-13);
  line-height: 1;
}
.wish-banner {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  padding: 12px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  color: var(--ui-danger);
  background: var(--ui-danger-soft);
  font-size: var(--ui-font-size-tiny-12);
}
.wish-banner.success {
  border-color: var(--ui-primary);
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}
.wish-content {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.wish-panel {
  position: relative;
  padding: 12px;
}
.wish-panel h3 {
  margin: 0 0 8px;
  color: var(--ui-ink);
  font-size: var(--ui-font-size-small-13);
}
.wish-ribbon {
  margin-bottom: 12px;
  color: var(--ui-ink);
  font-size: var(--ui-font-size-small-13);
  font-weight: 700;
}
.wish-console__body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.wish-stats {
  display: grid;
  grid-template-columns: repeat(3, minmax(8rem, 1fr));
  gap: 10px;
  overflow-x: auto;
}
.wish-stat {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 6px 8px;
  white-space: nowrap;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface-soft);
  color: var(--ui-ink);
  text-align: center;
  line-height: 1.2;
}
.wish-stat span {
  display: block;
  color: var(--ui-muted);
  font-size: var(--ui-font-size-tiny-12);
}
.wish-stat strong {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  font-size: var(--ui-font-size-tiny-12);
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
}
.wish-stat strong img {
  width: 18px;
  height: 18px;
  object-fit: contain;
}
.wish-stat small {
  color: var(--ui-muted);
  font-size: var(--ui-font-size-tiny-12);
}
.special-progress {
  display: flex;
  align-items: center;
  height: 12px;
  gap: 12px;
  color: var(--ui-muted);
  font-size: var(--ui-font-size-tiny-12);
}
.special-progress__track {
  position: relative;
  flex: 1;
  height: 12px;
  border-radius: 999px;
  background: var(--ui-surface-soft);
  box-shadow: var(--ui-shadow-sm);
}
.special-progress__bar {
  height: 100%;
  min-width: 0;
  border-radius: inherit;
  background: var(--ui-primary-fill);
  transition: width 0.35s ease;
}
.special-progress__count {
  flex: none;
  font-variant-numeric: tabular-nums;
}
.special-progress .ui-info-button {
  flex: none;
}
.wish-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.wish-pending, .wish-reason {
  margin: 0;
  color: var(--ui-muted);
  font-size: var(--ui-font-size-tiny-12);
}
.wish-rule-tip {
  margin: 0;
  color: var(--ui-muted);
  font-size: var(--ui-font-size-tiny-12);
  line-height: 1.7;
}
.pool-group + .pool-group {
  margin-top: 12px;
}
.pool-title {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0 0 8px;
  color: var(--ui-muted);
  font-size: var(--ui-font-size-tiny-12);
}
.pool-title__stars {
  color: var(--ui-warning);
  font-size: var(--ui-font-size-tiny-11);
  letter-spacing: 1px;
}
.pool-title--special {
  margin-top: 16px;
  color: var(--ui-violet);
}
.reward-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(126px, 1fr));
  gap: 9px;
}
.reward-card {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  padding: 11px 7px 9px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface-soft);
  text-align: center;
  overflow: hidden;
}
.reward-card::before {
  content: '';
  position: absolute;
  inset: 0;
  opacity: 0.35;
  background: url('/activity-assets/winter-wish/img_skinLottery_itemLight.png') center top / 100% auto no-repeat;
  pointer-events: none;
}
.reward-card.rarity-5 { border-color: var(--ui-danger); }
.reward-card.rarity-4 { border-color: var(--ui-warning); }
.reward-card.rarity-3 { border-color: var(--ui-violet); }
.reward-card.special {
  border-color: var(--ui-violet);
  background: var(--ui-violet-soft);
}
.reward-card__icon {
  position: relative;
  width: 58px;
  height: 58px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface-soft);
  color: var(--ui-warning);
  font-size: var(--ui-font-size-small-13);
}
.reward-card__icon img {
  width: 54px;
  height: 54px;
  object-fit: contain;
  position: relative;
  z-index: 1;
}
.reward-card strong {
  position: relative;
  z-index: 1;
  color: var(--ui-ink);
  font-size: var(--ui-font-size-tiny-12);
  line-height: 1.3;
}
.reward-card__icon .reward-count {
  position: absolute;
  right: 0;
  bottom: 0;
  z-index: 2;
  padding: 1px 4px;
  border-radius: var(--ui-radius-control) 0 var(--ui-radius-control) 0;
  color: var(--ui-ink);
  background: var(--ui-surface-solid);
  font-size: var(--ui-font-size-tiny-11);
  line-height: 1.2;
}
.reward-card small {
  position: relative;
  z-index: 1;
  padding: 1px 8px;
  border-radius: 999px;
  color: var(--ui-warning);
  background: var(--ui-surface-strong);
  font-size: var(--ui-font-size-tiny-11);
}
.drop-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  padding: 10px 0;
  border-top: 1px dashed var(--ui-border-strong);
  font-size: var(--ui-font-size-tiny-12);
}
.drop-row:first-of-type { border-top: 0; padding-top: 0; }
.drop-row__main {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 10px;
}
.drop-row__main > div {
  min-width: 0;
}
.drop-row__main img {
  flex: none;
  width: 42px;
  height: 42px;
  object-fit: contain;
}
.drop-row__main strong { display: block; color: var(--ui-ink); }
.drop-row__main p { margin: 3px 0 0; color: var(--ui-muted); }
.drop-count {
  flex: none;
  padding: 3px 10px;
  border-radius: 999px;
  color: var(--ui-violet);
  background: var(--ui-violet-soft);
}
.wish-draw-content {
  white-space: nowrap;
}
.wish-draw-content *,
.wish-tab--draw {
  font-weight: var(--fw-400);
}
.wish-draw-content :is(.wish-action, .wish-action :deep(.n-button__content)),
.wish-tab--draw {
  --ui-disabled-button-weight: var(--fw-400);
  --n-font-weight: var(--fw-400) !important;
}
.wish-draw-content :is(.reward-card strong, .drop-row__main strong, .drop-row__main p) {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
}
.wish-draw-content :is(.pool-title, .wish-rule-tip, .wish-reason) {
  min-width: 0;
  overflow-x: auto;
}
.goods-price {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.bonus-tip {
  margin: 4px 0 0;
  color: var(--ui-warning);
  font-size: var(--ui-font-size-tiny-11);
}
.share-panel {
  display: grid;
  gap: 12px;
}
.share-panel__head,
.share-panel__title {
  display: flex;
  align-items: center;
  gap: 8px;
}
.share-panel__head {
  min-height: var(--ui-content-item-control-height-30);
  justify-content: space-between;
}
.share-panel__head h3 {
  margin: 0;
}
.share-help {
  margin: 0;
  padding-inline-start: 16px;
  line-height: 1.6;
}
.share-summary {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}
.share-stat {
  display: grid;
  place-items: center;
  gap: 4px;
  padding: 8px 4px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface-soft);
  text-align: center;
  font-size: var(--ui-font-size-tiny-12);
}
.share-stat span,
.share-quota {
  color: var(--ui-muted);
}
.share-stat strong,
.share-quota {
  font-variant-numeric: tabular-nums;
}
.share-quota {
  flex: none;
  font-size: var(--ui-font-size-tiny-12);
}
.share-quota.is-full {
  color: var(--ui-warning);
}
.share-form {
  display: flex;
  align-items: center;
  gap: 12px;
}
.share-code-input {
  flex: 1;
  min-width: 0;
  height: var(--ui-content-item-control-height-30);
  padding: 0 10px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-control);
  background: var(--ui-surface-strong);
  color: var(--ui-ink);
  font: inherit;
  font-size: var(--ui-font-size-tiny-12);
  box-sizing: border-box;
}
.share-code-input:focus {
  outline: 1px solid var(--ui-primary);
}
.share-result {
  padding: 10px 12px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface-soft);
  color: var(--ui-ink);
  font-size: var(--ui-font-size-tiny-12);
}
.share-result.is-success {
  border-color: var(--ui-primary);
  background: var(--ui-primary-soft);
  box-shadow: var(--ui-shadow-sm);
}
.share-result.is-warn { border-color: var(--ui-warning); background: var(--ui-warning-soft); }
.share-result.is-normal { border-color: var(--ui-violet); background: var(--ui-violet-soft); }
.share-result__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  font-weight: 800;
}
.share-result__head small { color: var(--ui-muted); font-size: var(--ui-font-size-tiny-11); font-weight: 500; }
.share-result__rewards { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
.share-result__reward {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  border-radius: 999px;
  background: var(--ui-surface-strong);
  border: 1px solid var(--ui-border);
  font-size: var(--ui-font-size-tiny-11);
  font-weight: 700;
}
.share-result__reward img { width: 20px; height: 20px; object-fit: contain; }
.milestone-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 190px), 1fr));
  gap: 12px;
}
.milestone-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 11px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface-soft);
  color: var(--ui-ink);
  font-size: var(--ui-font-size-tiny-12);
}
.milestone-card.claimable {
  border-color: var(--ui-warning);
  box-shadow: var(--ui-shadow-sm);
}
.milestone-card.claimed { opacity: 0.62; }
.milestone-threshold { font-weight: var(--fw-400); }
.milestone-rewards { display: flex; flex-wrap: wrap; gap: 6px; }
.milestone-rewards span { display: inline-flex; align-items: center; gap: 3px; font-size: inherit; }
.milestone-rewards img { width: 22px; height: 22px; object-fit: contain; }
.milestone-card small { color: var(--ui-warning); font-size: var(--ui-font-size-tiny-11); font-weight: var(--fw-400); }
.logs-tabs { display: flex; gap: 8px; }
.logs-empty { margin: 0; padding: 8px 0; color: var(--ui-muted); font-size: var(--ui-font-size-tiny-12); text-align: center; }
.logs-list { margin: 0; padding: 0; list-style: none; }
.logs-list li {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 9px 0;
  border-top: 1px dashed var(--ui-border-strong);
  color: var(--ui-ink);
  font-size: var(--ui-font-size-tiny-12);
}
.logs-actor { font-weight: 800; }
.logs-score { color: var(--ui-violet); font-weight: 700; }
.logs-list time { margin-left: auto; color: var(--ui-muted); font-size: var(--ui-font-size-tiny-11); }
.rule-list {
  margin: 0;
  padding: 0;
  list-style: none;
  color: var(--ui-ink);
  font-size: var(--ui-font-size-small-13);
  line-height: 1.9;
}
.rule-list li {
  white-space: pre-line;
}
.rule-list .rule-heading:not(:first-child) {
  padding-block-start: 12px;
}
.rule-list .rule-heading {
  color: var(--ui-primary);
}
@media (max-width: 900px) {
  .wish-tabs { gap: 4px; }
  .wish-tab { padding-inline: 4px; }
  .wish-tabs__icon { display: none; }
  .reward-grid { grid-template-columns: repeat(auto-fill, minmax(104px, 1fr)); gap: 7px; }
  .reward-card__icon { width: 48px; height: 48px; }
  .reward-card__icon img { width: 44px; height: 44px; }
  .share-summary { gap: 7px; }
}
</style>
