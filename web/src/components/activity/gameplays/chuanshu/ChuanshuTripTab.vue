<script setup lang="ts">
import TravelItemIcon from './TravelItemIcon.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import { useCopyFeedback } from '@/composables/useCopyFeedback'
import { useToastStore } from '@/stores/toast'
import type { TravelActivityDto, TravelDogDto, TravelFoodDto, TravelInviteDto, TravelLetterLogDto, TravelToyDto } from '@/stores/travel'
import { onClickOutside, useEventListener } from '@vueuse/core'
import { NPopover } from 'naive-ui/es/popover'
import { computed, onUnmounted, ref, watch } from 'vue'
import { travelAsset } from './assets'

const props = defineProps<{
  activity: TravelActivityDto | null
  checkDepartureStatus: () => Promise<TravelActivityDto | null | undefined>
  pending?: Record<string, boolean>
  /** 接受邀请后待出发的同游伙伴，出发时原样带给服务端 */
  companion?: { uid: string, inviteCode: string, nickname: string } | null
  /** 已领取的信件记录（服务端领完即删，本地留档） */
  letterLog?: TravelLetterLogDto[]
  /** main = 出行准备；coop = 拆出来的同游页（结构共用，样式不必复制） */
  section?: 'main' | 'coop'
}>()
const emit = defineEmits<{
  'place': [{ foodId: string, foodCount: number, toyId: string, dogId: string, companionUid?: string, inviteCode?: string }]
  /** 先收回看家的狗再出发（守护与旅行互斥） */
  'recall-place': [{ foodId: string, foodCount: number, toyId: string, dogId: string, companionUid?: string, inviteCode?: string }]
  'withdraw-dog': []
  'deploy-dog': [string]
  'claim-letter': []
  /** 归家后「游历结算 → 领取」（TravelService.ClaimSettle） */
  'claim-settle': []
  /** 行囊食物库存为 0 时，点卡片打开购买弹层，确认后带 goods_id + 份数购买 */
  'buy-food': [{ goodsId: string, count: number }]
  'invite': [uid: string]
  'accept': [uid: string]
  'reject': [uid: string]
  'initial': []
  'join': [{ uid: string, inviteCode: string, nickname: string }]
  'unjoin': []
}>()

const foodId = ref('')
/** 食物份数：每份按 travelMinutes 叠加（实测 2 份宠物香肠 = 8 小时） */
const foodCount = ref(1)
const toyId = ref('')
const dogId = ref('')
const inviteUid = ref('')
const nowTick = ref(Date.now())

let timer: ReturnType<typeof setInterval> | null = null
timer = setInterval(() => {
  nowTick.value = Date.now()
}, 1000)
onUnmounted(() => {
  if (timer)
    clearInterval(timer)
})

const foods = computed<TravelFoodDto[]>(() => props.activity?.foods ?? [])
const toys = computed(() => props.activity?.toys ?? [])
const dogs = computed(() => props.activity?.dogs ?? [])
const trip = computed(() => props.activity?.trip ?? null)
/**
 * 是否真的在旅行：只看 dog_states 的 state=2（服务层映射为 busy）。
 * status 是行程序号（第 1 次=1、第 2 次=2，领完结算=0），不是状态枚举：
 * 归家待结算时 status 仍是上一次的序号，混进 running 会让领取按钮永远出不来。
 */
const running = computed(() => dogs.value.some(dog => dog.busy) || (trip.value?.remainingSec ?? 0) > tickSinceLoad.value)
/** 归家后弹出的「游历结算」待领：结算单 cities 非空且无已领标记（服务端算好下发） */
const settlePending = computed(() => !running.value && props.activity?.settlePending === true)
/** 本次出行的宠物犬（用它的头像替代文字占位） */
const runningDog = computed(() => dogs.value.find(dog => dog.busy) || dogs.value.find(dog => dog.id === String(trip.value?.dogId || '')) || null)
/** 回家休息中的狗：旅行归来要歇，顶部卡片同时给出休息倒计时 */
const restingDog = computed(() => dogs.value.find(dog => isResting(dog) && !dog.busy) || null)
/** 出行中的狗名：优先用配置名（牧羊犬），回退到后端 dogName，最后才是占位 */
const runningDogName = computed(() => runningDog.value?.name || trip.value?.dogName || '宠物')
const mates = computed(() => props.activity?.invites?.companions ?? [])
const heroDog = computed(() => running.value ? runningDog.value : restingDog.value || guardDog.value)
const tripItems = computed(() => [
  { item: trip.value?.food, catalog: foods.value },
  { item: trip.value?.toy, catalog: toys.value },
].flatMap(({ item, catalog }) => {
  if (!item || Number(item.count) <= 0)
    return []
  const entry = catalog.find(row => row.id === item.id)
  return [{
    ...item,
    name: entry?.name || item.name || '道具',
    image: entry?.image ? travelAsset(entry.image) : item.image,
  }]
}))

/** 宠物寄回来的信：state=1 待领取（旅游途中/归来都可能寄） */
const letters = computed(() => (props.activity?.letters ?? []).filter(letter => letter.state === 1))
const firstLetter = computed(() => letters.value[0] ?? null)

/** 来信记录：本地留档 + 服务端仍保留的已领信件（state > 1）合并去重，按时间倒序 */
const logOpen = ref(false)
const letterRecords = computed(() => {
  const rows: TravelLetterLogDto[] = [...(props.letterLog ?? [])]
  const seen = new Set(rows.map(row => row.key))
  for (const letter of props.activity?.letters ?? []) {
    if (letter.state <= 1)
      continue
    const key = `${letter.letterId}-${letter.createdAt}`
    if (seen.has(key))
      continue
    seen.add(key)
    rows.push({
      key,
      letterId: letter.letterId,
      dogName: letter.dogName,
      createdAt: letter.createdAt,
      claimedAt: letter.createdAt,
      rewards: letter.rewards,
    })
  }
  return rows.sort((a, b) => b.claimedAt - a.claimedAt)
})
function clockText(sec: number) {
  if (!sec)
    return '—'
  const date = new Date(sec * 1000)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

const heroTitle = computed(() => {
  if (running.value)
    return runningDogName.value
  if (settlePending.value)
    return `${runningDogName.value}旅行归来`
  if (restingDog.value)
    return `${restingDog.value.name}休息中`
  if (guardDog.value)
    return `${guardDog.value.name}守护中`
  return '宠物在家等你'
})
/** 食物能不能选：库存 > 0 且已解锁（买不了的情况下只能提示）。 */
function foodUsable(food?: TravelFoodDto | null): food is TravelFoodDto {
  return !!food && food.owned > 0 && food.unlocked
}

/** 宠物犬不能出游的原因；返回空串表示可选。 */
function dogBlocked(dog?: TravelDogDto | null): { value: boolean, reason: string } {
  if (!dog)
    return { value: true, reason: '' }
  if (!dog.unlocked)
    return { value: true, reason: '未获得' }
  if (dog.busy)
    return { value: true, reason: '旅行中' }
  // 旅行回来要休息，休息中不能出游（服务端同样拒绝），界面给倒计时
  if (isResting(dog))
    return { value: true, reason: `休息中 ${restClock(restLeft(dog))}` }
  if (dog.fatigued)
    return { value: true, reason: '疲劳中' }
  return { value: false, reason: dog.guarding ? '守护中' : '可出游' }
}

/** 服务端给的是加载时刻的服务器时间，这里用本地时钟往前推，保证倒计时不掉线。 */
const loadedAt = ref(Date.now())
watch(() => props.activity, () => {
  loadedAt.value = Date.now()
}, { immediate: true })
const tickSinceLoad = computed(() => Math.max(0, Math.floor((nowTick.value - loadedAt.value) / 1000)))

/** 休息剩余秒数：以服务端下发的结束时间戳为准，再按本地 tick 递减 */
function restLeft(dog: TravelDogDto): number {
  const end = dog.restEndTime || 0
  if (!end)
    return dog.restRemainingSec || 0
  const nowSec = (props.activity?.serverTime ?? 0) + tickSinceLoad.value
  return Math.max(0, end - nowSec)
}

/**
 * 是否休息中：state=3 或「休息结束时间戳还没到」都算。
 * 2026-12-11「旅行首页看板狗狗怎么展示.har」实测：90003 的 owned_dogs.field 2
 * 是未来的 1796998839，但 dog_states 已经是 0；只看 state 会把还在休息倒计时的狗
 * 当成可出游，服务端却会拒绝。看板、狗卡、自动化三处统一用这个判定。
 */
function isResting(dog?: TravelDogDto | null): boolean {
  return !!dog && (dog.restEndTime ? restLeft(dog) > 0 : dog.resting || restLeft(dog) > 0)
}

/** 倒计时短格式：3:55:29 */
function restClock(sec: number) {
  const total = Math.max(0, Math.floor(sec))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${hours}:${pad(minutes)}:${pad(seconds)}`
}

watch(() => props.activity, (value) => {
  if (!value) {
    return
  }
  if (!foodId.value || !foodUsable(value.foods.find(food => food.id === foodId.value))) {
    foodId.value = value.foods.find(food => food.owned > 0 && food.unlocked)?.id
      || ''
  }
  if (toyId.value && !value.toys.some(toy => toy.id === toyId.value && toy.count > 0))
    toyId.value = ''
  if (!dogId.value || dogBlocked(value.dogs.find(dog => dog.id === dogId.value)).value) {
    // 休息倒计时未走完的也不预选：服务端会拒绝让休息中的狗出发
    dogId.value = value.dogs.find(dog => !dog.guarding && !dogBlocked(dog).value)?.id
      || ''
  }
}, { immediate: true })

/**
 * 能否给这只狗启用看护。
 *
 * 抓包「看护和收回.har」：收回后 current_dog_id 清空，此时即使另一只狗在旅行中，
 * 也可以对空闲的这只调用 DeployDog 启用看护 —— 守护与旅行只对同一只狗互斥。
 * 已有守护狗时不再显示其它狗的入口，避免误切守护位。
 */
const guardDog = computed(() => {
  const id = String(props.activity?.guardDogId || '')
  return id ? dogs.value.find(dog => dog.id === id) || null : null
})

function canGuard(dog: TravelDogDto): boolean {
  if (!dog || !dog.unlocked)
    return false
  if (dog.guarding || dog.busy || dog.fatigued)
    return false
  return !guardDog.value
}

const level = computed(() => props.activity?.level || 1)
const exp = computed(() => props.activity?.exp || 0)
const nextLevelExp = computed(() => props.activity?.nextLevelExp || 0)
const expPercent = computed(() => {
  if (!nextLevelExp.value)
    return 0
  return Math.min(100, Math.max(0, (exp.value / nextLevelExp.value) * 100))
})

const selectedFood = computed<TravelFoodDto | null>(() => foods.value.find(food => food.id === foodId.value) || null)
/** 服务端 place_max 是单次可投入上限，同时不能超过库存。 */
const maxPortion = computed(() => {
  const food = selectedFood.value
  if (!food)
    return 1
  return Math.max(1, Math.min(Number(food.placeMax) || 1, Number(food.owned) || 0))
})
const totalMinutes = computed(() => (selectedFood.value?.travelMinutes || 0) * foodCount.value)

watch(selectedFood, () => {
  if (foodCount.value > maxPortion.value)
    foodCount.value = maxPortion.value
})

/**
 * 已解锁且上架商店的食物随时可买，和库存无关——买过一份后仍要能继续补货。
 * 未解锁只显示等级条件，不开放购买。
 */
function canBuyFood(food?: TravelFoodDto | null): boolean {
  return !!food && food.unlocked && !!food.shop?.goodsId && food.price > 0
}

const buyTargetId = ref('')
const buyFoodTarget = computed<TravelFoodDto | null>(() => (
  buyTargetId.value ? foods.value.find(food => food.id === buyTargetId.value) ?? null : null
))
const buyCount = ref(1)
const buyMax = computed(() => Math.max(1, Number(buyFoodTarget.value?.shop?.oneBuyCount) || 99))
const buyTotal = computed(() => (buyFoodTarget.value?.price || 0) * buyCount.value)
const buyCurrency = computed(() => buyFoodTarget.value?.currency || (buyFoodTarget.value?.shop?.currencyId === '1004' ? '钻石' : '金币'))
function currencyImage(id: string | undefined, name: string) {
  const ids: Record<string, string> = { 金币: '1001', 点券: '1002', 钻石: '1004', 金豆豆: '1005' }
  const currencyId = id || ids[name]
  return currencyId ? `/game-config/seed_images_named/seed_images/${currencyId}.png` : undefined
}
const buyCurrencyImage = computed(() => currencyImage(buyFoodTarget.value?.shop?.currencyId, buyCurrency.value))
const buyBalance = computed(() => {
  const wallet = props.activity?.wallet
  if (buyCurrency.value === '钻石')
    return Number(wallet?.diamond || 0)
  if (buyCurrency.value === '金豆豆')
    return Number(wallet?.goldBean || 0)
  return Number(wallet?.gold || 0)
})
const buyEnough = computed(() => buyBalance.value >= buyTotal.value)

function openBuy(food: TravelFoodDto) {
  if (!canBuyFood(food))
    return
  buyTargetId.value = food.id
  buyCount.value = 1
}
function closeBuy() {
  buyTargetId.value = ''
}
function confirmBuy() {
  const target = buyFoodTarget.value
  if (!target || !canBuyFood(target) || props.pending?.buyFood)
    return
  emit('buy-food', { goodsId: String(target.shop?.goodsId), count: buyCount.value })
  closeBuy()
}

/** 1 万 / 20 这种标价：大数按中文习惯压缩，弹层里仍显示精确总价。 */
function priceText(value: number): string {
  const n = Math.max(0, Math.floor(value))
  if (n >= 10000 && n % 10000 === 0)
    return `${n / 10000}万`
  return n.toLocaleString('zh-CN')
}

/** 点卡片只做选中；购买走卡片上独立的「购买」按钮。 */
function selectFood(food: TravelFoodDto) {
  if (!foodUsable(food))
    return
  if (foodId.value !== food.id)
    foodCount.value = 1
  foodId.value = food.id
}

function setCount(next: number) {
  foodCount.value = Math.max(1, Math.min(maxPortion.value, Math.floor(next) || 1))
}

/** 分钟 → 「4时」/「4时30分」，用于「单份时长」。 */
function durationShort(minutes: number) {
  const total = Math.max(0, Math.round(minutes))
  const hours = Math.floor(total / 60)
  const mins = total % 60
  if (hours > 0 && mins > 0)
    return `${hours}时${mins}分`
  if (hours > 0)
    return `${hours}时`
  return `${mins}分`
}

/** 后端给的是服务端时间算出的剩余秒数，这里用本地时钟往前推。 */
const baseRemaining = ref(0)
const baseAt = ref(0)
watch(() => trip.value?.endTime, () => {
  baseRemaining.value = trip.value?.remainingSec ?? 0
  baseAt.value = Date.now()
}, { immediate: true })

const remaining = computed(() => {
  if (!running.value)
    return 0
  const elapsed = Math.floor((nowTick.value - baseAt.value) / 1000)
  return Math.max(0, baseRemaining.value - elapsed)
})
const journeyElapsed = computed(() => {
  const begin = trip.value?.beginTime ?? 0
  const serverTime = props.activity?.serverTime ?? 0
  if (begin > 0 && serverTime > 0) {
    const end = trip.value?.endTime ?? 0
    const now = serverTime + tickSinceLoad.value
    return Math.max(0, (end > begin ? Math.min(now, end) : now) - begin)
  }
  const minutes = trip.value?.travelMinutes ?? 0
  return minutes > 0 ? Math.max(0, minutes * 60 - remaining.value) : null
})
const progress = computed(() => {
  const minutes = trip.value?.travelMinutes ?? 0
  if (!minutes || !running.value)
    return 0
  return Math.min(100, Math.max(0, ((minutes * 60 - remaining.value) / (minutes * 60)) * 100))
})
function countClock(total: number) {
  const sec = Math.max(0, Math.floor(total))
  const hours = Math.floor(sec / 3600)
  const minutes = Math.floor((sec % 3600) / 60)
  const seconds = sec % 60
  const pad = (value: number) => String(value).padStart(2, '0')
  return hours > 0 ? `${pad(hours)}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`
}
const restClockText = computed(() => restingDog.value ? countClock(restLeft(restingDog.value)) : '')
const received = computed<TravelInviteDto[]>(() => props.activity?.invites.received ?? [])
const inviteCode = computed(() => props.activity?.invites.inviteCode ?? '')
const busy = computed(() => props.pending ?? {})

const friendKeyword = ref('')
const expanded = ref(false)
const uidOpen = ref(false)
const inviteCodeOpen = ref(false)
const { copied: inviteCodeCopied, copy: copyInviteCodeText } = useCopyFeedback()
const invitationStatus = computed(() => {
  if (alreadyCompanion.value)
    return '已结伴，本次行程无法再邀请'
  if (!running.value)
    return '出发后可邀请好友'
  return inviteOpen.value ? '邀请倒计时' : '邀请已截止'
})

async function copyInviteCode() {
  try {
    await copyInviteCodeText(inviteCode.value)
  }
  catch {
    toast.info('请选中邀请码后手动复制')
  }
}
const failedAvatars = ref(new Set<string>())
const VISIBLE_LIMIT = 8

/**
 * 好友状态位：实测 ListSentInvites 的 entry.field 5。
 * 1 可邀请 / 3 好友旅行中 / 4 疲劳中 / 6 已同行（客户端没有静态枚举表，文案硬编码）。
 */
const FRIEND_STATE = { INVITABLE: 1, TRAVELING: 3, FATIGUED: 4, COMPANION: 6 }

function inviteState(row: TravelInviteDto) {
  const state = row.state
  if (row.pending)
    return '已邀请'
  if (state === FRIEND_STATE.COMPANION)
    return mates.value.some(mate => String(mate.uid) === String(row.uid)) ? '同行中' : '已结伴'
  if (state === FRIEND_STATE.TRAVELING)
    return '旅行中'
  if (state === FRIEND_STATE.FATIGUED)
    return '疲劳中'
  return '不可邀请'
}

/** 好友已旅行时长：后端算好 elapsedSec，前端只加本地流逝的秒数。 */
function elapsedOf(row: TravelInviteDto) {
  if (!row.beginTime || row.state !== FRIEND_STATE.TRAVELING)
    return 0
  return Math.max(0, (row.elapsedSec || 0) + tickSinceLoad.value)
}

function durationText(sec: number) {
  const total = Math.max(0, Math.floor(sec))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  if (hours > 0)
    return `${hours}时${minutes}分`
  if (minutes > 0)
    return `${minutes}分`
  return `${total}秒`
}

/** 出发后 60 分钟内的邀请窗口剩余秒数。 */
const inviteLeft = computed(() => {
  const deadline = props.activity?.invites.inviteDeadline ?? 0
  if (!deadline)
    return 0
  return Math.max(0, deadline - ((props.activity?.serverTime ?? 0) + tickSinceLoad.value))
})

const inviteOpen = computed(() => (props.activity?.invites.inviteOpen ?? false) && inviteLeft.value > 0)
const alreadyCompanion = computed(() => props.activity?.invites.alreadyCompanion ?? false)

const friends = computed<TravelInviteDto[]>(() => props.activity?.invites.sent ?? [])
const filteredRows = computed<TravelInviteDto[]>(() => {
  const keyword = friendKeyword.value.trim().toLowerCase()
  if (!keyword)
    return friends.value
  return friends.value.filter(row => (
    (row.nickname || '').toLowerCase().includes(keyword) || String(row.uid).includes(keyword)
  ))
})
const visibleRows = computed<TravelInviteDto[]>(() => (
  expanded.value ? filteredRows.value : filteredRows.value.slice(0, VISIBLE_LIMIT)
))
const hiddenCount = computed(() => Math.max(0, filteredRows.value.length - visibleRows.value.length))

function markAvatarFailed(uid: string) {
  failedAvatars.value = new Set(failedAvatars.value).add(uid)
}

function inviteBlocked(): boolean {
  return !!busy.value.invite || alreadyCompanion.value || !inviteOpen.value
}

function inviteFriend(uid: string) {
  if (inviteBlocked() || !/^[1-9]\d{4,19}$/.test(uid))
    return
  emit('invite', uid)
}

type PickerKind = 'dog' | 'food' | 'toy'
interface PickerRow {
  id: string
  name: string
  image?: string
  status?: string
  disabled?: boolean
  resting?: boolean
  dog?: TravelDogDto
  food?: TravelFoodDto
  toy?: TravelToyDto
}

const openPicker = ref<PickerKind | ''>('')
const pickerInfo = ref<PickerRow | null>(null)
const pickerInfoPanel = ref<HTMLElement | null>(null)
onClickOutside(pickerInfoPanel, () => { pickerInfo.value = null })
useEventListener('keydown', (event) => {
  if (event.key === 'Escape')
    pickerInfo.value = null
})
const pickerInfoStyle = ref({ top: '0px', left: '0px' })
const fillMessage = ref('')

const travelFields = computed(() => {
  const dogRows: PickerRow[] = dogs.value.map(dog => ({
    ...dog, dog, status: dogBlocked(dog).reason, disabled: dogBlocked(dog).value, resting: isResting(dog),
  }))
  const foodRows: PickerRow[] = foods.value.map(food => ({
    ...food, food, status: food.unlocked ? `库存 ${food.owned}` : `Lv.${food.unlockLevel} 解锁`, disabled: !foodUsable(food),
  }))
  const toyRows: PickerRow[] = [
    { id: '', name: '无玩具' },
    ...toys.value.map(toy => ({ ...toy, toy, status: `库存 ${toy.count}`, disabled: toy.count <= 0 })),
  ]
  return ([
    { kind: 'dog', label: '宠物', rows: dogRows, selected: dogRows.find(row => row.id === dogId.value) },
    { kind: 'food', label: '食物', rows: foodRows, selected: foodRows.find(row => row.id === foodId.value) },
    { kind: 'toy', label: '玩具', rows: toyRows, selected: toyRows.find(row => row.id === toyId.value) },
  ] as const)
})

const infoCities = computed(() => Object.entries(pickerInfo.value?.food?.cityWeights || {})
  .map(([id, weight]) => ({ id, weight, name: props.activity?.cities.find(city => city.id === id)?.name || id }))
  .sort((a, b) => b.weight - a.weight))

const pickerInfoLines = computed(() => {
  const row = pickerInfo.value
  if (!row)
    return []
  const lines = [row.status]
  if (row.dog) {
    lines.push(`旅行加快 +${row.dog.speedBonus}%`)
    if (row.dog.skillList?.length)
      lines.push(...row.dog.skillList.map(skill => `${skill.name}：${skill.desc}`))
    else
      lines.push(row.dog.skillDesc)
  }
  if (row.food) {
    lines.push([row.food.desc, `单份 ${durationShort(row.food.travelMinutes)}`].filter(Boolean).join(' · '))
    lines.push(...infoCities.value.map(city => `${city.name} · 配置权重 ${city.weight}`))
  }
  if (row.toy)
    lines.push(row.toy.desc || row.toy.type)
  return lines.filter(Boolean).map(line => line!.split(/(\d+(?:\.\d+)?)/))
})

function closePicker(kind: PickerKind) {
  if (openPicker.value === kind)
    openPicker.value = ''
}

function onPickerOutside(kind: PickerKind, event: MouseEvent) {
  if (event.target instanceof Element && event.target.closest('[data-travel-picker-arrow]'))
    return
  closePicker(kind)
}

function showPickerInfo(row: PickerRow, event: MouseEvent) {
  const target = event.currentTarget as HTMLElement
  const origin = target.closest('.travel-option, .travel-select')?.getBoundingClientRect() || target.getBoundingClientRect()
  const width = Math.min(300, window.innerWidth - 24)
  const right = origin.right + 8
  pickerInfoStyle.value = {
    left: `${right + width <= window.innerWidth - 12 ? right : Math.max(12, origin.left - width - 8)}px`,
    top: `${Math.max(12, Math.min(origin.top, window.innerHeight - 292))}px`,
  }
  pickerInfo.value = row
}

function chooseTravelOption(kind: PickerKind, row: PickerRow) {
  if (row.disabled)
    return
  if (kind === 'dog')
    dogId.value = row.id
  else if (kind === 'food' && row.food)
    selectFood(row.food)
  else if (kind === 'toy')
    toyId.value = row.id
  fillMessage.value = ''
  closePicker(kind)
}

function applyFoodCount(event: Event) {
  const input = event.target as HTMLInputElement
  setCount(Number(input.value))
  input.value = String(foodCount.value)
}

function fillTravelPicks() {
  const activity = props.activity
  if (!activity)
    return
  const dog = dogs.value.filter(row => !row.guarding && !dogBlocked(row).value)
    .sort((a, b) => b.speedBonus - a.speedBonus)[0]
  if (!dog) {
    fillMessage.value = '没有空闲且可出游的宠物'
    return
  }

  const goldFoods = foods.value.filter(food => foodUsable(food)
    && (food.shop?.currencyId === '1001' || food.currency === '金币'))
  const regularTargets = new Map(activity.cities.map(city => [
    city.id,
    [...new Set(city.cards.filter(card => !card.owned).map(card => card.id)),
      ...activity.collections.filter(item => !item.owned && item.city === city.name).map(item => item.id)],
  ]))
  const plans = goldFoods.map(food => {
    const targets = activity.cities.filter(city => Number(food.cityWeights?.[city.id]) > 0 && regularTargets.get(city.id)?.length)
    return {
      food, targets,
      coverage: new Set(targets.flatMap(city => regularTargets.get(city.id) || [])).size,
      weight: targets.reduce((total, city) => total + Number(food.cityWeights?.[city.id] || 0), 0),
    }
  }).sort((a, b) => b.coverage - a.coverage || b.weight - a.weight || a.food.price - b.food.price)
  const regular = plans.find(plan => plan.coverage > 0)
  const panda = activity.collections.some(item => !item.owned && item.city === '熊猫基地')
  const embroidery = toys.value.find(toy => toy.id === '70110000' && toy.count > 0)
  const spareFood = goldFoods.slice().sort((a, b) => a.price - b.price)[0]

  if (regular) {
    selectFood(regular.food)
    toyId.value = ''
    fillMessage.value = `目标：${regular.targets.map(city => city.name).join('、')}的未收录收藏`
  }
  else if (panda && embroidery && spareFood) {
    selectFood(spareFood)
    toyId.value = embroidery.id
    fillMessage.value = '目标：熊猫基地藏品'
  }
  else {
    fillMessage.value = !goldFoods.length ? '背包没有可用的金币食物'
      : panda && !embroidery ? '缺少绣花，暂无法为熊猫基地藏品配行囊'
        : '现有金币食物未匹配到缺失收藏'
    return
  }
  dogId.value = dog.id
  foodCount.value = 1
}

/** 出发前还有看家的狗时，先问一句再收回（游戏里就是这个弹窗） */
const recallAsk = ref(false)

function placePayload() {
  return {
    foodId: foodId.value,
    foodCount: foodCount.value,
    toyId: toyId.value,
    dogId: dogId.value,
    companionUid: props.companion?.uid,
    inviteCode: props.companion?.inviteCode,
  }
}

const checkingDeparture = ref(false)
const toast = useToastStore()

async function submitPlace(confirmedDogId = '') {
  if (checkingDeparture.value || busy.value.place || busy.value.withdrawDog)
    return
  checkingDeparture.value = true
  try {
    const snapshot = await props.checkDepartureStatus()
    if (snapshot === undefined)
      return
    if (!snapshot) {
      toast.error('未能确认旅行状态，请稍后重试')
      return
    }
    const travelingDog = snapshot.dogs.find(dog => dog.busy)
    if (travelingDog || snapshot.trip.remainingSec > 0) {
      toast.info(`${travelingDog?.name || snapshot.trip.dogName || '宠物'}正在旅行，归家后即可再次出发`)
      return
    }

    const input = placePayload()
    const food = snapshot.foods.find(row => row.id === input.foodId)
    if (!foodUsable(food)) {
      toast.warning('请选择有库存的食物')
      return
    }
    const dog = snapshot.dogs.find(row => row.id === input.dogId)
    if (!dog?.unlocked || dog.fatigued || dog.resting || dog.restRemainingSec > 0) {
      toast.warning('请选择可出游的宠物')
      return
    }
    if (snapshot.guardDogId === dog.id && confirmedDogId !== dog.id) {
      recallAsk.value = true
      return
    }
    input.foodCount = Math.min(input.foodCount, food.owned, food.placeMax || 1)
    if (input.toyId && !snapshot.toys.some(toy => toy.id === input.toyId && toy.count > 0)) {
      toast.warning('所选玩具库存不足，请重新选择')
      return
    }

    if (snapshot.guardDogId === dog.id)
      emit('recall-place', input)
    else
      emit('place', input)
  }
  finally {
    checkingDeparture.value = false
  }
}

function confirmRecall() {
  recallAsk.value = false
  void submitPlace(dogId.value)
}

function cancelRecall() {
  recallAsk.value = false
}

function submitInvite() {
  const uid = inviteUid.value.trim()
  if (inviteBlocked() || !/^[1-9]\d{4,19}$/.test(uid))
    return
  emit('invite', uid)
  inviteUid.value = ''
  uidOpen.value = false
}
</script>

<template>
  <div class="trip">
    <section v-if="section !== 'coop'" class="hero">
      <div v-if="!settlePending" class="hero__meter">
        <div class="hero__row">
          <span class="hero__who">
            <span v-if="heroDog?.image" class="hero__avatar">
              <img :src="travelAsset(heroDog.image)" alt="">
            </span>
            <b>{{ heroTitle }}</b>
            <span v-if="running" class="hero__items">
              <span v-for="item in tripItems" :key="item.id" class="hero__item">
                <TravelItemIcon v-if="item.image" :image="item.image" name="" />
                {{ item.name }} ×{{ item.count }}
              </span>
              <span v-if="!trip?.toy || Number(trip.toy.count) <= 0" class="hero__item">
                <span class="i-fa-solid-ban travel-option__none hero__no-toy" aria-hidden="true" />
                无玩具
              </span>
            </span>
          </span>
          <span v-if="running && mates.length" class="hero__mates" :title="mates.map(mate => mate.nickname).join('、')">
            <img v-for="mate in mates.filter(mate => mate.avatar)" :key="mate.uid" :src="mate.avatar" alt="">
            {{ mates.length }} 位同行好友
          </span>
          <span v-else-if="!running && restClockText" class="hero__clock">休息剩余 <span>{{ restClockText }}</span></span>
          <BaseButton v-else-if="!running" variant="outline" size="sm" :loading="busy.initial" @click="emit('initial')">
            领初始道具
          </BaseButton>
        </div>
        <template v-if="running">
          <div class="ui-progress-track ui-experience-track" role="progressbar" aria-label="行程进度" :aria-valuenow="Math.floor(progress)">
            <i class="ui-experience-fill" :style="{ width: `${progress}%` }" />
          </div>
          <div class="hero__row hero__row--details">
            <span class="hero__clock">出行时间 <span>{{ journeyElapsed === null ? '—' : countClock(journeyElapsed) }}</span></span>
            <span class="hero__clock">剩余时间 <span>{{ countClock(remaining) }}</span></span>
          </div>
        </template>
      </div>

      <div class="hero__meter">
        <div class="hero__row">
          <span class="hero__level"><b>游历等级</b> <span>Lv.{{ level }}</span></span>
          <span class="hero__experience">
            <span class="travel-info__number">{{ exp }}</span><template v-if="nextLevelExp"> / <span class="travel-info__number">{{ nextLevelExp }}</span></template> 经验
          </span>
        </div>
        <div class="ui-progress-track ui-experience-track" role="progressbar" aria-label="游历经验" :aria-valuenow="Math.floor(expPercent)">
          <i class="ui-experience-fill" :style="{ width: `${expPercent}%` }" />
        </div>
        <div v-if="activity?.levelSkills?.length" class="hero__row hero__row--details">
          <span class="hero__skills">
            <span v-for="skill in activity?.levelSkills" :key="skill.id" :title="skill.desc">{{ skill.name }}</span>
          </span>
        </div>
      </div>
    </section>

    <!-- 游历结算：归家后 status=1，游戏里弹「游历结算」点领取才入账（ClaimSettle） -->
    <section v-if="section !== 'coop' && settlePending" class="settle">
      <span class="settle__badge" aria-hidden="true">结</span>
      <div class="settle__body">
        <div class="settle__head">
          <b>游历结算待领取</b>
          <span>{{ runningDogName }} 已归家，领取后即可再次出发</span>
        </div>
        <div class="settle__items">
          <em v-for="label in ['基础奖励', '随机奖励', '事件奖励', '剩余道具']" :key="label">{{ label }}</em>
          <span>游历经验</span>
        </div>
      </div>
      <button
        type="button"
        class="settle__btn"
        :disabled="busy.claimSettle"
        @click="emit('claim-settle')"
      >
        {{ busy.claimSettle ? '领取中…' : '领取' }}
      </button>
    </section>

    <!-- 宠物寄回来的信：有就置顶提醒，点领取拿奖励（抓包 20 金豆豆） -->
    <section v-if="section !== 'coop' && letters.length" class="mailbox">
      <span class="mailbox__badge" aria-hidden="true">信</span>
      <div class="mailbox__text">
        <b>{{ firstLetter?.dogName }} 寄来一封信</b>
        <small v-if="firstLetter?.rewards.length" class="travel-rewards">
          <span v-for="(item, index) in firstLetter.rewards" :key="index">
            <TravelItemIcon :image="item.image" :name="item.name || '道具'" /> ×{{ item.count }}
          </span>
        </small>
        <small v-else>点击领取奖励</small>
      </div>
      <button
        type="button"
        class="mailbox__btn"
        :disabled="busy.claimLetter"
        @click="emit('claim-letter')"
      >
        {{ busy.claimLetter ? '领取中…' : '领取' }}
      </button>
    </section>

    <!-- 来信记录：信件领完服务端就删了，这里留一份本地账，能看到领过什么 -->
    <section v-if="section !== 'coop' && letterRecords.length" class="letterlog">
      <button type="button" class="letterlog__head" :aria-expanded="logOpen" @click="logOpen = !logOpen">
        <span class="letterlog__icon" aria-hidden="true">✉</span>
        <span class="letterlog__title">来信记录</span>
        <span class="letterlog__count">已领 {{ letterRecords.length }} 封</span>
        <i class="letterlog__arrow" :class="{ 'letterlog__arrow--open': logOpen }" />
      </button>
      <ul v-if="logOpen" class="letterlog__list">
        <li v-for="row in letterRecords" :key="row.key" class="letterlog__row">
          <div class="letterlog__main">
            <b>{{ row.dogName || '宠物' }} 的来信</b>
            <small>{{ clockText(row.claimedAt) }}</small>
          </div>
          <span class="letterlog__gifts travel-rewards">
            <span v-for="(item, index) in row.rewards" :key="index">
              <TravelItemIcon :image="item.image" :name="item.name || '道具'" /> ×{{ item.count }}
            </span>
            <span v-if="!row.rewards.length">已领取</span>
          </span>
        </li>
      </ul>
    </section>

    <section v-if="section !== 'coop'" class="picker">
      <header class="picker__head">
        <h3>准备出发</h3>
      </header>

      <div v-if="companion" class="coop">
        <span class="coop__dot" />
        <span class="coop__text">与 <b>{{ companion.nickname }}</b> 结伴出发（须在邀请窗口内）</span>
        <button type="button" class="coop__off" @click="emit('unjoin')">
          取消同游
        </button>
      </div>

      <div class="travel-pickers">
        <div v-for="field in travelFields" :key="field.kind" class="travel-picker">
          <span>{{ field.label }}</span>
          <div class="travel-select">
            <NPopover
              :show="openPicker === field.kind"
              trigger="manual"
              placement="bottom-start"
              :theme-overrides="{ padding: '8px' }"
              @clickoutside="onPickerOutside(field.kind, $event)"
            >
              <template #trigger>
                <button
                  type="button"
                  class="travel-select__value"
                  :aria-expanded="openPicker === field.kind"
                  :aria-label="`${field.label}：${field.selected?.name || '请选择'}`"
                  @click="openPicker = openPicker === field.kind ? '' : field.kind"
                  @keydown.esc="closePicker(field.kind)"
                >
                  <span v-if="field.selected" class="travel-option__art">
                    <img v-if="field.selected.image" :src="travelAsset(field.selected.image)" alt="">
                    <span v-else-if="field.kind === 'toy' && !field.selected.id" class="i-fa-solid-ban travel-option__none" aria-hidden="true" />
                  </span>
                  <span>{{ field.selected?.name || '请选择' }}<small v-if="field.selected?.status">{{ field.selected.status }}</small></span>
                </button>
              </template>
              <div class="travel-menu" :aria-label="field.label" @keydown.esc.stop="closePicker(field.kind)">
                <div
                  v-for="row in field.rows" :key="row.id"
                  class="travel-option"
                  :class="{ 'travel-option--selected': field.selected?.id === row.id, 'travel-option--off': row.disabled, 'travel-option--rest': row.resting }"
                >
                  <button type="button" class="travel-option__value" :disabled="row.disabled" @click="chooseTravelOption(field.kind, row)">
                    <span v-if="row.image || !row.id" class="travel-option__art">
                      <img v-if="row.image" :src="travelAsset(row.image)" alt="">
                      <span v-else class="i-fa-solid-ban travel-option__none" aria-hidden="true" />
                    </span>
                    <span>{{ row.name }}<small v-if="row.status">{{ row.status }}</small></span>
                  </button>
                  <button v-if="row.food && canBuyFood(row.food)" type="button" class="travel-picker__action" @click="closePicker(field.kind); openBuy(row.food)">
                    购买
                  </button>
                  <button v-if="row.dog?.guarding" type="button" class="travel-picker__action" :disabled="busy.withdrawDog" @click="emit('withdraw-dog')">
                    收回
                  </button>
                  <button v-else-if="row.dog && canGuard(row.dog)" type="button" class="travel-picker__action" :disabled="busy.deployDog" @click="emit('deploy-dog', row.dog.id)">
                    启用看护
                  </button>
                  <button v-if="row.id" type="button" class="travel-picker__action travel-picker__icon" :aria-label="`查看 ${row.name} 详情`" @click="showPickerInfo(row, $event)">
                    <span class="i-carbon-information" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </NPopover>
            <label v-if="field.kind === 'food' && selectedFood" class="travel-quantity">
              ×
              <input
                class="farm-input" type="text" inputmode="numeric" maxlength="4" aria-label="食物数量"
                :value="foodCount" @change="applyFoodCount"
              >
            </label>
            <button
              v-if="field.selected?.id" type="button" class="travel-picker__action travel-picker__icon"
              :aria-label="`查看 ${field.selected.name} 详情`" @click="showPickerInfo(field.selected, $event)"
            >
              <span class="i-carbon-information" aria-hidden="true" />
            </button>
            <button
              type="button" class="travel-picker__action travel-picker__icon" data-travel-picker-arrow
              :aria-label="`展开${field.label}`" :aria-expanded="openPicker === field.kind"
              @click="openPicker = openPicker === field.kind ? '' : field.kind"
            >
              <span class="i-carbon-chevron-down" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      <Teleport to="body">
        <div v-if="pickerInfo" ref="pickerInfoPanel" class="travel-info" :style="pickerInfoStyle" role="dialog" :aria-label="pickerInfo.name">
          <p v-for="(parts, lineIndex) in pickerInfoLines" :key="lineIndex">
            <span v-for="(part, index) in parts" :key="index" :class="{ 'travel-info__number': index % 2 === 1 }">{{ part }}</span>
          </p>
        </div>
      </Teleport>

      <div class="picker__foot">
        <span v-if="fillMessage" class="travel-fill-message" role="status">{{ fillMessage }}</span>
        <span v-else-if="selectedFood" class="travel-fill-message hero__clock">
          预计时间 <span>{{ countClock(totalMinutes * 60) }}</span>
        </span>
        <BaseButton variant="outline" size="sm" :disabled="running || busy.place" @click="fillTravelPicks">
          自动填入
        </BaseButton>
        <BaseButton variant="primary" size="sm" :loading="busy.place" @click="submitPlace()">
          出发旅行
        </BaseButton>
      </div>
    </section>

    <section v-if="section === 'coop'" class="company" aria-label="同游">
      <header class="company__toolbar">
        <span class="company__status">
          <span class="i-carbon-time" aria-hidden="true" />
          {{ invitationStatus }}
          <span v-if="inviteOpen && !alreadyCompanion" class="company__clock">{{ countClock(inviteLeft) }}</span>
        </span>
        <BaseButton
          v-if="inviteCode" size="sm" variant="outline" :aria-expanded="inviteCodeOpen"
          @click="inviteCodeOpen = !inviteCodeOpen"
        >
          邀请码
        </BaseButton>
      </header>

      <div v-if="inviteCode && inviteCodeOpen" class="company__code">
        <code>{{ inviteCode }}</code>
        <BaseButton size="sm" variant="outline" @click="copyInviteCode">
          {{ inviteCodeCopied ? '已复制' : '复制' }}
        </BaseButton>
      </div>

      <div class="company__grid" :class="{ 'company__grid--single': alreadyCompanion }">
        <section v-if="!alreadyCompanion" class="company__col" aria-label="本次行程好友">
          <div class="company__head">
            <h4>好友 <em>{{ filteredRows.length }}</em></h4>
            <div class="company__tools">
              <BaseInput v-model="friendKeyword" type="search" placeholder="搜索好友" clearable />
              <BaseButton size="sm" variant="outline" :disabled="!inviteOpen" :aria-expanded="uidOpen" @click="uidOpen = !uidOpen">
                按 UID 邀请
              </BaseButton>
            </div>
          </div>

          <div v-if="uidOpen && inviteOpen" class="company__tools">
            <BaseInput v-model="inviteUid" placeholder="好友 UID" aria-label="好友 UID" :input-props="{ inputmode: 'numeric' }" @keyup.enter="submitInvite" />
            <BaseButton size="sm" variant="primary" :disabled="inviteBlocked() || !/^[1-9]\d{4,19}$/.test(inviteUid.trim())" @click="submitInvite">
              邀请
            </BaseButton>
          </div>

          <ul v-if="visibleRows.length" class="people people--friends">
            <li v-for="row in visibleRows" :key="row.uid" class="person">
              <img
                v-if="row.avatar && !failedAvatars.has(String(row.uid))" class="person__avatar"
                :src="row.avatar" alt="" @error="markAvatarFailed(String(row.uid))"
              >
              <span v-else class="person__avatar person__avatar--text">{{ (row.nickname || row.uid).slice(0, 1) }}</span>
              <div class="person__meta">
                <b>{{ row.nickname || row.uid }}</b>
                <small v-if="row.level">Lv.{{ row.level }}</small>
                <small v-else-if="row.nickname">UID {{ row.uid }}</small>
              </div>
              <BaseButton
                v-if="row.state === FRIEND_STATE.INVITABLE && !row.pending"
                variant="primary" size="sm" :disabled="inviteBlocked()" @click="inviteFriend(String(row.uid))"
              >
                邀请同游
              </BaseButton>
              <span v-else class="person__state" :class="{ 'person__state--pending': row.pending }">
                {{ inviteState(row) }}<template v-if="!row.pending && row.state === FRIEND_STATE.TRAVELING && elapsedOf(row) > 0"> {{ durationText(elapsedOf(row)) }}</template>
              </span>
            </li>
          </ul>
          <p v-else class="empty-line">{{ friendKeyword.trim() ? '没有匹配的好友' : '当前行程暂无可邀请好友' }}</p>
          <BaseButton v-if="!expanded && hiddenCount > 0" class="company__more" size="sm" variant="text" @click="expanded = true">
            展开其余 {{ hiddenCount }} 位
          </BaseButton>
        </section>

        <section class="company__col" aria-label="收到的邀请">
          <div class="company__head">
            <h4>收到的邀请 <em>{{ received.length }}</em></h4>
          </div>
          <ul v-if="received.length" class="people">
            <li v-for="row in received" :key="row.uid" class="person">
              <img
                v-if="row.avatar && !failedAvatars.has(String(row.uid))" class="person__avatar"
                :src="row.avatar" alt="" @error="markAvatarFailed(String(row.uid))"
              >
              <span v-else class="person__avatar person__avatar--text">{{ (row.nickname || row.uid).slice(0, 1) }}</span>
              <div class="person__meta">
                <b>{{ row.nickname || row.uid }}</b>
                <small v-if="row.durationSec || row.durationMin">行程 {{ durationText(row.durationSec || row.durationMin * 60) }}</small>
              </div>
              <div class="person__actions">
                <BaseButton
                  size="sm" variant="primary" :disabled="busy.accept || running"
                  @click="emit('join', { uid: String(row.uid), inviteCode: row.inviteCode, nickname: row.nickname || String(row.uid) }); emit('accept', String(row.uid))"
                >
                  去准备
                </BaseButton>
                <BaseButton size="sm" variant="outline" :disabled="busy.refuse" @click="emit('reject', String(row.uid))">
                  忽略
                </BaseButton>
              </div>
            </li>
          </ul>
          <p v-else class="empty-line">暂无同游邀请</p>
        </section>
      </div>
    </section>

    <!-- 行囊里已解锁但库存为 0 的食物：点卡片弹出购买框（BuyGoods） -->
    <Teleport to="body">
      <div v-if="buyFoodTarget" class="ask" @click.self="closeBuy">
        <div class="buy" role="dialog" aria-modal="true" aria-label="购买行囊食物">
          <button type="button" class="buy__close" aria-label="关闭" @click="closeBuy">×</button>
          <h3 class="buy__title">购买</h3>
          <div class="buy__item">
            <span class="buy__art">
              <img v-if="buyFoodTarget.image" :src="travelAsset(buyFoodTarget.image)" alt="">
              <span v-else>{{ buyFoodTarget.name.slice(0, 1) }}</span>
            </span>
            <div class="buy__meta">
              <b>{{ buyFoodTarget.name }}</b>
              <p>{{ buyFoodTarget.desc || '放入行囊后即可带去旅行' }}</p>
            </div>
          </div>
          <div class="buy__stepper">
            <button type="button" :disabled="buyCount <= 1" @click="buyCount = Math.max(1, buyCount - 1)">−</button>
            <span class="buy__track">
              <input
                v-model.number="buyCount"
                type="range"
                min="1"
                :max="buyMax"
                step="1"
                :aria-label="`购买数量，最多 ${buyMax} 份`"
              >
            </span>
            <button type="button" :disabled="buyCount >= buyMax" @click="buyCount = Math.min(buyMax, buyCount + 1)">＋</button>
            <button type="button" class="buy__max" @click="buyCount = buyMax">最多</button>
          </div>
          <div class="buy__sum">
            <span>购买数量：<b>{{ buyCount }}</b> 份</span>
            <span class="buy__price">
              <TravelItemIcon :image="buyCurrencyImage" :name="buyCurrency" />
              {{ buyTotal.toLocaleString('zh-CN') }}
            </span>
          </div>
          <p class="buy__balance" :class="{ 'buy__balance--low': !buyEnough }">
            当前余额 <TravelItemIcon :image="buyCurrencyImage" :name="buyCurrency" /> {{ buyBalance.toLocaleString('zh-CN') }}
            <template v-if="!buyEnough"> · 还差 {{ (buyTotal - buyBalance).toLocaleString('zh-CN') }}</template>
          </p>
          <button
            type="button"
            class="buy__ok"
            :disabled="!buyEnough || busy.buyFood"
            @click="confirmBuy"
          >
            {{ busy.buyFood ? '购买中…' : (!buyEnough ? `余额不足` : '购买并放入') }}
          </button>
        </div>
      </div>
    </Teleport>

    <!-- 出发前有狗在看家：先确认收回（守护与旅行互斥） -->
    <Teleport to="body">
      <div v-if="recallAsk" class="ask" @click.self="cancelRecall">
        <div class="ask__card" role="dialog" aria-modal="true" aria-label="收回看家的狗狗">
          <h3>提示</h3>
          <p>是否收回当前看家的狗狗？</p>
          <div class="ask__foot">
            <button type="button" class="ask__cancel" @click="cancelRecall">
              取消
            </button>
            <button type="button" class="ask__ok" @click="confirmRecall">
              确认
            </button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.trip {
  --chuanshu-accent: #c96a35;
  --chuanshu-accent-soft: #fbeee2;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.hero {
  display: grid;
  gap: 12px;
  padding: 16px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background-color: var(--ui-surface-solid);
  box-shadow: var(--ui-shadow-sm);
}
.hero__meter {
  display: grid;
  gap: 12px;
  min-width: 0;
}
.hero__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  font-size: 13px;
  color: var(--ui-ink);
}
.hero__row--details {
  font-size: 12px;
  color: var(--ui-muted);
}
.hero__who,
.hero__items,
.hero__item,
.hero__mates,
.hero__skills,
.hero__level {
  display: flex;
  align-items: center;
  gap: 6px;
}
.hero__who,
.hero__items,
.hero__skills {
  flex-wrap: wrap;
}
.hero__who {
  column-gap: 12px;
}
.hero__items {
  column-gap: 12px;
}
.hero__item :deep(.travel-item-icon) {
  width: 30px;
  height: 30px;
  flex: none;
}
.hero__item .hero__no-toy {
  width: 18px;
  height: 18px;
  flex: none;
}
.hero__item {
  color: var(--ui-ink);
}
.hero__avatar {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  overflow: hidden;
  flex: none;
  border-radius: 8px;
}
.hero__avatar img {
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.hero__mates img {
  width: 20px;
  height: 20px;
  object-fit: cover;
  border-radius: 50%;
}
.hero__clock,
.hero__experience {
  flex-shrink: 0;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--ui-muted);
  white-space: nowrap;
}
.hero__clock > span {
  color: var(--chuanshu-accent);
}
.hero__level > span,
.hero__skills > span {
  color: var(--ui-good, #16834b);
}
.hero__level > span {
  font-size: var(--ui-font-size-tiny-12);
}
.hero__skills > span {
  padding: 2px 8px;
  border: 1px solid color-mix(in srgb, currentColor 58%, transparent);
  border-radius: 999px;
}
/* 游历结算：主色描边的待领横幅，和下方「来信」卡区分，不套米黄渐变 */
.settle {
  display: flex;
  align-items: center;
  gap: 11px;
  margin-bottom: 12px;
  padding: 11px 13px;
  border: 1px solid color-mix(in srgb, var(--ui-primary) 38%, var(--ui-border));
  border-radius: 12px;
  background: color-mix(in srgb, var(--ui-primary) 7%, var(--ui-surface-solid));
}
.settle__badge {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  flex: none;
  border-radius: 10px;
  font-size: 15px;
  font-weight: 400;
  color: var(--ui-primary);
  background: color-mix(in srgb, var(--ui-primary) 14%, var(--ui-surface-solid));
  border: 1px solid color-mix(in srgb, var(--ui-primary) 30%, transparent);
}
.settle__body {
  display: flex;
  flex: 1;
  min-width: 0;
  flex-direction: column;
  gap: 5px;
}
.settle__head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 8px;
}
.settle__head b {
  font-size: 12.5px;
  color: var(--ui-ink);
}
.settle__head span {
  font-size: 10.5px;
  color: var(--ui-muted);
}
.settle__items {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.settle__items em,
.settle__items span {
  padding: 1px 7px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  font-size: 10px;
  font-style: normal;
  color: var(--ui-muted);
  background: var(--ui-surface-solid);
}
.settle__items span {
  color: var(--ui-primary);
  border-color: color-mix(in srgb, var(--ui-primary) 30%, transparent);
}
.settle__btn {
  flex: none;
  padding: 6px 16px;
  border: none;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 400;
  color: #fff;
  background: var(--ui-primary);
  cursor: pointer;
}
.settle__btn:disabled {
  color: var(--ui-subtle);
  background: var(--ui-surface-soft);
  cursor: not-allowed;
}
.mailbox {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 12px;
  padding: 10px 12px;
  border: 1px solid color-mix(in srgb, #c9a227 40%, var(--ui-border));
  border-radius: 12px;
  background: linear-gradient(100deg,
    color-mix(in srgb, #f6e6b6 55%, var(--ui-surface-solid)),
    var(--ui-surface-solid));
}
.mailbox__badge {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  flex: none;
  border-radius: 9px;
  font-size: 15px;
  font-weight: 400;
  color: #8a6a12;
  background: #fff8e2;
  border: 1px solid color-mix(in srgb, #c9a227 38%, transparent);
}
.mailbox__text {
  display: flex;
  flex-direction: column;
  gap: 1px;
  flex: 1;
  min-width: 0;
}
.mailbox__text b {
  font-size: 12.5px;
  color: var(--ui-ink);
}
.mailbox__text small {
  font-size: 10.5px;
  color: #8a6a12;
}
.mailbox__btn {
  flex: none;
  padding: 5px 14px;
  border: none;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 400;
  color: #fff;
  background: #c9a227;
  cursor: pointer;
}
.mailbox__btn:disabled {
  color: var(--ui-subtle);
  background: var(--ui-surface-soft);
  cursor: not-allowed;
}
.letterlog {
  margin-bottom: 12px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface-solid);
  overflow: hidden;
}
.letterlog__head {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 9px 12px;
  border: none;
  font: inherit;
  text-align: left;
  background: transparent;
  cursor: pointer;
}
.letterlog__head:hover {
  background: var(--ui-surface-soft);
}
.letterlog__icon {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  flex: none;
  border-radius: 7px;
  font-size: 12px;
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
}
.letterlog__title {
  font-size: 12px;
  font-weight: 400;
  color: var(--ui-ink);
}
.letterlog__count {
  margin-left: auto;
  font-size: 10.5px;
  color: var(--ui-subtle);
}
.letterlog__arrow {
  width: 6px;
  height: 6px;
  margin-right: 2px;
  border-right: 1.5px solid var(--ui-muted);
  border-bottom: 1.5px solid var(--ui-muted);
  transform: rotate(45deg) translateY(-2px);
  transition: transform 0.18s ease;
}
.letterlog__arrow--open {
  transform: rotate(-135deg) translateY(-2px);
}
.letterlog__list {
  margin: 0;
  padding: 0;
  list-style: none;
  border-top: 1px solid var(--ui-border);
}
.letterlog__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 12px;
}
.letterlog__row + .letterlog__row {
  border-top: 1px dashed var(--ui-border);
}
.letterlog__main {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}
.letterlog__main b {
  font-size: 11.5px;
  font-weight: 400;
  color: var(--ui-ink);
}
.letterlog__main small {
  font-size: 10px;
  color: var(--ui-subtle);
}
.letterlog__gifts {
  flex: none;
  padding: 2px 9px;
  border-radius: 999px;
  font-size: 10.5px;
  color: #8a6a12;
  background: color-mix(in srgb, #f6e6b6 62%, var(--ui-surface-solid));
}
.picker,
.company {
  padding: 16px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface-solid);
  box-shadow: var(--ui-shadow-sm);
}
.company {
  display: grid;
  gap: 12px;
  padding: 12px;
  container-type: inline-size;
}
.picker__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}
.picker__head h3 {
  margin: 0;
  font-size: 14px;
  font-weight: 400;
  color: var(--ui-ink);
}
.picker__head span {
  font-size: 11px;
  color: var(--ui-subtle);
}
.coop {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 10px;
  padding: 6px 11px;
  border: 1px solid color-mix(in srgb, var(--chuanshu-accent) 26%, transparent);
  border-radius: 9px;
  font-size: 11.5px;
  color: var(--chuanshu-accent);
  background: var(--chuanshu-accent-soft);
}
.coop__dot {
  width: 6px;
  height: 6px;
  flex: none;
  border-radius: 50%;
  background: var(--chuanshu-accent);
}
.coop__text {
  flex: 1;
  min-width: 0;
}
.coop__text b {
  font-weight: 400;
}
.coop__off {
  flex: none;
  padding: 2px 8px;
  border: 1px solid color-mix(in srgb, var(--chuanshu-accent) 32%, transparent);
  border-radius: 999px;
  font-size: 10.5px;
  color: var(--chuanshu-accent);
  background: transparent;
  cursor: pointer;
}
.coop__off:hover {
  background: color-mix(in srgb, var(--chuanshu-accent) 12%, transparent);
}
.field {
  margin-bottom: 14px;
}
.field__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 8px;
}
.field__title {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  font-size: 12.5px;
  font-weight: 400;
  color: var(--ui-ink);
}
.field__title em {
  font-style: normal;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 400;
  color: var(--chuanshu-accent);
  background: var(--chuanshu-accent-soft);
}
.field__hint {
  font-size: 10.5px;
  color: var(--ui-subtle);
}
.picks {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(168px, 1fr));
  gap: 8px;
}
/* 食物卡多一列购买按钮，给足宽度避免库存/价格被挤成省略号 */
.picks--food {
  grid-template-columns: repeat(auto-fill, minmax(188px, 1fr));
}
.picks--toy {
  grid-template-columns: repeat(auto-fill, minmax(146px, 1fr));
}
.picks--dog {
  grid-template-columns: repeat(auto-fill, minmax(198px, 1fr));
}
.pick {
  position: relative;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 8px 10px;
  border: 1px solid var(--ui-border);
  border-radius: 11px;
  background: var(--ui-surface-solid);
  text-align: left;
  cursor: pointer;
  transition: border-color 0.15s ease, background 0.15s ease, transform 0.15s ease;
}
.pick:hover:not(:disabled):not(.pick--off) {
  border-color: var(--ui-border-strong);
  transform: translateY(-1px);
}
.pick--on {
  border-color: color-mix(in srgb, var(--chuanshu-accent) 62%, var(--ui-border));
  background: color-mix(in srgb, var(--chuanshu-accent-soft) 68%, var(--ui-surface-solid));
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--chuanshu-accent) 18%, transparent);
}
.pick--off {
  cursor: not-allowed;
  background: var(--ui-surface-soft);
}
/* 没库存 / 未解锁：整卡灰掉，和游戏里一致的置灰态 */
.pick--off .pick__art,
.pick--off .pick__body {
  filter: grayscale(1);
  opacity: 0.55;
}
.pick__stock {
  color: var(--ui-muted);
}
/* 未获得：唯一使用灰图/灰字的态 */
.pick--lock {
  cursor: not-allowed;
  border-style: dashed;
}
.pick--lock .pick__body b {
  color: var(--ui-subtle);
}
/* 旅行中：蓝色，图片保持彩色 */
.pick--trip {
  cursor: default;
  border-color: color-mix(in srgb, #3d7ea6 40%, var(--ui-border));
  background: color-mix(in srgb, #3d7ea6 8%, var(--ui-surface-solid));
}
.pick--trip .badge--busy {
  color: #3d7ea6;
  background: color-mix(in srgb, #3d7ea6 16%, transparent);
}
.pick--trip .pick__art {
  border: 1px solid color-mix(in srgb, #3d7ea6 26%, transparent);
}
/* 守护中：琥珀，图片保持彩色 */
.pick--guard {
  cursor: default;
  border-color: color-mix(in srgb, #b4762b 44%, var(--ui-border));
  background: color-mix(in srgb, #b4762b 10%, var(--ui-surface-solid));
}
/* 待结算 / 疲劳：中性但不用灰图 */
.pick--rest {
  cursor: not-allowed;
  background: var(--ui-surface-soft);
}
.pick--rest .pick__art {
  opacity: 0.85;
}
.pick__art {
  position: relative;
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  flex: none;
  border-radius: 10px;
  overflow: hidden;
  background: var(--ui-surface-soft);
}
.pick__art img {
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.pick--sm .pick__art {
  width: 38px;
  height: 38px;
}
.pick__art-text {
  font-size: 16px;
  font-weight: 400;
  color: var(--ui-subtle);
}
.pick__rarity {
  position: absolute;
  right: 1px;
  bottom: 1px;
  padding: 0 4px;
  border-radius: 999px;
  font-size: 9px;
  font-style: normal;
  font-weight: 400;
  color: #fff;
  background: var(--chuanshu-accent);
}
.pick__body {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
  flex: 1;
}
.pick__body b {
  font-size: 12.5px;
  font-weight: 400;
  color: var(--ui-ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pick__body small {
  font-size: 10px;
  color: var(--ui-subtle);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pick__lock {
  color: var(--ui-danger) !important;
}
.pick__price {
  color: var(--chuanshu-accent) !important;
}
.pick__badges {
  display: flex;
  gap: 4px;
  margin-top: 2px;
}
.badge {
  padding: 0 6px;
  border-radius: 999px;
  font-size: 9.5px;
  font-style: normal;
  line-height: 15px;
}
.badge--ok {
  color: #2f7a5a;
  background: color-mix(in srgb, #2f7a5a 14%, transparent);
}
/* 休息倒计时：数字等宽，秒数跳动时宽度不抖 */
.badge--clock {
  font-variant-numeric: tabular-nums;
}
.badge--guard {
  color: #b4762b;
  background: color-mix(in srgb, #b4762b 16%, transparent);
}
.badge--busy {
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
}
.badge--lock {
  color: var(--ui-subtle);
  background: var(--ui-surface-soft);
}
.pick__recall {
  flex: none;
  padding: 3px 9px;
  border: 1px solid color-mix(in srgb, #b4762b 42%, transparent);
  border-radius: 999px;
  font-size: 10px;
  color: #b4762b;
  background: transparent;
  cursor: pointer;
}
.pick__recall:hover:not(:disabled) {
  background: color-mix(in srgb, #b4762b 12%, transparent);
}
.pick__guard {
  flex: none;
  padding: 3px 10px;
  border: 1px solid color-mix(in srgb, var(--chuanshu-accent) 46%, transparent);
  border-radius: 999px;
  font-size: 10px;
  color: var(--chuanshu-accent);
  background: transparent;
  cursor: pointer;
}
.pick__guard:hover:not(:disabled) {
  background: var(--chuanshu-accent-soft);
}
.pick__guard:disabled,
.pick__recall:disabled {
  color: var(--ui-subtle);
  border-color: var(--ui-border);
  cursor: not-allowed;
}
.portion {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 0 0 14px;
  padding: 9px 12px;
  border: 1px dashed color-mix(in srgb, var(--chuanshu-accent) 34%, var(--ui-border));
  border-radius: 11px;
  background: color-mix(in srgb, var(--chuanshu-accent-soft) 42%, transparent);
}
.portion__label {
  display: flex;
  flex-direction: column;
  gap: 1px;
  flex: 1;
  min-width: 0;
}
.portion__label b {
  font-size: 12.5px;
  color: var(--ui-ink);
}
.portion__label small {
  font-size: 10.5px;
  color: var(--ui-muted);
}
.stepper {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  background: var(--ui-surface-solid);
}
.stepper button {
  display: grid;
  place-items: center;
  width: 24px;
  height: 22px;
  border: none;
  border-radius: 999px;
  font-size: 13px;
  line-height: 1;
  color: var(--chuanshu-accent);
  background: transparent;
  cursor: pointer;
}
.stepper button:hover:not(:disabled) {
  background: var(--chuanshu-accent-soft);
}
.stepper button:disabled {
  color: var(--ui-subtle);
  cursor: not-allowed;
}
.stepper b {
  min-width: 22px;
  font-size: 12.5px;
  text-align: center;
  color: var(--ui-ink);
  font-variant-numeric: tabular-nums;
}
.portion__total {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  flex: none;
}
.portion__total span {
  font-size: 10px;
  color: var(--ui-subtle);
}
.portion__total b {
  font-size: 13px;
  color: var(--chuanshu-accent);
  font-variant-numeric: tabular-nums;
}
.guardbar {
  display: flex;
  align-items: center;
  gap: 9px;
  margin: 0 0 9px;
  padding: 7px 10px;
  border: 1px solid color-mix(in srgb, #b4762b 40%, var(--ui-border));
  border-radius: 10px;
  background: color-mix(in srgb, #b4762b 9%, transparent);
}
.guardbar__art {
  width: 30px;
  height: 30px;
  flex: none;
  border-radius: 8px;
  object-fit: contain;
  background: var(--ui-surface-solid);
}
.guardbar__text {
  display: flex;
  flex-direction: column;
  gap: 1px;
  flex: 1;
  min-width: 0;
}
.guardbar__text b {
  font-size: 12px;
  color: var(--ui-ink);
}
.guardbar__text small {
  font-size: 10.5px;
  color: var(--ui-muted);
}
.guardbar__btn {
  flex: none;
  padding: 4px 12px;
  border: none;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 400;
  color: #fff;
  background: #b4762b;
  cursor: pointer;
}
.guardbar__btn:disabled {
  color: var(--ui-subtle);
  background: var(--ui-surface-soft);
  cursor: not-allowed;
}
.picker__foot {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 12px;
  padding-top: 12px;
}
.company__toolbar,
.company__head,
.company__code {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 12px;
}
.company__toolbar,
.company__code {
  padding-block-end: 12px;
  border-bottom: 1px solid var(--ui-border);
}
.company__code code {
  min-width: 0;
  overflow-wrap: anywhere;
  user-select: text;
}
.company__status,
.company__tools,
.person__actions {
  display: flex;
  align-items: center;
  gap: 6px;
}
.company__status,
.company__code,
.empty-line {
  font-size: var(--ui-content-item-font-height-tiny-12);
  color: var(--ui-muted);
}
.company__clock {
  color: var(--ui-primary);
  font-variant-numeric: tabular-nums;
}
.company__grid {
  display: grid;
  grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
  gap: 12px;
}
.company__grid--single {
  grid-template-columns: minmax(0, 1fr);
}
.company__col {
  display: grid;
  align-content: start;
  gap: 8px;
  min-width: 0;
}
.company__head {
  min-height: var(--ui-content-item-control-height-30);
}
.company__head h4 {
  font-size: var(--ui-font-size-small-13);
  color: var(--ui-ink);
}
.company__head em {
  color: var(--ui-muted);
  font-size: var(--ui-content-item-font-height-tiny-12);
  font-style: normal;
}
.people {
  display: grid;
  gap: 6px;
  padding: 0;
  margin: 0;
  list-style: none;
}
.people--friends {
  gap: 12px;
}
.person {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding: 8px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-control);
  background: var(--ui-surface-soft);
}
.person__avatar {
  width: 30px;
  height: 30px;
  flex: none;
  border-radius: 50%;
  object-fit: cover;
}
.person__avatar--text {
  display: grid;
  place-items: center;
  color: var(--ui-muted);
  background: var(--ui-surface-solid);
}
.person__meta {
  display: grid;
  flex: 1;
  gap: 2px;
  min-width: 0;
  font-size: var(--ui-font-size-small-13);
  color: var(--ui-ink);
}
.person__meta b {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.person__meta small,
.person__state {
  color: var(--ui-muted);
  font-size: var(--ui-content-item-font-height-tiny-12);
}
.person__state {
  padding: 2px 6px;
  border-radius: 999px;
  background: var(--ui-surface-solid);
  white-space: nowrap;
}
.empty-line {
  padding: 12px;
  text-align: center;
}
.company__more {
  justify-self: start;
}
@container (max-width: 620px) {
  .company__grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
/* 收回确认弹窗：Teleport 到 body，用固定色 */
.ask {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: grid;
  place-items: center;
  padding: 18px;
  background: rgb(28 20 12 / 52%);
  backdrop-filter: blur(2px);
}
.ask__card {
  width: min(340px, 100%);
  padding: 18px 20px 16px;
  border: 1px solid #e6d0ab;
  border-radius: 16px;
  background: linear-gradient(180deg, #fffdf6, #fbf1dd);
  box-shadow: 0 20px 52px rgb(40 26 10 / 32%);
  text-align: center;
}
.ask__card h3 {
  margin: 0 0 10px;
  padding-bottom: 9px;
  border-bottom: 1px dashed #e3cfae;
  font-size: 14px;
  font-weight: 400;
  color: #7a5230;
}
.ask__card p {
  margin: 0 0 16px;
  font-size: 13px;
  color: #5b4a33;
}
.ask__foot {
  display: flex;
  gap: 10px;
}
.ask__foot button {
  flex: 1;
  padding: 8px 0;
  border-radius: 999px;
  font-size: 12.5px;
  font-weight: 400;
  cursor: pointer;
}
.ask__cancel {
  border: 1px solid #dcc6a2;
  color: #7a5230;
  background: #fffaf0;
}
.ask__ok {
  border: 1px solid #6fae4f;
  color: #fff;
  background: linear-gradient(180deg, #8ecb62, #66a844);
}

/* 食物卡片：左侧选中区 + 右侧常驻「购买」按钮 */
.pick__buy {
  flex: none;
  align-self: center;
  margin-left: auto;
  padding: 5px 10px;
  border: 1px solid color-mix(in srgb, var(--chuanshu-accent) 52%, var(--ui-border));
  border-radius: 999px;
  background: color-mix(in srgb, var(--chuanshu-accent) 10%, var(--ui-surface-solid));
  color: var(--chuanshu-accent);
  font-size: 10.5px;
  font-weight: 400;
  line-height: 1.3;
  white-space: nowrap;
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
}
.pick__buy:hover {
  background: var(--chuanshu-accent);
  border-color: var(--chuanshu-accent);
  color: #fff;
}
.cur {
  display: inline-grid;
  place-items: center;
  min-width: 15px;
  height: 15px;
  padding: 0 3px;
  border-radius: 999px;
  font-size: 9px;
  font-weight: 400;
  line-height: 1;
  color: #fff;
  white-space: nowrap;
}
.cur--gold {
  background: linear-gradient(180deg, #f3bb43, #dd8b1f);
}
.cur--diamond {
  background: linear-gradient(180deg, #6bc2f2, #3582c4);
}

/* 行囊食物购买弹层：与游戏内「购买」面板同构 */
.buy {
  position: relative;
  width: min(360px, 100%);
  padding: 22px 20px 18px;
  border: 1px solid #e6d0ab;
  border-radius: 18px;
  background: linear-gradient(180deg, #fffdf6, #f9eed9);
  box-shadow: 0 20px 52px rgb(40 26 10 / 32%);
}
.buy__close {
  position: absolute;
  top: 10px;
  right: 12px;
  width: 26px;
  height: 26px;
  border: none;
  border-radius: 50%;
  font-size: 18px;
  line-height: 1;
  color: #8b6544;
  background: #f2dfbe;
  cursor: pointer;
}
.buy__title {
  margin: 0 0 14px;
  padding-bottom: 9px;
  border-bottom: 1px dashed #e3cfae;
  font-size: 15px;
  font-weight: 400;
  text-align: center;
  color: #7a5230;
}
.buy__item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px;
  border: 1px solid #eddbb9;
  border-radius: 12px;
  background: rgb(255 255 255 / 62%);
}
.buy__art {
  display: grid;
  place-items: center;
  flex: none;
  width: 52px;
  height: 52px;
  border-radius: 12px;
  font-size: 18px;
  font-weight: 400;
  color: #9a7752;
  background: #f7e9cf;
  overflow: hidden;
}
.buy__art img {
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.buy__meta {
  min-width: 0;
}
.buy__meta b {
  font-size: 14px;
  color: #5b4128;
}
.buy__meta p {
  margin: 4px 0 0;
  font-size: 11px;
  line-height: 1.5;
  color: #967a5b;
}
.buy__stepper {
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 16px 0 10px;
}
.buy__stepper button {
  flex: none;
  width: 30px;
  height: 28px;
  border: 1px solid #dcc6a2;
  border-radius: 8px;
  font-size: 15px;
  color: #7a5230;
  background: #fffaf0;
  cursor: pointer;
}
.buy__stepper button:disabled {
  color: #bca98d;
  background: #f5ecdc;
  cursor: not-allowed;
}
.buy__stepper .buy__max {
  width: auto;
  padding: 0 8px;
  font-size: 11px;
}
.buy__track {
  flex: 1;
  display: flex;
  align-items: center;
}
.buy__track input {
  width: 100%;
  accent-color: #8ecb62;
}
.buy__sum {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding-top: 9px;
  border-top: 1px dashed #e3cfae;
  font-size: 12px;
  color: #7a5230;
}
.buy__sum b {
  font-size: 14px;
}
.buy__price {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-weight: 400;
  color: #8a5a24;
}
.buy__balance {
  margin: 8px 0 12px;
  font-size: 11px;
  text-align: right;
  color: #9b8467;
}
.buy__balance--low {
  color: #c2543c;
}
.buy__ok {
  width: 100%;
  padding: 10px 0;
  border: 1px solid #6fae4f;
  border-radius: 999px;
  font-size: 13px;
  font-weight: 400;
  color: #fff;
  background: linear-gradient(180deg, #8ecb62, #66a844);
  box-shadow: 0 4px 0 #568c36;
  cursor: pointer;
}
.buy__ok:disabled {
  border-color: #d2c2a8;
  color: #fff;
  background: #b9ab95;
  box-shadow: none;
  cursor: not-allowed;
}
@media (max-width: 400px) {
  .buy {
    padding: 20px 14px 16px;
  }
}
b, strong, h2, h3, h4, h5, dt, button { font-weight: 400; }
.travel-rewards { display: inline-flex; flex-wrap: wrap; gap: 4px 8px; }

.travel-pickers {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}
.travel-picker {
  display: grid;
  grid-template-rows: auto 1fr;
  gap: 6px;
  min-width: 0;
}
.travel-select, .travel-menu, .travel-info, .travel-fill-message {
  font-size: var(--ui-content-item-font-height-tiny-12);
}
.travel-select, .travel-option {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  padding: 4px;
  border: 1px solid var(--ui-border);
  border-radius: 8px;
  background: var(--ui-surface-solid);
}
.travel-select {
  box-sizing: border-box;
  min-height: 50px;
  padding: 12px;
}
.travel-select__value {
  line-height: 1;
}
.travel-select__value, .travel-option__value {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 6px;
  min-width: 0;
  text-align: left;
  color: var(--ui-text);
}
.travel-select__value > span:last-child, .travel-option__value > span:last-child {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.travel-select small, .travel-option small {
  display: block;
  padding-block-start: 4px;
  font-size: inherit;
  color: var(--ui-subtle);
}
.travel-option__art {
  display: grid;
  place-items: center;
  flex: none;
  width: 30px;
  height: 30px;
}
.travel-option__art img {
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.travel-option__none {
  transform: scaleX(-1);
  font-size: 18px;
  color: var(--ui-subtle);
}
.travel-menu {
  display: grid;
  gap: 6px;
  min-width: min(280px, 70vw);
  max-height: 300px;
  overflow: auto;
}
.travel-option--selected {
  border-color: var(--chuanshu-accent);
}
.travel-option--off {
  background: var(--ui-surface-soft);
}
.travel-option--off .travel-option__art {
  filter: grayscale(1);
}
.travel-option--off .travel-option__value:disabled {
  background: transparent !important;
  color: var(--ui-subtle);
}
.travel-option--rest .travel-option__art {
  filter: grayscale(.45);
}
.travel-picker__action {
  flex: none;
  padding: 3px 4px;
  color: var(--chuanshu-accent);
  white-space: nowrap;
}
.travel-picker__icon {
  display: inline-grid;
  place-items: center;
  padding: 2px;
  color: var(--ui-subtle);
  font-size: 14px;
}
.travel-picker__icon:hover {
  color: var(--theme-primary);
}
.travel-quantity {
  display: flex;
  align-items: center;
  gap: 2px;
  white-space: nowrap;
}
.travel-quantity input {
  box-sizing: content-box;
  width: 4ch;
  padding: 2px 3px;
  border: 1px solid var(--ui-border);
  border-radius: 5px;
  text-align: center;
}
.picker {
  position: relative;
}
.travel-info {
  position: fixed;
  z-index: 2200;
  display: grid;
  gap: 8px;
  width: min(300px, calc(100vw - 24px));
  max-height: 280px;
  overflow: auto;
  padding: 8px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-surface-solid);
  box-shadow: var(--ui-shadow-sm);
}
.travel-info__number {
  color: var(--ui-good, #16834b);
}
.travel-fill-message {
  flex: 1;
  color: var(--ui-subtle);
}
.person__state--pending {
  outline: 1px dashed var(--ui-border);
}
</style>
