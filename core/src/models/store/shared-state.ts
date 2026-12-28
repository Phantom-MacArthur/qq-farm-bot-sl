import type { LegacyAutoCodeRefreshConfig } from '../../types/config';
import { ACTIVITY_AUTOMATION_DEFAULTS, AUTOMATION_MODULE_DEFAULTS, FARM_DAILY_DEFAULTS, MUGE_REWARD_DEFAULTS } from '../../config/automation-modules';
import type { AccountConfig, AutomationConfig, BagSeedFallbackStrategy, CaptureSettings, FertilizerLandType, FertilizerMode, FriendBlacklistProfile, GlobalConfig, IntervalConfig, LoginSettings, OfflineReminder, PlantingStrategy, QuietHoursConfig, RankedSeedFallbackStrategy } from '../../types/config';
export {};

const { DEFAULT_TIME_ZONE, normalizeTimeZone, resolveClientVersion, normalizeAutoCodeRefresh } = require('../../config/config');
const { getDataFile, ensureDataDir } = require('../../config/runtime-paths');
const { createConfigStorage } = require('./config-storage');
const { storageError } = require('../../services/json-db');
const { parseHourOfDay } = require('../../utils/hour-of-day');
const { RANCH_AUTOMATION_DEFAULTS, normalizeRanchSetting, migrateRanchMarketAutomation } = require('../../config/ranch-automation');

const STORE_FILE: string = getDataFile('store.json');
const ACCOUNTS_FILE: string = getDataFile('accounts.json');
const configStorage = createConfigStorage(STORE_FILE);
const KNOWN_FRIEND_GIDS_DIR: string = getDataFile('known_friend_gids');
// 以薯换福的「好友铺子分享标识」按 gid 一文件存放：每个账号进程只写自己那一个，
// 别的账号进程只读，避免多进程同时改同一个 JSON 互相覆盖。
const YISHU_SHARE_KEYS_DIR: string = getDataFile('yishu_share_keys');

const ALLOWED_BAG_SEED_FALLBACK_STRATEGIES: BagSeedFallbackStrategy[] = ['preferred', 'level', 'max_exp', 'max_fert_exp', 'max_profit', 'max_fert_profit', 'bag_priority', 'illustrated'];
const ALLOWED_PLANTING_STRATEGIES: PlantingStrategy[] = [...ALLOWED_BAG_SEED_FALLBACK_STRATEGIES, 'growth_task'];
const PUSHOO_CHANNELS: Set<string> = new Set([
    'webhook', 'qmsg', 'serverchan', 'pushplus', 'pushplushxtrip',
    'dingtalk', 'wecom', 'bark', 'gocqhttp', 'onebot', 'atri',
    'pushdeer', 'igot', 'telegram', 'feishu', 'ifttt', 'wecombot',
    'discord', 'wxpusher', 'meow',
]);

const DEFAULT_FERTILIZER_LAND_TYPES: FertilizerLandType[] = ['purple-gold', 'gold', 'black', 'red', 'normal'];
const { FERTILIZER_MODES, normalizeFertilizerLandStrategies } = require('../../config/fertilizer-strategy');
const ALL_FERTILIZER_LAND_TYPES: FertilizerLandType[] = ['blue-crystal', ...DEFAULT_FERTILIZER_LAND_TYPES];
const FERTILIZER_LAND_TYPE_SET: Set<string> = new Set(ALL_FERTILIZER_LAND_TYPES);
const INTERVAL_MAX_SEC: number = 86400;
const DEFAULT_KNOWN_FRIEND_GID_SYNC_COOLDOWN_SEC: number = 300;
const DEFAULT_FRIENDS_LIST_CACHE_TTL_SEC: number = 60;
let systemConfigMigrated: boolean = false;
let accountFallbackConfig: AccountConfig;

const OFFLINE_PUSH_CHANNELS = ['qmsg', 'wxpusher', 'wxpusher_wechat', 'bark'];

function defaultChannelCredentials(): Record<string, { token: string, wxPusherUid: string }> {
    const map: Record<string, { token: string, wxPusherUid: string }> = {};
    for (const channel of OFFLINE_PUSH_CHANNELS) {
        map[channel] = { token: '', wxPusherUid: '' };
    }
    return map;
}

const DEFAULT_OFFLINE_REMINDER: OfflineReminder = {
    channel: 'wxpusher',
    endpoint: '',
    token: '',
    secret: '',
    wxPusherUid: '',
    channelCredentials: defaultChannelCredentials(),
    // 标题留空，发送时用当前账号备注兜底。
    title: '',
    msg: '账号下线',
};

const DEFAULT_LOGIN_SETTINGS: LoginSettings = {
    wechatQrLogin: true,
    // 扫码登录是本仓库的主要登录方式：compose 起 napcat profile 后， NapCat 地址由
    // NAPCAT_WEBUI_URL / NAPCAT_OPENAUTH_URL 给出，不需要用户在面板里再填一遍。
    qqQrLogin: true,
    napCatEndpoint: '',
    napCatSignature: '',
};

// 抓包登录默认开启；内核 MITM 代理仍只在创建抓包会话时按会话临时监听端口。
const DEFAULT_CAPTURE_SETTINGS: CaptureSettings = {
    enabled: true,
    autoImportQqGids: true,
};

// 只对带内置登录凭据的微信扫码账号生效；QQ 账号在调度阶段会直接静默退出。
const DEFAULT_AUTO_CODE_REFRESH: LegacyAutoCodeRefreshConfig = {
    enabled: true,
    intervalMinutes: 2,
    maxRetries: 8,
};

const DEFAULT_ACCOUNT_CONFIG: AccountConfig = {
    automation: {
        ...RANCH_AUTOMATION_DEFAULTS,
        ...AUTOMATION_MODULE_DEFAULTS,
        ...FARM_DAILY_DEFAULTS,
        ...MUGE_REWARD_DEFAULTS,
        farm: true,
        farm_harvest_tiangong: true,
        farm_push: true,
        land_upgrade: true,
        friend: true,
        friend_auto_accept: true,
        friend_help_exp_limit: true,
        friend_steal: true,
        friend_help: true,
        friend_bad: true,
        friend_help_protect_dog_ignore_exp_limit: true,
        friend_close_help_harvest: true,
        friend_close_help_plant: true,
        task: true,
        fertilizer_gift: false,
        // 每日自动打开同气连枝礼包（101351）：当天开过就不再翻背包，跨日再开。
        open_companion_gift: true,
        fertilizer_buy_organic: false,
        fertilizer_buy_normal: false,
        mystery_shop_auto_buy: false,
        mystery_shop_allow_gold: true,
        mystery_shop_allow_coupon: false,
        mystery_shop_allow_gold_bean: false,
        mystery_shop_allow_diamond: false,
        mystery_shop_arrival_notify: false,
        mystery_shop_purchase_notify: false,
        mall_coupon_gift_buy: false,
        // 稀有商店：每天自动看一次广告换架，默认只花金币，钻石位需要单独开启。
        rare_shop_auto_refresh: false,
        rare_shop_allow_gold: true,
        rare_shop_allow_diamond: false,
        rare_shop_purchase_notify: false,
        rare_shop_execute_time: '',
        rare_shop_stagger_minutes: 0,
        rare_shop_only_missing_illustrated: false,
        sell: true,
        pet_auto_feed: false,
        fertilizer: 'none',
        fertilizer_multi_season: true,
        fertilizer_land_types: [...DEFAULT_FERTILIZER_LAND_TYPES],
        fertilizer_land_strategies: {},
        fertilizer_smart_seconds: 300,
        skip_own_weed_bug: true,
        // 默认跟随一键务农清理别人放置的道具（点燃烟花还能拿经验）；
        // 想留着自己点掉或录屏时再打开这个跳过开关。
        skip_auto_social_cleanup: false,
        show_manual_fertilizer: true,
        ...ACTIVITY_AUTOMATION_DEFAULTS,
        close_friend_auto_enabled: false,
        close_friend_auto_interval_minutes: 60,
        close_friend_auto_gids: [],
        close_friend_auto_place_item: true,
        close_friend_auto_claim_reward: true,
        // 宠物旅行自动化：常驻玩法，功能开关默认全开；
        // 买食物默认只花金币，点券 / 钻石要用户显式打开（1001/1002/1004）。
        travel_auto_enabled: true,
        travel_auto_claim_letter: true,
        travel_auto_claim_settle: true,
        travel_auto_claim_pass: true,
        // 出行初始道具（见面礼）：幂等领取，默认开
        travel_auto_claim_initial: true,
        travel_auto_coop: true,
        travel_auto_panda_collection: false,
        travel_auto_dog_choice: 'auto',
        travel_auto_dog_candidates: [],
        travel_auto_food_choice: 'auto',
        travel_auto_toy_choice: 'none',
        travel_auto_food_count: 1,
        travel_auto_buy_food: true,
        travel_auto_use_advanced_food: false,
        /** 高加点狗在看守时先收回，出发后让另一条狗接替看护 */
        travel_auto_guard_swap: true,
        /** 收件箱里的好友赠卡（含重复卡折成的碎片）默认自动收下 */
        travel_auto_claim_card: true,
        travel_auto_claim_book_progress: true,
        travel_auto_invite: true,
        travel_auto_accept_invite: true,
    },
    plantingStrategy: 'max_exp',
    preferredSeedId: 0,
    intervals: {
        farm: 2,
        farmMin: 20,
        farmMax: 25,
        friendMin: 20,
        friendMax: 25,
        helpMin: 20,
        helpMax: 25,
        stealMin: 20,
        stealMax: 25,
    },
    friendQuietHours: {
        enabled: false,
        start: '01:00',
        end: '07:30',
        continueFarm: true,
    },
    knownFriendGids: [],
    knownFriendGidSyncCooldownSec: DEFAULT_KNOWN_FRIEND_GID_SYNC_COOLDOWN_SEC,
    friendsListCacheTtlSec: DEFAULT_FRIENDS_LIST_CACHE_TTL_SEC,
    friendBlacklist: [],
    ranchFriendBlacklist: [],
    friendBlacklistProfiles: {},
    plantBlacklist: [
        20002,
        20003,
        20059,
        20065,
        20064,
        20060,
        20061,
    ],
    stealDelaySeconds: 1,
    plantDelaySeconds: 0,
    fertilizerBuyOrganicCount: 1,
    fertilizerBuyOrganicThresholdHours: 10,
    fertilizerBuyNormalCount: 1,
    fertilizerBuyNormalThresholdHours: 10,
    fertilizerBuyCheckIntervalMinutes: 60,
    fertilizerBuyNormalCheckIntervalMinutes: 60,
    emailClaimHour: 10,
    bagSeedPriority: [],
    bagSeedMultiLandReservationEnabled: false,
    bagSeedLandTypes: {},
    bagSeedFallbackStrategy: 'level',
    rankedSeedFallbackStrategy: '',
    autoAcceptFriendMinLevel: 0,
    autoAcceptRequireOwnLevel: false,
};

const ALLOWED_AUTOMATION_KEYS: Set<string> = new Set(Object.keys(DEFAULT_ACCOUNT_CONFIG.automation));

// ============ Normalization Helpers ============

function normalizeKnownFriendGids(input: unknown, fallback: number[] = []): number[] {
    const source: unknown[] = Array.isArray(input) ? input : fallback;
    const normalized: number[] = [];
    for (const item of source) {
        const value = Number.parseInt(item as string, 10);
        if (!Number.isFinite(value) || value <= 0) continue;
        if (normalized.includes(value)) continue;
        normalized.push(value);
    }
    return normalized;
}

function normalizeKnownFriendGidSyncCooldownSec(input: unknown, fallback: number = DEFAULT_KNOWN_FRIEND_GID_SYNC_COOLDOWN_SEC): number {
    const value = Number.parseInt(input as string, 10);
    const base = Number.isFinite(value) ? value : fallback;
    return Math.max(30, Math.min(INTERVAL_MAX_SEC, base));
}

function normalizeFriendsListCacheTtlSec(input: unknown, fallback: number = DEFAULT_FRIENDS_LIST_CACHE_TTL_SEC): number {
    const value = Number.parseInt(input as string, 10);
    const base = Number.isFinite(value) ? value : fallback;
    return Math.max(10, Math.min(INTERVAL_MAX_SEC, base));
}

function normalizeEmailClaimHour(input: unknown, fallback: number = DEFAULT_ACCOUNT_CONFIG.emailClaimHour): number {
    return parseHourOfDay(input) ?? parseHourOfDay(fallback) ?? DEFAULT_ACCOUNT_CONFIG.emailClaimHour;
}

function normalizeAutoAcceptFriendMinLevel(input: unknown, fallback: number = 0): number {
    const value = Number.parseInt(input as string, 10);
    const base = Number.isFinite(value) ? value : fallback;
    return Math.max(0, Math.min(200, base));
}

function normalizeBagSeedPriority(input: unknown): number[] {
    if (!Array.isArray(input)) return [];
    const normalized: number[] = [];
    for (const item of input) {
        const value = Number.parseInt(item as string, 10);
        if (!Number.isFinite(value) || value <= 0) continue;
        if (normalized.includes(value)) continue;
        normalized.push(value);
    }
    return normalized;
}

/**
 * seedId -> 允许的土地类型。缺 key、空数组、全类型三者等价于不限制，统一省略该 key。
 */
function normalizeBagSeedLandTypes(input: unknown): Record<string, FertilizerLandType[]> {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
    const normalized: Record<string, FertilizerLandType[]> = {};
    for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
        const seedId = Number.parseInt(key, 10);
        if (!Number.isFinite(seedId) || seedId <= 0) continue;
        if (!Array.isArray(value)) continue;
        const types: FertilizerLandType[] = [];
        for (const item of value) {
            const type = String(item || '').trim().toLowerCase();
            if (!FERTILIZER_LAND_TYPE_SET.has(type)) continue;
            if (types.includes(type as FertilizerLandType)) continue;
            types.push(type as FertilizerLandType);
        }
        if (types.length === 0 || types.length === ALL_FERTILIZER_LAND_TYPES.length) continue;
        normalized[String(seedId)] = types;
    }
    return normalized;
}

function normalizeRankedSeedFallbackStrategy(input: unknown): RankedSeedFallbackStrategy {
    const strategy = String(input || '').trim();
    return ALLOWED_BAG_SEED_FALLBACK_STRATEGIES.find(candidate => candidate === strategy) || '';
}

function normalizeBagSeedFallbackStrategy(input: unknown, fallback: BagSeedFallbackStrategy = 'level', primary?: PlantingStrategy): BagSeedFallbackStrategy {
    const strategy = normalizeRankedSeedFallbackStrategy(input) || fallback;
    return primary === 'illustrated' && strategy === 'illustrated' ? 'level' : strategy;
}

function normalizeFertilizerLandTypes(input: unknown, fallback: FertilizerLandType[] = DEFAULT_FERTILIZER_LAND_TYPES): FertilizerLandType[] {
    const source: unknown[] = Array.isArray(input) ? input : fallback;
    const normalized: FertilizerLandType[] = [];
    for (const item of source) {
        const value = String(item || '').trim().toLowerCase();
        if (!FERTILIZER_LAND_TYPE_SET.has(value)) continue;
        if (normalized.includes(value as FertilizerLandType)) continue;
        normalized.push(value as FertilizerLandType);
    }
    return normalized;
}

function normalizeTimeString(v: unknown, fallback: string): string {
    const s = String(v || '').trim();
    const m = s.match(/^(\d{1,2}):(\d{1,2})$/);
    if (!m) return fallback;
    const hh = Math.max(0, Math.min(23, Number.parseInt(m[1], 10)));
    const mm = Math.max(0, Math.min(59, Number.parseInt(m[2], 10)));
    return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function normalizeIntervals(intervals: Partial<IntervalConfig> | undefined): IntervalConfig {
    const src = (intervals && typeof intervals === 'object') ? intervals : {} as Partial<IntervalConfig>;
    const toSec = (v: unknown, d: number): number => Math.max(1, Number.parseInt(v as string, 10) || d);
    const farm = toSec(src.farm, 2);

    let farmMin = toSec(src.farmMin, farm);
    let farmMax = toSec(src.farmMax, farm);
    if (farmMin > farmMax) [farmMin, farmMax] = [farmMax, farmMin];

    let helpMin = toSec(src.helpMin, 10);
    let helpMax = toSec(src.helpMax, 10);
    if (helpMin > helpMax) [helpMin, helpMax] = [helpMax, helpMin];

    let stealMin = toSec(src.stealMin, 10);
    let stealMax = toSec(src.stealMax, 10);
    if (stealMin > stealMax) [stealMin, stealMax] = [stealMax, stealMin];

    // 新配置使用统一好友任务间隔；旧账号自动取帮助/偷菜两组间隔中较快的一组。
    let friendMin = toSec(src.friendMin, Math.min(helpMin, stealMin));
    let friendMax = toSec(src.friendMax, Math.min(helpMax, stealMax));
    if (friendMin > friendMax) [friendMin, friendMax] = [friendMax, friendMin];

    return {
        ...src,
        farm,
        farmMin,
        farmMax,
        friendMin,
        friendMax,
        helpMin,
        helpMax,
        stealMin,
        stealMax,
    } as IntervalConfig;
}

function normalizeFriendBlacklistProfiles(input: unknown, gids: Iterable<number>): Record<string, FriendBlacklistProfile> {
    const profiles: Record<string, FriendBlacklistProfile> = {};
    if (!input || typeof input !== 'object') return profiles;
    const source = input as Record<string, Partial<FriendBlacklistProfile>>;
    for (const gid of gids) {
        const profile = source[gid];
        const name = typeof profile?.name === 'string' ? profile.name.trim() : '';
        const avatarUrl = typeof profile?.avatarUrl === 'string' ? profile.avatarUrl.trim() : '';
        if (name || avatarUrl) profiles[gid] = { name, avatarUrl };
    }
    return profiles;
}

function cloneAccountConfig(base: Partial<AccountConfig> = DEFAULT_ACCOUNT_CONFIG): AccountConfig {
    const srcAutomation = (base && base.automation && typeof base.automation === 'object')
        ? migrateRanchMarketAutomation(base.automation)
        : {} as Partial<AutomationConfig>;
    const automation: AutomationConfig = { ...DEFAULT_ACCOUNT_CONFIG.automation };
    for (const key of Object.keys(automation) as Array<keyof AutomationConfig>) {
        if (key === 'ranch_activate_shed') continue;
        if (key === 'fertilizer_land_types') {
            automation[key] = normalizeFertilizerLandTypes(srcAutomation[key], DEFAULT_FERTILIZER_LAND_TYPES);
            continue;
        }
        if (key === 'fertilizer_land_strategies') {
            automation[key] = normalizeFertilizerLandStrategies(srcAutomation[key]);
            continue;
        }
        if (key === 'ranch_coop_cub_priority' || key === 'ranch_shed_cub_priority') {
            automation[key] = [...(srcAutomation[key] ?? automation[key])];
            continue;
        }
        if (srcAutomation[key] !== undefined) (automation as any)[key] = (srcAutomation as any)[key];
    }

    const friendBlacklist = (Array.isArray(base.friendBlacklist) ? base.friendBlacklist : []).map(Number).filter(n => Number.isFinite(n) && n > 0);
    const ranchFriendBlacklist = (Array.isArray(base.ranchFriendBlacklist) ? base.ranchFriendBlacklist : []).map(Number).filter(n => Number.isFinite(n) && n > 0);
    const rawPlantBlacklist: number[] = Array.isArray(base.plantBlacklist) ? base.plantBlacklist : DEFAULT_ACCOUNT_CONFIG.plantBlacklist;

    const knownFriendGids = normalizeKnownFriendGids(base.knownFriendGids);
    const knownFriendGidSyncCooldownSec = normalizeKnownFriendGidSyncCooldownSec(base.knownFriendGidSyncCooldownSec);
    const friendsListCacheTtlSec = normalizeFriendsListCacheTtlSec(base.friendsListCacheTtlSec);

    return {
        ...DEFAULT_ACCOUNT_CONFIG,
        ...base,
        automation,
        intervals: { ...(base.intervals || DEFAULT_ACCOUNT_CONFIG.intervals) },
        friendQuietHours: { ...DEFAULT_ACCOUNT_CONFIG.friendQuietHours, ...(base.friendQuietHours || {}) },
        knownFriendGids,
        knownFriendGidSyncCooldownSec,
        friendsListCacheTtlSec,
        friendBlacklist,
        ranchFriendBlacklist,
        friendBlacklistProfiles: normalizeFriendBlacklistProfiles(base.friendBlacklistProfiles, new Set([...friendBlacklist, ...ranchFriendBlacklist])),
        plantBlacklist: rawPlantBlacklist.map(Number).filter(n => Number.isFinite(n) && n > 0),
        plantingStrategy: ALLOWED_PLANTING_STRATEGIES.includes(String(base.plantingStrategy || '') as PlantingStrategy)
            ? String(base.plantingStrategy) as PlantingStrategy
            : DEFAULT_ACCOUNT_CONFIG.plantingStrategy,
        preferredSeedId: Math.max(0, Number.parseInt(String(base.preferredSeedId), 10) || 0),
        stealDelaySeconds: Math.max(0, Math.min(300, Number(base.stealDelaySeconds) || 0)),
        plantDelaySeconds: Math.max(0, Math.min(60, Number(base.plantDelaySeconds) || 0)),
        fertilizerBuyOrganicCount: Math.max(0, Math.min(10000, Number(base.fertilizerBuyOrganicCount) || 0)),
        fertilizerBuyOrganicThresholdHours: Math.max(0, Math.min(990, Number(base.fertilizerBuyOrganicThresholdHours) || 0)),
        fertilizerBuyNormalCount: Math.max(0, Math.min(10000, Number(base.fertilizerBuyNormalCount) || 0)),
        fertilizerBuyNormalThresholdHours: Math.max(0, Math.min(990, Number(base.fertilizerBuyNormalThresholdHours) || 0)),
        fertilizerBuyCheckIntervalMinutes: Math.max(1, Math.min(1440, Number(base.fertilizerBuyCheckIntervalMinutes) || 30)),
        fertilizerBuyNormalCheckIntervalMinutes: Math.max(1, Math.min(1440, Number(base.fertilizerBuyNormalCheckIntervalMinutes ?? base.fertilizerBuyCheckIntervalMinutes) || 30)),
        emailClaimHour: normalizeEmailClaimHour(base.emailClaimHour, DEFAULT_ACCOUNT_CONFIG.emailClaimHour),
        bagSeedPriority: normalizeBagSeedPriority(base.bagSeedPriority),
        bagSeedMultiLandReservationEnabled: base.bagSeedMultiLandReservationEnabled !== undefined
            ? !!base.bagSeedMultiLandReservationEnabled
            : DEFAULT_ACCOUNT_CONFIG.bagSeedMultiLandReservationEnabled,
        bagSeedLandTypes: normalizeBagSeedLandTypes(base.bagSeedLandTypes),
        bagSeedFallbackStrategy: normalizeBagSeedFallbackStrategy(base.bagSeedFallbackStrategy, 'level', base.plantingStrategy),
        rankedSeedFallbackStrategy: normalizeRankedSeedFallbackStrategy(base.rankedSeedFallbackStrategy),
        autoAcceptFriendMinLevel: normalizeAutoAcceptFriendMinLevel(base.autoAcceptFriendMinLevel, DEFAULT_ACCOUNT_CONFIG.autoAcceptFriendMinLevel),
        autoAcceptRequireOwnLevel: !!base.autoAcceptRequireOwnLevel,
    };
}

function normalizeFertilizerMode(value: unknown, fallback: FertilizerMode): FertilizerMode {
    return FERTILIZER_MODES.has(value as FertilizerMode) ? value as FertilizerMode : fallback;
}

/**
 * 自动化里的时间项 "HH:MM"（卖薯开始时间、稀有商店执行时段）。
 * 空串 / 非法值一律当「不限时段」，避免把界面输错的东西变成「永远不做」；
 * 历史存档中被 `!!value` 折成 false 的值也必须还原成空串，否则下拉框会显示 "false"。
 */
function normalizeAutomationTime(value: unknown): string {
    const raw = String(value ?? '').trim();
    if (!raw) return '';
    const match = /^(\d{1,2})\s*[:：]\s*(\d{1,2})$/.exec(raw);
    if (!match) return '';
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    if (!Number.isFinite(hour) || !Number.isFinite(minute)) return '';
    const clampedHour = Math.max(0, Math.min(23, hour));
    const clampedMinute = Math.max(0, Math.min(59, minute));
    return `${String(clampedHour).padStart(2, '0')}:${String(clampedMinute).padStart(2, '0')}`;
}

/**
 * 单个 automation 键的归一。两处写入路径（`normalizeAccountConfig` 读账号存档、
 * `applyConfigSnapshot` 保存设置页）必须共用这一份，否则选法配置会被另一处 `!!v` 布尔化：
 * 2026-10-19 的 bug 就是雇佣班次/特长在保存时被折成 true，再读回来落回默认档。
 * `current` 是该键归一前的现值，非法值一律回到它而不是硬编码默认。
 */
function normalizeAutomationValue(key: string, value: unknown, current: any): any {
    if (key === 'fertilizer') {
        return normalizeFertilizerMode(value, current);
    }
    if (key === 'fertilizer_land_types') {
        return normalizeFertilizerLandTypes(value, current);
    }
    if (key === 'fertilizer_land_strategies') {
        return normalizeFertilizerLandStrategies(value);
    }
    if (key.startsWith('ranch_')) {
        return normalizeRanchSetting(key, value);
    }
    if (key === 'fertilizer_smart_seconds') {
        return Math.max(30, Math.min(3600, Number(value) || 300));
    }
    if (key === 'rare_shop_execute_time') {
        return normalizeAutomationTime(value);
    }
    // 稀有商店错峰是数字项，0 不能折成 false；false 读回来会在输入框里显示异常。
    if (key === 'rare_shop_stagger_minutes') {
        return Math.max(0, Math.min(59, Math.floor(Number(value) || 0)));
    }
    // 密友自动化的间隔与多选 GID 同理：不显式归一会被下面的 `!!value` 折成 true。
    if (key === 'close_friend_auto_interval_minutes') {
        return Math.max(5, Math.min(1440, Number.parseInt(String(value), 10) || 30));
    }
    if (key === 'travel_auto_dog_choice') return /^[1-9]\d*$/.test(String(value)) ? String(value) : 'auto';
    if (key === 'travel_auto_food_choice' || key === 'travel_auto_toy_choice') {
        const choice = String(value ?? '');
        if (/^[1-9]\d*$/.test(choice)) return choice;
        if (key === 'travel_auto_food_choice') return 'auto';
        return choice === 'auto' || choice === 'panda' ? 'auto' : 'none';
    }
    if (key === 'travel_auto_food_count') {
        return Math.max(1, Math.min(9, Math.floor(Number(value) || 1)));
    }
    if (key === 'close_friend_auto_gids' || key === 'travel_auto_dog_candidates') {
        return Array.isArray(value)
            ? [...new Set(value.map(gid => String(gid).trim()).filter(gid => /^[1-9]\d*$/.test(gid)))]
            : [];
    }
    if (Object.hasOwn(ACTIVITY_AUTOMATION_DEFAULTS, key)) return value === true;
    return !!value;
}

function normalizeAccountConfig(input: unknown, fallback: AccountConfig = accountFallbackConfig): AccountConfig {
    const src: Record<string, any> = (input && typeof input === 'object') ? input as Record<string, any> : {};
    const cfg = cloneAccountConfig(fallback || DEFAULT_ACCOUNT_CONFIG);

    if (src.automation && typeof src.automation === 'object') {
        // 没有独立抚摸选项的旧配置沿用之前的偷取开关状态。
        if (src.automation.ranch_stroke === undefined && typeof src.automation.ranch_friend_steal === 'boolean') {
            cfg.automation.ranch_stroke = src.automation.ranch_friend_steal;
        }
        for (const [k, v] of Object.entries(migrateRanchMarketAutomation(src.automation))) {
            if (!ALLOWED_AUTOMATION_KEYS.has(k)) continue;
            (cfg.automation as any)[k] = normalizeAutomationValue(k, v, (cfg.automation as any)[k]);
        }
    }

    if (src.plantingStrategy && ALLOWED_PLANTING_STRATEGIES.includes(src.plantingStrategy)) {
        cfg.plantingStrategy = src.plantingStrategy;
    }

    if (src.preferredSeedId !== undefined && src.preferredSeedId !== null) {
        cfg.preferredSeedId = Math.max(0, Number.parseInt(src.preferredSeedId, 10) || 0);
    }

    if (src.intervals && typeof src.intervals === 'object') {
        for (const [type, sec] of Object.entries(src.intervals)) {
            if (cfg.intervals[type] === undefined) continue;
            cfg.intervals[type] = Math.max(1, Number.parseInt(sec as string, 10) || cfg.intervals[type] || 1);
        }
        cfg.intervals = normalizeIntervals(cfg.intervals);
    } else {
        cfg.intervals = normalizeIntervals(cfg.intervals);
    }

    if (src.friendQuietHours && typeof src.friendQuietHours === 'object') {
        const old: Partial<QuietHoursConfig> = cfg.friendQuietHours || {};
        cfg.friendQuietHours = {
            enabled: src.friendQuietHours.enabled !== undefined ? !!src.friendQuietHours.enabled : !!old.enabled,
            start: normalizeTimeString(src.friendQuietHours.start, old.start || '23:00'),
            end: normalizeTimeString(src.friendQuietHours.end, old.end || '07:00'),
            continueFarm: src.friendQuietHours.continueFarm !== undefined
                ? !!src.friendQuietHours.continueFarm
                : (old.continueFarm !== undefined ? !!old.continueFarm : true),
        };
    }

    if (Array.isArray(src.friendBlacklist)) {
        cfg.friendBlacklist = src.friendBlacklist.map(Number).filter((n: number) => Number.isFinite(n) && n > 0);
    }

    if (Array.isArray(src.ranchFriendBlacklist)) {
        cfg.ranchFriendBlacklist = src.ranchFriendBlacklist.map(Number).filter((n: number) => Number.isFinite(n) && n > 0);
    }

    cfg.friendBlacklistProfiles = normalizeFriendBlacklistProfiles(
        src.friendBlacklistProfiles ?? cfg.friendBlacklistProfiles, new Set([...cfg.friendBlacklist, ...cfg.ranchFriendBlacklist]),
    );

    if (Array.isArray(src.plantBlacklist)) {
        cfg.plantBlacklist = src.plantBlacklist.map(Number).filter((n: number) => Number.isFinite(n) && n > 0);
    }

    if (src.knownFriendGids !== undefined) {
        cfg.knownFriendGids = normalizeKnownFriendGids(src.knownFriendGids, cfg.knownFriendGids);
    }

    if (src.knownFriendGidSyncCooldownSec !== undefined) {
        cfg.knownFriendGidSyncCooldownSec = normalizeKnownFriendGidSyncCooldownSec(
            src.knownFriendGidSyncCooldownSec,
            cfg.knownFriendGidSyncCooldownSec,
        );
    }

    if (src.friendsListCacheTtlSec !== undefined) {
        cfg.friendsListCacheTtlSec = normalizeFriendsListCacheTtlSec(
            src.friendsListCacheTtlSec,
            cfg.friendsListCacheTtlSec,
        );
    }

    if (src.stealDelaySeconds !== undefined && src.stealDelaySeconds !== null) {
        cfg.stealDelaySeconds = Math.max(0, Math.min(300, Number(src.stealDelaySeconds) || 0));
    }

    if (src.plantDelaySeconds !== undefined && src.plantDelaySeconds !== null) {
        cfg.plantDelaySeconds = Math.max(0, Math.min(60, Number(src.plantDelaySeconds) || 0));
    }

    if (src.fertilizerBuyOrganicCount !== undefined && src.fertilizerBuyOrganicCount !== null) {
        cfg.fertilizerBuyOrganicCount = Math.max(0, Math.min(10000, Number(src.fertilizerBuyOrganicCount) || 0));
    }

    if (src.fertilizerBuyOrganicThresholdHours !== undefined && src.fertilizerBuyOrganicThresholdHours !== null) {
        cfg.fertilizerBuyOrganicThresholdHours = Math.max(0, Math.min(990, Number(src.fertilizerBuyOrganicThresholdHours) || 0));
    }

    if (src.fertilizerBuyNormalCount !== undefined && src.fertilizerBuyNormalCount !== null) {
        cfg.fertilizerBuyNormalCount = Math.max(0, Math.min(10000, Number(src.fertilizerBuyNormalCount) || 0));
    }

    if (src.fertilizerBuyNormalThresholdHours !== undefined && src.fertilizerBuyNormalThresholdHours !== null) {
        cfg.fertilizerBuyNormalThresholdHours = Math.max(0, Math.min(990, Number(src.fertilizerBuyNormalThresholdHours) || 0));
    }

    if (src.fertilizerBuyCheckIntervalMinutes !== undefined && src.fertilizerBuyCheckIntervalMinutes !== null) {
        cfg.fertilizerBuyCheckIntervalMinutes = Math.max(1, Math.min(1440, Number(src.fertilizerBuyCheckIntervalMinutes) || 30));
        // 旧配置只保存了两种化肥共用的间隔。
        cfg.fertilizerBuyNormalCheckIntervalMinutes = cfg.fertilizerBuyCheckIntervalMinutes;
    }

    if (src.fertilizerBuyNormalCheckIntervalMinutes !== undefined && src.fertilizerBuyNormalCheckIntervalMinutes !== null) {
        cfg.fertilizerBuyNormalCheckIntervalMinutes = Math.max(1, Math.min(1440, Number(src.fertilizerBuyNormalCheckIntervalMinutes) || 30));
    }

    if (src.emailClaimHour !== undefined && src.emailClaimHour !== null) {
        cfg.emailClaimHour = normalizeEmailClaimHour(src.emailClaimHour, cfg.emailClaimHour);
    }

    if (src.bagSeedPriority !== undefined && src.bagSeedPriority !== null) {
        cfg.bagSeedPriority = normalizeBagSeedPriority(src.bagSeedPriority);
    }

    if (src.bagSeedMultiLandReservationEnabled !== undefined && src.bagSeedMultiLandReservationEnabled !== null) {
        cfg.bagSeedMultiLandReservationEnabled = !!src.bagSeedMultiLandReservationEnabled;
    }

    if (src.bagSeedLandTypes !== undefined && src.bagSeedLandTypes !== null) {
        cfg.bagSeedLandTypes = normalizeBagSeedLandTypes(src.bagSeedLandTypes);
    }

    cfg.bagSeedFallbackStrategy = normalizeBagSeedFallbackStrategy(
        src.bagSeedFallbackStrategy ?? cfg.bagSeedFallbackStrategy, cfg.bagSeedFallbackStrategy, cfg.plantingStrategy,
    );
    if (src.rankedSeedFallbackStrategy !== undefined && src.rankedSeedFallbackStrategy !== null) {
        cfg.rankedSeedFallbackStrategy = normalizeRankedSeedFallbackStrategy(src.rankedSeedFallbackStrategy);
    }

    if (src.autoAcceptFriendMinLevel !== undefined && src.autoAcceptFriendMinLevel !== null) {
        cfg.autoAcceptFriendMinLevel = normalizeAutoAcceptFriendMinLevel(src.autoAcceptFriendMinLevel, cfg.autoAcceptFriendMinLevel);
    }

    if (src.autoAcceptRequireOwnLevel !== undefined && src.autoAcceptRequireOwnLevel !== null) {
        cfg.autoAcceptRequireOwnLevel = !!src.autoAcceptRequireOwnLevel;
    }

    return cfg;
}

// ============ Global Config (mutable shared state) ============

accountFallbackConfig = {
    ...DEFAULT_ACCOUNT_CONFIG,
    automation: { ...DEFAULT_ACCOUNT_CONFIG.automation, fertilizer_land_types: [...DEFAULT_FERTILIZER_LAND_TYPES] },
    intervals: { ...DEFAULT_ACCOUNT_CONFIG.intervals },
    friendQuietHours: { ...DEFAULT_ACCOUNT_CONFIG.friendQuietHours },
    knownFriendGids: [],
    knownFriendGidSyncCooldownSec: DEFAULT_KNOWN_FRIEND_GID_SYNC_COOLDOWN_SEC,
    friendsListCacheTtlSec: DEFAULT_FRIENDS_LIST_CACHE_TTL_SEC,
};

const globalConfig: GlobalConfig = {
    accountConfigs: {},
    defaultAccountConfig: cloneAccountConfig(DEFAULT_ACCOUNT_CONFIG),
    autoCodeRefresh: { ...DEFAULT_AUTO_CODE_REFRESH },
    ui: {
        theme: 'light',
    },
    loginSettings: { ...DEFAULT_LOGIN_SETTINGS },
    captureSettings: { ...DEFAULT_CAPTURE_SETTINGS },
    accountOfflineReminders: {},
    offlineReminderDefault: null,
    systemConfig: null,
    userDefaultPlan: null,
};

function resolveAccountId(accountId: unknown): string {
    const direct = (accountId !== undefined && accountId !== null) ? String(accountId).trim() : '';
    if (direct) return direct;
    const envId = String((process as any).env.FARM_ACCOUNT_ID || '').trim();
    return envId;
}

function loadGlobalConfig(): void {
    try {
        ensureDataDir();
        const data: any = configStorage.load({ migrate: !process.env.FARM_ACCOUNT_ID });
        if (data && typeof data === 'object') {
            accountFallbackConfig = cloneAccountConfig(DEFAULT_ACCOUNT_CONFIG);
            globalConfig.defaultAccountConfig = cloneAccountConfig(accountFallbackConfig);

            const cfgMap = (data.accountConfigs && typeof data.accountConfigs === 'object')
                ? data.accountConfigs
                : {};
            globalConfig.accountConfigs = Object.create(null);
            for (const [id, cfg] of Object.entries(cfgMap)) {
                const sid = String(id || '').trim();
                if (!sid) continue;
                globalConfig.accountConfigs[sid] = normalizeAccountConfig(cfg, DEFAULT_ACCOUNT_CONFIG);
            }
            globalConfig.ui = { ...globalConfig.ui, ...(data.ui || {}) };
            const theme = String(globalConfig.ui.theme || '').toLowerCase();
            globalConfig.ui.theme = theme === 'light' ? 'light' : 'dark';

            // 下线提醒按账号存储：accountOfflineReminders[accountId]
            if (data.accountOfflineReminders && typeof data.accountOfflineReminders === 'object') {
                globalConfig.accountOfflineReminders = data.accountOfflineReminders;
            }
            // 旧版全局 offlineReminder 保留在 globalConfig 上，由 global-config 加载时迁移
            if (data.offlineReminder && typeof data.offlineReminder === 'object') {
                (globalConfig as any).offlineReminder = data.offlineReminder;
            }
            if (data.pushNotifications && typeof data.pushNotifications === 'object') {
                globalConfig.pushNotifications = data.pushNotifications;
            }
            if (data.offlineReminderDefault && typeof data.offlineReminderDefault === 'object') {
                globalConfig.offlineReminderDefault = data.offlineReminderDefault;
            }

            if (data.loginSettings && typeof data.loginSettings === 'object') {
                globalConfig.loginSettings = {
                    wechatQrLogin: typeof data.loginSettings.wechatQrLogin === 'boolean'
                        ? data.loginSettings.wechatQrLogin
                        : DEFAULT_LOGIN_SETTINGS.wechatQrLogin,
                    qqQrLogin: typeof data.loginSettings.qqQrLogin === 'boolean'
                        ? data.loginSettings.qqQrLogin
                        : DEFAULT_LOGIN_SETTINGS.qqQrLogin,
                    napCatEndpoint: typeof data.loginSettings.napCatEndpoint === 'string'
                        ? data.loginSettings.napCatEndpoint.trim()
                        : DEFAULT_LOGIN_SETTINGS.napCatEndpoint,
                    napCatSignature: typeof data.loginSettings.napCatSignature === 'string'
                        ? data.loginSettings.napCatSignature.trim()
                        : DEFAULT_LOGIN_SETTINGS.napCatSignature,
                };
            }

            if (data.autoCodeRefresh && typeof data.autoCodeRefresh === 'object') {
                const intervalMinutes = Number(data.autoCodeRefresh.intervalMinutes);
                const maxRetries = Number(data.autoCodeRefresh.maxRetries);
                globalConfig.autoCodeRefresh = {
                    enabled: data.autoCodeRefresh.enabled !== false,
                    offlineDelaySeconds: normalizeAutoCodeRefresh(data.autoCodeRefresh).offlineDelaySeconds,
                    intervalMinutes: Math.max(1, Math.min(1440, Number.isFinite(intervalMinutes)
                        ? Math.round(intervalMinutes)
                        : DEFAULT_AUTO_CODE_REFRESH.intervalMinutes)),
                    maxRetries: Math.max(1, Math.min(100, Number.isFinite(maxRetries)
                        ? Math.round(maxRetries)
                        : DEFAULT_AUTO_CODE_REFRESH.maxRetries)),
                };
            }

            if (data.captureSettings && typeof data.captureSettings === 'object') {
                globalConfig.captureSettings = {
                    enabled: typeof data.captureSettings.enabled === 'boolean'
                        ? data.captureSettings.enabled
                        : DEFAULT_CAPTURE_SETTINGS.enabled,
                    autoImportQqGids: typeof data.captureSettings.autoImportQqGids === 'boolean'
                        ? data.captureSettings.autoImportQqGids
                        : DEFAULT_CAPTURE_SETTINGS.autoImportQqGids,
                };
            }

            if (data.userDefaultPlan && typeof data.userDefaultPlan === 'object') {
                globalConfig.userDefaultPlan = data.userDefaultPlan;
            }

            if (data.systemConfig && typeof data.systemConfig === 'object') {
                const srcDevice = (data.systemConfig.deviceInfo && typeof data.systemConfig.deviceInfo === 'object')
                    ? data.systemConfig.deviceInfo : {};
                const deviceOs = String(srcDevice.os || data.systemConfig.os || 'Windows').trim();
                const savedTopVersion = String(data.systemConfig.clientVersion || '').trim();
                const savedDeviceVersion = String(srcDevice.clientVersion || '').trim();
                const savedVersion = savedDeviceVersion || savedTopVersion;
                const savedVersionUpdatedAt = Number(data.systemConfig.clientVersionUpdatedAt);
                const {
                    clientVersion: deviceClientVersion,
                    clientVersionUpdatedAt: deviceClientVersionUpdatedAt,
                } = resolveClientVersion(savedVersion, savedVersionUpdatedAt);
                const wxVersion = resolveClientVersion(data.systemConfig.wxClientVersion, data.systemConfig.wxClientVersionUpdatedAt, 'wx');
                const normalizedSystemConfig = {
                    serverUrl: String(data.systemConfig.serverUrl || '').trim(),
                    clientVersion: deviceClientVersion,
                    clientVersionUpdatedAt: deviceClientVersionUpdatedAt,
                    wxClientVersion: wxVersion.clientVersion,
                    wxClientVersionUpdatedAt: wxVersion.clientVersionUpdatedAt,
                    platform: String(data.systemConfig.platform || 'qq').trim(),
                    os: deviceOs,
                    timeZone: normalizeTimeZone(data.systemConfig.timeZone || DEFAULT_TIME_ZONE),
                    deviceInfo: {
                        os: deviceOs,
                        clientVersion: deviceClientVersion,
                        sysSoftware: String(srcDevice.sysSoftware || 'Windows').trim(),
                        network: String(srcDevice.network || 'wifi').trim(),
                        memory: String(srcDevice.memory || '16384').trim(),
                        deviceId: String(srcDevice.deviceId || 'DESKTOP-PC<WPC>').trim(),
                        userAgent: String(srcDevice.userAgent || '').trim(),
                    },
                    autoCodeRefresh: normalizeAutoCodeRefresh(data.systemConfig.autoCodeRefresh),
                    autoStartAccounts: data.systemConfig.autoStartAccounts !== false,
                };
                systemConfigMigrated = savedTopVersion !== deviceClientVersion
                    || savedDeviceVersion !== deviceClientVersion
                    || Number(data.systemConfig.clientVersionUpdatedAt) !== deviceClientVersionUpdatedAt
                    || data.systemConfig.wxClientVersion !== wxVersion.clientVersion
                    || Number(data.systemConfig.wxClientVersionUpdatedAt) !== wxVersion.clientVersionUpdatedAt
                    || data.systemConfig.timeZone !== normalizedSystemConfig.timeZone;
                globalConfig.systemConfig = normalizedSystemConfig;
            }
        }
    } catch (e: any) {
        console.error('加载配置失败:', e.message);
        throw storageError('读取', STORE_FILE, e);
    }
}

module.exports = {
    // File paths
    STORE_FILE,
    configStorage,
    ACCOUNTS_FILE,
    KNOWN_FRIEND_GIDS_DIR,
    YISHU_SHARE_KEYS_DIR,
    // Constants
    ALLOWED_PLANTING_STRATEGIES,
    ALLOWED_BAG_SEED_FALLBACK_STRATEGIES,
    PUSHOO_CHANNELS,
    DEFAULT_FERTILIZER_LAND_TYPES,
    FERTILIZER_LAND_TYPE_SET,
    INTERVAL_MAX_SEC,
    DEFAULT_KNOWN_FRIEND_GID_SYNC_COOLDOWN_SEC,
    DEFAULT_FRIENDS_LIST_CACHE_TTL_SEC,
    DEFAULT_OFFLINE_REMINDER,
    OFFLINE_PUSH_CHANNELS,
    defaultChannelCredentials,
    DEFAULT_LOGIN_SETTINGS,
    DEFAULT_CAPTURE_SETTINGS,
    DEFAULT_AUTO_CODE_REFRESH,
    DEFAULT_ACCOUNT_CONFIG,
    ALLOWED_AUTOMATION_KEYS,
    // Mutable shared state (by reference)
    globalConfig,
    get accountFallbackConfig() { return accountFallbackConfig; },
    set accountFallbackConfig(v: AccountConfig) { accountFallbackConfig = v; },
    get systemConfigMigrated() { return systemConfigMigrated; },
    set systemConfigMigrated(v: boolean) { systemConfigMigrated = !!v; },
    // Helpers
    normalizeKnownFriendGids,
    normalizeKnownFriendGidSyncCooldownSec,
    normalizeFriendsListCacheTtlSec,
    normalizeEmailClaimHour,
    normalizeBagSeedPriority,
    normalizeBagSeedLandTypes,
    normalizeBagSeedFallbackStrategy,
    normalizeRankedSeedFallbackStrategy,
    normalizeFertilizerMode,
    normalizeFertilizerLandTypes,
    normalizeTimeString,
    normalizeIntervals,
    normalizeAutoAcceptFriendMinLevel,
    normalizeAccountConfig,
    normalizeAutomationValue,
    cloneAccountConfig,
    resolveAccountId,
    loadGlobalConfig,
};