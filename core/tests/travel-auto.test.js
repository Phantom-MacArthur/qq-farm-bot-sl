/**
 * 宠物旅行自动化单测：选狗 / 选食物 / 选玩具 / 领奖 / 出发顺序。
 * 状态与依赖全部注入，不发任何真实请求。
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const auto = require('../dist/services/travel-auto');
const {
    runTravelAutomation,
    isTravelAutomationEnabled,
    rankTravelDogs,
    canTravel,
    canTravelIgnoringGuard,
    canGuard,
    pickTravelFood,
    pickTravelToy,
    isTraveling,
} = auto;

function dog(id, extra = {}) {
    return {
        id: String(id),
        name: `狗${id}`,
        unlocked: true,
        speed: 100,
        speedBonus: 1,
        busy: false,
        resting: false,
        restRemainingSec: 0,
        fatigued: false,
        guarding: false,
        state: 0,
        ...extra,
    };
}
function food(id, extra = {}) {
    return {
        id: String(id),
        name: `食物${id}`,
        unlocked: true,
        level: 1,
        unlockLevel: 1,
        rarity: 1,
        owned: 0,
        price: 10000,
        currency: '金币',
        shop: { goodsId: `3000${id}`, currency_id: '1001', price: 10000 },
        ...extra,
    };
}
function toy(id, count, rarity = 1) {
    return { id: String(id), name: `玩具${id}`, count, rarity };
}

const DEFAULT_FLAGS = {
    travel_auto_enabled: true,
    travel_auto_claim_letter: true,
    travel_auto_claim_settle: true,
    travel_auto_claim_pass: true,
    travel_auto_start_trip: true,
    travel_auto_buy_food: true,
    travel_auto_buy_allow_gold: true,
    travel_auto_buy_allow_coupon: false,
    travel_auto_buy_allow_diamond: false,
    travel_auto_guard_swap: true,
};

function baseState(extra = {}) {
    return {
        serverTime: 1796980000,
        trip: { status: 0, endTime: 0, remainingSec: 0, settlePending: false },
        settlePending: false,
        guardDogId: '',
        dogs: [dog(90003, { speed: 200, speedBonus: 2 }), dog(90031, { speed: 500, speedBonus: 5 })],
        foods: [food(1), food(5, { level: 5, unlockLevel: 21, owned: 2 })],
        toys: [toy(70110003, 0), toy(70110004, 2, 2)],
        letters: [],
        ...extra,
    };
}

/** 注入依赖；action 的 hook 可以改 cur 模拟服务端状态变化。 */
function harness(initial, hooks = {}) {
    const calls = [];
    const logs = [];
    let cur = initial;
    const record = (name, value = {}) => {
        calls.push({ name, value });
        if (hooks[name]) cur = hooks[name](cur, value) || cur;
        return value;
    };
    const deps = {
        getTravelActivity: async () => cur,
        getTravelPass: async () => (hooks.passState ? hooks.passState() : { unlocked: false, claimable: [1, 2] }),
        claimTravelLetter: async () => record('claim-letter', { rewards: [{ id: '1005', count: 20 }] }),
        claimTravelSettle: async () => record('claim-settle', hooks.settleResult || { ok: true }),
        claimTravelPass: async () => record('claim-pass', { claimed: [1, 2], rewards: [] }),
        buyTravelFood: async (goodsId, count) => record('buy-food', { goodsId, count }),
        placeTravelItem: async (input) => record('place-item', input),
        withdrawTravelDog: async () => record('withdraw-guard', { ok: true }),
        deployTravelDog: async (dogId) => record('deploy-guard', { dogId }),
        getServerTimeSec: () => 1796980000,
        log: (_module, message, meta) => logs.push({ message, meta }),
        sleep: async () => {},
    };
    if (hooks.fail) {
        const DEP_KEY = {
            'claim-letter': 'claimTravelLetter',
            'claim-settle': 'claimTravelSettle',
            'claim-pass': 'claimTravelPass',
            'buy-food': 'buyTravelFood',
            'place-item': 'placeTravelItem',
            'withdraw-guard': 'withdrawTravelDog',
            'deploy-guard': 'deployTravelDog',
        };
        for (const name of hooks.fail) {
            const key = DEP_KEY[name] || name;
            deps[key] = async (...args) => {
                calls.push({ name, value: args });
                throw new Error(`${name} 被服务端拒绝`);
            };
        }
    }
    return { calls, logs, names: () => calls.map(call => call.name), deps };
}

// ===== 纯函数 =====

test('按旅行加点降序排狗；休息倒计时、守护、旅行中、疲劳都不能出游', () => {
    const dogs = [
        dog(90001, { speedBonus: 1 }),
        dog(90031, { speedBonus: 5, guarding: true }),
        dog(90021, { speedBonus: 5, resting: true, restRemainingSec: 3600 }),
        dog(90003, { speedBonus: 2 }),
        dog(90011, { speedBonus: 2, state: 2, busy: true }),
        dog(90002, { speedBonus: 1, unlocked: false }),
    ];
    assert.deepEqual(rankTravelDogs(dogs).map(row => row.id), ['90031', '90021', '90011', '90003', '90001']);
    assert.equal(canTravel(dogs[0]), true);
    assert.equal(canTravel(dogs[1]), false, '守护中');
    // 守护中只是被农场占用，收回后就能出游 —— 选狗循环用的是这个判据
    assert.equal(canTravelIgnoringGuard(dogs[1]), true, '守护狗收回后可出游');
    assert.equal(canTravelIgnoringGuard(dogs[2]), false, '休息中即使收回也不能出游');
    assert.equal(canTravel(dogs[2]), false, '休息中');
    assert.equal(canTravel(dogs[4]), false, '旅行中');
    assert.equal(canTravel(dogs[5]), false, '未解锁');
    // state 已归 0 但休息倒计时还没走完，同样不能出游（真实抓包见 90003）
    assert.equal(canTravel(dog(90099, { restRemainingSec: 300 })), false);
    assert.equal(canGuard(dogs[0], '90031'), true);
    assert.equal(canGuard(dogs[0], '90001'), false, '不能让出游狗自己看护');
    // 休息中的狗可以看家：2026-12-12 实网对休息 182 分钟的斑点狗发 DeployDog 服务端直接受理
    assert.equal(canGuard(dogs[2], '90031'), true, '休息中也能看护');
    assert.equal(canGuard(dogs[4], '90031'), false, '旅行中不能看护');

    assert.equal(isTraveling({ dogs: [dog(90031, { busy: true })], trip: {} }), true);
    assert.equal(isTraveling({ dogs: [dog(90031)], trip: { remainingSec: 1200 } }), true);
    assert.equal(isTraveling({ dogs: [dog(90031)], trip: { status: 2, remainingSec: 0 } }), false,
        'status 只是行程序号，不能当旅行中判据');
});

test('自动选粮只补买金币食物，旧的货币开关不会允许其他货币消费', () => {
    const foods = [
        food(1, { owned: 3 }),
        food(5, { level: 5, unlockLevel: 21, currency: '钻石', shop: { goodsId: '30020', currency_id: '1004' } }),
        food(4, { level: 4, unlockLevel: 16, currency: '金币', shop: { goodsId: '30013', currency_id: '1001' } }),
        food(3, { level: 3, unlocked: false }),
    ];
    const state = { foods };
    // 默认只开金币：钻石的最高档不能买，落到 4 级金币食物
    assert.equal(pickTravelFood(state, DEFAULT_FLAGS).id, '4');
    assert.equal(pickTravelFood(state, { ...DEFAULT_FLAGS, travel_auto_buy_allow_diamond: true }).id, '4');
    const coupon = food(6, { level: 6, currency: '点券', shop: { goodsId: '30030', currency_id: '1002' } });
    assert.equal(pickTravelFood({ foods: [...foods, coupon] }, DEFAULT_FLAGS).id, '4');
    assert.equal(pickTravelFood({ foods: [...foods, coupon] }, { ...DEFAULT_FLAGS, travel_auto_buy_allow_coupon: true }).id, '4');
    // 关掉购买：只从有库存的里挑
    assert.equal(pickTravelFood(state, { ...DEFAULT_FLAGS, travel_auto_buy_food: false }).id, '1');
    assert.equal(pickTravelFood({ foods: [food(5, { unlocked: false })] }, DEFAULT_FLAGS), null);
});

test('自动玩具只在明信片集齐且仍缺熊猫藏品时优先带库存绣花', () => {
    const embroidery = toy(70110000, 1);
    const collections = [{ city: '熊猫基地', owned: false }];
    const regularToy = toy(70110004, 2, 5);
    const state = { toys: [regularToy, embroidery], collections, cities: [{ cards: [{ owned: true }] }] };
    const auto = { travel_auto_toy_choice: 'auto' };
    assert.equal(pickTravelToy(state, DEFAULT_FLAGS), null);
    assert.equal(pickTravelToy(state, auto), embroidery);
    assert.equal(pickTravelToy(state, { travel_auto_panda_collection: true }), embroidery);
    assert.equal(pickTravelToy({ ...state, cities: [{ cards: [{ owned: false }] }] }, auto), regularToy);
    assert.equal(pickTravelToy({ ...state, toys: [regularToy] }, auto), regularToy);
    assert.equal(pickTravelToy({ ...state, collections: [{ city: '熊猫基地', owned: true }] }, auto), regularToy);
    assert.equal(pickTravelToy({ toys: [embroidery], collections }, auto), null);
});

test('总开关与功能开关', () => {
    assert.equal(isTravelAutomationEnabled(DEFAULT_FLAGS), true);
    assert.equal(isTravelAutomationEnabled({ ...DEFAULT_FLAGS, travel_auto_enabled: false }), false);
    assert.equal(isTravelAutomationEnabled({ travel_auto_enabled: true }), true);
    assert.equal(isTravelAutomationEnabled({ travel_auto_enabled: true, travel_auto_start_trip: true }), true);
});

// ===== 一轮自动化 =====

test('默认全开：领结算 → 领信 → 领战令 → 收回守护高加点狗 → 买食物 → 出发 → 换另一只狗看护', async () => {
    const state = baseState({
        settlePending: true,
        trip: { status: 1, endTime: 0, remainingSec: 0, settlePending: true },
        guardDogId: '90031',
        dogs: [dog(90003, { speed: 200, speedBonus: 2 }), dog(90031, { speed: 500, speedBonus: 5, guarding: true })],
        foods: [food(1, { owned: 1 }), food(5, { level: 5, unlockLevel: 21, owned: 0 })],
        toys: [toy(70110003, 0)],
        letters: [{ state: 1, letterId: '5', createdAt: 1, rewards: [{ id: '1005', count: 20 }] }],
    });
    const h = harness(state, {
        'claim-settle': cur => ({ ...cur, settlePending: false, trip: { ...cur.trip, status: 0, settlePending: false } }),
        'claim-letter': cur => ({ ...cur, letters: [] }),
        'withdraw-guard': cur => ({
            ...cur,
            guardDogId: '',
            dogs: cur.dogs.map(row => row.id === '90031' ? { ...row, guarding: false } : row),
        }),
        'buy-food': cur => ({
            ...cur,
            foods: cur.foods.map(row => row.id === '5' ? { ...row, owned: 1 } : row),
        }),
        'place-item': cur => ({
            ...cur,
            dogs: cur.dogs.map(row => row.id === '90031' ? { ...row, busy: true, state: 2 } : row),
        }),
    });
    const result = await runTravelAutomation(DEFAULT_FLAGS, h.deps);
    assert.deepEqual(h.names(), [
        'claim-letter', 'claim-settle', 'claim-pass', 'withdraw-guard', 'buy-food', 'place-item', 'deploy-guard',
    ]);
    assert.equal(result.letters, 1);
    assert.equal(result.settle, 1);
    assert.equal(result.pass, 1);
    assert.equal(result.bought, 1);
    assert.equal(result.trip, 1);
    assert.equal(result.guard, 1);

    const buy = h.calls.find(call => call.name === 'buy-food').value;
    assert.equal(buy.goodsId, '30005');
    assert.equal(buy.count, 1);
    const place = h.calls.find(call => call.name === 'place-item').value;
    assert.equal(place.dogId, '90031', '优先加点最高的比熊犬');
    assert.equal(place.foodId, '5', '优先已解锁的高等级食物');
    assert.equal(place.toyId, '', '玩具没库存就不带');
    assert.equal(h.calls.find(call => call.name === 'deploy-guard').value.dogId, '90003');
});

test('已有旅行中的狗：跳过整个出发流程，领取照常执行', async () => {
    const state = baseState({
        trip: { status: 2, endTime: 1796987200, remainingSec: 7200 },
        dogs: [dog(90031, { busy: true, state: 2 }), dog(90003)],
        letters: [{ state: 1, letterId: '7', createdAt: 2 }],
    });
    const h = harness(state, { 'claim-letter': cur => ({ ...cur, letters: [] }) });
    const result = await runTravelAutomation(DEFAULT_FLAGS, h.deps);
    assert.deepEqual(h.names(), ['claim-letter', 'claim-pass']);
    assert.equal(result.trip, 0);
    assert.equal(result.settle, 0, '旅行途中不能误领结算');
    assert.ok(h.logs.some(row => /已有宠物犬在旅行中/.test(row.message)));
});

test('status=1 但仍在旅行中时不发 ClaimSettle（status 只是行程序号）', async () => {
    const state = baseState({
        trip: { status: 1, endTime: 1796987200, remainingSec: 7200 },
        dogs: [dog(90031, { busy: true, state: 2 })],
    });
    const h = harness(state, { passState: () => ({ claimable: [] }) });
    await runTravelAutomation(DEFAULT_FLAGS, h.deps);
    assert.ok(!h.names().includes('claim-settle'));
    assert.ok(!h.names().includes('place-item'));
});

test('服务端说结算已领过（1049013）时，本轮仍继续出发，不再被待领状态卡死', async () => {
    const state = baseState({
        settlePending: true,
        trip: { status: 1, settlePending: true },
        foods: [food(5, { level: 5, owned: 1 })],
    });
    // 状态接口故意一直返回 settlePending=true，模拟服务端标记丢失
    const h = harness(state, {
        settleResult: { ok: true, alreadyClaimed: true },
        passState: () => ({ claimable: [] }),
        'place-item': cur => ({ ...cur, dogs: cur.dogs.map(row => row.id === '90031' ? { ...row, busy: true, state: 2 } : row) }),
    });
    const result = await runTravelAutomation(DEFAULT_FLAGS, h.deps);
    assert.ok(h.names().includes('claim-settle'));
    assert.ok(h.names().includes('place-item'), '结算已领过就该继续出发');
    assert.equal(result.settle, 0, '不能把已领过的结算算成本轮领奖');
    assert.equal(result.trip, 1);
    assert.ok(h.logs.some(row => /服务端已领取/.test(row.message)));
});

test('领完结算但状态仍判待领时，本轮继续出发（不靠下一轮解锁）', async () => {
    const state = baseState({
        settlePending: true,
        trip: { status: 1, settlePending: true },
        foods: [food(5, { level: 5, owned: 1 })],
    });
    const h = harness(state, {
        passState: () => ({ claimable: [] }),
        'place-item': cur => ({ ...cur, dogs: cur.dogs.map(row => row.id === '90031' ? { ...row, busy: true, state: 2 } : row) }),
    });
    const result = await runTravelAutomation(DEFAULT_FLAGS, h.deps);
    assert.ok(h.names().includes('place-item'));
    assert.equal(result.settle, 1);
    assert.equal(result.trip, 1);
});

test('自动出游会先领取待结算，即使单独的结算开关关闭', async () => {
    const state = baseState({ settlePending: true, trip: { status: 1, settlePending: true } });
    const h = harness(state, { passState: () => ({ claimable: [] }) });
    await runTravelAutomation({ ...DEFAULT_FLAGS, travel_auto_claim_settle: false }, h.deps);
    assert.ok(h.names().includes('claim-settle'));
    assert.ok(h.names().indexOf('place-item') > h.names().indexOf('claim-settle'));
});

test('只开金币购买：钻石高档食物跳过，买下一档金币食物', async () => {
    const state = baseState({
        foods: [
            food(5, { level: 5, currency: '钻石', shop: { goodsId: '30020', currency_id: '1004' } }),
            food(4, { level: 4, currency: '金币', shop: { goodsId: '30013', currency_id: '1001' } }),
        ],
        toys: [],
    });
    const h = harness(state, {
        'buy-food': cur => ({ ...cur, foods: cur.foods.map(row => row.id === '4' ? { ...row, owned: 1 } : row) }),
        passState: () => ({ claimable: [] }),
    });
    await runTravelAutomation(DEFAULT_FLAGS, h.deps);
    const buy = h.calls.find(call => call.name === 'buy-food');
    assert.equal(buy.value.goodsId, '30013');
    assert.equal(h.calls.find(call => call.name === 'place-item').value.foodId, '4');
});

test('关掉购买开关时，库存为 0 的高等级食物不会触发 BuyGoods', async () => {
    const state = baseState({
        foods: [food(5, { level: 5 }), food(1, { owned: 2 })],
    });
    const h = harness(state, { passState: () => ({ claimable: [] }) });
    await runTravelAutomation({ ...DEFAULT_FLAGS, travel_auto_buy_food: false }, h.deps);
    assert.ok(!h.names().includes('buy-food'));
    assert.equal(h.calls.find(call => call.name === 'place-item').value.foodId, '1');
});

test('休息倒计时未结束的狗不出发，跳过说明带剩余分钟', async () => {
    const state = baseState({
        dogs: [dog(90031, { speedBonus: 5, resting: true, restRemainingSec: 3540 })],
        toys: [],
    });
    const h = harness(state, { passState: () => ({ claimable: [] }) });
    await runTravelAutomation(DEFAULT_FLAGS, h.deps);
    assert.ok(!h.names().includes('place-item'));
    assert.ok(h.logs.some(row => /休息剩余 59 分钟/.test(row.message)));
});

test('购买后库存仍为 0 或出发失败时不继续发写请求', async () => {
    const noStock = baseState({ foods: [food(5, { level: 5 })] });
    const h1 = harness(noStock, { passState: () => ({ claimable: [] }) });
    const one = await runTravelAutomation(DEFAULT_FLAGS, h1.deps);
    assert.deepEqual(h1.names(), ['buy-food']);
    assert.ok(one.errors > 0);

    const h2 = harness(noStock, { fail: ['place-item'], passState: () => ({ claimable: [] }), 'buy-food': cur => ({
        ...cur, foods: cur.foods.map(row => ({ ...row, owned: 1 })),
    }) });
    const two = await runTravelAutomation(DEFAULT_FLAGS, h2.deps);
    assert.ok(!h2.names().includes('deploy-guard'));
    assert.ok(two.errors > 0);
});

test('总开关关闭时不写入；开启后旧的自动出发关闭值不再阻止出发', async () => {
    const h1 = harness(baseState());
    const off = await runTravelAutomation({ ...DEFAULT_FLAGS, travel_auto_enabled: false }, h1.deps);
    assert.equal(off.skipped, true);
    assert.deepEqual(h1.names(), []);

    const h2 = harness(baseState());
    await runTravelAutomation({ ...DEFAULT_FLAGS, travel_auto_start_trip: false }, h2.deps);
    assert.ok(h2.names().includes('claim-pass'));
    assert.ok(h2.names().includes('place-item'));
});

test('战令进阶已解锁时跳过无法区分奖励档位的批量领取', async () => {
    const h = harness(baseState(), { passState: () => ({ unlocked: true, claimable: [1, 2] }) });
    await runTravelAutomation(DEFAULT_FLAGS, h.deps);
    assert.ok(!h.names().includes('claim-pass'));
});

test('指定食物不会回退，金币粮策略不消耗库存钻石粮，指定玩具按库存携带', () => {
    const gold = food(1, { currency: '金币', owned: 2 });
    const diamond = food(2, { currency: '钻石', shop: { goodsId: '30002', currencyId: '1004' }, level: 2, owned: 2 });
    const state = { foods: [gold, diamond], toys: [toy(70110004, 2), toy(70110000, 3)] };
    assert.equal(pickTravelFood(state, { travel_auto_food_choice: 'gold' }), gold);
    assert.equal(pickTravelFood(state, { travel_auto_food_choice: '2' }), diamond);
    assert.equal(pickTravelFood(state, { travel_auto_food_choice: '3' }), null);
    assert.equal(pickTravelToy(state, { travel_auto_toy_choice: '70110004' }), state.toys[0]);
    assert.equal(pickTravelToy(state, { travel_auto_toy_choice: '70110000' }), null);
    assert.equal(pickTravelToy(state, { travel_auto_toy_choice: 'auto' }), state.toys[0]);
});

test('指定玩具缺货时跳过出发', async () => {
    const h = harness(baseState({ toys: [] }));
    await runTravelAutomation({ ...DEFAULT_FLAGS, travel_auto_toy_choice: '70110004' }, h.deps);
    assert.ok(!h.names().includes('place-item'));
});


test('指定宠物优先出发，不可用时不会换狗', async () => {
    const flags = { ...DEFAULT_FLAGS, travel_auto_dog_choice: '90003' };
    const ready = harness(baseState());
    await runTravelAutomation(flags, ready.deps);
    assert.equal(ready.calls.find(call => call.name === 'place-item').value.dogId, '90003');

    const unavailable = harness(baseState({ dogs: [dog(90003, { resting: true }), dog(90031)] }));
    await runTravelAutomation(flags, unavailable.deps);
    assert.ok(!unavailable.names().includes('place-item'));
});

test('自动按缺卡城市权重选粮，高级库存仅优先用于其尚未发现的高概率城市', () => {
    const cities = [
        { id: 'main', discovered: true, cards: [{ owned: true }] },
        { id: 'side', discovered: false, cards: [{ owned: false }] },
    ];
    const gold = food(1, { cityWeights: { main: 70, side: 30 } });
    const diamond = food(2, {
        currency: '钻石',
        shop: { goodsId: '30002', currencyId: '1004' },
        cityWeights: { main: 30, side: 70 },
    });
    const flags = { ...DEFAULT_FLAGS, travel_auto_use_advanced_food: true };
    assert.equal(pickTravelFood({ foods: [gold, diamond], cities }, flags), gold);
    const gifted = { ...diamond, owned: 1 };
    assert.equal(pickTravelFood({ foods: [gold, gifted], cities }, DEFAULT_FLAGS), gold);
    assert.equal(pickTravelFood({ foods: [gold, gifted], cities }, flags), gifted);
    const visited = cities.map(city => ({ ...city, discovered: true }));
    assert.equal(pickTravelFood({ foods: [gold, gifted], cities: visited }, flags), gold);
    const targeted = food(3, { cityWeights: { main: 30, side: 70 } });
    assert.equal(pickTravelFood({ foods: [gold, targeted], cities }, DEFAULT_FLAGS), targeted);
});

test('见面礼已领取时记住终态，后续轮次不再请求或计入新奖励', async () => {
    const h = harness(baseState({ trip: { remainingSec: 3600 } }), { passState: () => ({ claimable: [] }) });
    let claims = 0;
    h.deps.initialClaimState = { done: false };
    h.deps.claimTravelInitialItem = async () => {
        claims++;
        return { ok: true, alreadyClaimed: true };
    };
    const flags = { ...DEFAULT_FLAGS, travel_auto_claim_initial: true };
    const first = await runTravelAutomation(flags, h.deps);
    await runTravelAutomation(flags, h.deps);
    assert.equal(first.initial, 0);
    assert.equal(first.errors, 0);
    assert.equal(claims, 1);
});

test('自动选粮补读卡册，指定食物不读；轻量复查发现手动出发即跳过', async () => {
    const state = baseState({
        cities: [
            { id: 'main', cards: [{ id: 'card-main', owned: false }] },
            { id: 'side', cards: [{ id: 'card-side', owned: false }] },
        ],
        foods: [
            food(1, { owned: 1, cityWeights: { main: 90, side: 10 } }),
            food(2, { owned: 1, level: 2, cityWeights: { main: 10, side: 90 } }),
        ],
    });
    const h = harness(state);
    let cardReads = 0;
    h.deps.getOwnedTravelCardIds = async () => {
        cardReads++;
        return new Set(['card-side']);
    };
    h.deps.getCurrentTravelTrip = async () => ({ trip: { remainingSec: 1200 } });
    await runTravelAutomation({ ...DEFAULT_FLAGS, travel_auto_food_choice: '1' }, h.deps);
    assert.equal(cardReads, 0);
    assert.ok(!h.names().includes('place-item'));

    h.deps.getCurrentTravelTrip = async () => ({ trip: { remainingSec: 0, settlePending: true } });
    await runTravelAutomation({ ...DEFAULT_FLAGS, travel_auto_food_choice: '1' }, h.deps);
    assert.ok(!h.names().includes('place-item'));

    h.deps.getCurrentTravelTrip = async () => ({ trip: { remainingSec: 0 } });
    await runTravelAutomation(DEFAULT_FLAGS, h.deps);
    assert.equal(cardReads, 1);
    assert.equal(h.calls.find(call => call.name === 'place-item').value.foodId, '1');
});

test('自动接受排除本人和已处理邀请，并携带好友邀请码出发', async () => {
    const h = harness(baseState({ invites: { received: [
        { uid: '10001', state: 1, inviteCode: 'self' },
        { uid: '10002', state: 2, inviteCode: 'used' },
        { uid: '10004', state: 1, inviteCode: 'other-friend-code' },
        { uid: '10003', state: 1, inviteCode: 'friend-code' },
    ] } }));
    h.deps.getOwnUid = () => '10001';
    h.deps.getOnlinePeerIds = () => new Set(['10003']);
    h.deps.getTravelInvites = async (which) => {
        assert.equal(which, 'received');
        return h.deps.getTravelActivity().then(state => ({ receivedRead: true, received: state.invites.received }));
    };
    const placeTravelItem = h.deps.placeTravelItem;
    h.deps.placeTravelItem = async input => ({ ...await placeTravelItem(input), companionConfirmed: true });
    const result = await runTravelAutomation({
        ...DEFAULT_FLAGS, travel_auto_accept_invite: true,
    }, h.deps);
    assert.equal(result.accepted, 1);
    const departures = h.calls.filter(call => call.name === 'place-item');
    assert.equal(departures.length, 1);
    assert.equal(departures[0].value.companionUid, '10003');
    assert.equal(departures[0].value.foodId, undefined);
    assert.equal(departures[0].value.toyId, undefined);
    assert.equal(departures[0].value.inviteCode, 'friend-code');
});

test('开启自动接受同游时，名单读失败则暂缓出发；成功读到空名单才可单人出发', async () => {
    const h = harness(baseState());
    let readable = false;
    h.deps.getTravelInvites = async () => ({ receivedRead: readable, received: [] });
    const flags = { ...DEFAULT_FLAGS, travel_auto_accept_invite: true };
    const deferred = await runTravelAutomation(flags, h.deps);
    assert.ok(deferred.nextCheckSec > 0);
    assert.equal(h.calls.some(call => call.name === 'place-item'), false);

    readable = true;
    const result = await runTravelAutomation(flags, h.deps);
    assert.equal(result.trip, 1);
    assert.equal(h.calls.find(call => call.name === 'place-item').value.companionUid, undefined);
});

test('补领结算后重新查邀请，有邀请就同行，等满后可单人出发', async () => {
    for (const hasInvite of [true, false]) {
        const h = harness(baseState());
        const departures = [];
        let now = 1796980000;
        let received = [];
        h.deps.companionWait = { until: 0 };
        h.deps.getServerTimeSec = () => now;
        h.deps.getOnlinePeerIds = () => new Set(['10003']);
        h.deps.getTravelInvites = async () => ({ receivedRead: true, received });
        h.deps.placeTravelItem = async (input, deferAfterSettlement) => {
            assert.equal(deferAfterSettlement, true);
            departures.push(input);
            return departures.length === 1 ? { departureDeferred: true } : { remainingSec: 3600, companionConfirmed: !!input.companionUid };
        };
        const tick = () => runTravelAutomation({ ...DEFAULT_FLAGS, travel_auto_accept_invite: true }, h.deps);
        assert.equal((await tick()).trip, 0);
        assert.equal(h.deps.companionWait.until - now, 15 * 60);
        now += 3;
        assert.equal((await tick()).trip, 0);
        assert.equal(departures.length, 1);
        if (hasInvite) received = [{ uid: '10003', state: 1, inviteCode: 'live-invite' }];
        else now = h.deps.companionWait.until;
        const result = await tick();
        assert.equal(result.trip, 1);
        assert.equal(result.accepted, Number(hasInvite));
        assert.equal(departures[1].inviteCode, hasInvite ? 'live-invite' : undefined);
        assert.equal(h.deps.companionWait.until, 0);
    }
});

test('三个账号同时就绪时发起者先出发邀请，其余账号等待并错开单飞兜底', async () => {
    const gids = ['10001', '10002', '10003'];
    const received = new Map();
    let now = 1796980000;
    const flags = { ...DEFAULT_FLAGS, travel_auto_invite: true, travel_auto_accept_invite: true, travel_auto_guard_swap: false };
    const peers = gids.map(gid => {
        const h = harness(baseState(), {
            'place-item': state => ({
                ...state,
                trip: { dogId: '90031', beginTime: now, remainingSec: 3600 },
                invites: { inviteOpen: true },
            }),
        });
        h.deps.getOwnUid = () => gid;
        h.deps.getOnlinePeerIds = () => new Set(gids.filter(peer => peer !== gid));
        h.deps.getDepartureLeaderGid = () => gids[0];
        h.deps.getServerTimeSec = () => now;
        h.deps.companionWait = { until: 0 };
        h.deps.getCurrentTravelTrip = h.deps.getTravelActivity;
        h.deps.getTravelInvites = async which => which === 'received'
            ? { receivedRead: true, received: received.get(gid) || [] }
            : { sentRead: true, sent: gid === gids[0] ? [{ uid: gids[1], state: 1 }] : [] };
        h.deps.sendTravelInvite = async uid => {
            received.set(uid, [{ uid: gid, state: 1, inviteCode: 'live-invite' }]);
            return { status: 1 };
        };
        const placeTravelItem = h.deps.placeTravelItem;
        h.deps.placeTravelItem = async input => ({ ...await placeTravelItem(input), companionConfirmed: !!input.companionUid });
        return { ...h, tick: () => runTravelAutomation(flags, h.deps) };
    });
    const [leader, first, second] = peers;

    assert.equal((await first.tick()).trip, 0);
    assert.equal((await second.tick()).trip, 0);
    assert.equal(first.deps.companionWait.until - now, 15 * 60);
    assert.equal(second.deps.companionWait.until - first.deps.companionWait.until, 60);

    const departure = await leader.tick();
    assert.equal(departure.trip, 1);
    assert.equal(departure.invited, 1);
    assert.equal((await first.tick()).accepted, 1);
    assert.equal(first.calls.find(call => call.name === 'place-item').value.companionUid, gids[0]);
    now = second.deps.companionWait.until - 1;
    assert.equal((await second.tick()).trip, 0);
    now++;
    assert.equal((await second.tick()).trip, 1);
});

test('三分钟同游复查只处理邀请，常规旅行检查不重复读名单', async () => {
    assert.equal(auto.INVITE_CHECK_INTERVAL_MS, 3 * 60 * 1000);
    assert.equal(auto.TRAVEL_CHECK_INTERVAL_MS, 10 * 60 * 1000);
    const state = baseState({
        trip: { dogId: '90031', beginTime: 1796980000, remainingSec: 3000 },
        invites: { inviteOpen: true },
    });
    const h = harness(state);
    let listReads = 0;
    let inviteOpen = true;
    h.deps.getCurrentTravelTrip = async () => ({ ...state, invites: { inviteOpen } });
    h.deps.getTravelInvites = async () => {
        listReads++;
        return { sentRead: true, sent: [{ uid: '10003', state: 1 }, { uid: '10004', state: 1, pending: true }] };
    };
    h.deps.sendTravelInvite = async (uid) => {
        assert.equal(uid, '10003');
        return { status: 1 };
    };
    const flags = { ...DEFAULT_FLAGS, travel_auto_invite: true };
    const invited = await runTravelAutomation(flags, h.deps, { inviteOnly: true });
    assert.equal(invited.inviteWindow, true);
    assert.equal(invited.invited, 1);
    assert.deepEqual(h.calls, []);
    await runTravelAutomation(flags, h.deps, { inviteTimerActive: true });
    assert.equal(listReads, 1);
    inviteOpen = false;
    assert.equal((await runTravelAutomation(flags, h.deps, { inviteOnly: true })).inviteWindow, false);
    assert.equal(listReads, 1);
});

test('发送同游邀请前核对行程，排除自己和已发邀请的好友', async () => {
    const state = baseState({
        trip: { status: 1, dogId: '90031', beginTime: 1796980000, endTime: 1796983600, remainingSec: 3600 },
        invites: { inviteOpen: true, inviteDeadline: 1796983600 },
    });
    const h = harness(state);
    const sent = [];
    h.deps.getOwnUid = () => '10001';
    h.deps.getOnlinePeerIds = () => new Set(['10004']);
    let reads = 0;
    h.deps.getTravelInvites = async (which) => {
        assert.equal(which, 'sent');
        reads++;
        return { sent: [
            { uid: '10001', state: 1 },
            { uid: '10002', state: 1 },
            { uid: '10003', state: 1, pending: true },
            { uid: '10004', state: 1 },
        ] };
    };
    h.deps.sendTravelInvite = async (uid) => { sent.push(uid); return { status: 1 }; };
    const flags = { ...DEFAULT_FLAGS, travel_auto_invite: true };

    h.deps.getCurrentTravelTrip = async () => ({ trip: { ...state.trip, beginTime: 1796980001 } });
    await runTravelAutomation(flags, h.deps);
    assert.deepEqual(sent, []);
    assert.equal(reads, 1);

    h.deps.getCurrentTravelTrip = async () => state;
    await runTravelAutomation(flags, h.deps);
    assert.deepEqual(sent, ['10004', '10002']);
    assert.equal(reads, 2);

    h.deps.getTravelInvites = async () => ({ sentRead: false, sent: [{ uid: '10005', state: 1 }] });
    await runTravelAutomation(flags, h.deps);
    assert.deepEqual(sent, ['10004', '10002']);
});

test('优先邀请的好友失败后复核行程和窗口，再决定是否邀请下一位', async () => {
    const state = baseState({
        trip: { status: 1, dogId: '90031', beginTime: 1796980000, remainingSec: 3000 },
        invites: { inviteOpen: true },
    });
    for (const change of ['none', 'window', 'trip']) {
        const h = harness(state);
        const attempted = [];
        h.deps.getOnlinePeerIds = () => new Set(['10004']);
        h.deps.getTravelInvites = async () => ({ sentRead: true, sent: [
            { uid: '10002', state: 1 },
            { uid: '10004', state: 1 },
        ] });
        h.deps.getCurrentTravelTrip = async () => {
            if (attempted.length && change === 'window') return { ...state, invites: { inviteOpen: false } };
            if (attempted.length && change === 'trip') return { ...state, trip: { ...state.trip, beginTime: 1796980001 } };
            return state;
        };
        h.deps.sendTravelInvite = async (uid) => {
            attempted.push(uid);
            if (uid === '10004') throw new Error('好友正在旅行');
            return { status: 57 };
        };
        const result = await runTravelAutomation({ ...DEFAULT_FLAGS, travel_auto_invite: true }, h.deps, { inviteOnly: true });
        assert.deepEqual(attempted, change === 'none' ? ['10004', '10002'] : ['10004']);
        assert.equal(result.invited, change === 'none' ? 1 : 0);
        assert.equal(result.errors, 1);
    }
});

test('候选名单只挑已拥有且空闲的宠物，未勾选的高加成宠物不会抢占', async () => {
    const h = harness(baseState({ dogs: [
        dog(90001, { speedBonus: 1 }),
        dog(90003, { speedBonus: 3 }),
        dog(90021, { speedBonus: 5, resting: true }),
        dog(90031, { speedBonus: 9 }),
    ] }));
    await runTravelAutomation({ ...DEFAULT_FLAGS, travel_auto_dog_candidates: ['90001', '90003', '90021'] }, h.deps);
    assert.equal(h.calls.find(call => call.name === 'place-item').value.dogId, '90003');
});

test('跨账号应用不存在的固定或候选宠物时，按加成兜底并遵守换岗开关', async () => {
    for (const selection of [
        { travel_auto_dog_choice: '90021' },
        { travel_auto_dog_candidates: ['90021'] },
    ]) {
        const h = harness(baseState({
            guardDogId: '90031',
            dogs: [dog(90003, { speedBonus: 2 }), dog(90031, { speedBonus: 5, guarding: true })],
        }), {
            'withdraw-guard': cur => ({
                ...cur,
                guardDogId: '',
                dogs: cur.dogs.map(row => ({ ...row, guarding: false })),
            }),
        });
        await runTravelAutomation({ ...DEFAULT_FLAGS, travel_auto_guard_swap: false, ...selection }, h.deps);
        assert.ok(!h.names().includes('withdraw-guard'));
        assert.equal(h.calls.find(call => call.name === 'place-item').value.dogId, '90003');
        assert.ok(!h.names().includes('deploy-guard'));
    }
});

// ===== 选狗：守护中的狗循环到就收回，出发后补看护 =====

test('两只狗：高加点在休息、低加点在守护 → 收回守护狗让它出游（旧逻辑永远 no-dog）', async () => {
    // 2026-12-12 沐月-微信实测：比熊 休息剩余 477 分钟、牧羊犬 守护中，自动化天天 no-dog。
    const state = baseState({
        guardDogId: '90003',
        dogs: [
            dog(90031, { speed: 500, speedBonus: 5, resting: true, restRemainingSec: 477 * 60 }),
            dog(90003, { speed: 200, speedBonus: 2, guarding: true }),
        ],
        foods: [food(5, { owned: 1 })],
        toys: [],
    });
    const h = harness(state, {
        passState: () => ({ claimable: [] }),
        'withdraw-guard': cur => ({
            ...cur,
            guardDogId: '',
            dogs: cur.dogs.map(row => row.id === '90003' ? { ...row, guarding: false } : row),
        }),
        'place-item': cur => ({
            ...cur,
            dogs: cur.dogs.map(row => row.id === '90003' ? { ...row, busy: true, state: 2 } : row),
        }),
    });
    const result = await runTravelAutomation(DEFAULT_FLAGS, h.deps);
    assert.deepEqual(h.names(), ['withdraw-guard', 'place-item', 'deploy-guard']);
    assert.equal(result.trip, 1);
    assert.equal(h.calls.find(call => call.name === 'place-item').value.dogId, '90003');
    assert.ok(h.logs.some(row => /已收回守护中的/.test(row.message)));
    // 剩下那只虽然在休息，但休息中的狗可以看家（实网已验证），所以守护位不空着
    assert.equal(h.calls.find(call => call.name === 'deploy-guard').value.dogId, '90031');
    assert.equal(result.guard, 1);
});

test('守护狗加点高于后面的空闲狗：先收回守护狗出游，再让空闲狗看护', async () => {
    const state = baseState({
        guardDogId: '90021',
        dogs: [
            dog(90031, { speed: 500, speedBonus: 5, resting: true, restRemainingSec: 3600 }),
            dog(90021, { speed: 300, speedBonus: 3, guarding: true }),
            dog(90003, { speed: 200, speedBonus: 2 }),
        ],
        foods: [food(5, { owned: 1 })],
        toys: [],
    });
    const h = harness(state, {
        passState: () => ({ claimable: [] }),
        'withdraw-guard': cur => ({
            ...cur,
            guardDogId: '',
            dogs: cur.dogs.map(row => row.id === '90021' ? { ...row, guarding: false } : row),
        }),
        'place-item': cur => ({
            ...cur,
            dogs: cur.dogs.map(row => row.id === '90021' ? { ...row, busy: true, state: 2 } : row),
        }),
    });
    const result = await runTravelAutomation(DEFAULT_FLAGS, h.deps);
    assert.deepEqual(h.names(), ['withdraw-guard', 'place-item', 'deploy-guard']);
    assert.equal(h.calls.find(call => call.name === 'place-item').value.dogId, '90021', '按加点优先，不是跳过守护狗用低加点');
    // 看护按加点降序挑：休息中的高加点狗也能看家，优先用它而不是低加点的空闲狗
    assert.equal(h.calls.find(call => call.name === 'deploy-guard').value.dogId, '90031');
    assert.equal(result.guard, 1);
});

test('出发时农场本来没有守护犬：出游成功后自动让剩下的狗看护', async () => {
    const state = baseState({ guardDogId: '', foods: [food(5, { owned: 1 })], toys: [] });
    const h = harness(state, {
        passState: () => ({ claimable: [] }),
        'place-item': cur => ({
            ...cur,
            dogs: cur.dogs.map(row => row.id === '90031' ? { ...row, busy: true, state: 2 } : row),
        }),
    });
    const result = await runTravelAutomation(DEFAULT_FLAGS, h.deps);
    assert.deepEqual(h.names(), ['place-item', 'deploy-guard']);
    assert.equal(h.calls.find(call => call.name === 'deploy-guard').value.dogId, '90003');
    assert.equal(result.guard, 1);
});

test('换岗开关关闭：不收回守护狗、不自动补看护，用空闲的高加点狗出游', async () => {
    const state = baseState({
        guardDogId: '90003',
        dogs: [
            dog(90031, { speed: 500, speedBonus: 5 }),
            dog(90003, { speed: 200, speedBonus: 2, guarding: true }),
        ],
        foods: [food(5, { owned: 1 })],
        toys: [],
    });
    const h = harness(state, {
        passState: () => ({ claimable: [] }),
        'place-item': cur => ({
            ...cur,
            dogs: cur.dogs.map(row => row.id === '90031' ? { ...row, busy: true, state: 2 } : row),
        }),
    });
    await runTravelAutomation({ ...DEFAULT_FLAGS, travel_auto_guard_swap: false }, h.deps);
    assert.ok(!h.names().includes('withdraw-guard'));
    assert.ok(!h.names().includes('deploy-guard'));
    assert.equal(h.calls.find(call => call.name === 'place-item').value.dogId, '90031');
});

test('no-dog 日志列出每只狗的真实原因（休息 / 守护），不再只说休息', async () => {
    const state = baseState({
        guardDogId: '90003',
        dogs: [
            dog(90031, { speedBonus: 5, resting: true, restRemainingSec: 477 * 60 }),
            dog(90003, { speedBonus: 2, guarding: true }),
        ],
        toys: [],
    });
    const h = harness(state, { passState: () => ({ claimable: [] }) });
    await runTravelAutomation({ ...DEFAULT_FLAGS, travel_auto_guard_swap: false }, h.deps);
    const log = h.logs.find(row => /没有可出游的宠物犬/.test(row.message));
    assert.ok(log, '应当留下 no-dog 日志');
    assert.match(log.message, /狗90031 休息剩余 477 分钟/);
    assert.match(log.message, /狗90003 守护中/);
});

test('收回后的狗休息没结束：按新快照跳过它，改用下一只出游', async () => {
    // 实网现象：休息中的狗也能看护，所以「休息 + 守护」会同时出现；
    // 收回只解除守护，休息倒计时没走完的狗收回后依旧是休息中。
    const state = baseState({
        guardDogId: '90031',
        dogs: [
            dog(90031, { speedBonus: 5, guarding: true }),
            dog(90003, { speedBonus: 2 }),
        ],
        toys: [],
    });
    const h = harness(state, {
        passState: () => ({ claimable: [] }),
        'withdraw-guard': cur => ({
            ...cur,
            guardDogId: '',
            dogs: cur.dogs.map(row => String(row.id) === '90031'
                ? { ...row, guarding: false, resting: true, restRemainingSec: 3600 }
                : row),
        }),
    });
    await runTravelAutomation(DEFAULT_FLAGS, h.deps);
    assert.deepEqual(h.names(), ['withdraw-guard', 'place-item', 'deploy-guard'],
        '收回后它休息中不能出游，应换低加点的那只，再让它回去看护');
    assert.equal(h.calls.find(call => call.name === 'place-item').value.dogId, '90003');
    assert.equal(h.calls.find(call => call.name === 'deploy-guard').value.dogId, '90031');
    assert.ok(h.logs.some(row => /收回后仍不能出游（狗90031 休息剩余 60 分钟）/.test(row.message)));
});

test('收回后所有狗都不可出游：不出发，并把看守位恢复', async () => {
    const state = baseState({
        guardDogId: '90031',
        dogs: [
            dog(90031, { speedBonus: 5, guarding: true }),
            dog(90003, { speedBonus: 2, resting: true, restRemainingSec: 7200 }),
        ],
        toys: [],
    });
    const h = harness(state, {
        passState: () => ({ claimable: [] }),
        'withdraw-guard': cur => ({
            ...cur,
            guardDogId: '',
            dogs: cur.dogs.map(row => String(row.id) === '90031'
                ? { ...row, guarding: false, resting: true, restRemainingSec: 3600 }
                : row),
        }),
    });
    const result = await runTravelAutomation(DEFAULT_FLAGS, h.deps);
    assert.equal(result.trip, 0);
    assert.deepEqual(h.names(), ['withdraw-guard', 'deploy-guard'], '收回后没狗可出游，要把守护位还回去');
    assert.equal(h.calls.find(call => call.name === 'deploy-guard').value.dogId, '90031');
    assert.ok(h.logs.some(row => /已让「狗90031」恢复看护/.test(row.message)));
    const log = h.logs.find(row => /没有可出游的宠物犬/.test(row.message));
    assert.ok(log, '应当留下 no-dog 日志');
    assert.match(log.message, /狗90031 休息剩余 60 分钟/);
    assert.match(log.message, /狗90003 休息剩余 120 分钟/);
});

test('收回后另一只狗已变成旅行中：不拿收回前的旧快照出发', async () => {
    // refresh 回来的新快照里 90003 已在路上；旧实现继续 for 旧数组，会拿它再发一次出发
    const state = baseState({
        guardDogId: '90031',
        dogs: [
            dog(90031, { speedBonus: 5, guarding: true }),
            dog(90003, { speedBonus: 2 }),
        ],
        toys: [],
    });
    const h = harness(state, {
        passState: () => ({ claimable: [] }),
        'withdraw-guard': cur => ({
            ...cur,
            guardDogId: '',
            dogs: cur.dogs.map(row => String(row.id) === '90031'
                ? { ...row, guarding: false, resting: true, restRemainingSec: 3600 }
                : { ...row, busy: true, state: 2 }),
        }),
    });
    const result = await runTravelAutomation(DEFAULT_FLAGS, h.deps);
    assert.equal(result.trip, 0);
    assert.ok(!h.names().includes('place-item'), '不能拿过期快照里的空闲狗去出发');
    assert.deepEqual(h.names(), ['withdraw-guard', 'deploy-guard']);
});

test('自动出游返回当前行程结束和最近休息结束的复查时间', async () => {
    const ongoing = harness(baseState({
        trip: { remainingSec: 180 },
        dogs: [dog(90001, { busy: true }), dog(90002, { resting: true, restRemainingSec: 25 })],
    }));
    assert.equal((await runTravelAutomation(DEFAULT_FLAGS, ongoing.deps)).nextCheckSec, 180);

    const resting = harness(baseState({
        dogs: [dog(90001, { resting: true, restRemainingSec: 125 }), dog(90002, { resting: true, restRemainingSec: 60 })],
    }));
    assert.equal((await runTravelAutomation(DEFAULT_FLAGS, resting.deps)).nextCheckSec, 60);
});

test('旅行定时任务只激活满足条件的零星文创藏品，并限制重复读取', async () => {
    const { deps } = harness(baseState({ dogs: [] }));
    const mutations = [];
    let reads = 0;
    deps.collectionCheckState = { lastAt: -Infinity, activatedIds: new Set() };
    deps.getTravelCollectionItems = async () => {
        reads++;
        return [
            { id: 730011, name: '可激活', starLevel: 0, canUpgrade: true, nextStarCosts: [{ itemId: 730011, count: '1' }] },
            { id: 730012, name: '已点亮', starLevel: 1, activated: true, canUpgrade: true },
            { id: 730013, name: '未达成', starLevel: 0, canUpgrade: false },
        ];
    };
    deps.activateCollection = async (input) => {
        mutations.push(input);
        return { snapshot: {} };
    };
    const flags = { travel_auto_enabled: true };
    assert.equal((await runTravelAutomation(flags, deps)).collections, 1);
    assert.equal((await runTravelAutomation(flags, deps)).collections, 0);
    assert.equal(reads, 1);
    assert.deepEqual(mutations, [{
        collectionId: 730011, expectedStarLevel: 0, expectedCosts: [{ itemId: 730011, count: 1 }],
    }]);
    assert.deepEqual([...deps.collectionCheckState.activatedIds], ['730012', '730011']);
});

test('文创藏品激活失败后不记为点亮', async () => {
    const { deps } = harness(baseState({ dogs: [] }));
    deps.collectionCheckState = { lastAt: -Infinity, activatedIds: new Set() };
    deps.getTravelCollectionItems = async () => [{ id: 730011, name: '藏品', starLevel: 0, canUpgrade: true, nextStarCosts: [] }];
    deps.activateCollection = async () => { throw new Error('激活失败'); };
    const result = await runTravelAutomation({ travel_auto_enabled: true }, deps);
    assert.equal(result.collections, 0);
    assert.equal(result.errors, 1);
    assert.equal(deps.collectionCheckState.activatedIds.size, 0);
});
