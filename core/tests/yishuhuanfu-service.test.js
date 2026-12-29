const assert = require('node:assert/strict');
const test = require('node:test');

const { loadProto, types } = require('../dist/utils/proto');
const { createYishuHuanfuActivityService } = require('../dist/services/activity-center/yishuhuanfu');
const { yishuDate, yishuDayStart } = require('../dist/config/yishuhuanfu');

// proto 类型是按需加载的，测试前必须先装载一次。
test.before(async () => {
    await loadProto();
});

const ACTIVITY_ID = '2026111708';
const GROUP_ID = '2026111707';

function makeGroupReply({
    selfPrice = '33',
    quoteTime = '1795573881',
    seed = '0',
    sweetPotato = '0',
    luckCoin = '0',
    stateLuckCoin = '0',
    bonus = '111',
    active = true,
    seedClaimed = false,
    shared = false,
    capacity = '10000',
    pendingCommission = '0',
} = {}) {
    const now = Math.floor(Date.now() / 1000);
    const main = types.ActivityData.create({
        activity: {
            activity_id: ACTIVITY_ID,
            group_id: GROUP_ID,
            type: 26,
            name: '以薯换福',
            begin_time: String(now - 600),
            end_time: String(now + 86400),
        },
        // 130 的语义已由官方抓包确认：1=claims（今日领取标记）、2=分享状态、
        // 5=基础价、6=分享暴击加成、7=铺子接收总量。
        yishuhuanfu: {
            claims: { seed_claimed: seedClaimed ? 1 : 0, share_claimed: shared ? 1 : 0 },
            share: { bonus, field_2: '1', timestamp: quoteTime, field_4: '1' },
            base_price: selfPrice,
            bonus_price: bonus,
            capacity,
            // 好友把蜜薯卖进自己铺子后服务端才下发 11 号字段，领取(cmd 99)后消失。
            pending_commission: pendingCommission,
            commission_flag: pendingCommission === '0' ? '0' : '1',
            // 卖出后服务端才下发 field 3，测试里用它模拟权威余额。
            luck_coin: stateLuckCoin,
        },
    });
    const group = types.ActivityData.create({
        activity: { activity_id: GROUP_ID, group_id: GROUP_ID, type: 1, name: '以薯换福' },
        children: [main],
    });
    const reply = types.GetGroupReply.create({ group });
    return { reply, balances: { seed, sweetPotato, luckCoin }, active, now };
}

// 只读请求报文里的 cmd（field 2），不要用 ActivityOperateReply 去解请求，
// 否则请求专有的参数槽位会被误当成回包槽位解析。
function readRequestCmd(buffer) {
    let index = 1; // 跳过 field 1 的 key(0x08)
    while (buffer[index] & 0x80) index += 1;
    index += 1;
    index += 1; // 跳过 field 2 的 key(0x10)
    let value = 0;
    let shift = 0;
    while (true) {
        const byte = buffer[index++];
        value |= (byte & 0x7f) << shift;
        shift += 7;
        if (!(byte & 0x80)) return value;
    }
}

const DEFAULT_CATALOG = [
    { index: '1', price: '1000000', status: '2', limit: '1' },
    { index: '9', price: '35000', status: '2', limit: '10' },
    { index: '10', price: '7000', status: '2', limit: '50' },
];

// cmd 92 的回包：base_price 是基础收购价、bonus_price 是分享暴击加成、quota 是剩余接收额度，
// can_sell 是这个铺子当前收不收薯（字段 2）。entry.canSell 传 null 表示回包不带该字段。
function shopQuotePayload(gid, entry) {
    const payload = {
        quote: {
            base_price: entry.price,
            bonus_price: entry.bonus || '0',
            quota: entry.quota,
            shop: { gid, name: entry.name || '', avatar: '', level: '30' },
        },
    };
    if (entry.canSell !== null) payload.can_sell = entry.canSell !== false;
    return payload;
}

function createHarness(options = {}) {
    const built = makeGroupReply(options);
    const requests = [];
    const key = '42169456-c4b9-48e9-a52a-383e708ecd31';
    const stored = new Map((options.shareGids ?? Object.keys(options.shopQuotes ?? {}))
        .map(gid => [gid, { shareKey: key, dateKey: yishuDate(built.now), activityId: ACTIVITY_ID, source: 'share' }]));
    if (options.shared) stored.set('1220537209', { shareKey: key, dateKey: yishuDate(built.now), activityId: ACTIVITY_ID, source: 'share' });
    let quoteClock = 0;
    const service = createYishuHuanfuActivityService({
        types,
        sendMsgAsync: async (service_, method, body, hooks) => {
            if (method === 'Operate' && hooks?.beforeSend && readRequestCmd(Buffer.from(body)) !== 92) options.onBeforeSell?.();
            const blocked = hooks?.beforeSend?.();
            if (blocked) throw blocked;
            requests.push({ method, body, expectedErrorCodes: hooks?.expectedErrorCodes });
            if (method === 'GetGroup') {
                return { body: Buffer.from(types.GetGroupReply.encode(built.reply).finish()) };
            }
            if (method === 'Operate') {
                const cmd = readRequestCmd(Buffer.from(body));
                // 模拟服务端业务拒绝（比如 1034177 今日种子已领取）。
                const thrown = options.operateThrows ? options.operateThrows(cmd) : null;
                if (thrown) throw thrown;
                const payload = { activity_id: ACTIVITY_ID, operate_type: cmd };
                // 默认给每个命令一个最小可用的回包，单个用例可以覆盖。
                if (cmd === 97) payload.yshf_catalog = { goods: options.catalog || DEFAULT_CATALOG };
                if (cmd === 92 && options.shopQuotes) {
                    // 请求体里带 shop_gid（params.shop_gid），按 gid 查桩表；
                    // 未登记的 gid 直接报错，模拟失联好友。
                    const decoded = types.YshfShopQueryRequest.decode(Buffer.from(body));
                    const gid = String(decoded.params?.shop_gid ?? '');
                    const quotes = options.shopQuotes;
                    if (!Object.prototype.hasOwnProperty.call(quotes, gid)) throw new Error('shop quote unavailable: ' + gid);
                    payload.yshf_shop = shopQuotePayload(gid, quotes[gid]);
                }
                if (options.operateReply) Object.assign(payload, options.operateReply(cmd) || {});
                const reply = types.ActivityOperateReply.create(payload);
                return { body: Buffer.from(types.ActivityOperateReply.encode(reply).finish()) };
            }
            throw new Error('unexpected method ' + method);
        },
        getBag: async () => {
            if (options.bagThrows) throw new Error(options.bagThrows);
            return { items: [] };
        },
        // 日期键按真实日期算（UTC+8），这样 quote_time 的“今天/昨天”判定可以被测到。
        getSystemDateKey: (nowMs) => {
            const ms = typeof nowMs === 'number' ? nowMs : built.now * 1000;
            return new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 10);
        },
        getServerTimeSec: () => built.now,
        getQuoteDay: () => options.getQuoteDay ? options.getQuoteDay(built.now) : yishuDate(built.now),
        quoteClock: () => quoteClock,
        // proto 解出来的 int64 是 Long，必须走 toString 再转数字。
        int64String: value => (value == null ? '0' : String(value)),
        int64Number: value => Number(value == null ? 0 : String(value)),
        bytesToText: value => (value == null ? '' : String(value)),
        itemDto: item => ({ id: String(item?.item_id ?? '0'), count: String(item?.count ?? '0') }),
        textContent: () => ({ title: '', paragraphs: [] }),
        businessError: (code, message) => Object.assign(new Error(message), { code }),
        positiveDecimal: value => String(value),
        activityWindowIsActive: () => built.active,
        readBagBalances: () => {
            if (options.bagThrows) throw new Error(options.bagThrows);
            return new Map([
                ['20307', built.balances.seed],
                ['1032', built.balances.sweetPotato],
                ['1033', built.balances.luckCoin],
            ]);
        },
        serializeMutation: operation => operation(),
        getActivityCenterSnapshot: async () => ({}),
        getUserState: () => ({ gid: '1220537209' }),
        shareKeyStore: {
            ...require('../dist/models/store/yishu-share-keys'),
            findYishuShareKey: (gid, day) => stored.get(gid)?.dateKey === day ? stored.get(gid) : null,
            listYishuShareKeys: () => stored,
            readYishuShareKey: gid => stored.get(gid),
            writeYishuShareKey: (gid, value) => !!stored.set(gid, value),
            removeYishuShareKey: gid => stored.delete(gid),
        },
    });
    const operateRequest = () => requests.filter(entry => entry.method === 'Operate');
    async function tickQuotes(limit = 200, intervalMs = 300000) {
        await service.tickYishuHuanfuFriendShops({ limit, intervalMs, ready: () => true, enabled: () => true });
        quoteClock += 10000;
        return service.scanYishuHuanfuFriendShops();
    }
    return { service, requests, built, operateRequest, tickQuotes, stored };
}

test('yishuhuanfu snapshot maps the price slot and gates actions by balance', async () => {
    const noSweetPotato = createHarness({ sweetPotato: '0', seed: '0' });
    const snapshot = await noSweetPotato.service.getCurrentYishuHuanfuActivity();
    assert.equal(snapshot.activityId, ACTIVITY_ID);
    assert.equal(snapshot.groupId, GROUP_ID);
    assert.equal(snapshot.name, '以薯换福');
    assert.equal(snapshot.active, true);
    assert.equal(snapshot.shop.price, '33');
    assert.equal(snapshot.shop.priceKnown, true);
    assert.equal(snapshot.shop.gid, '1220537209');
    // 背包没有蜜薯时不允许卖出，避免空跑一次网关命令。
    assert.equal(snapshot.actions.sell.enabled, false);
    // 领种子与分享只看本地日期键，首次调用应为可执行。
    assert.equal(snapshot.actions.claimSeed.enabled, true);
    assert.equal(snapshot.actions.share.enabled, true);
    // 快照不带目录，但兑换开关只跟活动期走：目录/价格/余额由前端与下单接口校验，
    // 否则每次快照刷新都会把按钮短暂打回不可兑。
    assert.equal(snapshot.actions.exchange.enabled, true);
    assert.equal(snapshot.catalogLoaded, false);

    const withSweetPotato = createHarness({ sweetPotato: '97', seed: '28' });
    const second = await withSweetPotato.service.getCurrentYishuHuanfuActivity();
    assert.equal(second.sweetPotato.balance, '97');
    assert.equal(second.seed.balance, '28');
    assert.equal(second.actions.sell.enabled, true);
});

test('yishuhuanfu requires a known own quote only when selling to the own shop', async () => {
    const harness = createHarness({ selfPrice: '0', quoteTime: '0', sweetPotato: '50' });
    const snapshot = await harness.service.getCurrentYishuHuanfuActivity();
    assert.equal(snapshot.shop.priceKnown, false);
    assert.equal(snapshot.actions.sell.enabled, true);
    await assert.rejects(
        () => harness.service.sellYishuHuanfuSweetPotato(null),
        error => error.code === 'YSHF_QUOTE_NOT_READY',
    );
});

test('yishuhuanfu does not send a queued seed claim after the activity ends', async () => {
    const harness = createHarness({
        onBeforeSell: () => { harness.built.now = Number(harness.built.reply.group.children[0].activity.end_time); },
    });
    await assert.rejects(harness.service.claimYishuHuanfuSeeds(), { code: 'YSHF_INACTIVE' });
    assert.deepEqual(harness.operateRequest(), []);
});

test('yishuhuanfu claim seed sends cmd 91 and locks the day', async () => {
    const harness = createHarness({
        operateReply: () => ({ yshf_claim_seed: { grant: { item_id: '20307', count: '28' } } }),
    });
    const result = await harness.service.claimYishuHuanfuSeeds();
    assert.equal(result.count, '28');
    assert.equal(result.reward.id, '20307');
    assert.equal((await harness.service.getCurrentYishuHuanfuActivity()).daily.seedReceivedToday, '28');

    const sent = types.YshfClaimSeedRequest.decode(harness.operateRequest()[0].body);
    assert.equal(Number(sent.cmd), 91);
    assert.equal(String(sent.activity_id), ACTIVITY_ID);

    // 当日重复领取直接拦截，不再打网关。
    await assert.rejects(
        () => harness.service.claimYishuHuanfuSeeds(),
        error => error.code === 'YSHF_SEED_ALREADY_CLAIMED',
    );
});

test('yishuhuanfu claim maps the server 1034177 refusal to a readable code and locks the day', async () => {
    const harness = createHarness({
        // 服务端对“今天已经领过”返回协议码 1034177，以前没有映射，前端只能看到通用失败文案。
        operateThrows: cmd => (cmd === 91 ? new Error('gamepb.activitypb.ActivityService.Operate code=1034177 今日种子已领取') : null),
    });
    await assert.rejects(
        () => harness.service.claimYishuHuanfuSeeds(),
        error => error.code === 'YSHF_SEED_ALREADY_CLAIMED' && /已经领取/.test(error.message),
    );
    // 被服务端确认领过之后，本地也要把当天标成已领，按钮不能再亮着。
    const snapshot = await harness.service.getCurrentYishuHuanfuActivity();
    assert.equal(snapshot.daily.seedClaimed, true);
    assert.equal(snapshot.actions.claimSeed.enabled, false);
});

test('yishuhuanfu snapshot surfaces the bag read failure instead of silently showing dashes', async () => {
    const harness = createHarness({ bagThrows: 'itempb.ItemService.Bag timeout' });
    const snapshot = await harness.service.getCurrentYishuHuanfuActivity();
    assert.equal(snapshot.seed.balance, null);
    assert.equal(snapshot.seed.balanceKnown, false);
    assert.equal(snapshot.sweetPotato.balanceKnown, false);
    assert.equal(snapshot.balanceError, 'itempb.ItemService.Bag timeout');
    assert.equal(snapshot.actions.sell.enabled, true);
});

test('yishuhuanfu keeps the last good balances when a later bag read fails', async () => {
    // 实机现象：刷新后数字出来，几秒后轮询又变成 “--”。
    // 原因是每次快照都重新读 Bag，串行队列里被挤掉一次就把界面抹平。
    const options = { sweetPotato: '480', seed: '28', luckCoin: '69120' };
    const harness = createHarness(options);
    const first = await harness.service.getCurrentYishuHuanfuActivity();
    assert.equal(first.sweetPotato.balance, '480');
    assert.equal(first.balanceStale, false);

    options.bagThrows = 'itempb.ItemService.Bag timeout';
    // TTL 内直接复用缓存，连网关都不用打。
    const cached = await harness.service.getCurrentYishuHuanfuActivity();
    assert.equal(cached.sweetPotato.balance, '480');
    assert.equal(cached.balanceStale, false);
    assert.equal(cached.balanceError, '');

    // 写操作路径会强制重读；读失败时回退上次成功值，只把 stale 标记透出去。
    const stale = await harness.service.getCurrentYishuHuanfuActivity({ freshBalances: true });
    assert.equal(stale.sweetPotato.balance, '480');
    assert.equal(stale.seed.balance, '28');
    assert.equal(stale.sweetPotato.balanceKnown, true);
    assert.equal(stale.balanceStale, true);
    assert.equal(stale.balanceError, '');
});

test('yishuhuanfu reads the share timestamp without hijacking the claim button', async () => {
    const today = createHarness({ quoteTime: String(Math.floor(Date.now() / 1000)) });
    const nowSnapshot = await today.service.getCurrentYishuHuanfuActivity();
    // 130.2.3 是分享时间戳，落在今天即今日触发过分享暴击。
    assert.equal(nowSnapshot.daily.sharedToday, true);
    // 分享与领种子互相独立，不能用分享时间推断“今天已领”，否则会让人漏领 28 个种子。
    assert.equal(nowSnapshot.daily.seedClaimed, false);
    assert.equal(nowSnapshot.actions.claimSeed.enabled, true);

    const yesterday = createHarness({ quoteTime: String(Math.floor(Date.now() / 1000) - 86400) });
    const oldSnapshot = await yesterday.service.getCurrentYishuHuanfuActivity();
    assert.equal(oldSnapshot.daily.sharedToday, false);
});

test('yishuhuanfu trusts the server claims slot over the local date bookkeeping', async () => {
    // 130.1 = claims{seed_claimed, share_claimed} 是服务端权威状态，
    // 进程重启后本地记账丢失也不会让按钮重新亮起来。
    const harness = createHarness({ seedClaimed: true, shared: true });
    const snapshot = await harness.service.getCurrentYishuHuanfuActivity();
    assert.equal(snapshot.daily.seedClaimed, true);
    assert.equal(snapshot.daily.shared, true);
    assert.equal(snapshot.actions.claimSeed.enabled, false);
    assert.equal(snapshot.actions.share.enabled, false);
});

test('yishuhuanfu sell defaults to the own shop and sends cmd 93 with the full balance', async () => {
    const harness = createHarness({
        sweetPotato: '480',
        operateReply: () => ({
            yshf_sell: { count: '480', price: '144', total: '69120', quota: '8000', balance: '69120' },
        }),
    });
    const result = await harness.service.sellYishuHuanfuSweetPotato();
    assert.equal(result.targetGid, '1220537209');
    assert.equal(result.own, true);
    assert.equal(result.count, '480');
    assert.equal(result.price, '144');
    assert.equal(result.income, '69120');
    assert.equal(result.balance, '69120');
    assert.equal(result.quota, '8000');

    const sent = types.YshfSellRequest.decode(harness.operateRequest()[0].body);
    // cmd 92 是只读查铺子，卖薯必须走 cmd 93，否则会静默不成交。
    assert.equal(Number(sent.cmd), 93);
    assert.equal(String(sent.params.shop_gid), '1220537209');
    assert.equal(String(sent.params.count), '480');
});

test('yishuhuanfu sell to a friend carries the friend gid and honours an explicit count', async () => {
    const harness = createHarness({
        sweetPotato: '480',
        // 卖好友铺子前会先 cmd 92 查一次行情，确认铺主与剩余额度。
        shopQuotes: { 1014343107: { price: '99', quota: '8000', name: '测试好友' } },
        operateReply: (cmd) => (cmd === 93
            ? { yshf_sell: { count: '155', price: '99', total: '15345', quota: '8000', balance: '84465' } }
            : {}),
    });
    const result = await harness.service.sellYishuHuanfuSweetPotato('1014343107', 155);
    assert.equal(result.targetGid, '1014343107');
    assert.equal(result.own, false);
    assert.equal(result.income, '15345');

    const sellCall = harness.operateRequest().find(entry => readRequestCmd(Buffer.from(entry.body)) === 93);
    const sent = types.YshfSellRequest.decode(sellCall.body);
    assert.equal(String(sent.params.shop_gid), '1014343107');
    assert.equal(String(sent.params.count), '155');
});

test('yishuhuanfu sell rejects a count larger than the bag', async () => {
    const harness = createHarness({ sweetPotato: '10' });
    await assert.rejects(
        () => harness.service.sellYishuHuanfuSweetPotato(null, 11),
        error => error.code === 'INSUFFICIENT_YSHF_SWEET_POTATO',
    );
    assert.equal(harness.operateRequest().length, 0);
});

test('yishuhuanfu shop query is read-only and returns the quota', async () => {
    const harness = createHarness({
        operateReply: () => ({
            yshf_shop: {
                quote: {
                    base_price: '111',
                    bonus_price: '33',
                    quota: '8000',
                    shop: { gid: '1000232619', name: '沐月', avatar: 'https://example/a.png', level: '143' },
                },
            },
        }),
    });
    const result = await harness.service.queryYishuHuanfuShop();
    assert.equal(result.targetGid, '1220537209');
    assert.equal(result.own, true);
    assert.equal(result.price, '111');
    assert.equal(result.bonus, '33');
    assert.equal(result.totalPrice, '144');
    assert.equal(result.quota, '8000');
    assert.equal(result.shop.name, '沐月');

    const sent = types.YshfShopQueryRequest.decode(harness.operateRequest()[0].body);
    assert.equal(Number(sent.cmd), 92);
    assert.equal(String(sent.params.shop_gid), '1220537209');
});

test('yishuhuanfu share sends cmd 98 once per day', async () => {
    const harness = createHarness({
        operateReply: () => ({
            yshf_share: {
                grant: { item_id: '20307', count: '4' },
                price: '33',
                shop: { gid: '1220537209', shop_ref: { share_key: '42169456-c4b9-48e9-a52a-383e708ecd31' } },
            },
        }),
    });
    const result = await harness.service.shareYishuHuanfuShop();
    assert.equal(result.count, '4');
    assert.equal((await harness.service.getCurrentYishuHuanfuActivity()).daily.seedReceivedToday, '4');
    assert.equal(result.shareKey, '42169456-c4b9-48e9-a52a-383e708ecd31');

    const sent = types.YshfShareRequest.decode(harness.operateRequest()[0].body);
    assert.equal(Number(sent.cmd), 98);

    await assert.rejects(
        () => harness.service.shareYishuHuanfuShop(),
        error => error.code === 'YSHF_SHARE_ALREADY_DONE',
    );
});

test('yishuhuanfu catalog maps ten static tiers and is exchangeable', async () => {
    const harness = createHarness();
    const result = await harness.service.queryYishuHuanfuCatalog();
    assert.equal(result.catalog.length, 3);
    assert.equal(result.exchangeEnabled, true);
    // 序号 1 = 七彩花弦（界面截图与抓包价格一致，静态映射成立）。
    assert.equal(result.catalog[0].itemId, '204013');
    assert.equal(result.catalog[0].name, '七彩花弦');
    assert.equal(result.catalog[0].nameKnown, true);
    // 序号 10 = 化肥(1小时)
    const tier10 = result.catalog.find(entry => entry.index === 10);
    assert.equal(tier10.itemId, '80001');
    assert.equal(tier10.name, '化肥(1小时)');
    assert.equal(tier10.limit, '50');
    assert.ok(result.catalog.every(entry => entry.exchangeable === true));

    const sent = types.YshfCatalogRequest.decode(harness.operateRequest()[0].body);
    assert.equal(Number(sent.cmd), 97);
});

test('yishuhuanfu exchange sends cmd 96 and returns the real item id', async () => {
    const harness = createHarness({
        stateLuckCoin: '69120',
        operateReply: cmd => (cmd === 96
            ? { yshf_exchange: { price: '7000', grant: { item_id: '80001', count: '1' }, balance: '62120' } }
            : {}),
    });
    const result = await harness.service.exchangeYishuHuanfuGoods(10, 1);
    assert.equal(result.index, 10);
    assert.equal(result.itemId, '80001');
    assert.equal(result.count, '1');
    assert.equal(result.cost, '7000');
    assert.equal(result.balance, '62120');
    assert.equal(result.price, '7000');

    // 先查目录再下单，两条命令的先后顺序不能反。
    const cmds = harness.operateRequest().map(entry => readRequestCmd(Buffer.from(entry.body)));
    assert.deepEqual(cmds, [97, 96]);
    const sent = types.YshfExchangeRequest.decode(harness.operateRequest()[1].body);
    assert.equal(String(sent.params.index), '10');
    assert.equal(String(sent.params.count), '1');
});

test('yishuhuanfu exchange refuses when the luck coin balance is short', async () => {
    const harness = createHarness({ stateLuckCoin: '5000' });
    await assert.rejects(
        () => harness.service.exchangeYishuHuanfuGoods(10, 1),
        error => error.code === 'INSUFFICIENT_YSHF_LUCK_COIN',
    );
    // 只发了目录查询，没有发出下单请求。
    const cmds = harness.operateRequest().map(entry => readRequestCmd(Buffer.from(entry.body)));
    assert.deepEqual(cmds, [97]);
});

test('yishuhuanfu exchange rejects an unknown catalog tier', async () => {
    const harness = createHarness({ stateLuckCoin: '69120' });
    await assert.rejects(
        () => harness.service.exchangeYishuHuanfuGoods(99, 1),
        error => error.code === 'YSHF_CATALOG_ENTRY_NOT_FOUND',
    );
});

test('yishuhuanfu exchange supports a quantity and forwards it to cmd 96', async () => {
    // 第 10 档 7000/次、限 50 次；余额 69120 够买 9 次，这里买 3 次。
    const harness = createHarness({
        stateLuckCoin: '69120',
        operateReply: cmd => (cmd === 96
            ? { yshf_exchange: { price: '7000', grant: { item_id: '80001', count: '3' }, balance: '48120' } }
            : {}),
    });
    const result = await harness.service.exchangeYishuHuanfuGoods(10, 3);
    assert.equal(result.count, '3');
    // 本地按 count × 单价算成本，避免只扣一次币的错觉。
    assert.equal(result.cost, '21000');
    assert.equal(result.balance, '48120');

    const sent = types.YshfExchangeRequest.decode(harness.operateRequest()[1].body);
    assert.equal(String(sent.params.count), '3');
});

test('yishuhuanfu exchange refuses a quantity above the tier limit', async () => {
    // 第 1 档限兑 1 次，选 2 次要被本地拦住，不能白发一次网关请求。
    const harness = createHarness({ stateLuckCoin: '2000000' });
    await assert.rejects(
        () => harness.service.exchangeYishuHuanfuGoods(1, 2),
        error => error.code === 'YSHF_EXCEED_LIMIT',
    );
    const cmds = harness.operateRequest().map(entry => readRequestCmd(Buffer.from(entry.body)));
    assert.deepEqual(cmds, [97]);
});

test('yishuhuanfu luck coin prefers the server state over the bag', async () => {
    // 状态槽有值时以服务端为准（兑换后立即可见），背包余额只做兜底。
    const fromState = createHarness({ stateLuckCoin: '62120', luckCoin: '0' });
    const a = await fromState.service.getCurrentYishuHuanfuActivity();
    assert.equal(a.luckCoin.balance, '62120');

    const fromBag = createHarness({ stateLuckCoin: '0', luckCoin: '4321' });
    const b = await fromBag.service.getCurrentYishuHuanfuActivity();
    assert.equal(b.luckCoin.balance, '4321');
});

test('yishuhuanfu shop exposes estimated price and quota usage', async () => {
    const harness = createHarness({
        selfPrice: '116',
        bonus: '66',
        shopQuotes: { 1220537209: { price: '116', quota: '1000', bonus: '66' } },
    });
    const detail = await harness.service.getCurrentYishuHuanfuActivity();
    // 界面是「基础价 + 分享暴击 = 预计成交价」，116 + 66 = 182。
    assert.equal(detail.shop.price, '116');
    assert.equal(detail.shop.bonus, '66');
    assert.equal(detail.shop.estimatedPrice, '182');
    // 额度只能靠 cmd 92 现查，快照里必须是 null，不能让前端误以为已收购 0 个。
    assert.equal(detail.shop.quota, null);

    const quote = await harness.service.queryYishuHuanfuShop();
    assert.equal(quote.quota, '1000');
    assert.equal(quote.quotaCap, '8000');
    assert.equal(quote.quotaUsed, '7000');
    assert.equal(quote.own, true);
});

test('paced quotes use saved daily share keys and rank cached quotes', async () => {
    const h = createHarness({
        shopQuotes: {
            900001: { price: '220', quota: '3000', name: 'local' },
            910001: { price: '145', bonus: '100', quota: '800', name: 'peer' },
        },
        getAllFriends: async () => ({ game_friends: [{ gid: '900001' }, { gid: '1220537209' }] }),
        getPanelFriendGids: () => [{ gid: '900001', accountName: 'Other' }, { gid: '910001', accountName: 'Other' }],
    });
    const first = await h.tickQuotes();
    assert.deepEqual(first.shops.filter(shop => !shop.quotePending).map(shop => shop.gid), ['900001']);
    assert.equal(first.pendingCount, 1);
    const finished = await h.tickQuotes();
    assert.deepEqual(finished.shops.map(shop => shop.gid), ['910001', '900001']);
    assert.equal(finished.panelScannedCount, 2);
    assert.equal(finished.best.name, 'peer');
    assert.equal(h.operateRequest().length, 2);
});

test('own and online peer shops participate in comparison even if the peer is not a friend', async () => {
    const h = createHarness({
        selfPrice: '300', bonus: '106', sweetPotato: '660',
        getAllFriends: async () => ({ game_friends: [{ gid: '900001' }] }),
        shopQuotes: { 900001: { price: '390', quota: '300' }, 910001: { price: '420', quota: '300' } },
        operateReply: cmd => cmd === 93 ? { yshf_sell: { count: '660', price: '406', total: '267960' } } : {},
    });
    await h.service.getCurrentYishuHuanfuActivity();
    h.service.setYishuOnlineShopAccounts([{ gid: '910001', name: 'Online peer' }, { gid: '1220537209' }]);
    const initial = h.service.scanYishuHuanfuFriendShops();
    assert.equal(initial.best.totalPrice, '406');
    assert.equal(initial.ownShop.gid, '1220537209');
    assert.equal(initial.ownShop.unlimited, true);
    assert.equal(initial.shops.find(row => row.gid === '910001').quotePending, true);
    assert.equal((await h.tickQuotes()).best.gid, '910001');
    assert.equal(h.operateRequest().length, 1);
    const receipt = await h.service.sellYishuHuanfuSweetPotato('1220537209', '660', { expectedPrice: '406', withSnapshot: false });
    assert.equal(receipt.own, true);
    assert.equal(receipt.count, '660');
});

test('yishuhuanfu sell refuses a shop whose can_sell is false', async () => {
    const harness = createHarness({
        sweetPotato: '480',
        // 额度还剩很多，但对方当前不收蜜薯——只看 quota 会误判成可以卖。
        shopQuotes: { 900003: { price: '300', quota: '5000', name: '关张铺子', canSell: false } },
    });
    await assert.rejects(
        () => harness.service.sellYishuHuanfuSweetPotato('900003', 10),
        error => error.code === 'YSHF_SHOP_CLOSED',
    );
    // 明确拒收时不能发出 cmd 93。
    assert.equal(
        harness.operateRequest().filter(entry => readRequestCmd(Buffer.from(entry.body)) === 93).length,
        0,
    );
});

test('yishuhuanfu sell proceeds when the reply omits can_sell', async () => {
    const harness = createHarness({
        sweetPotato: '100',
        // 老版本/精简回包不带字段 2：不能当成 false 把可卖的铺子拦下来。
        shopQuotes: { 900004: { price: '150', quota: '5000', name: '老回包', canSell: null } },
        operateReply: (cmd) => (cmd === 93
            ? { yshf_sell: { count: '10', price: '150', total: '1500', quota: '4990', balance: '1500' } }
            : {}),
    });
    const result = await harness.service.sellYishuHuanfuSweetPotato('900004', 10);
    assert.equal(result.income, '1500');
});

test('paced quotes continue after one failing friend and cache reads do not call the gateway', async () => {
    const h = createHarness({
        shopQuotes: { 900002: { price: '245', quota: '3000' } },
        shareGids: ['900001', '900002'],
    });
    assert.equal((await h.tickQuotes()).failed, 1);
    assert.equal((await h.tickQuotes()).shops.filter(shop => !shop.quotePending).length, 1);
    const before = h.requests.length;
    assert.equal(h.service.scanYishuHuanfuFriendShops().cached, true);
    assert.equal(h.requests.length, before);
});

test('closed shops lose their cached quote and known refusals are scoped to shop queries', async () => {
    let refusal;
    const h = createHarness({
        shopQuotes: { 900001: { price: '245', quota: '3000' } },
        getAllFriends: async () => ({ game_friends: [{ gid: '900001' }] }),
        operateThrows: () => refusal,
    });
    assert.ok((await h.tickQuotes(200, 10000)).shops.some(shop => shop.gid === '900001'));

    refusal = Object.assign(new Error('请求超时'), { code: 'TIMEOUT' });
    assert.ok((await h.tickQuotes(200, 10000)).shops.some(shop => shop.gid === '900001'));
    await assert.rejects(h.service.queryYishuHuanfuShop('900001'), error => error === refusal);

    refusal = Object.assign(new Error('玩家未注册'), { code: 1000012 });
    assert.ok(!(await h.tickQuotes(200, 10000)).shops.some(shop => shop.gid === '900001' && !shop.quotePending));
    assert.deepEqual(h.operateRequest().at(-1).expectedErrorCodes, [1000012, 1034001, 1034184]);
    refusal = Object.assign(new Error('活动未开始'), { code: 1034001 });
    await assert.rejects(h.service.queryYishuHuanfuShop('900001'), { code: 'YSHF_SHOP_CLOSED' });

    refusal = undefined;
    assert.ok((await h.tickQuotes(200, 10000)).shops.some(shop => shop.gid === '900001'));
    refusal = Object.assign(new Error('分享链接已失效，请重新联系店主分享'), { code: 1034184 });
    const expired = await h.tickQuotes(200, 10000);
    assert.ok(!expired.shops.some(shop => shop.gid === '900001' && !shop.quotePending));
    assert.equal(expired.failed, 0);
    assert.equal(expired.blockedKeyCount, 1);
    assert.ok(h.stored.has('900001'));
    h.service.setYishuOnlineShopAccounts([{ gid: '900001' }]);
    assert.ok(h.service.scanYishuHuanfuFriendShops().shops.some(shop => shop.gid === '900001' && shop.quotePending && shop.quoteBlocked));
    await assert.rejects(h.service.queryYishuHuanfuShop('900001'), error => {
        const { handleActivityApiError } = require('../dist/controllers/admin/activity-center/error-handler');
        const response = handleActivityApiError({ json: body => body }, error);
        assert.equal(error.code, 'YSHF_SHOP_LOOKUP_BLOCKED');
        assert.equal(response.errorCode, error.code);
        assert.match(response.error, /本账号/);
        return true;
    });
    await assert.rejects(h.service.queryYishuHuanfuCatalog(), error => error === refusal);
    assert.equal(h.operateRequest().at(-1).expectedErrorCodes, undefined);

    h.built.now += 86400;
    const nextDay = h.service.scanYishuHuanfuFriendShops();
    assert.equal(nextDay.blockedKeyCount, 0);
});

test('yishuhuanfu sell updates the quoted quota without discarding cached prices', async () => {
    const h = createHarness({
        sweetPotato: '480',
        shopQuotes: { 900001: { price: '144', quota: '8000' } },
        getAllFriends: async () => ({ game_friends: [{ gid: '900001' }] }),
        operateReply: cmd => cmd === 93 ? { yshf_sell: { count: '100', price: '144', total: '14400' } } : {},
    });
    await h.tickQuotes();
    await h.service.sellYishuHuanfuSweetPotato('900001', '100');
    const after = h.service.scanYishuHuanfuFriendShops();
    const friend = after.shops.find(shop => shop.gid === '900001');
    assert.equal(friend.quota, '7900');
    assert.equal(friend.price, '144');
});

test('friends without a current share key never reach the quote gateway', async () => {
    const h = createHarness({ shareGids: [] });
    await assert.rejects(h.service.queryYishuHuanfuShop('900001'), { code: 'YSHF_SHARE_KEY_MISSING' });
    assert.equal(h.operateRequest().length, 0);
});

test('three account blocks stop the current queue without removing shared keys', async () => {
    const h = createHarness({
        shareGids: ['900001', '900002', '900003', '900004'],
        operateThrows: cmd => cmd === 92 ? new Error('ActivityService.Operate code=1034184') : null,
    });
    for (let i = 0; i < 4; i++) await h.tickQuotes();
    assert.equal(h.operateRequest().length, 3);
    assert.equal(h.service.scanYishuHuanfuFriendShops().blockedKeyCount, 3);
    assert.equal(h.stored.size, 4);
});

test('a confirmed sale block releases the pending order while a timeout leaves it pending', async () => {
    const fs = require('node:fs');
    const os = require('node:os');
    const path = require('node:path');
    const { pendingYishuOrder, readYishuHistory } = require('../dist/services/yishuhuanfu-history');
    const data = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-sale-block-'));
    const previousData = process.env.FARM_DATA_DIR;
    const previousAccount = process.env.FARM_ACCOUNT_ID;
    process.env.FARM_DATA_DIR = data;
    process.env.FARM_ACCOUNT_ID = 'test-sale-block';
    try {
        let blocked = true;
        const h = createHarness({
            sweetPotato: '10',
            shopQuotes: { 900001: { price: '500', quota: '3000' } },
            operateThrows: cmd => cmd === 93
                ? new Error(blocked ? 'ActivityService.Operate code=1034184' : 'timeout')
                : null,
        });
        await assert.rejects(h.service.sellYishuHuanfuSweetPotato('900001', 1), { code: 'YSHF_SHOP_LOOKUP_BLOCKED' });
        const rejected = readYishuHistory('test-sale-block');
        assert.equal(rejected.at(-1).status, 'rejected');
        assert.equal(pendingYishuOrder(rejected), undefined);
        blocked = false;
        await assert.rejects(h.service.sellYishuHuanfuSweetPotato('900001', 1), { code: 'YSHF_RESULT_UNKNOWN' });
        assert.ok(pendingYishuOrder(readYishuHistory('test-sale-block')));
    } finally {
        if (previousData === undefined) delete process.env.FARM_DATA_DIR;
        else process.env.FARM_DATA_DIR = previousData;
        if (previousAccount === undefined) delete process.env.FARM_ACCOUNT_ID;
        else process.env.FARM_ACCOUNT_ID = previousAccount;
        fs.rmSync(data, { recursive: true, force: true });
    }
});

test('yishuhuanfu sell forwards the requested count to cmd 93', async () => {
    const harness = createHarness({
        sweetPotato: '660',
        shopQuotes: { 900001: { price: '220', quota: '3000' } },
        operateReply: cmd => cmd === 93 ? { yshf_sell: { count: '120', price: '220', total: '26400' } } : {},
    });
    await harness.service.sellYishuHuanfuSweetPotato('900001', '120');
    const sellRequest = harness.operateRequest().find(entry => readRequestCmd(Buffer.from(entry.body)) === 93);
    assert.ok(sellRequest, '应当发出 cmd 93');
    const sent = types.YshfSellRequest.decode(sellRequest.body);
    assert.equal(String(sent.params.count), '120');
    assert.equal(String(sent.params.shop_gid), '900001');
});

test('manual sale stops before cmd 93 if the reviewed quote changed', async () => {
    const harness = createHarness({ sweetPotato: '660', shopQuotes: { 900001: { price: '500', quota: '3000' } } });
    await assert.rejects(harness.service.sellYishuHuanfuSweetPotato('900001', '120', {
        expectedPrice: '480', expectedQuota: '3000',
    }), { code: 'YSHF_QUOTE_CHANGED' });
    assert.equal(harness.operateRequest().some(entry => readRequestCmd(Buffer.from(entry.body)) === 93), false);
});

test('a sale queued just before midnight is blocked before the gateway write', async () => {
    let confirmed = true;
    const harness = createHarness({
        sweetPotato: '660', shopQuotes: { 900001: { price: '500', quota: '3000' } },
        getQuoteDay: now => confirmed ? yishuDate(now) : '',
        onBeforeSell: () => { confirmed = false; },
    });
    const day = yishuDate(harness.built.now);
    await assert.rejects(harness.service.sellYishuHuanfuSweetPotato('900001', '120', {
        expectedDay: day, expectedPrice: '500', expectedQuota: '3000',
    }), { code: 'YSHF_QUOTE_CHANGED' });
    assert.deepEqual(harness.operateRequest().map(entry => readRequestCmd(Buffer.from(entry.body))), [92]);
});

test('automatic sale rechecks the configured minimum against the current quote before submitting', async () => {
    const harness = createHarness({
        sweetPotato: '660', selfPrice: '650', shopQuotes: { 900001: { price: '430', quota: '3000' } },
        operateReply: cmd => cmd === 93 ? { yshf_sell: { count: '120', price: '430', total: '51600' } } : {},
    });
    const slot = yishuDayStart(harness.built.now) + 22 * 3600;
    // 模拟时钟可能早于创建夹具时的本地时间，让活动窗口与测试时段一致。
    harness.built.reply.group.children[0].activity.begin_time = String(slot - 600);
    harness.built.now = slot + 60;
    let minPrice = 500;
    const options = { expectedPrice: '430', withSnapshot: false, auto: {
        slot, isEnabled: () => true, getMinPrice: () => minPrice,
    } };
    await assert.rejects(harness.service.sellYishuHuanfuSweetPotato('900001', '120', options), { code: 'YSHF_PRICE_TOO_LOW' });
    assert.equal(harness.operateRequest().some(entry => readRequestCmd(Buffer.from(entry.body)) === 93), false);
    minPrice = 430;
    assert.equal((await harness.service.sellYishuHuanfuSweetPotato('900001', '120', options)).price, '430');
});

test('a sell reply without a receipt is not reported as a completed sale', async () => {
    const harness = createHarness({ sweetPotato: '660', shopQuotes: { 900001: { price: '500', quota: '3000' } } });
    await assert.rejects(harness.service.sellYishuHuanfuSweetPotato('900001', '120'), { code: 'YSHF_RESULT_UNKNOWN' });
    assert.equal(harness.operateRequest().some(entry => readRequestCmd(Buffer.from(entry.body)) === 93), true);
});

test('yishuhuanfu shop quote reports the price the game shows (base + bonus)', async () => {
    // 2026-11-25 13:51 抓包：好友 1006086548「风筝有风」的 cmd 92 回包是 field_1=99、price=66，
    // 游戏界面「今日蜜薯收购价」显示 165。只报 price 会让整张比价表偏低 99。
    const harness = createHarness({
        shopQuotes: { 1006086548: { price: '66', bonus: '99', quota: '8000', name: '风筝有风' } },
    });
    const quote = await harness.service.queryYishuHuanfuShop('1006086548');
    assert.equal(quote.price, '66');
    assert.equal(quote.bonus, '99');
    assert.equal(quote.totalPrice, '165');
    assert.equal(quote.quota, '8000');
    assert.equal(quote.own, false);
});

test('yishuhuanfu purchase records decode the 2026-11-25 15:11 capture', async () => {
    // 抓包 slot195：{1:1795590561, 2:1006806548, 3:30, 4:4320, 6:'风筝有风', 8:114, 9:86}
    // 4320 = 30 × 144 是付给卖家的总额，86 是本人拿到的提成。
    const harness = createHarness({
        operateReply: cmd => (cmd === 95
            ? {
                yshf_records: {
                    records: [{
                        timestamp: '1795590561',
                        gid: '1006806548',
                        count: '30',
                        total: '4320',
                        name: '风筝有风',
                        avatar: 'https://example/a.png',
                        level: '114',
                        commission: '86',
                    }],
                },
            }
            : {}),
    });
    const result = await harness.service.queryYishuHuanfuRecords();
    assert.equal(result.count, 1);
    assert.equal(result.totalCommission, '86');
    assert.equal(result.records[0].gid, '1006806548');
    assert.equal(result.records[0].count, '30');
    assert.equal(result.records[0].total, '4320');
    assert.equal(result.records[0].name, '风筝有风');
    assert.match(result.message, /最近 1 条收购记录/);

    // 95 是收购记录列表，不是刷新行情：请求 params 为空。
    const sent = types.YshfRecordRequest.decode(harness.operateRequest()[0].body);
    assert.equal(Number(sent.cmd), 95);
    assert.equal(String(sent.activity_id), ACTIVITY_ID);
});

test('yishuhuanfu record list tolerates an empty reply', async () => {
    // 没有收购记录时服务端回包就是空的（15:09 抓包实测），不能报错。
    const harness = createHarness({ operateReply: () => ({}) });
    const result = await harness.service.queryYishuHuanfuRecords();
    assert.equal(result.count, 0);
    assert.equal(result.totalCommission, '0');
    assert.match(result.message, /暂无收购记录/);
});

test('yishuhuanfu commission claim sends cmd 99 and needs a pending amount', async () => {
    // 没有可领提成时本地直接拦下，不打网关。
    const empty = createHarness({});
    await assert.rejects(
        () => empty.service.claimYishuHuanfuCommission(),
        error => error.code === 'YSHF_NO_COMMISSION',
    );

    const harness = createHarness({
        pendingCommission: '86',
        stateLuckCoin: '32070',
        operateReply: cmd => (cmd === 99
            ? { yshf_commission: { amount: '86', field_3: '1', balance: '32156' } }
            : {}),
    });
    const snapshot = await harness.service.getCurrentYishuHuanfuActivity();
    // 130.11 待领提成，界面「可领提成 86」。
    assert.equal(snapshot.commission.pending, '86');
    assert.equal(snapshot.commission.claimable, true);

    const result = await harness.service.claimYishuHuanfuCommission();
    assert.equal(result.amount, '86');
    assert.equal(result.balance, '32156');
    assert.match(result.message, /86/);

    const claimCall = harness.operateRequest().find(entry => readRequestCmd(Buffer.from(entry.body)) === 99);
    const sent = types.YshfClaimCommissionRequest.decode(claimCall.body);
    assert.equal(Number(sent.cmd), 99);
    assert.equal(String(sent.activity_id), ACTIVITY_ID);
});

test('yishuhuanfu commission stays unclaimable when nobody sold into the shop', async () => {
    const harness = createHarness({ sweetPotato: '30' });
    const snapshot = await harness.service.getCurrentYishuHuanfuActivity();
    assert.equal(snapshot.commission.pending, '0');
    assert.equal(snapshot.commission.claimable, false);
});
