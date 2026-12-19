const assert = require('node:assert/strict');
const { test } = require('node:test');
const pets = require('../dist/services/pets');
const commerce = require('../dist/services/commerce');
const { runPetCareAutomation } = require('../dist/services/pet-care-auto');

const DAY = 86_400;
const snapshot = (days, stock, activeDogId = 90002) => ({
    activeDogId,
    protectDuration: days * DAY,
    maxProtectDuration: 30 * DAY,
    foods: [{ id: 90004, count: stock }],
});

test('有库存时补足 20 天，已达阈值或无上场犬时跳过商城和喂养', async (t) => {
    let info = snapshot(18, 5);
    t.mock.method(pets, 'getPetInfo', async () => info);
    const list = t.mock.method(commerce, 'getMallCatalog', async () => { throw new Error('unexpected catalog'); });
    const feed = t.mock.method(pets, 'useDogFood', async (id, count) => {
        assert.equal(id, 90004);
        assert.equal(count, 2);
        return snapshot(20, 3);
    });
    await runPetCareAutomation(() => true);
    info = snapshot(20, 5);
    await runPetCareAutomation(() => true);
    info = snapshot(18, 0, 0);
    await runPetCareAutomation(() => true);
    assert.equal(feed.mock.callCount(), 1);
    assert.equal(list.mock.callCount(), 0);
});

test('无粮时只买一份可负担的点券狗粮并重读库存', async (t) => {
    let stock = 0;
    const rewards = [90004, 90005, 90006].map(id => ({ id, count: 1 }));
    const price = { id: 1002, count: 33, balance: 33 };
    const offer = { id: 1, name: '狗粮礼包', purchasable: true, price, rewards };
    t.mock.method(pets, 'getPetInfo', async () => snapshot(18, stock));
    const otherOffers = [
        { ...offer, id: 2, price: { ...price, id: 1001 } },
        { ...offer, id: 3, price: { ...price, id: 1004 } },
        { ...offer, id: 4, price: { ...price, count: 32 } },
        { ...offer, id: 5, rewards: [{ id: 90004, count: 1 }] },
        { ...offer, id: 6, price: { ...price, balance: 32 } },
    ];
    let offers = otherOffers;
    const list = t.mock.method(commerce, 'getMallCatalog', async (slot, subSlot) => {
        assert.deepEqual([slot, subSlot], [1, 1]);
        return { goods: offers };
    });
    const buy = t.mock.method(commerce, 'purchaseMallProduct', async (...args) => {
        assert.deepEqual(args, [1, 1, 1, { ...price, rewards }, 1]);
        stock = 3;
    });
    const feed = t.mock.method(pets, 'useDogFood', async (id, count) => {
        assert.equal(stock, 3);
        assert.equal(id, 90004);
        assert.equal(count, 2);
        return snapshot(20, 1);
    });
    await runPetCareAutomation(() => true);
    assert.equal(buy.mock.callCount(), 0);
    assert.equal(feed.mock.callCount(), 0);
    offers = [...otherOffers, offer];
    await runPetCareAutomation(() => true);
    assert.equal(list.mock.callCount(), 2);
    assert.equal(buy.mock.callCount(), 1);
    assert.equal(feed.mock.callCount(), 1);
});
