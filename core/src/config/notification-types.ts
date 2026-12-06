import type { OfflineReminder } from '../types/config';

export interface NotificationTypes {
    offline: boolean;
    mysteryArrival: boolean;
    mysteryPurchase: boolean;
    farmActivity: boolean;
    rareShopPurchase: boolean;
}

export type MysteryNotificationMessages = Record<'mysteryArrival' | 'mysteryPurchase', string>;

export const FARM_ACTIVITY_LABELS = {
    cropHarvest: '收获作物',
    animalHarvest: '收获动物',
    sale: '出售成功',
    reward: '领取奖励',
} as const;

export type FarmActivityEvent = keyof typeof FARM_ACTIVITY_LABELS;

export type PushNotification = {
    title: string;
    content: string;
} & ({ type: Exclude<keyof NotificationTypes, 'farmActivity'> } | { type: 'farmActivity'; activity: FarmActivityEvent });

export function normalizeFarmActivityEvents(input: unknown): FarmActivityEvent[] {
    const events = Object.keys(FARM_ACTIVITY_LABELS) as FarmActivityEvent[];
    return Array.isArray(input) ? events.filter(event => input.includes(event)) : events;
}

// 旧配置只在账号内选择商人提醒，全局默认放行以保留原有选择。
export function normalizeNotificationTypes(input?: Partial<NotificationTypes>): NotificationTypes {
    return {
        offline: input?.offline !== false,
        mysteryArrival: input?.mysteryArrival !== false,
        mysteryPurchase: input?.mysteryPurchase !== false,
        rareShopPurchase: input?.rareShopPurchase === true,
        farmActivity: input?.farmActivity === true,
    };
}

export function getOfflinePushCredentials(config: Partial<OfflineReminder>, channel: string) {
    const credentials = config.channelCredentials?.[channel] ?? config;
    return {
        token: String(credentials.token ?? '').trim(),
        wxPusherUid: String(credentials.wxPusherUid ?? '').trim(),
    };
}

export function mergeOfflineReminderConfig(saved: Partial<OfflineReminder>, draft: Partial<OfflineReminder>): Partial<OfflineReminder> {
    const savedChannel = String(saved.channel ?? '').trim().toLowerCase();
    const channel = String(draft.channel ?? savedChannel).trim().toLowerCase();
    const channelCredentials = { ...saved.channelCredentials, ...draft.channelCredentials };
    const previous = channelCredentials[channel] ?? (channel === savedChannel ? getOfflinePushCredentials(saved, channel) : { token: '', wxPusherUid: '' });
    if (channel && !draft.channelCredentials && (draft.token !== undefined || draft.wxPusherUid !== undefined)) {
        channelCredentials[channel] = {
            token: draft.token ?? previous.token,
            wxPusherUid: draft.wxPusherUid ?? previous.wxPusherUid,
        };
    }
    return {
        ...saved,
        ...draft,
        channel,
        channelCredentials,
        ...(channelCredentials[channel] ?? previous),
    };
}
