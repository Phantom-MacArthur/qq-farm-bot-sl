export declare const REWARD_CHECK_INTERVAL_MS: number;
declare const DAILY: readonly ["farm_task", "farm_daily_share", "farm_free_gifts", "farm_month_card_gift", "farm_vip_gift", "ranch_task", "ranch_share", "ranch_daily_benefit", "mall_coupon_gift_buy", "ranch_coupon_gift_buy"];
declare const ACTIVITY: readonly ["yishu_claim_seed", "yishu_share"];
export type DailyAction = typeof DAILY[number] | typeof ACTIVITY[number];
type RewardCheck = 'farm' | 'ranch_task' | 'ranch_share' | 'ranch_daily_benefit' | 'ranch_illustrated_normal' | 'ranch_illustrated_giant' | 'friend_applications';
type Result = 'completed' | 'pending_confirmation';
type Mark = {
    status: Result;
    at: number;
    count?: string;
};
type PeriodicCheck = RewardCheck | 'farm_auto_sell';
type Context = {
    file: string;
    dateKey: string;
};
type Ticket = Context & {
    action: DailyAction;
};
type Options = {
    item?: string;
    count?: string;
};
export declare function getLastPeriodicCheckAt(key: PeriodicCheck): number;
export declare function recordPeriodicCheck(key: PeriodicCheck, at?: number): void;
export { getLastPeriodicCheckAt as getLastRewardCheckAt, recordPeriodicCheck as recordRewardCheck };
export declare function beginDailyCheck(action: DailyAction): Ticket | null;
export declare function getDailyMark(action: DailyAction, item?: string): Mark | undefined;
export declare function isDailyComplete(action: DailyAction, item?: string): boolean;
export declare function recordDailyMark(ticket: Ticket | null, status: Result | 'clear_pending', { item, count }?: Options): void;
export declare function getDailyCompletionSnapshot(): {
    daily: {
        [k: string]: {
            items: {
                [k: string]: Mark;
            };
            count?: string;
            dateKey: string;
            status: string;
            at: number;
        };
    };
    activity: {
        [k: string]: {
            items: {
                [k: string]: Mark;
            };
            count?: string;
            dateKey: string;
            status: string;
            at: number;
        };
    };
};
//# sourceMappingURL=daily-completion.d.ts.map