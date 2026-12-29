export const RESTAURANT_DEFAULTS = {
    restaurant_enabled: true,
    restaurant_interval_seconds: 20,
    restaurant_reserve: 10000,
    restaurant_clean: true,
    restaurant_mooch: true,
    restaurant_friend_clean: true,
    restaurant_friend_hire: true,
    restaurant_checkout: true,
    restaurant_restock: true,
    restaurant_place: true,
    restaurant_upgrade: true,
    restaurant_study: true,
    restaurant_host: '',
    restaurant_research: true,
    restaurant_hire: true,
    restaurant_wages: true,
    restaurant_hours: 6,
    restaurant_tasks: true,
    restaurant_opening: true,
    restaurant_pass: true,
    restaurant_free_gifts: true,
    restaurant_buy_barley: true,
};

export type RestaurantConfig = typeof RESTAURANT_DEFAULTS;

// 小果只在农场、牧场中提供互动，餐厅不能使用该好友 GID。
export function isFarmOnlyFriend(gid: unknown): boolean {
    return String(gid) === '10001';
}

export function normalizeRestaurantSetting(key: string, value: unknown, current: unknown) {
    if (key === 'restaurant_host' && isFarmOnlyFriend(value)) return '';
    if (key === 'restaurant_host') return typeof value === 'string' && /^\d{0,20}$/.test(value) ? value : current;
    if (key === 'restaurant_hours') return [6, 12, 24].includes(Number(value)) ? Number(value) : current;
    if (key === 'restaurant_interval_seconds' || key === 'restaurant_reserve') {
        if ((typeof value !== 'number' && typeof value !== 'string') || String(value).trim() === '') return current;
        const n = Number(value);
        if (!Number.isSafeInteger(n)) return current;
        if (key === 'restaurant_interval_seconds') return Math.max(20, Math.min(7200, n));
        return n < 0 ? current : n;
    }
    return value === true;
}

export function restaurantEnabled(config: RestaurantConfig) {
    return config.restaurant_enabled === true && Object.keys(RESTAURANT_DEFAULTS)
        .some(key => key !== 'restaurant_enabled' && config[key as keyof RestaurantConfig] === true);
}
