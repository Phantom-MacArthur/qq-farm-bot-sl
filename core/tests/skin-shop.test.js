const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

const proto = new protobuf.Root().loadSync(path.join(__dirname, '../src/proto/shoppb.proto'), { keepCase: true });
const types = Object.fromEntries(['ShopInfoRequest', 'ShopInfoReply', 'BuyGoodsRequest', 'BuyGoodsReply'].map(name => [
    name, proto.lookupType(`gamepb.shoppb.${name}`),
]));

function harness({ goods = {}, now = 1000, priceId = 1005, platform = 'qq', svip = false, svipOnSale = false } = {}) {
    const bought = [];
    const pet = { id: 301, item_id: 90032, item_count: 1, price: 500, unlocked: true, limit_count: 1, ...goods };
    const farm = { id: 401, item_id: 201007, item_count: 1, price: 450, unlocked: true, limit_count: 1 };
    const items = {
        90032: { id: 90032, name: '蓝缎雅致', type: 30, rarity: 3, rarity_color: '4F8EEF' },
        90042: { id: 90042, name: '稚萌熊熊', type: 30, desc: '【萌宠成长日记】活动限定' },
        90003: { id: 90003, name: '护主犬', type: 8 },
        201007: { id: 201007, name: '农场装扮', type: 18 },
    };
    if (svip)
        items[90035] = { id: 90035, name: '田园精灵', type: 30, rarity: 4, desc: '比熊犬【华美】时装：SVIP商城售卖' };
    const mock = (filename, exports) => {
        const id = require.resolve(filename);
        require.cache[id] = { id, filename: id, loaded: true, exports };
    };
    const encode = (name, data) => Buffer.from(types[name].encode(types[name].fromObject(data)).finish());
    mock('../dist/utils/proto', { types });
    mock('../dist/config/config', { CONFIG: { platform } });
    mock('../dist/utils/utils', { toNum: Number, toLong: Number, getServerTimeSec: () => now });
    mock('../dist/config/gameConfig', {
        getItemById: id => items[id],
        getItemImageById: id => `/${id}.png`,
        getShopGoodsById: () => ({ price_id: priceId }),
        getItemsByType: type => Object.values(items).filter(item => item.type === type),
    });
    mock('../dist/services/commerce', {
        currencyBalances: async () => ({ 1005: 10000 }),
        serializePurchase: async operation => operation(),
    });
    mock('../dist/utils/network', { sendMsgAsync: async (_service, method, body) => {
        if (method === 'ShopInfo') {
            const shopId = Number(types.ShopInfoRequest.decode(body).shop_id);
            const pets = [pet, { id: 302, item_id: 90003 }, farm];
            if (svip && svipOnSale) pets.push({ id: 303, item_id: 90035, unlocked: true });
            return { body: encode('ShopInfoReply', {
                goods_list: shopId === 3 ? pets : [farm, pet],
            }) };
        }
        assert.equal(method, 'BuyGoods');
        const request = types.BuyGoodsRequest.decode(body);
        bought.push([Number(request.goods_id), Number(request.num), Number(request.price)]);
        return { body: encode('BuyGoodsReply', { get_items: [{ id: pet.item_id, count: 1 }] }) };
    } });
    const id = require.resolve('../dist/services/skin-shop');
    delete require.cache[id];
    return { service: require(id), bought };
}

test('宠物装扮只列皮肤，带价格、余额、品质和活动来源', async () => {
    const { service, bought } = harness();
    const { skins, fashion } = await service.getPetDecor();
    assert.deepEqual(skins.map(item => [item.goodsId, item.price, item.currency.name, item.balance, item.rarity]), [
        [301, 500, '金豆豆', 10000, 3],
    ]);
    assert.deepEqual(fashion.map(item => [item.itemId, item.source]), [[90042, '萌宠成长日记']]);
    await service.buyShopGoods(3, 301, 500, 1);
    assert.deepEqual(bought, [[301, 1, 500]]);
});

test('装扮购买复核商店、解锁、拥有、限购、下架和币种状态', async () => {
    for (const [offer, error] of [
        [{ goods: { unlocked: false } }, /未解锁/],
        [{ goods: { owned: true } }, /已拥有/],
        [{ goods: { limit_count: 2, bought_num: 2 } }, /超过限购/],
        [{ goods: { end_time: 1000 } }, /已下架/],
        [{ priceId: 0 }, /货币未确认/],
    ]) {
        const { service, bought } = harness(offer);
        await assert.rejects(service.buyShopGoods(3, 301, 500, 1), error);
        assert.deepEqual(bought, []);
    }
    const { service, bought } = harness();
    await assert.rejects(service.buyShopGoods(4, 301, 500, 1), /不是此商店的装扮/);
    assert.deepEqual(bought, []);
    await service.buyShopGoods(4, 401, 450, 1);
    assert.deepEqual(bought, [[401, 1, 450]]);
});

test('卡片和购买都按有效期使用折扣价，过期报价被拒绝', async () => {
    const goods = { discount_start_time: 900, discount_end_time: 1100, discount_price: 0 };
    const active = harness({ goods });
    assert.equal((await active.service.getPetDecor()).skins[0].price, 0);
    await active.service.buyShopGoods(3, 301, 0, 1);
    assert.deepEqual(active.bought, [[301, 1, 0]]);

    const expired = harness({ goods, now: 1100 });
    assert.equal((await expired.service.getPetDecor()).skins[0].price, 500);
    await assert.rejects(expired.service.buyShopGoods(3, 301, 0, 1), /商品价格已变化/);
    assert.deepEqual(expired.bought, []);
});

test('SVIP 宠物时装仅在 QQ 渠道显示，普通时装保留', async () => {
    for (const svipOnSale of [false, true]) {
        const qq = await harness({ svip: true, svipOnSale }).service.getPetDecor();
        const wx = await harness({ platform: 'wx', svip: true, svipOnSale }).service.getPetDecor();
        assert.ok((svipOnSale ? qq.skins : qq.fashion).some(item => item.itemId === 90035));
        assert.deepEqual(wx.skins.map(item => item.itemId), [90032]);
        assert.deepEqual(wx.fashion.map(item => item.itemId), [90042]);
    }
});
