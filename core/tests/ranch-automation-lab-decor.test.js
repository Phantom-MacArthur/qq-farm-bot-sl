const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const { createRequire } = require('node:module');

function harness(cans = []) {
    const buckets = { 7003: 0, 7004: 0 };
    const clock = { now: 1_000_000 };
    const auto = { ranch_lab_auto: true, ranch_decor_place: true, ranch_decor_gift: true, ranch_check_minutes: 5 };
    const quotes = [];
    const writes = [];
    const labState = { used: 0, blockAfterThree: false };
    const decorState = {
        placed: [{ slot: 1, name: '火鸡', pendingGifts: 2, nextDropAtMs: 0 }],
        available: [{ uid: 10, tier: 1, score: 100 }, { uid: 11, tier: 3, score: 300 }],
        limit: 3,
    };
    const shineByAnimal = { 60005: 67005, 60004: 67004, 60002: 67002 };
    const plan = [60005, 60005, 60005, 60005, 60004, 60002].map(id => ({ id, shineItemId: shineByAnimal[id] }));
    const raw = { cells: { facilities: [] }, bag: {} };
    const filename = require.resolve('../dist/services/ranch/automation');
    const realRequire = createRequire(filename);
    const modules = {
        '../../models/store': { getAutomation: () => auto },
        './transport': { isUnlocked: () => true, inScene: fn => fn({}) },
        './state': { loadRaw: async () => raw, snapshot: () => ({ facilities: [], serverTime: clock.now }), inventory: () => cans, balance: (_, id) => ({ total: buckets[id] ?? 50, locked: 0 }), shedAwaitingActivation: () => null },
        './lab': {
            labFacility: () => null,
            getLabInfo: async () => ({
                active: true, remaining: 6 - labState.used,
                freeUsed: Math.min(3, labState.used), paidUsed: Math.max(0, labState.used - 3),
                freeTotal: 3, paidTotal: 3, resetTimeMs: 111, animals: [],
            }),
            buildLabAutoPlan: () => plan,
        },
        './decor': {
            getRanchDecorPanel: async () => ({
                limit: decorState.limit,
                placedCount: decorState.placed.length,
                placed: decorState.placed.map(entry => ({ ...entry })),
                available: decorState.available.map(entry => ({ ...entry })),
            }),
            sortPlaceCandidates: available => [...available].sort((a, b) => b.tier - a.tier || b.score - a.score),
        },
        './actions': {
            prepareAction: async (action, input) => {
                quotes.push({ action, input });
                if (action === 'useCan') throw Object.assign(new Error('罐头容器已达到上限'), { code: 1003002 });
                if (action === 'research') {
                    if (labState.blockAfterThree && labState.used === 3)
                        throw Object.assign(new Error('点券不足'), { code: 'INSUFFICIENT_BALANCE' });
                    return { expected: {}, label: `研究${input.animalId}`, costItems: [], rewards: [{ id: shineByAnimal[input.animalId], count: '1' }], skipped: false, count: 1 };
                }
                if (action === 'placeDecor')
                    return { expected: {}, label: `放置${input.uid}`, costItems: [], rewards: [], skipped: false, count: 1 };
                if (action === 'claimDecorReward')
                    return { expected: {}, label: `领取${input.slot}`, costItems: [], rewards: [{ id: 300001, count: '2' }], skipped: false, count: 1 };
                return { expected: {}, label: action, costItems: [], rewards: [], skipped: true, count: 0 };
            },
            operate: async (action, input) => {
                writes.push({ action, ...input });
                if (action === 'research') labState.used++;
                if (action === 'placeDecor') {
                    const uid = Number(input.uid);
                    const picked = decorState.available.find(entry => entry.uid === uid);
                    decorState.available = decorState.available.filter(entry => entry.uid !== uid);
                    decorState.placed.push({ slot: decorState.placed.length + 1, name: '闪耀动物', uid, tier: picked?.tier, pendingGifts: 0 });
                }
                if (action === 'claimDecorReward') {
                    const entry = decorState.placed.find(row => row.slot === input.slot);
                    if (entry) entry.pendingGifts = 0;
                }
                return { status: 'confirmed', costs: [], rewards: [], notice: '' };
            },
        },
        './context': { getAmbientSendContext: () => null, runWithSendContext: (_context, fn) => fn() },
        './daily': { markTasksChanged() {} },
        './friends': { getInteractionQuotaResetAt: () => 0 },
        '../../utils/utils': { log: (...args) => logs.push(args), getServerTimeSec: () => clock.now / 1000, randomDelay: async () => {} },
    };
    const logs = [];
    const module = { exports: {} };
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
        module, exports: module.exports, process: { env: { FARM_ACCOUNT_ID: '1' } },
        Date: class extends Date { static now() { return clock.now; } },
        require: key => Object.hasOwn(modules, key) ? modules[key] : realRequire(key),
    }, { filename });
    return { clock, auto, buckets, quotes, writes, routine: module.exports, decorState, labState, logs };
}

test('牧场自动化：每周培育方案、自动放置和领取闪耀礼包按开关顺序执行', async () => {
    const h = harness();
    await h.routine.run();
    assert.deepEqual(h.writes.filter(row => row.action === 'research').map(row => row.animalId), [60005, 60005, 60005, 60005, 60004, 60002], JSON.stringify(h.logs));
    assert.deepEqual(h.writes.filter(row => row.action === 'placeDecor').map(row => row.uid), [11, 10]);
    assert.deepEqual(h.writes.filter(row => row.action === 'claimDecorReward').map(row => row.slot), [1]);
    assert.equal(h.decorState.placed.length, 3);
});

test('牧场自动化：松果或点券不足时只跳过当前培育，不阻塞同轮其他任务，下次巡查继续补完', async () => {
    const h = harness();
    h.labState.blockAfterThree = true;
    await h.routine.run();
    assert.deepEqual(h.writes.filter(row => row.action === 'research').map(row => row.animalId), [60005, 60005, 60005]);
    // 同轮装扮任务没有因为培育余额不足被跳过。
    assert.deepEqual(h.writes.filter(row => row.action === 'placeDecor').map(row => row.uid), [11, 10]);
    assert.deepEqual(h.writes.filter(row => row.action === 'claimDecorReward').map(row => row.slot), [1]);
    assert.ok(h.logs.some(args => String(args[1] || '').includes('暂未执行')));

    // 下一轮牧场巡查（资源补足后）从第 4 步继续，不重复前 3 次。
    h.labState.blockAfterThree = false;
    h.clock.now = h.routine.getRoutineState().nextCheckAt;
    await h.routine.run();
    assert.deepEqual(h.writes.filter(row => row.action === 'research').map(row => row.animalId), [60005, 60005, 60005, 60005, 60004, 60002]);
    assert.equal(h.writes.filter(row => row.action === 'research').length, 6);
    assert.equal(h.labState.used, 6);
    assert.equal(h.decorState.placed.length, 3);
});

test('牧场自动化：新功能开关关闭时不发起培育、放置和领取', async () => {
    const h = harness();
    h.auto.ranch_lab_auto = false;
    h.auto.ranch_decor_place = false;
    h.auto.ranch_decor_gift = false;
    await h.routine.run();
    assert.deepEqual(h.writes, []);
    assert.deepEqual(h.quotes, []);
});
test('桶满按桶跨轮跳过，同类不同堆栈不重试，消耗后按剩余容量恢复', async () => {
    const h = harness([80021, 80021, 80031].map((id, i) => ({
        uid: String(i + 1), id, count: '50', can: { speed_up_secs: 3600 },
    })));
    Object.assign(h.auto, { ranch_lab_auto: false, ranch_decor_place: false, ranch_decor_gift: false, ranch_fill_cans: true });
    h.buckets[7003] = 3596399;
    const calls = () => h.quotes.filter(row => row.action === 'useCan').map(row => [row.input.uid, row.input.count]);
    await h.routine.run();
    assert.deepEqual(calls(), [['1', 1], ['3', 50]], JSON.stringify(h.logs));
    h.clock.now = h.routine.getRoutineState().nextCheckAt;
    await h.routine.run();
    assert.equal(calls().length, 2);
    h.buckets[7003] -= 3600;
    h.clock.now = h.routine.getRoutineState().nextCheckAt;
    await h.routine.run();
    assert.deepEqual(calls().slice(2), [['1', 2]]);
});
