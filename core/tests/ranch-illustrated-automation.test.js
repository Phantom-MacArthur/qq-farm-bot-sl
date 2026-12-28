const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const HOUR_MS = 60 * 60_000;

function harness(labState = 1, shedState = 1) {
    const clock = { now: 1_000_000, sceneEntries: 0 };
    const auto = { ranch_illustrated: true, ranch_check_minutes: 30 };
    const quotes = [];
    const ownQuotes = [];
    const writes = [];
    const errors = [];
    const checks = new Map();
    const growthChecks = [];
    const dailyChecks = [];
    const facility = { module_type: 10, facility_id: 8001001, state: labState, instance_id: 123 };
    const shed = { module_type: 7, facility_id: 6002001, state: shedState, instance_id: 456 };
    const raw = { cells: { facilities: [facility, shed] }, bag: {} };
    const shedWrites = [];
    const labWrites = [];
    const filename = require.resolve('../dist/services/ranch/automation');
    const realRequire = createRequire(filename);
    const modules = {
        '../../models/store': { getAutomation: () => auto },
        './transport': { isUnlocked: () => true, inScene: fn => { clock.sceneEntries++; return fn({}); } },
        './state': {
            loadRaw: async () => raw, snapshot: () => ({ facilities: [], serverTime: clock.now }),
            inventory: () => [], isPendingLab: row => row.state === 3,
            isPendingShed: row => row.module_type === 7 && row.state === 3,
            shedAwaitingActivation: () => shed.state === 3 && (clock.shedLevel ?? 21) >= 21 ? shed : undefined,
            balance: () => ({ total: clock.labLevel ?? 26 }),
        },
        './model': { ...realRequire('./model'), levelInfo: level => ({ level }) },
        './lab': {
            ...realRequire('./lab'),
            getLabInfo: async () => ({ active: facility.state === 1, remaining: 1, freeTotal: 1, animals: [{ id: 60002, shineItemId: 70002 }] }),
            buildLabAutoPlan: animals => animals,
        },
        './actions': {
            prepareAction: async (action, input) => {
                if (action === 'clean' && clock.cleanPending) return { label: action, expected: {} };
                if (action === 'activateFacility' || action === 'research')
                    return { label: action, expected: {}, costItems: [], rewards: [{ id: 70002 }] };
                if (action === 'activateShed')
                    return { label: action, expected: {}, costItems: clock.shedCosts || [], rewards: [] };
                if (action !== 'claimIllustrated') {
                    ownQuotes.push(action);
                    return { label: action, skipped: true };
                }
                quotes.push(input.kind);
                if (input.kind === 'normal') clock.now += clock.normalCheckDelay || 0;
                if (clock.disableDuringQuote) auto.ranch_illustrated = false;
                return { expected: {}, label: '图鉴', costItems: [], skipped: !!clock.emptyBooks };
            },
            operate: async (action, input) => {
                if (action === 'clean' && clock.cleanPending) {
                    clock.cleanPending = false;
                    return { status: 'confirmed' };
                }
                if (action === 'activateShed') {
                    shedWrites.push(input.facilityId);
                    shed.state = 1;
                    return { status: 'confirmed' };
                }
                if (action === 'activateFacility' || action === 'research') {
                    labWrites.push(action);
                    if (action === 'activateFacility') facility.state = 1;
                    return { status: 'confirmed' };
                }
                // Model the existing persistent action guard: subsequent quotes must not resend.
                if (clock.pending) throw Object.assign(new Error('pending'), { code: 'PENDING_CONFIRMATION' });
                writes.push(input.kind);
                if (clock.unknown) { clock.pending = true; throw Object.assign(new Error('unknown'), { outcomeUnknown: true }); }
                return { status: 'confirmed' };
            },
        },
        './context': { getAmbientSendContext: () => null, runWithSendContext: (_context, fn) => fn() },
        './daily': {
            areDailyTasksDone: () => !!clock.dailyTasksDone,
            claimTasks: async canClaim => dailyChecks.push(canClaim()),
            checkGrowthTasks: async canClaim => {
                growthChecks.push(canClaim());
            },
        },
        '../daily-completion': {
            REWARD_CHECK_INTERVAL_MS: HOUR_MS,
            getLastRewardCheckAt: key => checks.get(key) || 0,
            recordRewardCheck: key => checks.set(key, clock.now),
        },
        './friends': { getInteractionQuotaResetAt: () => 0 },
        '../../utils/utils': { log: (...args) => errors.push(args), getServerTimeSec: () => clock.now / 1000 },
    };
    const module = { exports: {} };
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
        module, exports: module.exports, process: { env: { FARM_ACCOUNT_ID: '1' } },
        Date: class extends Date { static now() { return clock.now; } },
        require: key => Object.hasOwn(modules, key) ? modules[key] : realRequire(key),
    }, { filename });
    module.exports.noteRanchFacilities([facility, shed]);
    return { clock, auto, quotes, ownQuotes, writes, labWrites, shedWrites, facility, shed, errors, growthChecks, dailyChecks, routine: module.exports };
}

test('pasture patrol automatically unlocks a pending shed at level 21 with facility automation off', async () => {
    const h = harness(1, 3);
    Object.assign(h.auto, { ranch_illustrated: false, ranch_facilities_enabled: false, ranch_activate_shed: false });
    h.clock.shedLevel = 20;
    await h.routine.run();
    assert.deepEqual(h.shedWrites, []);

    h.clock.now = h.routine.getRoutineState().nextCheckAt;
    h.clock.shedLevel = 21;
    await h.routine.run();
    assert.equal(h.shedWrites.length, 1);
    assert.equal(h.routine.getRoutineState().nextCheckAt, Infinity);
});

test('disabled task rewards do not run during normal patrols or book checks', async () => {
    const h = harness();
    h.auto.ranch_illustrated = false;
    assert.equal(h.routine.getRoutineState().nextCheckAt, Infinity);
    await h.routine.run();
    assert.equal(h.clock.sceneEntries, 0);

    h.auto.ranch_illustrated = true;
    await h.routine.run();
    assert.equal(h.clock.sceneEntries, 1);
    assert.deepEqual(h.growthChecks, []);

    h.auto.ranch_clean = true;
    await h.routine.run();
    assert.equal(h.clock.sceneEntries, 2);
    assert.deepEqual(h.growthChecks, []);
    h.clock.now += 60_000;
    assert.ok(h.routine.getRoutineState().nextCheckAt > h.clock.now);
    await h.routine.run();
    assert.equal(h.clock.sceneEntries, 2);
    h.clock.now = h.routine.getRoutineState().nextCheckAt;
    await h.routine.run();
    assert.equal(h.clock.sceneEntries, 3);
    assert.deepEqual(h.growthChecks, []);
});

test('task rewards run hourly and skip daily claims after completion', async () => {
    const h = harness();
    h.auto.ranch_task = true;
    h.auto.ranch_illustrated = false;
    assert.ok(h.routine.getRoutineState().nextCheckAt <= h.clock.now);
    await h.routine.run();
    assert.equal(h.clock.sceneEntries, 1);
    assert.deepEqual(h.dailyChecks, [true]);
    assert.deepEqual(h.growthChecks, [true]);
    h.clock.now += HOUR_MS - 1;
    assert.equal(h.routine.getRoutineState().nextCheckAt, h.clock.now + 1);
    await h.routine.run();
    assert.equal(h.clock.sceneEntries, 1);
    h.clock.dailyTasksDone = true;
    h.clock.now += 1;
    await h.routine.run();
    assert.deepEqual(h.dailyChecks, [true]);
    assert.deepEqual(h.growthChecks, [true, true]);
});

test('confirmed ranch cleanup checks daily rewards on the same patrol during hourly cooldown', async () => {
    const h = harness();
    Object.assign(h.auto, { ranch_task: true, ranch_illustrated: false });
    await h.routine.run();
    assert.deepEqual(h.dailyChecks, [true]);

    h.auto.ranch_clean = true;
    h.clock.cleanPending = true;
    await h.routine.run();
    assert.equal(h.clock.cleanPending, false);
    assert.deepEqual(h.dailyChecks, [true, true]);
});

test('checks all ranch books on startup and hourly even after a claim', async () => {
    const h = harness();
    assert.equal(h.routine.getRoutineState().doneToday, false);
    await h.routine.run();
    assert.deepEqual(h.writes, ['normal', 'giant', 'shiny']);
    assert.equal(h.errors.some(args => args[2]?.result === 'error'), false);
    h.clock.now += HOUR_MS - 1;
    h.routine.resetSchedule();
    h.routine.noteRanchFacilities([h.facility, h.shed]);
    assert.equal(h.routine.getRoutineState().doneToday, true);
    assert.equal(h.routine.getRoutineState().nextCheckAt, h.clock.now + 1);
    await h.routine.run();
    assert.equal(h.writes.length, 3);
    h.clock.now++;
    assert.equal(h.routine.getRoutineState().doneToday, false);
    await h.routine.run();
    assert.deepEqual(h.writes, ['normal', 'giant', 'shiny', 'normal', 'giant', 'shiny']);
});

test('free lab activation runs at level 26 independently of the cultivation switch', async () => {
    for (const cultivationEnabled of [false, true]) {
        const h = harness(3);
        h.auto.ranch_illustrated = false;
        h.auto.ranch_lab_auto = cultivationEnabled;
        h.clock.labLevel = 25;
        await h.routine.run();
        assert.deepEqual(h.labWrites, []);
        h.clock.labLevel = 26;
        h.clock.now = h.routine.getRoutineState().nextCheckAt;
        await h.routine.run();
        assert.deepEqual(h.labWrites, cultivationEnabled ? ['activateFacility', 'research'] : ['activateFacility']);
    }
});

test('an hourly book check leaves the thirty-minute own patrol schedule intact', async () => {
    const h = harness();
    h.auto.ranch_clean = true;
    h.clock.emptyBooks = true;
    const start = h.clock.now;
    await h.routine.run();
    assert.deepEqual(h.ownQuotes, ['clean']);
    h.clock.now = start + 30 * 60_000 + 1;
    await h.routine.run();
    assert.deepEqual(h.quotes, ['normal', 'giant', 'shiny']);
    assert.deepEqual(h.ownQuotes, ['clean', 'clean']);
    h.clock.now = start + HOUR_MS;
    await h.routine.run();
    assert.deepEqual(h.quotes, ['normal', 'giant', 'shiny', 'normal', 'giant', 'shiny']);
    assert.deepEqual(h.ownQuotes, ['clean', 'clean']);
});

test('yielding after one book preserves the other book check', async () => {
    const h = harness();
    h.clock.emptyBooks = true;
    h.clock.normalCheckDelay = 5001;
    await h.routine.run();
    assert.deepEqual(h.quotes, ['normal']);
    h.clock.now += 20_000;
    await h.routine.run();
    assert.deepEqual(h.quotes, ['normal', 'giant', 'shiny']);
});

test('disabled ranch switch and disabled-during-quote guard prevent writes', async () => {
    const h = harness(); h.auto.ranch_illustrated = false;
    await h.routine.run(); assert.deepEqual(h.quotes, []);
    h.auto.ranch_illustrated = true; h.clock.disableDuringQuote = true;
    await h.routine.run(); assert.deepEqual(h.writes, []);
});

test('unknown result remains guarded on the next periodic check', async () => {
    const h = harness(); h.clock.unknown = true;
    await h.routine.run(); assert.deepEqual(h.writes, ['normal']);
    h.clock.now += 10 * 60_000;
    await h.routine.run(); assert.deepEqual(h.writes, ['normal']);
    assert.deepEqual(h.quotes, ['normal', 'giant', 'shiny']);
    h.clock.now += 50 * 60_000;
    await h.routine.run(); assert.deepEqual(h.writes, ['normal']);
    assert.deepEqual(h.quotes, ['normal', 'giant', 'shiny', 'normal', 'giant', 'shiny']);
    assert.equal(h.clock.pending, true);
});

function benefitHarness(goodsList) {
    const filename = require.resolve('../dist/services/ranch/daily-benefit');
    const realRequire = createRequire(filename);
    const buys = [];
    const modules = {
        './transport': {
            rpc: async (route, input) => {
                if (route === 'canShop') return { goods_list: goodsList };
                if (route === 'buyCan') {
                    buys.push(input);
                    return {
                        success: true,
                        goods_id: input.goods_id,
                        reward_items: [{ id: 80021, count: 5 }],
                        purchase_limit: { limit_type: 1, bought_count: 1 },
                    };
                }
                throw new Error(route);
            },
            inScene: fn => fn({}),
        },
        './model': {
            quantity: value => String(value ?? ''),
            itemDto: item => ({ id: String(item?.id ?? ''), count: String(item?.count ?? '') }),
            signature: items => JSON.stringify((items || []).map(item => [String(item?.id), String(item?.count)])),
            error: (code, message) => Object.assign(new Error(message), { code }),
        },
        './operation-state': {
            forCurrentAccount: () => ({
                withLock: fn => fn(),
                spend: (_quote, fn) => fn(),
            }),
        },
        './daily-share': { getState: () => ({ dateKey: '2026-12-07' }) },
    };
    const module = { exports: {} };
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
        module, exports: module.exports,
        require: key => Object.hasOwn(modules, key) ? modules[key] : realRequire(key),
    }, { filename });
    return { benefit: module.exports, buys };
}

function dailyGift(goodsId) {
    return {
        goods_id: goodsId,
        name: '每日福利',
        is_free: true,
        price: { id: 1004, count: 0 },
        purchase_limit: { limit_type: 1, limit_count: 1, bought_count: 0 },
        is_available: true,
        is_owned: false,
        ad_only: false,
        share: { share_only: false },
        reward_items: [{ id: 80021, count: 5 }],
    };
}

test('牧场每日福利：现网 goods_id=2013 可识别并按 2013 领取', async () => {
    const h = benefitHarness([dailyGift('2013'), dailyGift('2002')]);
    const state = await h.benefit.read();
    assert.equal(state.goodsId, '2013');
    assert.equal(state.available, true);
    assert.equal(state.reason, '');
    const claimed = await h.benefit.claim();
    assert.equal(claimed.claimed, true);
    assert.deepEqual(h.buys.map(buy => [buy.goods_id, buy.count]), [['2013', 1]]);
});

test('牧场每日福利：列表只有已下线的 2001 时不识别，也不发购买请求', async () => {
    const h = benefitHarness([dailyGift('2001')]);
    const state = await h.benefit.read();
    assert.equal(state.hasGift, false);
    assert.equal(state.available, false);
    const claimed = await h.benefit.claim();
    assert.equal(claimed.skipped, true);
    assert.deepEqual(h.buys, []);
});

test('牧场每日福利：找不到商品时日志只提示 2013，不再提及 2001', async () => {
    const h = benefitHarness([dailyGift('2002')]);
    const state = await h.benefit.read();
    assert.match(state.reason, /goods_id=2013/);
    assert.doesNotMatch(state.reason, /2001/);
    assert.equal(state.available, false);
});

function bookHarness(claimed) {
    const filename = require.resolve('../dist/services/ranch/book');
    const realRequire = createRequire(filename);
    const replies = [];
    const modules = {
        './transport': { rpc: async (route, input) => {
            replies.push(route);
            if (route === 'claimWeight') return { claimed_ids: [input.id], rewards: [{ id: 1002, count: 300 }] };
            if (route === 'weightBook') return { levels: [{ id: 1, claimed }] };
            throw new Error(route);
        } },
        './model': { mutationMap: new Map(), quantity: String, signature: JSON.stringify,
            error: (code, message) => Object.assign(new Error(message), { code }) },
    };
    const module = { exports: {} };
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
        module, exports: module.exports,
        require: key => Object.hasOwn(modules, key) ? modules[key] : realRequire(key),
    }, { filename });
    return { book: module.exports, replies };
}
const plan = { kind: 'giant', ids: [1], count: 1, levels: [{ id: 1, rewards: [{ id: 1002, count: 300 }] }] };

test('giant claim requires matching rewards and a claimed readback', async () => {
    const h = bookHarness(true);
    assert.equal((await h.book.claimBook(plan)).completed, 1);
    assert.deepEqual(h.replies, ['claimWeight', 'weightBook']);
    await assert.rejects(bookHarness(false).book.claimBook(plan), { code: 'RANCH_RESULT_UNKNOWN' });
});
