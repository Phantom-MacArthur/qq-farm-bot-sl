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
        claimTravelSettle: async () => record('claim-settle', { ok: true }),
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
    assert.equal(canTravel(dogs[2]), false, '休息中');
    assert.equal(canTravel(dogs[4]), false, '旅行中');
    assert.equal(canTravel(dogs[5]), false, '未解锁');
    // state 已归 0 但休息倒计时还没走完，同样不能出游（真实抓包见 90003）
    assert.equal(canTravel(dog(90099, { restRemainingSec: 300 })), false);
    assert.equal(canGuard(dogs[0], '90031'), true);
    assert.equal(canGuard(dogs[0], '90001'), false, '不能让出游狗自己看护');
    assert.equal(canGuard(dogs[2], '90031'), false, '休息中的狗不能看护');

    assert.equal(isTraveling({ dogs: [dog(90031, { busy: true })], trip: {} }), true);
    assert.equal(isTraveling({ dogs: [dog(90031)], trip: { remainingSec: 1200 } }), true);
    assert.equal(isTraveling({ dogs: [dog(90031)], trip: { status: 2, remainingSec: 0 } }), false,
        'status 只是行程序号，不能当旅行中判据');
});

test('食物按已解锁的高等级优先，库存 0 只挑货币开关允许购买的那份', () => {
    const foods = [
        food(1, { owned: 3 }),
        food(5, { level: 5, unlockLevel: 21, currency: '钻石', shop: { goodsId: '30020', currency_id: '1004' } }),
        food(4, { level: 4, unlockLevel: 16, currency: '金币', shop: { goodsId: '30013', currency_id: '1001' } }),
        food(3, { level: 3, unlocked: false }),
    ];
    const state = { foods };
    // 默认只开金币：钻石的最高档不能买，落到 4 级金币食物
    assert.equal(pickTravelFood(state, DEFAULT_FLAGS).id, '4');
    // 开钻石后选最高档
    assert.equal(pickTravelFood(state, { ...DEFAULT_FLAGS, travel_auto_buy_allow_diamond: true }).id, '5');
    // 点券档位：只有打开点券才允许
    const coupon = food(6, { level: 6, currency: '点券', shop: { goodsId: '30030', currency_id: '1002' } });
    assert.equal(pickTravelFood({ foods: [...foods, coupon] }, DEFAULT_FLAGS).id, '4');
    assert.equal(pickTravelFood({ foods: [...foods, coupon] }, { ...DEFAULT_FLAGS, travel_auto_buy_allow_coupon: true }).id, '6');
    // 关掉购买：只从有库存的里挑
    assert.equal(pickTravelFood(state, { ...DEFAULT_FLAGS, travel_auto_buy_food: false }).id, '1');
    assert.equal(pickTravelFood({ foods: [food(5, { unlocked: false })] }, DEFAULT_FLAGS), null);
});

test('只有开启熊猫藏品优先、还有缺件且库存有绣花才携带', () => {
    const embroidery = toy(70110000, 1);
    const collections = [{ city: '熊猫基地', owned: false }];
    const state = { toys: [toy(70110004, 2, 5), embroidery], collections };
    const panda = { travel_auto_panda_collection: true };
    assert.equal(pickTravelToy(state, DEFAULT_FLAGS), null);
    assert.equal(pickTravelToy(state, panda), embroidery);
    assert.equal(pickTravelToy({ ...state, toys: [toy(70110000, 0), toy(70110004, 2)] }, panda), null);
    assert.equal(pickTravelToy({ ...state, collections: [{ city: '熊猫基地', owned: true }] }, panda), null);
    assert.equal(pickTravelToy({ toys: [embroidery] }, panda), null);
});

test('总开关与功能开关', () => {
    assert.equal(isTravelAutomationEnabled(DEFAULT_FLAGS), true);
    assert.equal(isTravelAutomationEnabled({ ...DEFAULT_FLAGS, travel_auto_enabled: false }), false);
    assert.equal(isTravelAutomationEnabled({ travel_auto_enabled: true }), false);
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

test('结算待领但领取开关关闭：不出发，避免服务端拒绝', async () => {
    const state = baseState({ settlePending: true, trip: { status: 1, settlePending: true } });
    const h = harness(state, { passState: () => ({ claimable: [] }) });
    await runTravelAutomation({ ...DEFAULT_FLAGS, travel_auto_claim_settle: false }, h.deps);
    assert.ok(!h.names().includes('claim-settle'));
    assert.ok(!h.names().includes('place-item'));
    assert.ok(h.logs.some(row => /游历结算待领取/.test(row.message)));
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

test('关闭总开关或自动出游开关：不发任何写请求', async () => {
    const h1 = harness(baseState());
    const off = await runTravelAutomation({ ...DEFAULT_FLAGS, travel_auto_enabled: false }, h1.deps);
    assert.equal(off.skipped, true);
    assert.deepEqual(h1.names(), []);

    const h2 = harness(baseState(), { passState: () => ({ claimable: [] }) });
    await runTravelAutomation({ ...DEFAULT_FLAGS, travel_auto_start_trip: false }, h2.deps);
    assert.deepEqual(h2.names(), []);
});

test('战令进阶已解锁时跳过无法区分奖励档位的批量领取', async () => {
    const h = harness(baseState(), { passState: () => ({ unlocked: true, claimable: [1, 2] }) });
    await runTravelAutomation(DEFAULT_FLAGS, h.deps);
    assert.ok(!h.names().includes('claim-pass'));
});

test('指定食物不会回退，金币粮策略不消耗库存钻石粮，指定玩具按库存携带', () => {
    const gold = food(1, { currency: '金币', owned: 2 });
    const diamond = food(2, { currency: '钻石', level: 2, owned: 2 });
    const state = { foods: [gold, diamond], toys: [toy(70110004, 2), toy(70110000, 3)] };
    assert.equal(pickTravelFood(state, { travel_auto_food_choice: 'gold' }), gold);
    assert.equal(pickTravelFood(state, { travel_auto_food_choice: '2' }), diamond);
    assert.equal(pickTravelFood(state, { travel_auto_food_choice: '3' }), null);
    assert.equal(pickTravelToy(state, { travel_auto_toy_choice: '70110004' }), state.toys[0]);
    assert.equal(pickTravelToy(state, { travel_auto_toy_choice: '70110000' }), null);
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

test('零氪按缺卡城市权重用粮，钻石粮只使用已有库存', () => {
    const cities = [
        { id: 'main', cards: [{ owned: true }] },
        { id: 'side', cards: [{ owned: false }] },
    ];
    const gold = food(1, { cityWeights: { main: 70, side: 30 } });
    const diamond = food(2, {
        currency: '钻石',
        shop: { goodsId: '30002', currencyId: '1004' },
        cityWeights: { main: 30, side: 70 },
    });
    const flags = { ...DEFAULT_FLAGS, travel_auto_food_choice: 'collection', travel_auto_buy_allow_diamond: true };
    assert.equal(pickTravelFood({ foods: [gold, diamond], cities }, flags), gold);
    const gifted = { ...diamond, owned: 1 };
    assert.equal(pickTravelFood({ foods: [gold, gifted], cities }, flags), gifted);
});

test('自动出发优先用已登录账号的邀请凭据结伴', async () => {
    const h = harness(baseState({ invites: { received: [
        { uid: '10001', state: 1, inviteCode: 'friend' },
        { uid: '10002', state: 1, inviteCode: 'peer' },
    ] } }));
    h.deps.getOnlinePeerIds = () => ['10002'];
    await runTravelAutomation({ ...DEFAULT_FLAGS, travel_auto_coop: true }, h.deps);
    const trip = h.calls.find(call => call.name === 'place-item').value;
    assert.equal(trip.companionUid, '10002');
    assert.equal(trip.inviteCode, 'peer');
});

test('已登录账号不可邀请时邀请普通好友，同一轮旅行不重复邀请', async () => {
    const h = harness(baseState({
        trip: { status: 1, beginTime: 1796980000, endTime: 1796983600, remainingSec: 3600 },
        invites: { inviteOpen: true, inviteDeadline: 1796983600, sent: [
            { uid: '10002', state: 3 },
            { uid: '10001', state: 1, invitedAt: 1796980001 },
        ] },
    }));
    const sent = [];
    h.deps.getOnlinePeerIds = () => ['10002'];
    h.deps.invitedTrips = new Set();
    h.deps.sendTravelInvite = async (uid) => { sent.push(uid); return { status: 1 }; };
    const flags = { ...DEFAULT_FLAGS, travel_auto_coop: true };
    await runTravelAutomation(flags, h.deps);
    await runTravelAutomation(flags, h.deps);
    assert.deepEqual(sent, ['10001']);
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

test('跨账号应用不存在的固定或候选宠物时，按加成兜底并允许换岗', async () => {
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
        assert.ok(h.names().includes('withdraw-guard'));
        assert.equal(h.calls.find(call => call.name === 'place-item').value.dogId, '90031');
        assert.equal(h.calls.find(call => call.name === 'deploy-guard').value.dogId, '90003');
    }
});
