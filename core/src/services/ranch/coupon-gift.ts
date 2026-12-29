import { beginDailyCheck, getDailyMark, isDailyComplete, recordDailyMark } from '../daily-completion';

const { getServerTimeSec, log } = require('../../utils/utils');
const { rpc, inScene, isUnlocked } = require('./transport');
const { balance, loadBag, readRanchMallGoods } = require('./state');
const { error, quantity, signature } = require('./model');
const reservations = require('./operation-state');

const RANCH_LIMITED_MALL_SLOT = 7;
const COUPON_ID = 1002;
const COUPON_GIFT_ACTION = 'ranch_coupon_gift_buy';

function isCouponGift(goods: any): boolean {
    const id = Number(goods?.goods_id);
    return Number.isSafeInteger(id) && id > 0 && String(goods.name).includes('礼包')
        && !goods.is_free && !goods.ad_only && !goods.share?.share_only
        && Number(goods.price?.id) === COUPON_ID && !!goods.reward_items?.length;
}

function getPurchaseLimit(raw: any) {
    const type = Number(raw?.limit_type);
    const limit = Number(raw?.limit_count);
    const bought = Number(raw?.bought_count);
    if (![1, 2, 3, 4].includes(type) || !Number.isSafeInteger(limit) || limit <= 0
        || !Number.isSafeInteger(bought) || bought < 0) return null;
    return { type, remaining: Math.max(0, limit - bought) };
}

function getOffer(goods: any, limit: ReturnType<typeof getPurchaseLimit>, now: number) {
    if (!limit?.remaining || goods.is_available !== true || goods.is_owned) return null;
    const startsAt = Number(goods.promotion_start_time || 0);
    const endsAt = Number(goods.promotion_end_time || 0);
    if (startsAt > now || (endsAt > 0 && endsAt <= now)) return null;
    const discount = Number(goods.discount_price || 0);
    const unitPrice = endsAt > now && discount > 0 ? discount : Number(goods.price?.count);
    if (!Number.isSafeInteger(unitPrice) || unitPrice <= 0) return null;

    const count = limit.remaining;
    return { id: String(Number(goods.goods_id)), count, cost: BigInt(unitPrice) * BigInt(count) };
}

async function autoBuyRanchCouponGifts(enabled: () => boolean): Promise<number> {
    if (!enabled() || !isUnlocked() || isDailyComplete(COUPON_GIFT_ACTION)) return 0;
    return inScene(async () => {
        if (!enabled() || isDailyComplete(COUPON_GIFT_ACTION)) return 0;
        const check = beginDailyCheck(COUPON_GIFT_ACTION);
        if (!check) return 0; // 账号或游戏日期尚未确认时，无法可靠记录购买结果。
        const catalog = await readRanchMallGoods(RANCH_LIMITED_MALL_SLOT);
        const now = getServerTimeSec();
        const gifts = catalog.filter(isCouponGift).map(good => ({ good, limit: getPurchaseLimit(good.purchase_limit) }));
        let dailyLimitReached = gifts.some(({ limit }) => limit?.type === 1 && limit.remaining === 0);
        // Include known offers that may open later, even when currently unavailable.
        let outstanding = gifts.filter(({ good, limit }) => {
            const endsAt = Number(good.promotion_end_time || 0);
            return limit?.remaining !== 0 && !(endsAt > 0 && endsAt <= now);
        }).length;
        const finishCatalog = () => {
            if (dailyLimitReached && outstanding === 0) recordDailyMark(check, 'completed');
        };
        const availableGifts = gifts.filter(({ good, limit }) => {
            const offer = getOffer(good, limit, now);
            return offer && getDailyMark(COUPON_GIFT_ACTION, offer.id)?.status !== 'pending_confirmation';
        });
        if (!availableGifts.length || !enabled()) {
            finishCatalog();
            return 0;
        }

        const operations = reservations.forCurrentAccount();
        const wallet = balance(await loadBag(), COUPON_ID);
        let bought = 0;
        for (const { good: gift, limit } of availableGifts) {
            if (!enabled()) break;
            const offer = getOffer(gift, limit, getServerTimeSec());
            if (!offer) continue;
            const target = `ranch:buyMall:${offer.id}`;
            const available = BigInt(wallet.total) - BigInt(wallet.locked);
            if (available < offer.cost) continue;

            const label = `自动购买牧场${gift.name} ×${offer.count}`;
            let receiptLimit: ReturnType<typeof getPurchaseLimit> = null;
            const confirmed = await operations.spend({
                target, label, costs: [{ resourceKey: wallet.resourceKey, amount: offer.cost.toString() }], balances: [wallet],
            }, async () => {
                if (!enabled()) return false;
                const expected = gift.reward_items.map((item: any) => ({
                    id: item.id, count: BigInt(quantity(item.count)) * BigInt(offer.count),
                }));
                const reply = await rpc('buyCan', { goods_id: offer.id, count: offer.count }, true);
                if (!reply.success || quantity(reply.goods_id) !== offer.id || signature(reply.reward_items) !== signature(expected)) {
                    throw error('RANCH_RESULT_UNKNOWN', '牧场点券礼包购买结果未确认，请核对商城');
                }
                receiptLimit = reply.purchase_limit ? getPurchaseLimit(reply.purchase_limit) : { type: limit.type, remaining: 0 };
                return true;
            }).catch((cause: any) => {
                // 按商品隔离未知结果，保留同日其他礼包的购买机会。
                if (cause.outcomeUnknown || cause.code === 'RANCH_RESULT_UNKNOWN') {
                    recordDailyMark(check, 'pending_confirmation', { item: offer.id, count: String(offer.count) });
                }
                throw cause;
            });
            if (!confirmed) break;

            if (receiptLimit?.remaining === 0) {
                outstanding -= 1;
                if (receiptLimit.type === 1) dailyLimitReached = true;
            }
            wallet.total = (BigInt(wallet.total) - offer.cost).toString();
            bought += offer.count;
            log('牧场', label + '，消耗 ' + offer.cost + ' 点券', { module: 'ranch', event: '点券限时礼包自动购买', result: 'ok' });
        }
        finishCatalog();
        return bought;
    });
}

module.exports = { autoBuyRanchCouponGifts };
