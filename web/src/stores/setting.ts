import { defineStore } from 'pinia'
import { ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'

export type RanchFeedStage = 'any' | 'longest' | 'to_production' | 'near_harvest'

export interface AutomationConfig {
  restaurant_enabled?: boolean
  restaurant_interval_seconds?: number
  restaurant_reserve?: number
  restaurant_clean?: boolean
  restaurant_mooch?: boolean
  restaurant_friend_clean?: boolean
  restaurant_friend_hire?: boolean
  restaurant_checkout?: boolean
  restaurant_restock?: boolean
  restaurant_place?: boolean
  restaurant_upgrade?: boolean
  restaurant_study?: boolean
  restaurant_host?: string
  restaurant_research?: boolean
  restaurant_hire?: boolean
  restaurant_wages?: boolean
  restaurant_hours?: number
  restaurant_tasks?: boolean
  restaurant_opening?: boolean
  restaurant_pass?: boolean
  restaurant_free_gifts?: boolean
  restaurant_buy_barley?: boolean
  planting_enabled?: boolean
  fertilizer_enabled?: boolean
  ranch_production_enabled?: boolean
  ranch_facilities_enabled?: boolean
  friends_enabled?: boolean
  activity_enabled?: boolean
  ranch_produce?: boolean
  ranch_harvest?: boolean
  ranch_buy?: boolean
  ranch_upgrade?: boolean
  ranch_sell?: boolean
  ranch_market_strategy?: 'available' | 'priority'
  ranch_market_priority?: number[]
  ranch_market_organic?: boolean
  ranch_market_organic_poop?: boolean
  ranch_market_organic_pinecone?: boolean
  ranch_grass?: boolean
  ranch_grass_buy?: boolean
  ranch_grass_threshold_percent?: number
  ranch_fill_cans?: boolean
  ranch_feed_normal?: boolean
  ranch_feed_normal_stage?: RanchFeedStage
  ranch_feed_organic?: boolean
  ranch_feed_organic_stage?: RanchFeedStage
  ranch_clean?: boolean
  ranch_stroke?: boolean
  ranch_friend_patrol?: boolean
  ranch_friend_steal?: boolean
  ranch_friend_clean?: boolean
  ranch_friend_mosquito?: boolean
  ranch_task?: boolean
  ranch_illustrated?: boolean
  ranch_share?: boolean
  ranch_daily_benefit?: boolean
  ranch_coupon_gift_buy?: boolean
  ranch_lab_auto?: boolean
  ranch_decor_place?: boolean
  ranch_decor_gift?: boolean
  ranch_open_shiny_gift?: boolean
  ranch_check_minutes?: number
  ranch_check_min_seconds?: number
  ranch_check_max_seconds?: number
  ranch_strategy?: string
  ranch_bag_fallback?: string
  ranch_coop_animal?: number
  ranch_shed_animal?: number
  ranch_coop_cub_priority?: number[]
  ranch_shed_cub_priority?: number[]
  farm?: boolean
  farm_harvest_tiangong?: boolean
  farm_push?: boolean
  land_upgrade?: boolean
  friend?: boolean
  friend_auto_accept?: boolean
  task?: boolean
  farm_email_rewards?: boolean
  farm_free_gifts?: boolean
  farm_daily_share?: boolean
  farm_illustrated?: boolean
  farm_vip_gift?: boolean
  farm_month_card_gift?: boolean
  muge_claim_celebration?: boolean
  muge_claim_friends?: boolean
  muge_claim_handbook?: boolean
  muge_claim_personality?: boolean
  sell?: boolean
  pet_auto_feed?: boolean
  fertilizer?: string
  fertilizer_multi_season?: boolean
  fertilizer_land_types?: string[]
  fertilizer_land_strategies?: Record<string, string>
  fertilizer_smart_seconds?: number
  friend_steal?: boolean
  friend_help?: boolean
  friend_bad?: boolean
  friend_help_exp_limit?: boolean
  friend_help_protect_dog_ignore_exp_limit?: boolean
  friend_close_help_harvest?: boolean
  friend_close_help_plant?: boolean
  fertilizer_gift?: boolean
  open_companion_gift?: boolean
  fertilizer_buy_organic?: boolean
  fertilizer_buy_normal?: boolean
  mystery_shop_auto_buy?: boolean
  mystery_shop_allow_gold?: boolean
  mystery_shop_allow_coupon?: boolean
  mystery_shop_allow_gold_bean?: boolean
  mystery_shop_allow_diamond?: boolean
  mystery_shop_arrival_notify?: boolean
  mystery_shop_purchase_notify?: boolean
  mall_coupon_gift_buy?: boolean
  rare_shop_auto_refresh?: boolean
  rare_shop_allow_gold?: boolean
  rare_shop_allow_diamond?: boolean
  rare_shop_only_missing_illustrated?: boolean
  skip_own_weed_bug?: boolean
  /** 巡田时跳过清理农场里已放置的互动道具（烟花/兔子/大葱），留给农场主手动点燃。 */
  skip_auto_social_cleanup?: boolean
  show_manual_fertilizer?: boolean
  solar_calendar_claim_events?: boolean
  solar_calendar_claim_seasons?: boolean
  solar_calendar_answer_quiz?: boolean
  close_friend_auto_enabled?: boolean
  close_friend_auto_interval_minutes?: number
  close_friend_auto_gids?: string[]
  close_friend_auto_place_item?: boolean
  close_friend_auto_claim_reward?: boolean
  /** 宠物旅行自动化（领奖 / 出游 / 买食物 / 看护换岗，默认全开） */
  travel_auto_enabled?: boolean
  travel_auto_claim_letter?: boolean
  travel_auto_claim_settle?: boolean
  travel_auto_claim_pass?: boolean
  travel_auto_claim_initial?: boolean
  /** @deprecated 已合并进 travel_auto_enabled，旧配置保留字段但界面不再展示 */
  travel_auto_coop?: boolean
  travel_auto_panda_collection?: boolean
  travel_auto_dog_choice?: string
  travel_auto_dog_candidates?: string[]
  travel_auto_food_choice?: string
  travel_auto_toy_choice?: string
  travel_auto_food_count?: number
  travel_auto_buy_food?: boolean
  travel_auto_use_advanced_food?: boolean
  travel_auto_guard_swap?: boolean
  /** 自动收取好友赠来的明信片（重复卡折成的碎片一并收下） */
  travel_auto_claim_card?: boolean
  travel_auto_claim_book_progress?: boolean
  /** 自动邀请同游：出发后 60 分钟窗口内有效 */
  travel_auto_invite?: boolean
  /** 自动接受同游邀请：空闲时接受好友邀请 */
  travel_auto_accept_invite?: boolean
}

export interface IntervalsConfig {
  farm?: number
  friend?: number
  farmMin?: number
  farmMax?: number
  friendMin?: number
  friendMax?: number
  helpMin?: number
  helpMax?: number
  stealMin?: number
  stealMax?: number
}

export interface FriendQuietHoursConfig {
  enabled?: boolean
  start?: string
  end?: string
  continueFarm?: boolean
}

export interface OfflineChannelCredential {
  token: string
  wxPusherUid: string
}

export const FARM_ACTIVITY_OPTIONS = [
  { value: 'cropHarvest', label: '收获作物' },
  { value: 'animalHarvest', label: '收获动物' },
  { value: 'sale', label: '出售成功' },
  { value: 'reward', label: '领取奖励' },
] as const

export interface OfflineConfig {
  channel: string
  endpoint: string
  token: string
  secret: string
  wxPusherUid: string
  channelCredentials: Record<string, OfflineChannelCredential>
  title: string
  msg: string
  notificationTypes: { offline: boolean, mysteryArrival: boolean, mysteryPurchase: boolean, farmActivity: boolean, rareShopPurchase: boolean }
  mysteryMessages: { mysteryArrival: string, mysteryPurchase: string }
  farmActivityEvents: typeof FARM_ACTIVITY_OPTIONS[number]['value'][]
}

export interface UIConfig {
  theme?: string
}

export interface AutoCodeRefreshConfig {
  enabled: boolean
  offlineDelaySeconds?: number
  intervalMinutes: number
  maxRetries: number
}

export interface SettingsState {
  plantingStrategy: string
  preferredSeedId: number
  bagSeedPriority: number[]
  bagSeedMultiLandReservationEnabled: boolean
  bagSeedLandTypes: Record<string, string[]>
  bagSeedFallbackStrategy: string
  rankedSeedFallbackStrategy: string
  intervals: IntervalsConfig
  friendQuietHours: FriendQuietHoursConfig
  automation: AutomationConfig
  ui: UIConfig
  offlineReminder: OfflineConfig
  stealDelaySeconds: number
  plantDelaySeconds: number
  fertilizerBuyOrganicCount: number
  fertilizerBuyOrganicThresholdHours: number
  fertilizerBuyNormalCount: number
  fertilizerBuyNormalThresholdHours: number
  fertilizerBuyCheckIntervalMinutes: number
  fertilizerBuyNormalCheckIntervalMinutes: number
  emailClaimHour: number
  autoAcceptFriendMinLevel: number
  autoAcceptRequireOwnLevel: boolean
}

type SaveableSettingsKey
  = | 'plantingStrategy'
    | 'preferredSeedId'
    | 'bagSeedPriority'
    | 'bagSeedMultiLandReservationEnabled'
    | 'bagSeedLandTypes'
    | 'bagSeedFallbackStrategy'
    | 'rankedSeedFallbackStrategy'
    | 'intervals'
    | 'friendQuietHours'
    | 'automation'
    | 'stealDelaySeconds'
    | 'plantDelaySeconds'
    | 'fertilizerBuyOrganicCount'
    | 'fertilizerBuyOrganicThresholdHours'
    | 'fertilizerBuyNormalCount'
    | 'fertilizerBuyNormalThresholdHours'
    | 'fertilizerBuyCheckIntervalMinutes'
    | 'fertilizerBuyNormalCheckIntervalMinutes'
    | 'emailClaimHour'
    | 'autoAcceptFriendMinLevel'
    | 'autoAcceptRequireOwnLevel'

export type SettingsSavePayload = Partial<Pick<SettingsState, SaveableSettingsKey>>

const SAVEABLE_SETTINGS_KEYS: SaveableSettingsKey[] = [
  'plantingStrategy',
  'preferredSeedId',
  'bagSeedPriority',
  'bagSeedMultiLandReservationEnabled',
  'bagSeedLandTypes',
  'bagSeedFallbackStrategy',
  'rankedSeedFallbackStrategy',
  'intervals',
  'friendQuietHours',
  'automation',
  'stealDelaySeconds',
  'plantDelaySeconds',
  'fertilizerBuyOrganicCount',
  'fertilizerBuyOrganicThresholdHours',
  'fertilizerBuyNormalCount',
  'fertilizerBuyNormalThresholdHours',
  'fertilizerBuyCheckIntervalMinutes',
  'fertilizerBuyNormalCheckIntervalMinutes',
  'emailClaimHour',
  'autoAcceptFriendMinLevel',
  'autoAcceptRequireOwnLevel',
]

function createDefaultSettings(): SettingsState {
  return {
    plantingStrategy: 'max_exp',
    preferredSeedId: 0,
    bagSeedPriority: [],
    bagSeedMultiLandReservationEnabled: false,
    bagSeedLandTypes: {},
    bagSeedFallbackStrategy: 'level',
    rankedSeedFallbackStrategy: '',
    intervals: {},
    friendQuietHours: { enabled: false, start: '23:00', end: '07:00', continueFarm: true },
    automation: {},
    ui: {},
    offlineReminder: {
      channel: 'wxpusher',
      endpoint: '',
      token: '',
      secret: '',
      wxPusherUid: '',
      channelCredentials: {
        qmsg: { token: '', wxPusherUid: '' },
        wxpusher: { token: '', wxPusherUid: '' },
        wxpusher_wechat: { token: '', wxPusherUid: '' },
        bark: { token: '', wxPusherUid: '' },
      },
      title: '',
      msg: '账号下线',
      notificationTypes: { offline: true, mysteryArrival: false, mysteryPurchase: false, farmActivity: false, rareShopPurchase: false },
      mysteryMessages: { mysteryArrival: '神秘商人到访', mysteryPurchase: '神秘商人到访' },
      farmActivityEvents: FARM_ACTIVITY_OPTIONS.map(option => option.value),
    },
    stealDelaySeconds: 0,
    plantDelaySeconds: 0,
    fertilizerBuyOrganicCount: 10,
    fertilizerBuyOrganicThresholdHours: 10,
    fertilizerBuyNormalCount: 10,
    fertilizerBuyNormalThresholdHours: 10,
    fertilizerBuyCheckIntervalMinutes: 30,
    fertilizerBuyNormalCheckIntervalMinutes: 30,
    emailClaimHour: 10,
    autoAcceptFriendMinLevel: 0,
    autoAcceptRequireOwnLevel: false,
  }
}

function createDefaultAutoCodeRefresh(): AutoCodeRefreshConfig {
  return {
    enabled: true,
    offlineDelaySeconds: 300,
    intervalMinutes: 2,
    maxRetries: 8,
  }
}

function cloneValue<T>(value: T): T {
  if (value === undefined || value === null)
    return value
  return JSON.parse(JSON.stringify(value))
}

export const useSettingStore = defineStore('setting', () => {
  const settings = ref<SettingsState>(createDefaultSettings())
  const loading = ref(false)
  const loadedAccountId = ref('')
  const autoCodeRefresh = ref<AutoCodeRefreshConfig>(createDefaultAutoCodeRefresh())
  const autoCodeRefreshLoading = ref(false)
  let pendingRequests = 0
  let fetchRevision = 0
  let latestRequestedAccountId = ''

  function beginRequest() {
    pendingRequests++
    loading.value = true
  }

  function endRequest() {
    pendingRequests = Math.max(0, pendingRequests - 1)
    loading.value = pendingRequests > 0
  }

  function applyFetchedSettings(data: any) {
    const defaults = createDefaultSettings()
    settings.value = {
      plantingStrategy: data.strategy || defaults.plantingStrategy,
      preferredSeedId: data.preferredSeed || defaults.preferredSeedId,
      bagSeedPriority: cloneValue(data.bagSeedPriority ?? defaults.bagSeedPriority),
      bagSeedMultiLandReservationEnabled: data.bagSeedMultiLandReservationEnabled ?? defaults.bagSeedMultiLandReservationEnabled,
      bagSeedLandTypes: cloneValue(data.bagSeedLandTypes ?? defaults.bagSeedLandTypes),
      bagSeedFallbackStrategy: data.bagSeedFallbackStrategy ?? defaults.bagSeedFallbackStrategy,
      rankedSeedFallbackStrategy: data.rankedSeedFallbackStrategy ?? defaults.rankedSeedFallbackStrategy,
      intervals: cloneValue(data.intervals || defaults.intervals),
      friendQuietHours: {
        ...defaults.friendQuietHours,
        ...(cloneValue(data.friendQuietHours) || {}),
      },
      automation: cloneValue(data.automation || defaults.automation),
      ui: cloneValue(data.ui || defaults.ui),
      offlineReminder: {
        ...defaults.offlineReminder,
        ...(cloneValue(data.offlineReminder) || {}),
        notificationTypes: { ...defaults.offlineReminder.notificationTypes, ...data.offlineReminder?.notificationTypes },
        mysteryMessages: { ...defaults.offlineReminder.mysteryMessages, ...data.offlineReminder?.mysteryMessages },
        farmActivityEvents: cloneValue(data.offlineReminder?.farmActivityEvents ?? defaults.offlineReminder.farmActivityEvents),
        channelCredentials: {
          ...defaults.offlineReminder.channelCredentials,
          ...((cloneValue(data.offlineReminder) || {}).channelCredentials || {}),
        },
      },
      stealDelaySeconds: data.stealDelaySeconds ?? defaults.stealDelaySeconds,
      plantDelaySeconds: data.plantDelaySeconds ?? defaults.plantDelaySeconds,
      fertilizerBuyOrganicCount: data.fertilizerBuyOrganicCount ?? defaults.fertilizerBuyOrganicCount,
      fertilizerBuyOrganicThresholdHours: data.fertilizerBuyOrganicThresholdHours ?? defaults.fertilizerBuyOrganicThresholdHours,
      fertilizerBuyNormalCount: data.fertilizerBuyNormalCount ?? defaults.fertilizerBuyNormalCount,
      fertilizerBuyNormalThresholdHours: data.fertilizerBuyNormalThresholdHours ?? defaults.fertilizerBuyNormalThresholdHours,
      fertilizerBuyCheckIntervalMinutes: data.fertilizerBuyCheckIntervalMinutes ?? defaults.fertilizerBuyCheckIntervalMinutes,
      fertilizerBuyNormalCheckIntervalMinutes: data.fertilizerBuyNormalCheckIntervalMinutes ?? data.fertilizerBuyCheckIntervalMinutes ?? defaults.fertilizerBuyNormalCheckIntervalMinutes,
      emailClaimHour: data.emailClaimHour ?? defaults.emailClaimHour,
      autoAcceptFriendMinLevel: data.autoAcceptFriendMinLevel ?? defaults.autoAcceptFriendMinLevel,
      autoAcceptRequireOwnLevel: data.autoAcceptRequireOwnLevel ?? defaults.autoAcceptRequireOwnLevel,
    }
  }

  function applySavedSettings(payload: SettingsSavePayload, data: any) {
    const normalized = data && typeof data === 'object' ? data : {}
    for (const key of SAVEABLE_SETTINGS_KEYS) {
      if (key === 'automation' || key === 'intervals') {
        if (Object.prototype.hasOwnProperty.call(normalized, key))
          settings.value[key] = cloneValue(normalized[key])
        else if (Object.prototype.hasOwnProperty.call(payload, key))
          Object.assign(settings.value[key], cloneValue(payload[key]))
        continue
      }
      if (Object.prototype.hasOwnProperty.call(payload, key))
        (settings.value as any)[key] = cloneValue(payload[key])
      if (Object.prototype.hasOwnProperty.call(normalized, key))
        (settings.value as any)[key] = cloneValue(normalized[key])
    }

    if (normalized.strategy !== undefined)
      settings.value.plantingStrategy = normalized.strategy || 'max_exp'
    if (normalized.preferredSeed !== undefined)
      settings.value.preferredSeedId = normalized.preferredSeed || 0
  }

  async function fetchSettings(accountId: string) {
    if (!accountId)
      return false
    const requestRevision = ++fetchRevision
    latestRequestedAccountId = accountId
    loadedAccountId.value = ''
    beginRequest()
    try {
      const { data } = await api.get('/api/settings', {
        headers: { 'x-account-id': accountId },
      })
      if (requestRevision !== fetchRevision)
        return false
      if (data && data.ok && data.data) {
        applyFetchedSettings(data.data)
        loadedAccountId.value = accountId
        return true
      }
      return false
    }
    finally {
      endRequest()
    }
  }

  async function saveSettings(accountId: string, newSettings: SettingsSavePayload) {
    if (!accountId)
      return { ok: false, error: '未选择账号' }

    const payload: SettingsSavePayload = {}
    for (const key of SAVEABLE_SETTINGS_KEYS) {
      if (Object.prototype.hasOwnProperty.call(newSettings, key))
        (payload as any)[key] = cloneValue(newSettings[key])
    }

    if (Object.keys(payload).length === 0)
      return { ok: false, error: '没有需要保存的设置' }

    beginRequest()
    try {
      const { data } = await api.post('/api/settings/save', payload, {
        headers: { 'x-account-id': accountId },
        timeout: 15000,
      })
      if ((data?.ok || data?.saved) && ['preferred', 'bag_priority', 'illustrated'].includes(payload.plantingStrategy || '')
        && payload.bagSeedFallbackStrategy === 'illustrated'
        && data.data?.bagSeedFallbackStrategy !== 'illustrated') {
        return { ok: false, error: '后端未确认图鉴第二策略已保存，请更新后端后重试' }
      }
      if ((data?.ok || data?.saved) && payload.rankedSeedFallbackStrategy !== undefined
        && payload.rankedSeedFallbackStrategy !== settings.value.rankedSeedFallbackStrategy
        && data.data?.rankedSeedFallbackStrategy !== payload.rankedSeedFallbackStrategy) {
        return { ok: false, error: '后端未确认第二优先策略已保存，请更新后端后重试' }
      }
      if (!data?.ok) {
        if (data?.saved && (!latestRequestedAccountId || latestRequestedAccountId === accountId)) {
          loadedAccountId.value = accountId
          applySavedSettings(payload, data.data)
        }
        return {
          ok: false,
          saved: !!data?.saved,
          unconfirmed: !!data?.unconfirmed,
          data: data?.data,
          error: getApiErrorMessage(data, '保存失败'),
        }
      }

      if (!latestRequestedAccountId || latestRequestedAccountId === accountId) {
        loadedAccountId.value = accountId
        applySavedSettings(payload, data.data)
      }
      return { ok: true, data: data.data }
    }
    catch (error: any) {
      return { ok: false, error: getApiErrorMessage(error, '保存失败') }
    }
    finally {
      endRequest()
    }
  }

  /** 刷新设置是全局的，不依当前账号，所以不能用带账号头的 loading。 */
  async function fetchAutoCodeRefresh() {
    autoCodeRefreshLoading.value = true
    try {
      const { data } = await api.get('/api/settings/auto-code-refresh')
      if (!data?.ok)
        return { ok: false, error: getApiErrorMessage(data, '读取失败') }
      autoCodeRefresh.value = {
        ...createDefaultAutoCodeRefresh(),
        ...(data.data || {}),
      }
      return { ok: true }
    }
    catch (error: any) {
      return { ok: false, error: getApiErrorMessage(error, '读取失败') }
    }
    finally {
      autoCodeRefreshLoading.value = false
    }
  }

  async function saveAutoCodeRefresh(config: AutoCodeRefreshConfig) {
    autoCodeRefreshLoading.value = true
    try {
      const { data } = await api.post('/api/settings/auto-code-refresh', config)
      if (data && data.ok) {
        autoCodeRefresh.value = {
          ...createDefaultAutoCodeRefresh(),
          ...(data.data || config),
        }
        return { ok: true }
      }
      return { ok: false, error: getApiErrorMessage(data, '保存失败') }
    }
    catch (error: any) {
      return { ok: false, error: getApiErrorMessage(error, '保存失败') }
    }
    finally {
      autoCodeRefreshLoading.value = false
    }
  }

  async function runAutoCodeRefresh(accountId: string) {
    if (!accountId)
      return { ok: false, error: '未选择账号' }
    try {
      const { data } = await api.post('/api/settings/auto-code-refresh/run', {}, {
        headers: { 'x-account-id': accountId },
        timeout: 60000,
      })
      if (data && data.ok && data.data?.ok !== false)
        return { ok: true }
      return { ok: false, error: getApiErrorMessage(data, '刷新失败') }
    }
    catch (error: any) {
      return { ok: false, error: getApiErrorMessage(error, '刷新失败') }
    }
  }

  async function saveOfflineConfig(config: OfflineConfig, accountId: string) {
    beginRequest()
    try {
      const { data } = await api.post('/api/settings/offline-reminder', config, { headers: { 'x-account-id': accountId } })
      if (data && data.ok) {
        if (loadedAccountId.value === accountId)
          settings.value.offlineReminder = { ...cloneValue(config), ...data.data }
        return { ok: true }
      }
      return { ok: false, error: '保存失败' }
    }
    catch (error: any) {
      return { ok: false, error: getApiErrorMessage(error, '保存失败') }
    }
    finally {
      endRequest()
    }
  }

  async function fetchOfflineDefault(): Promise<{ ok: boolean, exists: boolean, config: OfflineConfig | null }> {
    try {
      const { data } = await api.get('/api/settings/offline-reminder/default')
      if (data && data.ok) {
        return { ok: true, exists: data.data?.exists === true, config: data.data?.config || null }
      }
      return { ok: false, exists: false, config: null }
    }
    catch {
      return { ok: false, exists: false, config: null }
    }
  }

  async function saveOfflineDefault(config: OfflineConfig) {
    try {
      const { data } = await api.put('/api/settings/offline-reminder/default', { config })
      if (data && data.ok) {
        return { ok: true }
      }
      return { ok: false, error: getApiErrorMessage(data, '保存失败') }
    }
    catch (error: any) {
      return { ok: false, error: getApiErrorMessage(error, '保存失败') }
    }
  }

  async function applyOfflineDefault(accountId: string) {
    try {
      const { data } = await api.post('/api/settings/offline-reminder/default/apply', {}, { headers: { 'x-account-id': accountId } })
      if (data && data.ok && data.data) {
        if (loadedAccountId.value === accountId) {
          settings.value.offlineReminder = {
            ...settings.value.offlineReminder,
            ...cloneValue(data.data),
          }
        }
        return { ok: true, config: data.data as OfflineConfig }
      }
      return { ok: false, error: getApiErrorMessage(data, '应用失败') }
    }
    catch (error: any) {
      return { ok: false, error: getApiErrorMessage(error, '应用失败') }
    }
  }

  return {
    settings,
    loading,
    loadedAccountId,
    autoCodeRefresh,
    autoCodeRefreshLoading,
    fetchSettings,
    saveSettings,
    saveOfflineConfig,
    fetchOfflineDefault,
    saveOfflineDefault,
    applyOfflineDefault,
    fetchAutoCodeRefresh,
    saveAutoCodeRefresh,
    runAutoCodeRefresh,
  }
})
