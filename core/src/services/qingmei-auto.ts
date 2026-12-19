import { beginDailyCheck, getDailyMark, recordDailyMark } from './daily-completion';

// 琼酿换万金自动任务：
// - 每天领取一次黑布林种子（日种子活动 2026121701，已领取标记以服务端 qingmei_daily_seed.claimed 为准）
// - 背包有黑布林（40017）时，自动全选投入开始酿造，逐轮继续到第 3 轮，再分享并按 1.5 倍出售
// 写操作全部走 activity-center 的串行 mutation，本文件只在每步之间留间隔，失败后不盲目重试。
const QINGMEI_CHECK_INTERVAL_MS = 10 * 60 * 1000;
const QINGMEI_TASK_SPACER_MS = 800;
const SEED_PURCHASE = 'qingmei_seed_purchase';
const BLACK_PLUM_SEED_ID = 20017;
const COUPON_ID = 1002;
const MALL_SUB_SLOT = 1;

async function buyQingMeiSeed(activity: any, ready: () => boolean, getServerTimeSec: () => number) {
    const start = Number(activity.startTime);
    const end = Number(activity.endTime);
    const canBuy = () => {
        const now = getServerTimeSec();
        return ready() && start > 0 && Number.isFinite(end) && now >= start && now < end
            && !!beginDailyCheck(SEED_PURCHASE) && !getDailyMark(SEED_PURCHASE);
    };
    if (!canBuy()) return null;
    const { getMallCatalog, purchaseMallProduct } = require('./commerce');
    for (const slot of [5, 1]) {
        if (!canBuy()) return null;
        const catalog = await getMallCatalog(slot, MALL_SUB_SLOT);
        const offer = catalog.goods.find((goods: any) => goods.purchasable
            && goods.price.id === COUPON_ID && goods.price.count > 0
            && goods.price.balance !== null && goods.price.balance >= goods.price.count
            && goods.rewards.length === 1 && goods.rewards[0].id === BLACK_PLUM_SEED_ID && goods.rewards[0].count > 0);
        if (!offer) continue;
        let ticket: ReturnType<typeof beginDailyCheck> = null;
        const result = await purchaseMallProduct(offer.id, 1, slot, { ...offer.price, rewards: offer.rewards }, MALL_SUB_SLOT, {
            beforeSubmit: () => {
                if (!canBuy()) return false;
                ticket = beginDailyCheck(SEED_PURCHASE);
                if (!ticket) return false;
                // 留下待确认记录，避免请求超时后再次扣点券。
                recordDailyMark(ticket, 'pending_confirmation');
                return true;
            },
            onConfirmed: () => recordDailyMark(ticket, 'completed'),
        });
        return result ? { count: offer.rewards[0].count, price: offer.price.count } : null;
    }
    return null;
}

function createQingMeiAutomation(deps: {
    getActivity: () => Promise<any>;
    claimSeed: () => Promise<any>;
    startBrew: (ingredients: Array<{ uid: string, count: number }>) => Promise<any>;
    continueBrew: () => Promise<any>;
    settleBrew: () => Promise<any>;
    getServerTimeSec: () => number;
    log: (module: string, message: string, meta?: any) => void;
    sleep?: (ms: number) => Promise<void>;
}) {
    const {
        getActivity,
        claimSeed,
        startBrew,
        continueBrew,
        settleBrew,
        getServerTimeSec,
        log,
    } = deps;
    const sleep = deps.sleep || ((ms: number) => new Promise(resolve => setTimeout(resolve, ms)));
    const skipLoggedOn = new Map<string, string>();

    function todayKey(): string {
        return new Date((getServerTimeSec() + 8 * 3600) * 1000).toISOString().slice(0, 10);
    }

    function skip(action: string, text: string): void {
        const key = `${todayKey()}:${action}`;
        if (skipLoggedOn.get(action) === key) return;
        skipLoggedOn.set(action, key);
        log('活动', `琼酿换万金自动跳过 ${action}: ${text}`, { module: 'activity', event: '琼酿换万金自动', result: 'skip', action });
    }

    function rewardText(result: any): string {
        const gold = result?.settlement?.totalGold;
        if (gold && String(gold) !== '0') return `，获得 ${gold} 金豆豆`;
        const rewards = Array.isArray(result?.rewards) ? result.rewards : [];
        if (rewards.length) {
            return `，获得 ${rewards.map((item: any) => `${item?.name || item?.itemId || ''}x${item?.count || 0}`).join('、')}`;
        }
        return '';
    }

    async function finishBrew(state: any, ready: () => boolean): Promise<void> {
        let round = Number(state?.currentRound) || 0;
        const maxRounds = 3;
        while (round < maxRounds) {
            await sleep(QINGMEI_TASK_SPACER_MS);
            if (!ready()) return;
            const result = await continueBrew();
            const nextRound = Number(result?.quote?.round ?? result?.snapshot?.qingMei?.currentRound);
            if (!Number.isInteger(nextRound) || nextRound <= round) throw new Error('未确认新一轮酿造报价');
            round = nextRound;
        }
        await sleep(QINGMEI_TASK_SPACER_MS);
        if (!ready()) return;
        const result = await settleBrew();
        log('活动', `琼酿换万金自动完成三轮酿造并分享出售${rewardText(result)}`, {
            module: 'activity',
            event: '琼酿换万金自动',
            result: 'success',
            action: 'brew_sell',
        });
    }

    async function runQingMeiAutomation(flags: { claimSeed: boolean, brewSell: boolean, buySeed?: boolean }, ready = () => true): Promise<void> {
        let activity: any = null;
        try {
            activity = await getActivity();
        } catch (e: any) {
            log('活动', `琼酿换万金自动读取状态失败: ${e.message}`, {
                module: 'activity',
                event: '琼酿换万金自动',
                result: 'error',
                action: 'query',
            });
            return;
        }
        if (!ready()) return;
        if (!activity) {
            skip('activity', '当前没有进行中的琼酿换万金活动');
            return;
        }

        if (flags.claimSeed) {
            if (activity.dailySeed?.claimed) {
                skip('claim_seed', '今日黑布林种子已领取');
            } else {
                try {
                    const result = await claimSeed();
                    log('活动', `琼酿换万金自动领取黑布林种子完成${rewardText(result)}`, {
                        module: 'activity',
                        event: '琼酿换万金自动',
                        result: 'success',
                        action: 'claim_seed',
                    });
                } catch (e: any) {
                    const message = String(e?.message || e || '未知错误');
                    if (e?.code === 1034014) {
                        skip('claim_seed', '今日黑布林种子已领取');
                    } else {
                        log('活动', `琼酿换万金自动领取黑布林种子失败: ${message}`, {
                            module: 'activity',
                            event: '琼酿换万金自动',
                            result: 'error',
                            action: 'claim_seed',
                        });
                    }
                }
            }
        }

        if (flags.buySeed) {
            try {
                const purchase = await buyQingMeiSeed(activity, ready, getServerTimeSec);
                if (purchase) log('活动', `琼酿换万金自动购买黑布林种子 ×${purchase.count}，消耗 ${purchase.price} 点券`, {
                    module: 'activity', event: '琼酿换万金自动', result: 'success', action: 'buy_seed',
                });
            } catch (e: any) {
                log('活动', `琼酿换万金自动购买黑布林种子失败: ${e?.message || e}`, {
                    module: 'activity', event: '琼酿换万金自动', result: 'error', action: 'buy_seed',
                });
            }
        }

        if (!flags.brewSell || !ready()) return;

        try {
            if (activity.started) {
                await finishBrew(activity, ready);
                return;
            }
            const ingredients = (Array.isArray(activity.ingredients) ? activity.ingredients : [])
                .map((item: any) => ({ uid: String(item?.uid ?? ''), count: Math.trunc(Number(item?.count) || 0) }))
                .filter((item: any) => item.uid && item.count > 0);
            if (ingredients.length === 0) {
                skip('brew_sell', '背包里暂时没有黑布林，等待收获后自动酿造');
                return;
            }
            if (activity.actions?.start && activity.actions.start.enabled === false) {
                skip('brew_sell', '当前状态暂不可开始酿造');
                return;
            }
            await sleep(QINGMEI_TASK_SPACER_MS);
            if (!ready()) return;
            const started = await startBrew(ingredients);
            const total = ingredients.reduce((sum: number, item: any) => sum + item.count, 0);
            log('活动', `琼酿换万金自动开始酿造：投入 ${total} 个黑布林`, {
                module: 'activity',
                event: '琼酿换万金自动',
                result: 'success',
                action: 'brew_start',
            });
            const nextState = started?.activity;
            if (!nextState) throw new Error('开始酿造回包缺少活动状态');
            await finishBrew(nextState, ready);
        } catch (e: any) {
            log('活动', `琼酿换万金自动酿造出售失败: ${e?.message || e}`, {
                module: 'activity',
                event: '琼酿换万金自动',
                result: 'error',
                action: 'brew_sell',
            });
        }
    }

    return { runQingMeiAutomation };
}

module.exports = {
    createQingMeiAutomation,
    QINGMEI_CHECK_INTERVAL_MS,
    QINGMEI_TASK_SPACER_MS,
};
