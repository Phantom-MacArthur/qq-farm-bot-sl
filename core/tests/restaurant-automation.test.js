const test = require('node:test');
const assert = require('node:assert/strict');
const { RESTAURANT_DEFAULTS, restaurantEnabled, normalizeRestaurantSetting } = require('../dist/config/restaurant-automation');
const transport = require('../dist/services/restaurant/transport');
const store = require('../dist/models/store');
const { getAmbientSendContext } = require('../dist/services/ranch/context');

const allOff = Object.fromEntries(Object.entries(RESTAURANT_DEFAULTS)
    .filter(([, value]) => typeof value === 'boolean').map(([key]) => [key, false]));

function fixture(t, toggles = {}, replies = {}) {
    const config = { ...RESTAURANT_DEFAULTS, ...allOff, restaurant_enabled: true, ...toggles };
    const calls = [];
    const shop = { profile: { level: 10, name: '测试店' }, dish_slots: {}, social: { trashes: [{ trash_id: 1 }] } };
    const paths = ['automation', 'actions', 'state'].map(name => require.resolve('../dist/services/restaurant/' + name));
    const prev = paths.map(p => require.cache[p]);
    paths.forEach(p => delete require.cache[p]);
    t.after(() => paths.forEach((p, i) => {
        if (prev[i]) require.cache[p] = prev[i];
        else delete require.cache[p];
    }));
    t.mock.method(store, 'getAutomation', () => ({ ...config }));
    t.mock.method(transport, 'isUnlocked', () => true);
    t.mock.method(transport, 'inScene', fn => fn());
    t.mock.method(transport, 'rpc', async (name, data, write) => {
        const stopped = getAmbientSendContext()?.check();
        if (stopped) throw stopped;
        calls.push({ name, data, write });
        if (typeof replies[name] === 'function') return replies[name](data);
        return replies[name] ?? (name === 'get' ? { restaurant: shop } : {});
    });
    const auto = require(paths[0]);
    return { config, calls, shop, auto, run: () => auto.run(() => true), writes: () => calls.filter(c => c.write) };
}

test('托管需同时开启总开关和子项目，数值配置限制范围', () => {
    assert.ok(Object.keys(allOff).every(key => RESTAURANT_DEFAULTS[key] === true));
    assert.equal(restaurantEnabled(RESTAURANT_DEFAULTS), true);
    assert.equal(restaurantEnabled({ ...allOff, restaurant_enabled: true }), false);
    assert.equal(restaurantEnabled({ ...allOff, restaurant_clean: true }), false);
    assert.equal(RESTAURANT_DEFAULTS.restaurant_interval_seconds, 20);
    assert.equal(normalizeRestaurantSetting('restaurant_interval_seconds', 0, 20), 20);
    assert.equal(normalizeRestaurantSetting('restaurant_interval_seconds', 7500, 20), 7200);
    assert.equal(normalizeRestaurantSetting('restaurant_reserve', -1, 6000), 6000);
    assert.equal(normalizeRestaurantSetting('restaurant_clean', 'false', true), false);
});

test('餐厅切页只请求页面需要的数据', async (t) => {
    const f = fixture(t);
    const { readSnapshot } = require('../dist/services/restaurant/state');
    for (const [view, expected] of Object.entries({
        overview: ['get', 'recipeAll', 'tasks', 'studyDispatches', 'bag', 'activityList'],
        recipes: ['get', 'recipeAll'],
        personal: ['get', 'buildInventory', 'furnitureLimits'],
    })) {
        f.calls.length = 0;
        await readSnapshot(view);
        assert.deepEqual(f.calls.map(c => c.name).sort(), expected.sort(), view);
    }
});

test('停用、未解锁或没有启用项目时零请求', async (t) => {
    const f = fixture(t);
    await f.run();
    f.config.restaurant_clean = true;
    f.config.restaurant_enabled = false;
    await f.run();
    f.config.restaurant_enabled = true;
    await f.auto.run(() => false);
    transport.isUnlocked.mock.mockImplementation(() => false);
    await f.run();
    assert.equal(f.calls.length, 0);
});

test('优先补低库存，按实际单价和金币保留量限制支出，忽略未知菜品', async (t) => {
    const f = fixture(t, { restaurant_restock: true }, { bag: { virtual_items: [{ id: 1034, count: 10060 }, { id: 1004, count: 99999 }] } });
    const slot = (slot_id, dish_id, remaining) => ({ slot_id, dish_id, remaining, capacity: 100, unlocked: true });
    f.shop.dish_slots.main_slot = [slot(1, 1907004, 30), slot(2, 999999, 0), slot(3, 1901001, 31)];
    f.shop.dish_slots.side_slot = [slot(4, 1900403, 0)];
    await f.run();
    assert.deepEqual(f.writes().map(c => c.data.slot), [{ slot_id: 4, dish_id: 1900403, count: 5 }]);
});

test('只上架已掌握的主菜和等级满足的配餐，已有菜品和锁定槽不动', t => {
    const { auto } = fixture(t);
    const slots = [1, 2, 3, 4].map(slotId => ({ slotId, kind: slotId === 4 ? 2 : 1, unlocked: slotId !== 3, dishId: slotId === 1 ? 1907001 : 0 }));
    const plan = auto.placementPlan(slots, [{ recipeId: 1907004, mastered: true }], 7);
    assert.deepEqual(plan.map(s => [s.slotId, s.dishId]), [[2, 1907004], [4, 1900403]]);
});

test('只结算到时的订单，领取场景 3 已完成且未领取的任务', async t => {
    const task = { id: 600002, progress: 1, is_unlocked: true, total_progress: 1 };
    const f = fixture(t, { restaurant_checkout: true, restaurant_tasks: true }, {
        tasks: { task_info: { tasks: [task, task, { ...task, id: 600003, is_claimed: true }, { ...task, id: 2 }] } },
    });
    f.shop.open_orders = [{ order_id: 11, checkout_at_ms: Date.now() - 10000 }, { order_id: 12, checkout_at_ms: Date.now() + 100000 }];
    await f.run();
    assert.equal(f.calls.find(c => c.name === 'tasks').data.global_scene_id, 3);
    assert.deepEqual(f.writes().map(c => c.name), ['orders', 'claimTask']);
    assert.deepEqual(f.writes()[0].data.checkout_order_ids, [11]);
    assert.equal(f.writes()[1].data.id, 600002);
});

test('首次读取后关停不写入，场景内操作不重读所有面板', async t => {
    const f = fixture(t, { restaurant_clean: true }, { get: () => {
        f.config.restaurant_enabled = false;
        return { restaurant: f.shop };
    } });
    await f.run();
    assert.equal(f.writes().length, 0);
    assert.deepEqual(f.calls.map(c => c.name), ['get']);
});

test('商城拒绝钻石、广告及复查时变为付费的商品', async t => {
    const free = { goods_id: 4001, is_available: true, is_free: true, restriction: { type: 1, max_count: 1 } };
    let request = 0;
    const f = fixture(t, { restaurant_free_gifts: true }, { mallList: () => ({ goods_list: ++request === 1
        ? [{ ...free, goods_id: 4002, ad_only: true }, { ...free, goods_id: 4003, price: { id: 1004, count: 2 } }, free]
        : [{ ...free, is_free: false, price: { id: 1004, count: 2 } }] }) });
    await f.run();
    assert.equal(request, 2);
    assert.equal(f.writes().length, 0);
});

const barley = {
    goods_id: 30004, is_available: true, reward_items: [{ id: 6021, count: 1 }],
    price: { id: 1036, count: 10 }, purchase_limit: { limit_type: 1, bought_count: 0, limit_count: 2 },
};

for (const [tickets, purchased, expected] of [[30, 0, 2], [30, 1, 1], [30, 2, 0], [15, 0, 1], [9, 0, 0]]) {
    test(`自动购买大麦：厨神券 ${tickets}，今日已买 ${purchased}，应购买 ${expected}`, async t => {
        assert.equal(RESTAURANT_DEFAULTS.restaurant_buy_barley, true);
        const f = fixture(t, { restaurant_buy_barley: true }, {
            mallList: { goods_list: [{ ...barley, purchase_limit: { ...barley.purchase_limit, bought_count: purchased } }] },
            bag: { virtual_items: [{ id: 1036, count: tickets }] },
            mallBuy: { success: true },
        });
        await f.run();
        assert.ok(f.calls.filter(c => c.name === 'mallList').every(c => c.data.slot_type === 9));
        assert.deepEqual(f.writes().map(c => c.data), expected ? [{ goods_id: 30004, count: expected }] : []);
        assert.doesNotMatch(f.auto.status().report, /失败/);
    });
}

test('限时大麦下单前重新核对价格、商品、币种和限购，不放行其他付费商品', async t => {
    let changed;
    const f = fixture(t, {}, { mallList: () => ({ goods_list: [{ ...barley, ...changed }] }) });
    const { operate } = require('../dist/services/restaurant/actions');
    const order = { slotType: 9, barley: true, goodsId: 30004, count: 2, priceId: 1036, price: 10 };
    for (changed of [{ price: { id: 1004, count: 10 } }, { price: { id: 1036, count: 11 } },
        { reward_items: [{ id: 6022, count: 1 }] }, { purchase_limit: { ...barley.purchase_limit, bought_count: 1 } },
        { is_available: false }, { goods_id: 30005 }]) {
        await assert.rejects(operate('buyMallGoods', order, true));
    }
    changed = {};
    await assert.rejects(operate('buyMallGoods', { ...order, barley: false }, true), /免费商品/);
    assert.equal(f.writes().length, 0);
});

test('研发受美食金币预算和在研状态限制', async t => {
    const recipes = { 1907004: { recipe_state: 1 } };
    let now = Date.now();
    t.mock.method(Date, 'now', () => now);
    const f = fixture(t, { restaurant_research: true }, { trial: { matched: true }, recipeAll: { recipes }, bag: { virtual_items: [{ id: 1034, count: 13399 }] } });
    now += 60000;
    await f.run();
    assert.equal(f.writes().length, 0);
    f.config.restaurant_reserve = 9000;
    now += 60000;
    await f.run();
    recipes[1907001] = { recipe_state: 4 };
    now += 60000;
    await f.run();
    assert.deepEqual(f.writes().map(c => c.name), ['trial', 'research']);
});

test('限薪、指定班次、满员不重复雇佣，偷师未到期不召回', async t => {
    const f = fixture(t, { restaurant_hire: true }, {
        bag: { virtual_items: [{ id: 1034, count: 30000 }] },
        employOverview: { employer_state: { max_staffs: 1, quotas: [{ job: 2, count: 1 }] } },
        studyDispatches: { records: [{ state: 1, dispatch_id: 1, learned_sec: 30, plan_study_sec: 60 }] },
    });
    await f.run();
    assert.equal(f.writes().length, 0);
    assert.ok(!f.calls.some(c => c.name === 'candidates'));
    const c = { hireable: true, type: 1, staffCfgId: 11, buffs: [], options: [{ optionId: 1, durationSec: 21600, wage: 500 }, { optionId: 2, durationSec: 86400, wage: 200 }] };
    assert.equal(f.auto.chooseHire([c], f.config, 499), undefined);
    assert.equal(f.auto.chooseHire([c], f.config, 500).optionId, 1);
});

test('按厨师、服务员、安保轮转，灶台限制厨师且不得调走唯一的保底员工', () => {
    const { staffPlan } = require('../dist/services/restaurant/model');
    function plan(roles, stoves, quotas = []) {
        return staffPlan({
            layout: { placements: Array.from({ length: stoves }, () => ({ furnitureType: '灶台' })) },
            employees: roles.map((role, i) => ({ role, canChangeJob: true, employmentId: String(1 + i) })),
        }, { quotas });
    }
    assert.equal(plan([], 2).role, 1);
    assert.equal(plan([1], 2).role, 2);
    assert.equal(plan([1], 2).movable, undefined);
    assert.equal(plan([1, 2], 2).role, 3);
    assert.equal(plan([1, 2, 3], 2).role, 1);
    assert.equal(plan([1, 2, 3], 1, [{ job: 3, count: 1, max: 1 }]).role, 2);
    assert.equal(plan([], 0).role, 2);
    assert.equal(plan([1, 1], 1).movable.role, 1);
    assert.equal(plan([2, 3], 1).movable.role, 3);
});

test('满员且余额不足也能调岗，保留固定员工并使用完整合同号', async t => {
    const id = '9007199254740993';
    const f = fixture(t, { restaurant_hire: true }, {
        employOverview: { employer_state: { max_staffs: 2, staffs: [
            { staff_id: 1, job: 2 }, { staff_id: 2, employment_id: id, job: 2, can_change_job: true },
        ] } },
        changeJob: { staff: { employment_id: id, job: 1 } },
    });
    f.shop.layout = { furnitures: [{ item_id: 18020001 }] };
    await f.run();
    assert.deepEqual(f.writes().map(c => c.data), [{ employment_id: id, job: 1 }]);
});

test('自动雇佣按新岗位挑选特长，不重复招聘超过灶台数量的厨师', async t => {
    const f = fixture(t, { restaurant_hire: true }, {
        bag: { virtual_items: [{ id: 1034, count: 30000 }] },
        employOverview: { employer_state: { max_staffs: 4, quotas: [{ job: 1, count: 1 }] } },
        candidates: { candidates: [1, 2].map(job => ({ cfg_id: job, state: 1, buffs: [{ scope_role: job }],
            hire_costs: [{ tier_id: 1, hire_sec: 21600, wage: 300 * job }] })) },
        hire: { results: [{ code: 0 }] },
    });
    f.shop.layout = { furnitures: [{ item_id: 18020001 }] };
    await f.run();
    assert.deepEqual(f.writes().map(c => c.data.targets[0]), [{ source: 1, tier_id: 1, job: 2, cfg_id: 2 }]);
    await assert.rejects(require('../dist/services/restaurant/actions').operate('hire', { staffCfgId: 1, role: 1 }), /灶台/);
});

test('兼职结束只领待领取的工资和雇佣奖励，跳过在岗和已领记录', async t => {
    const f = fixture(t, { restaurant_wages: true }, {
        employOverview: { employee_state: { active: [{ employment_id: 1, status: 1 }], history: [
            { employment_id: 2, status: 2 }, { employment_id: 2, status: 2 }, { employment_id: 3, status: 3 },
        ] } },
        records: { records: [{ employment_id: 4, claimable_rewards: [{ id: 1034, count: 100 }] },
            { employment_id: 5, claimed_at: 10, claimable_rewards: [{ id: 1034, count: 50 }] }] },
        claimWage: { employment_ids: [2], wage: { id: 1034, count: 10 } },
        claimEmploymentReward: { employment_ids: [4] },
    });
    await f.run();
    assert.deepEqual(f.writes().map(c => [c.name, c.data.employment_ids]), [['claimWage', ['2']], ['claimEmploymentReward', ['4']]]);
});

test('有库存也立即换成更高级的同类菜品', t => {
    const { auto } = fixture(t);
    const slot = { slotId: 1, kind: 1, unlocked: true, active: true, dishId: 1907001, stock: 1 };
    const plan = () => auto.placementPlan([slot], [{ recipeId: 1907004, mastered: true }], 7, false, true);
    assert.equal(plan()[0].dishId, 1907004);
    slot.stock = 0;
    assert.deepEqual(plan(), [{ slotId: 1, dishId: 1907004, expectedDishId: 1907001 }]);
    slot.dishId = 1907004;
    assert.deepEqual(plan(), []);
});

test('指定好友偷师只接受明确的金币学费，超出可用余额或钻石报价不派遣', async t => {
    const tuition = { id: 1004, count: 1 };
    let now = Date.now();
    t.mock.method(Date, 'now', () => now);
    const f = fixture(t, { restaurant_study: true, restaurant_host: '222' }, {
        recipeAll: { recipes: { 1907001: { recipe_state: 2 } } },
        bag: { virtual_items: [{ id: 1034, count: 20000 }] },
        studyCandidates: { candidates: [{ dish_id: 1907004, proficiency_cap: 4,
            preview: { expected_proficiency: 1, max_tuition: tuition } }] },
    });
    t.mock.method(require('../dist/services/restaurant/model'), 'mapFriends', () => [{ gid: '222' }]);
    now += 60000;
    await f.run();
    tuition.id = 1034;
    tuition.count = 10001;
    now += 60000;
    await f.run();
    assert.equal(f.writes().filter(c => c.name === 'dispatchStudy').length, 0);
    tuition.count = 1500;
    now += 60000;
    await f.run();
    assert.deepEqual(f.writes().filter(c => c.name === 'dispatchStudy').map(c => c.data), [{ host_gid: '222', dish_id: 1907004 }]);
    assert.deepEqual(f.calls.slice(-4).map(c => c.name), ['enterFriend', 'studyCandidates', 'dispatchStudy', 'leaveFriend']);
});

test('开业大吉只领取可领项，爆单计划不领取未解锁进阶档', async t => {
    const f = fixture(t, { restaurant_opening: true, restaurant_pass: true }, {
        activityList: { activities: [
            { activity: { activity_id: 301 }, task: { tasks: [{ status: 2, task_id: 105 }, { status: 3, task_id: 106 }], tiers: [{ tier_id: 2, status: 2 }] } },
            { activity: { activity_id: 222 }, growth_fund: { pass_type: 3, groups: [
                { group_id: 1, tiers: [{ tier_id: 1, state: 2, reward: [{ id: 1036, count: 50 }] }] },
                { group_id: 2, unlocked: false, tiers: [{ tier_id: 2, state: 2, reward: [{ id: 101673, count: 1 }] }] },
            ] } },
        ] },
    });
    await f.run();
    assert.deepEqual(f.writes().map(c => c.data.operate_type), [82, 83, 76]);
    assert.equal(f.writes()[2].data.growth_fund_claim.tier_id, 1);
});

test('保存配置保留布尔和数值类型，不串号、不覆盖其他模块', () => {
    const id = 'test-restaurant-config';
    const before = store.getConfigSnapshot(id);
    store.applyConfigSnapshot({ automation: { restaurant_enabled: true, restaurant_interval: 3, restaurant_place: true, restaurant_host: '781' } }, { accountId: id, persist: false });
    const auto = store.getAutomation(id);
    assert.equal(auto.restaurant_interval_seconds, 180);
    store.applyConfigSnapshot({ automation: { restaurant_interval: 10 } }, { accountId: id, persist: false });
    assert.equal(store.getAutomation(id).restaurant_interval_seconds, 20);
    store.applyConfigSnapshot({ automation: { restaurant_interval_seconds: 45 } }, { accountId: id, persist: false });
    assert.equal(store.getAutomation(id).restaurant_interval_seconds, 45);
    assert.equal(auto.restaurant_host, '781');
    assert.equal(auto.farm, before.automation.farm);
    assert.ok(restaurantEnabled(auto));
    assert.equal(store.getAutomation('test-restaurant-other').restaurant_enabled, true);
});

test('默认开启时自动跳过黑名单和钻石报价，派遣一次偷师', async t => {
    t.mock.method(store, 'getFriendBlacklist', () => [111]);
    t.mock.method(require('../dist/services/restaurant/model'), 'mapFriends', () => ['111', '222', '333'].map(gid => ({ gid })));
    const f = fixture(t, RESTAURANT_DEFAULTS, {
        recipeAll: { recipes: { 1907001: { recipe_state: 2 } } },
        bag: { virtual_items: [{ id: 1034, count: 20000 }] },
        studyCandidates: ({ host_gid }) => ({ candidates: [{ dish_id: 1907004, proficiency_cap: 4,
            preview: { expected_proficiency: 1, max_tuition: { id: host_gid === '222' ? 1004 : 1034, count: 100 } } }] }),
    });
    await f.run();
    assert.deepEqual(f.calls.filter(c => c.name === 'studyCandidates').map(c => c.data.host_gid), ['222', '333']);
    assert.deepEqual(f.writes().filter(c => c.name === 'dispatchStudy').map(c => c.data), [{ host_gid: '333', dish_id: 1907004 }]);
});

test('有更高级菜品时先换菜再检查新库存', async t => {
    const recipes = { 1907004: { recipe_state: 2 } };
    const f = fixture(t, { restaurant_upgrade: true, restaurant_restock: true }, {
        recipeAll: { recipes }, bag: { virtual_items: [{ id: 1034, count: 20000 }] },
    });
    f.shop.dish_slots.main_slot = [{ slot_id: 1, dish_id: 1907001, remaining: 10, capacity: 100, unlocked: true }];
    await f.run();
    assert.equal(f.writes()[0].name, 'replaceDish');
    assert.equal(f.writes()[0].data.dish_id, 1907004);
    f.calls.length = 0;
    delete recipes[1907004];
    await f.run();
    assert.deepEqual(f.writes().map(c => c.data), [{ all: {} }]);
});

test('每次巡检合并补齐主菜和配餐，满库存不发请求', async t => {
    const f = fixture(t, { restaurant_restock: true }, { bag: { virtual_items: [{ id: 1034, count: 20000 }] } });
    const main = { slot_id: 1, dish_id: 1907001, remaining: 99, capacity: 100, unlocked: true };
    const side = { ...main, slot_id: 2, dish_id: 1900403 };
    f.shop.dish_slots.main_slot = [main];
    f.shop.dish_slots.side_slot = [side];
    await f.run();
    main.remaining = 100;
    await f.run();
    side.remaining = 100;
    await f.run();
    assert.deepEqual(f.writes().map(c => [c.name, c.data]), [['restock', { all: {} }], ['restock', { all: {} }]]);
});

test('手动一键补货发送空消息，排除满库存', async t => {
    const f = fixture(t);
    f.shop.dish_slots.main_slot = [10, 100].map((remaining, i) => ({
        slot_id: i + 1, dish_id: 1907001, remaining, capacity: 100, unlocked: true,
    }));
    const result = await require('../dist/services/restaurant/actions').operate('restock', { all: true });
    assert.equal(result.completed, 1);
    assert.deepEqual(f.writes().map(c => c.data), [{ all: {} }]);
});

test('人才市场未解锁与读取失败分开处理，解锁后重新读取', async t => {
    let locked = true;
    fixture(t, {}, { candidates: () => {
        if (locked) throw new Error('GetStaffCandidates 错误: code=1054347 员工功能未解锁');
        return { candidates: [] };
    } });
    const { readSnapshot } = require('../dist/services/restaurant/state');
    const state = await readSnapshot('work');
    assert.equal(state.employ.locked, true);
    assert.equal(state.candidateError, '');
    locked = false;
    assert.equal((await readSnapshot('work')).employ.locked, false);
    assert.equal(transport.isStaffLocked(new Error('code=1054348')), false);
});

test('装修预览通过后才可按原价保存，涨价、钻石或占位冲突不写入', async t => {
    let id = 1034;
    let count = 160;
    const f = fixture(t, {}, { previewLayout: () => {
        if (!count) throw new Error('家具占格不符合该类型的摆放范围');
        return { costs: [{ id, count }] };
    } });
    const { operate } = require('../dist/services/restaurant/actions');
    const input = { placements: [{ furnitureCfgId: 18090003, pos: { zoneId: 102, x: 14, y: 14, direction: 1 } }] };
    const preview = async () => (await operate('previewLayout', input)).layoutPreview.quote;
    const save = quote => operate('saveLayout', { ...input, quote }, true);
    const quote = await preview();
    await assert.rejects(save(), /重新预览/);
    count++;
    await assert.rejects(save(quote), /重新预览/);
    id = 1004;
    await assert.rejects(save(await preview()), /美食金币/);
    count = 0;
    await assert.rejects(save(quote), /占格/);
    assert.equal(f.writes().length, 0);
    id = 1034;
    count = 160;
    await save(quote);
    assert.deepEqual(f.writes().map(c => c.name), ['saveLayout']);
    assert.deepEqual(f.writes()[0].data.change.added[0].placement, { zone_id: 102, position_x: 14, position_y: 14, direction: 1 });
});

test('餐厅皮肤更新现有实例，地板沿用现有覆盖格', async t => {
    const f = fixture(t);
    const placement = { zone_id: 102, position_x: 8, position_y: 5, direction: 2 };
    f.shop.layout = { furnitures: [{ instance_id: 99, item_id: 18010001, placement }], covers: [{ cell_ids: [11, 12] }] };
    const { operate } = require('../dist/services/restaurant/actions');
    await operate('previewLayout', { skinId: 180100010009, targetId: 99 });
    await operate('previewLayout', { skinId: 180400010003 });
    const changes = f.calls.filter(c => c.name === 'previewLayout').map(c => c.data.change);
    assert.deepEqual(changes[0].updated, [{ instance_id: 99, item_id: 18010001, placement, skin: { skin_id: 180100010009 } }]);
    assert.deepEqual(changes[1].covers, [{ item_id: 180400010003, cell_ids: [11, 12] }]);
    assert.equal(f.writes().length, 0);
});

test('批量换肤只更新尚未应用的同类实例，目标变化时停止保存', async t => {
    const f = fixture(t)
    const skinId = 180100010009
    const furnitures = [1, 2, 3].map(instance_id => ({ instance_id, item_id: 18010001, placement: { position_y: instance_id }, skin: { skin_id: instance_id === 2 ? skinId : 0 } }))
    f.shop.layout = { furnitures }
    const { operate } = require('../dist/services/restaurant/actions')
    const input = { skinId, targetIds: [1, 3] }
    const { layoutPreview } = await operate('previewLayout', input)
    assert.deepEqual(f.calls.find(c => c.name === 'previewLayout').data.change.updated.map(x => x.instance_id), [1, 3])
    furnitures.pop()
    await assert.rejects(operate('saveLayout', { ...input, quote: layoutPreview.quote }), /目标家具/)
    assert.equal(f.writes().length, 0)
})

test('餐厅试配返回匹配与排除的材料，查看配方返回完整材料', async (t) => {
    fixture(t, {}, {
        trial: { matched: false, slots: [{ ingredient_id: 40005, match: true }, { ingredient_id: 40009, match: false }] },
        revealRecipe: { ingredient_ids: [40005, 40008] },
    });
    const { operate } = require('../dist/services/restaurant/actions');
    const recipeId = 1901002;
    const trial = await operate('trial', { recipeId, ingredientIds: [40005, 40009] });
    assert.deepEqual(trial.trialFeedback, { matchedIds: [40005], missedIds: [40009] });
    const reveal = await operate('revealRecipe', { recipeId });
    assert.deepEqual(reveal.trialFeedback, { matchedIds: [40005, 40008], missedIds: [] });
});

test('仓库只使用指定道具一件，拒绝收藏物及未选好友的垃圾', async (t) => {
    const { calls } = fixture(t, {}, { bag: { physical_items: [{ id: 80041, uid: 123, count: 10 }] } });
    const { operate } = require('../dist/services/restaurant/actions');
    for (const itemId of [390001, 390002, 390003, 6020, 80042])
        await assert.rejects(operate('useItem', { itemId }));
    await operate('useItem', { itemId: 80041, count: 100, view: 'warehouse' });
    const uses = calls.filter(c => c.name === 'useItem');
    assert.equal(uses.length, 1);
    assert.deepEqual(uses[0].data.item, { id: 80041, count: 1, uid: 123 });
});

test('好友蹭饭及偷师只访问指定好友，结束后退出场景', async (t) => {
    const f = fixture(t, {}, {
        mooch: { dishes: [{ dish_id: 1901002, count: 2 }], coin: 80, exp: 3 },
        studyCandidates: { candidates: [{ dish_id: 1901002 }] },
    });
    const { operate } = require('../dist/services/restaurant/actions');
    const gid = '12345';
    const result = await operate('mooch', { gid, view: 'friends' });
    assert.match(result.notice, /四川泡菜.*80.*3/);
    assert.deepEqual(f.calls.slice(0, 3).map(c => [c.name, c.data.host_gid]), [['enterFriend', gid], ['mooch', gid], ['leaveFriend', gid]]);
    const study = await operate('visitFriend', { gid, studyOnly: true });
    assert.equal(study.visit.studyCandidates[0].recipeId, 1901002);
    assert.ok(!f.calls.some(c => c.name === 'visitorView'));
    assert.equal(f.calls.at(-1).name, 'leaveFriend');
});

test('蹭饭失败也退出好友场景，好友雇佣按 GID 区分无配置编号的候选人', async (t) => {
    const f = fixture(t, {}, { employOverview: { employer_state: { max_staffs: 4 } }, mooch: () => { throw new Error('已蹭过'); }, hire: { results: [{ code: 0 }] } });
    const { operate } = require('../dist/services/restaurant/actions');
    await assert.rejects(operate('mooch', { gid: '123' }), /已蹭过/);
    assert.equal(f.calls.at(-1).name, 'leaveFriend');
    const gid = '9007199254740993';
    const { mapCandidate } = require('../dist/services/restaurant/model');
    const c = mapCandidate({ target: { gid, source: 2 }, state: 1, hire_costs: [{ tier_id: 1, wage: 510 }] });
    assert.equal(c.hireable, true);
    f.shop.layout = { furnitures: [{ item_id: 18020001 }] };
    await operate('hire', { source: 2, targetId: gid, role: 1, optionId: 1, staffCfgId: 0 });
    assert.deepEqual(f.calls.find(c => c.name === 'hire').data.targets, [{ source: 2, target_id: gid, tier_id: 1, job: 1 }]);
});

test('好友冷启动读取餐厅摘要，不使用农场等级，托管跳过黑名单', async t => {
    t.mock.method(store, 'getFriendBlacklist', () => [333]);
    const f = fixture(t, { restaurant_mooch: true, restaurant_friend_clean: true }, {
        employOverview: { employer_state: { max_staffs: 4 } },
        friends: { game_friends: [222, 333].map(gid => ({ gid, level: 99, restaurant: {
            restaurant: { level: 8 }, social: { can_mooch: true, can_clean_trash: true }, study: { can_study: true },
        } })) },
        candidates: { candidates: [{ target: { gid: 222, source: 2 }, state: 1, hire_costs: [{ tier_id: 1 }] }] },
    });
    const state = await require('../dist/services/restaurant/state').readSnapshot('friends');
    assert.equal(state.friends[0].level, 8);
    assert.equal(state.friends[0].canHire, true);
    assert.equal(state.friends[0].canStudy, true);
    await f.run();
    assert.deepEqual(f.writes().map(c => c.name), ['enterFriend', 'cleanTrash', 'mooch', 'leaveFriend']);
    assert.deepEqual(f.writes().filter(c => ['mooch', 'cleanTrash'].includes(c.name)).map(c => c.data.host_gid), ['222', '222']);
});

test('试配先保留命中食材、替换错误食材，未匹配或钻石报价不研发', async t => {
    let attempts = 0;
    const f = fixture(t, { restaurant_research: true }, {
        recipeAll: { recipes: { 1907004: { recipe_state: 1 } } },
        bag: { virtual_items: [{ id: 1034, count: 20000 }] },
        trial: ({ ingredient_ids }) => ++attempts === 1
            ? { slots: ingredient_ids.map((ingredient_id, i) => ({ ingredient_id, match: i === 0 })) }
            : { matched: true, research_cost: [{ id: 1004, count: 1 }] },
    });
    await f.run();
    assert.deepEqual(f.writes().map(c => c.name), ['trial', 'trial']);
    const [a, b] = f.writes().map(c => c.data.ingredient_ids);
    assert.equal(a[0], b[0]);
    assert.notEqual(a[1], b[1]);
});

test('小果只保留在农牧场，餐厅缓存、详情补查、偷师及雇佣均排除该 GID', async t => {
    const cached = [{ gid: 10001, name: '小果' }, { gid: 222, name: '小果' }];
    t.mock.method(require('../dist/services/friend/visit-strategy'), 'getFriendsListCacheOnly', () => cached);
    const f = fixture(t, {}, {
        friends: { game_friends: [{ gid: '10001' }] },
        friendDetails: { game_friends: [{ gid: 10001 }, { gid: 222, restaurant: { restaurant: { level: 3 } } }] },
        candidates: { candidates: [{ target: { gid: 10001, source: 2 } }, { cfg_id: 10001, target: { source: 1 } }] },
    });
    const { getState } = require('../dist/services/restaurant/state');
    for (const view of ['overview', 'friends', 'studyHosts']) {
        assert.deepEqual((await getState(view)).friends.map(friend => friend.gid), ['222']);
    }
    assert.deepEqual(f.calls.find(c => c.name === 'friendDetails').data.gids, ['222']);
    assert.deepEqual((await getState('work')).candidates.map(c => c.staffCfgId), [10001]);
    assert.equal(normalizeRestaurantSetting('restaurant_host', '10001', ''), '');
    assert.equal(cached.length, 2);
});

test('补查首批缺失好友的餐厅等级，合并时按 GID 去重', async t => {
    t.mock.method(require('../dist/services/restaurant/model'), 'mapFriends', () => [{ gid: '11' }, { gid: '22' }]);
    const f = fixture(t, {}, {
        friends: { game_friends: [{ gid: 11, restaurant: { restaurant: { level: 3 } } }] },
        friendDetails: { game_friends: [{ gid: 22, level: 55, restaurant: { restaurant: { level: 7 } } }] },
    });
    const { friends: list } = await require('../dist/services/restaurant/state').getState('studyHosts');
    assert.deepEqual(f.calls.map(c => c.name), ['friends', 'friendDetails']);
    assert.deepEqual(list.map(f => f.level), [3, 7]);
    assert.deepEqual(f.calls.at(-1).data, { global_scene_id: 3, gids: ['22'] });
});

test('关闭新派遣后仍自动召回已完成的偷师', async t => {
    const f = fixture(t, { restaurant_checkout: true, restaurant_study: false }, {
        studyDispatches: { records: [{ state: 2, dispatch_id: 3, pending_proficiency: 1 }] },
        friends: { game_friends: [{ gid: 222, restaurant: { study: { can_study: true } } }] },
    });
    await f.run();
    assert.equal(f.writes().length, 1);
    assert.deepEqual(f.writes()[0].data, { dispatch_id: 3 });
    assert.equal(f.writes()[0].name, 'recallStudy');
});

test('手动派遣前进店，失败后退出', async t => {
    const f = fixture(t, {}, { dispatchStudy: () => { throw new Error('位置已满'); } });
    const { operate } = require('../dist/services/restaurant/actions');
    await assert.rejects(operate('dispatchStudy', { gid: '222', recipeId: 1907004 }), /位置已满/);
    assert.deepEqual(f.writes().map(c => c.name), ['enterFriend', 'dispatchStudy', 'leaveFriend']);
});

test('过滤本人，满员后不给好友显示雇佣入口且不提交请求', async t => {
    t.mock.method(require('../dist/utils/network'), 'getUserState', () => ({ gid: 111 }));
    const f = fixture(t, {}, {
        friends: { game_friends: [111, 222].map(gid => ({ gid, restaurant: { restaurant: { level: 4 } } })) },
        candidates: { candidates: [{ target: { gid: 222, source: 2 }, state: 1, hire_costs: [{ tier_id: 1 }] }] },
        employOverview: { employer_state: { max_staffs: 4, quotas: [{ job: 1, count: 1 }, { job: 2, count: 3 }] } },
    });
    const s = await require('../dist/services/restaurant/state').readSnapshot('friends');
    assert.deepEqual(s.friends.map(x => x.gid), ['222']);
    assert.equal(s.friends[0].canHire, false);
    assert.equal(s.candidates[0].hireReason, '店铺员工已满');
    await assert.rejects(require('../dist/services/restaurant/actions').operate('hire', { source: 2, targetId: 222 }), /已满/);
    assert.equal(f.writes().length, 0);
});

test('餐厅优先补货，好友按分钟分批，奖励与好友分轮执行', async t => {
    let now = Date.now();
    t.mock.method(Date, 'now', () => now);
    const f = fixture(t, { restaurant_restock: true, restaurant_tasks: true, restaurant_friend_clean: true }, {
        bag: { virtual_items: [{ id: 1034, count: 20000 }] },
        friends: { game_friends: [101, 102, 103, 104].map(gid => ({ gid, restaurant: { social: { can_clean_trash: true } } })) },
    });
    f.shop.dish_slots.main_slot = [{ slot_id: 1, dish_id: 1907001, remaining: 99, capacity: 100, unlocked: true }];
    const calls = name => f.calls.filter(c => c.name === name);
    await f.run();
    assert.equal(f.writes()[0].name, 'restock');
    assert.equal(calls('cleanTrash').length, 3);
    assert.equal(calls('tasks').length, 0);
    now += 20000;
    await f.run();
    now += 20000;
    await f.run();
    assert.equal(calls('tasks').length, 1);
    assert.equal(calls('friends').length, 1);
    assert.equal(calls('restock').length, 3);
    now += 20000;
    await f.run();
    assert.equal(calls('friends').length, 2);
    assert.equal(calls('cleanTrash')[3].data.host_gid, '104');
});

test('网关繁忙时不进场，巡检中请求超时不再继续发任务', async t => {
    const network = require('../dist/utils/network');
    let idle = false;
    t.mock.method(network, 'isGatewayIdleForBackground', () => idle);
    const f = fixture(t, { restaurant_upgrade: true, restaurant_tasks: true }, {
        recipeAll: () => { throw new Error('请求超时: RecipeAll (stage=pending)'); },
    });
    f.shop.dish_slots.main_slot = [{ slot_id: 1, dish_id: 1907001, remaining: 99, capacity: 100, unlocked: true }];
    await f.run();
    assert.equal(f.calls.length, 0);
    idle = true;
    await f.run();
    await f.run();
    assert.deepEqual(f.calls.map(c => c.name), ['get', 'recipeAll']);
});

test('偷师跳过失效好友并继续选人，冷却期间不重复拜访也不对失效好友清理', async t => {
    let now = Date.now();
    t.mock.method(Date, 'now', () => now);
    const f = fixture(t, { restaurant_study: true, restaurant_friend_clean: true }, {
        friends: { game_friends: [222, 333].map(gid => ({ gid, restaurant: {
            social: { can_clean_trash: gid === 222 }, study: { can_study: true },
        } })) },
        recipeAll: { recipes: { 1907001: { recipe_state: 2 } } },
        bag: { virtual_items: [{ id: 1034, count: 20000 }] },
        studyCandidates: { candidates: [{ dish_id: 1907004, proficiency_cap: 4,
            preview: { expected_proficiency: 1, max_tuition: { id: 1034, count: 1 } } }] },
        enterFriend: ({ host_gid }) => {
            if (host_gid === '222') throw new Error('gamepb.visitpb.VisitService.EnterScene 错误: code=1002002 不是好友无法拜访');
            return {};
        },
    });
    await f.run();
    assert.deepEqual(f.calls.filter(c => c.name === 'dispatchStudy').map(c => c.data.host_gid), ['333']);
    now += 60000;
    f.config.restaurant_host = '222';
    await f.run();
    assert.deepEqual(f.calls.filter(c => c.name === 'enterFriend').map(c => c.data.host_gid), ['222', '333']);
    assert.equal(f.calls.some(c => c.name === 'cleanTrash'), false);
});

test('好友道具按确认数量使用，拒绝锁定、超库存和非法数量', async t => {
    t.mock.method(require('../dist/services/restaurant/model'), 'mapFriends', () => [{ gid: '222' }]);
    const f = fixture(t, {}, { bag: { physical_items: [
        { id: 6021, count: 99, uid: 10, locked: true }, { id: 6021, count: 3, uid: 11 },
    ] } });
    const { operate } = require('../dist/services/restaurant/actions');
    const use = count => operate('useItem', { gid: '222', itemId: 6021, count, view: 'friends' });
    for (const count of [0, -1, 1.5, 4]) await assert.rejects(use(count));
    assert.equal(f.writes().length, 0);
    await use(3);
    assert.deepEqual(f.calls.filter(c => c.name === 'useItem').map(c => c.data),
        [{ item: { id: 6021, count: 3, uid: 11 }, target: { host_gid: '222' } }]);
});
