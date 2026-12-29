const DAY_SECONDS = 86_400;
const TARGET_SECONDS = 20 * DAY_SECONDS;
const GIFT_MALL_SLOT = 1;
const GIFT_MALL_SUB_SLOT = 1;
const COUPON_ID = 1002;
const DOG_FOOD_GIFT_PRICE = 33;
const DOG_FOOD_GIFT_ITEMS = [90004, 90005, 90006];

export async function runPetCareAutomation(canContinue: () => boolean): Promise<void> {
    const { getPetInfo, useDogFood, DOG_FOOD_DURATIONS } = require('./pets');
    const { getMallCatalog, purchaseMallProduct } = require('./commerce');
    const { log } = require('../utils/utils');
    if (!canContinue()) return;
    let info = await getPetInfo();
    const dogId = info.activeDogId;
    const needsFood = () => canContinue() && dogId && info.activeDogId === dogId && info.protectDuration < TARGET_SECONDS;
    if (!needsFood()) return;

    if (info.foods.every((food: any) => food.count === 0)) {
        const catalog = await getMallCatalog(GIFT_MALL_SLOT, GIFT_MALL_SUB_SLOT);
        const offer = catalog.goods.find((goods: any) =>
            goods.name === '狗粮礼包' && goods.purchasable
            && goods.price.id === COUPON_ID && goods.price.count === DOG_FOOD_GIFT_PRICE
            && goods.price.balance >= DOG_FOOD_GIFT_PRICE
            && goods.rewards.length === DOG_FOOD_GIFT_ITEMS.length
            && DOG_FOOD_GIFT_ITEMS.every(id => goods.rewards.some((item: any) => item.id === id && item.count === 1)));
        if (!canContinue()) return;
        info = await getPetInfo();
        if (!needsFood()) return;
        if (offer && info.foods.every((food: any) => food.count === 0)) {
            await purchaseMallProduct(offer.id, 1, GIFT_MALL_SLOT, { ...offer.price, rewards: offer.rewards }, GIFT_MALL_SUB_SLOT);
            log('宠物', `已自动购买「${offer.name}」，消耗 ${DOG_FOOD_GIFT_PRICE} 点券`, {
                module: 'dog', event: '购买狗粮礼包', result: 'ok', currencyId: COUPON_ID, cost: DOG_FOOD_GIFT_PRICE,
            });
            info = await getPetInfo();
        }
    }

    const fedTypes = new Set<number>();
    while (needsFood()) {
        const deficit = TARGET_SECONDS - info.protectDuration;
        const headroom = info.maxProtectDuration - info.protectDuration;
        const plans = info.foods
            .filter((food: any) => !fedTypes.has(food.id) && DOG_FOOD_DURATIONS.has(food.id))
            .map((food: any) => {
                const duration = DOG_FOOD_DURATIONS.get(food.id);
                const count = Math.min(food.count, Math.ceil(deficit / duration), Math.floor(headroom / duration));
                return { id: food.id, count, gain: count * duration };
            })
            .filter((plan: any) => plan.count > 0);
        plans.sort((a: any, b: any) =>
            Number(a.gain < deficit) - Number(b.gain < deficit)
            || (a.gain >= deficit ? a.gain - b.gain : b.gain - a.gain));
        const plan = plans[0];
        if (!plan) return;
        fedTypes.add(plan.id);
        info = await useDogFood(plan.id, plan.count);
    }
}
