const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');

const { runExclusiveAutomationTask } = require('../dist/services/automation-lock');
const noop = () => {};

function load(name, modules, expose = '', globals = {}) {
    const filename = path.resolve(__dirname, '../dist', `${name}.js`);
    const module = { exports: {} };
    return vm.runInNewContext(`${fs.readFileSync(filename, 'utf8')}\n${expose || 'module.exports'}`, {
        ...globals, module, exports: module.exports, process: { env: {}, on: noop },
        require: id => modules[id] || (id.endsWith('.json') ? require(path.resolve(path.dirname(filename), id)) : {}),
    }, { filename });
}

const hour = 60 * 60_000;

function workerHarness(clock = { at: 100_000 }, ledger = { at: 0 }) {
    const timers = new Map();
    const checks = [];
    const record = key => async () => checks.push(key);
    const automation = {
        farm_illustrated: true, farm_email_rewards: true, farm_daily_share: true,
        farm_month_card_gift: true, farm_free_gifts: true, farm_vip_gift: true,
        task: true, fertilizer_gift: true,
    };
    const worker = load('core/worker', {
        '../models/store': { getAutomation: () => automation },
        '../services/daily-stagger': { getDailyStaggerUntilMs: () => 0 },
        '../services/daily-completion': {
            REWARD_CHECK_INTERVAL_MS: hour,
            getLastRewardCheckAt: () => ledger.at,
            recordRewardCheck: (_key, at) => { ledger.at = at; },
        },
        '../services/automation-lock': { runExclusiveAutomationTask },
        '../services/farm-activity-events': { farmActivityEvents: new EventEmitter() },
        '../services/farm-illustrated-rewards': { claimFarmIllustratedRewards: async canContinue => {
            if (canContinue()) checks.push('illustrated');
        } },
        '../services/illustrated': { clearIllustratedNew: async type => checks.push(`read:${type}`) },
        '../services/ranch/transport': { isUnlocked: () => true },
        '../services/ranch/book': { clearGiantBookNew: record('read:giant') },
        '../services/email': { checkAndClaimEmails: record('email') },
        '../services/warehouse': {
            openFertilizerGiftPacksSilently: record('fertilizer'),
            openCharitySettlementGiftPacksSilently: record('charity'),
        },
        '../services/share': { checkDailyShareStatus: record('share') },
        '../services/monthcard': { performDailyMonthCardGift: record('month') },
        '../services/mall': { buyFreeGifts: record('free') },
        '../services/qqvip': { performDailyVipGift: record('vip') },
        '../services/task': { checkAndClaimTasks: record('task') },
        '../services/scheduler': { createScheduler: () => ({
            clear: name => timers.delete(name),
            setTimeoutTask: (name, delay, callback) => timers.set(name, { at: clock.at + delay, callback }),
        }) },
        '../services/status': { setRecordGoldExpHook: noop },
        '../utils/network': { networkEvents: new EventEmitter() },
        '../utils/request-context': { runWithRequestClass: (_name, fn) => fn() },
        '../utils/utils': { setLogHook: noop, logWarn: error => assert.fail(error) },
    }, `({
        start() { loginReady = true; unifiedSchedulerRunning = true; runtimeGeneration++; },
        stop() { loginReady = false; runtimeGeneration++; },
        check: () => runFarmRewardChecks(() => loginReady),
        schedule: scheduleFarmRewardChecks,
    })`, { Date: { now: () => clock.at } });
    worker.start();
    function nextTimer() {
        return timers.get('farm_reward_checks');
    }
    async function fire() {
        const timer = nextTimer();
        assert.ok(timer && timer.at <= clock.at);
        timers.delete('farm_reward_checks');
        await timer.callback();
    }
    return { ...worker, automation, checks, clock, ledger, nextTimer, fire };
}

test('farm reward checks share a one-hour schedule and do not repeat after restart', async () => {
    const first = workerHarness();
    await first.check();
    const expected = ['email', 'charity', 'share', 'month', 'free', 'vip', 'illustrated', 'task',
        'read:1', 'read:2', 'read:giant'];
    assert.deepEqual(first.checks, expected);
    first.clock.at += hour - 1;
    const restarted = workerHarness(first.clock, first.ledger);
    await restarted.check();
    assert.deepEqual(restarted.checks, []);
    restarted.schedule();
    assert.equal(restarted.nextTimer().at, first.clock.at + 1);
    first.clock.at++;
    await restarted.fire();
    assert.deepEqual(restarted.checks, expected);
    assert.equal(restarted.nextTimer().at, first.clock.at + hour);
});

test('illustrated entries are marked read on the hourly timer with reward switches off', async () => {
    const h = workerHarness();
    for (const key of Object.keys(h.automation)) h.automation[key] = false;
    h.schedule();
    await h.fire();
    assert.deepEqual(h.checks, ['read:1', 'read:2', 'read:giant']);
    assert.equal(h.nextTimer().at, h.clock.at + hour);
});

test('a reward check queued for an earlier connection sends no requests', async () => {
    const h = workerHarness();
    h.schedule();
    let queued;
    await runExclusiveAutomationTask('pending_action', async () => {
        queued = h.fire();
        h.stop();
        h.start();
    });
    await queued;
    assert.deepEqual(h.checks, []);
    assert.equal(h.ledger.at, 0);
    assert.equal(h.nextTimer(), undefined);
});

test('farm task rewards skip already claimed daily tasks while growth can still advance', async () => {
    const completed = new Set();
    const claims = [];
    const task = (id, progress, task_type) => ({ id, progress, total_progress: 1, task_type, is_unlocked: true });
    let thirdProgress = 0;
    let growth = [];
    let reads = 0;
    const codec = { create: value => value, encode: value => ({ finish: () => value }), decode: value => value };
    const taskService = load('services/task', {
        './daily-completion': {
            beginDailyCheck: () => ({}),
            isDailyComplete: (_key, item = '') => completed.has(item),
            recordDailyMark: (_ticket, _status, { item = '' } = {}) => completed.add(item),
        },
        './farm-reward-history': { recordFarmReward: noop },
        '../models/store': { isAutomationOn: () => true },
        '../utils/network': { sendMsgAsync: async (_service, method, request) => {
            if (method === 'TaskInfo') {
                reads++;
                return { body: { task_info: {
                    daily_tasks: [task(1, 1, 2), task(2, 1, 2), task(3, thirdProgress, 2)],
                    growth_tasks: growth,
                } } };
            }
            assert.equal(method, 'ClaimTaskReward');
            claims.push(request.id);
            return { body: { items: [] } };
        } },
        '../utils/proto': { types: {
            TaskInfoRequest: codec, TaskInfoReply: codec,
            ClaimTaskRewardRequest: codec, ClaimTaskRewardReply: codec,
        } },
        '../utils/reward-items': { describeRewardItems: value => value ?? [], mergeRewardItems: (...lists) => lists.flat() },
        '../utils/utils': { toLong: value => value, toNum: Number, sleep: noop, log: noop, getSystemDateKey: () => '2026-12-11', logWarn: (_tag, message) => assert.fail(message) },
    });
    await taskService.checkAndClaimTasks(() => true, 'other');
    assert.deepEqual(claims, []);
    await taskService.checkAndClaimTasks();
    assert.deepEqual(claims, [1, 2]);
    assert.equal(taskService.getCachedDailyTaskState().claimedCount, 2);
    assert.equal(taskService.getCachedDailyTaskState().doneToday, false);
    assert.equal(completed.has(''), false);

    thirdProgress = 1;
    await taskService.checkAndClaimTasks();
    assert.deepEqual(claims, [1, 2, 3]);
    assert.equal(taskService.getCachedDailyTaskState().claimedCount, 3);
    assert.equal(completed.has(''), true);

    growth = [task(4, 1, 1)];
    const readsAfterDailyCompletion = reads;
    await taskService.checkAndClaimTasks();
    assert.equal(reads, readsAfterDailyCompletion);
    assert.deepEqual(claims, [1, 2, 3]);
    await taskService.checkAndClaimGrowthTasks(() => true);
    assert.deepEqual(claims, [1, 2, 3, 4]);
});

test('farm patrol claims a completed growth task once and updates the task snapshot', async () => {
    const codec = { create: value => value, encode: value => ({ finish: () => value }), decode: value => value };
    const requests = [];
    let taskInfo = { growth_tasks: [{ id: 100008, progress: 6, total_progress: 6, is_unlocked: true }] };
    const service = load('services/task', {
        './farm-reward-history': { recordFarmReward: noop },
        '../models/store': { isAutomationOn: () => true },
        '../utils/network': { sendMsgAsync: async (_name, method, request) => {
            requests.push([method, request.id]);
            if (method === 'TaskInfo') return { body: { task_info: taskInfo } };
            taskInfo = { growth_tasks: [] };
            return { body: { task_info: taskInfo, items: [] } };
        } },
        '../utils/proto': { types: {
            TaskInfoRequest: codec, TaskInfoReply: codec,
            ClaimTaskRewardRequest: codec, ClaimTaskRewardReply: codec,
        } },
        '../utils/reward-items': { describeRewardItems: value => value },
        '../utils/utils': { toLong: value => value, toNum: Number, sleep: noop, log: noop, getSystemDateKey: () => '2026-12-11', logWarn: (_tag, message) => assert.fail(message) },
    });
    await service.checkAndClaimGrowthTasks(() => true);
    await service.checkAndClaimGrowthTasks(() => true);
    assert.deepEqual(requests, [['TaskInfo', undefined], ['ClaimTaskReward', 100008]]);
});

test('only a confirmed UpgradeLand reply emits the shared upgrade signal', async () => {
    const networkEvents = new EventEmitter();
    const replies = [{ land: { id: 4, level: 2 } }, {}, { land: { id: 5, level: 2 } }, new Error('timeout')];
    let count = 0;
    networkEvents.on('farmLandUpgraded', () => { count++; });
    const { upgradeLand } = load('services/farm/api', {
        '../../utils/network': { networkEvents, sendMsgAsync: async (_service, method) => {
            assert.equal(method, 'UpgradeLand');
            const reply = replies.shift();
            if (reply instanceof Error) throw reply;
            return { body: reply };
        } },
        '../../utils/proto': { types: {
            UpgradeLandRequest: { create: body => body, encode: () => ({ finish: noop }) },
            UpgradeLandReply: { decode: body => body },
        } },
        '../../utils/utils': { toLong: value => value, toNum: Number },
    });
    await upgradeLand(4);
    await upgradeLand(4);
    await upgradeLand(4);
    await assert.rejects(upgradeLand(4), /timeout/);
    assert.equal(count, 1);
});

test('自动填充先开礼包、重读背包并填充同轮产物，保留锁定物品及容器上限', async t => {
    const { loadProto, types } = require('../dist/utils/proto');
    await loadProto();
    const network = require('../dist/utils/network');
    const calls = [];
    let bags = 0;
    t.mock.method(network, 'sendMsgAsync', async (_service, method, body) => {
        if (method === 'Bag') {
            const items = ++bags === 1 ? [{ id: 100003, count: 2, uid: 23 }] : [
                { id: 1011, count: 985 * 3600 }, { id: 1012, count: 990 * 3600 },
                { id: 80002, count: 3, uid: 24 }, { id: 80001, count: 5, uid: 25 },
                { id: 80011, count: 2, uid: 26 }, { id: 80001, count: 2, uid: 27, locked: true },
            ];
            return { body: types.BagReply.encode({ item_bag: { items } }).finish() };
        }
        assert.equal(method, 'BatchUse');
        const { items } = types.BatchUseRequest.decode(body);
        for (const item of items) calls.push([Number(item.id), Number(item.count), Number(item.uid)]);
        return { body: types.BatchUseReply.encode({ used_items: items }).finish() };
    });
    const path = require.resolve('../dist/services/warehouse');
    const old = require.cache[path];
    delete require.cache[path];
    t.after(() => { if (old) require.cache[path] = old; else delete require.cache[path]; });
    const opened = await require(path).openFertilizerGiftPacksSilently();
    assert.equal(bags, 2);
    assert.deepEqual(calls, [[100003, 2, 23], [80002, 1, 24], [80001, 1, 25]]);
    assert.equal(opened, 4);
});
