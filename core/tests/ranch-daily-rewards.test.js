const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const test = require('node:test');
const vm = require('node:vm');

const HOUR_MS = 60 * 60_000;

function harness() {
    const clock = { now: 1_000_000, date: '2026-12-01' };
    const rules = { benefit: false, dailyTasksClaimed: false, claimable: false, completesDailyTasks: false, growthClaimed: false, claimError: null };
    const checks = new Map();
    const completions = new Map();
    const claimInputs = [];
    const logs = [];
    const filename = require.resolve('../dist/services/ranch/daily');
    const realRequire = createRequire(filename);
    const modules = {
        '../daily-completion': {
            REWARD_CHECK_INTERVAL_MS: HOUR_MS,
            getLastRewardCheckAt: key => checks.get(key) || 0,
            recordRewardCheck: (key, at) => checks.set(key, at),
            beginDailyCheck: key => ({ key, date: clock.date }),
            isDailyComplete: key => completions.get(key) === clock.date,
            recordDailyMark: (ticket, status) => {
                assert.equal(status, 'completed');
                completions.set(ticket.key, ticket.date);
            },
        },
        './transport': { isUnlocked: () => true, inScene: async run => run() },
        './state': {
            readTaskSnapshot: async () => ({
                updatedAt: clock.now,
                tasks: [{ category: 'growth', canClaim: rules.claimable && !rules.growthClaimed, claimed: rules.growthClaimed }],
            }),
        },
        './daily-share': { getState: () => ({ dateKey: clock.date, claimed: false }) },
        './daily-benefit': { getCachedState: () => null, claim: async () => ({ claimed: rules.benefit, skipped: !rules.benefit }) },
        './actions': {
            prepareAction: async (action, input) => {
                if (action === 'reportEntry') return { skipped: true };
                if (action === 'claimDailyShare') throw new Error('暂不可领取');
                assert.equal(action, 'claimTasks');
                claimInputs.push(input);
                return { skipped: !rules.claimable, dailyTasksClaimed: rules.dailyTasksClaimed, expected: {} };
            },
            operate: async (action, input) => {
                assert.equal(action, 'claimTasks');
                assert.equal(input.all, true);
                if (rules.claimError) throw rules.claimError;
                rules.growthClaimed = true;
                return { completed: 1, dailyTasksClaimed: rules.completesDailyTasks, rewards: [] };
            },
        },
        '../../utils/utils': { log: (_module, message) => logs.push(message) },
    };
    const module = { exports: {} };
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
        module, exports: module.exports,
        Date: class extends Date { static now() { return clock.now; } },
        require: key => Object.hasOwn(modules, key) ? modules[key] : realRequire(key),
    }, { filename });
    return { clock, rules, claimInputs, logs, routine: module.exports };
}

test('each ranch patrol can refresh growth tasks without waiting for a cooldown', async () => {
    const { clock, rules, claimInputs, routine } = harness();
    rules.claimable = true;
    await routine.checkGrowthTasks(() => false);
    const before = routine.getCachedTaskSnapshot();
    assert.equal(before.tasks[0].canClaim, true);
    assert.equal(claimInputs.length, 0);

    clock.now++;
    await routine.checkGrowthTasks(() => true);
    const after = routine.getCachedTaskSnapshot();
    assert.equal(claimInputs.length, 1);
    assert.equal(claimInputs[0].growthOnly, true);
    assert.equal(after.tasks[0].claimed, true);
    assert.equal(after.updatedAt, clock.now);
    assert.equal(routine.areDailyTasksDone(), false);
});

test('growth patrol logs unconfirmed claims and reads progress without resending them', async () => {
    const { clock, rules, claimInputs, logs, routine } = harness();
    rules.claimable = true;
    rules.claimError = Object.assign(new Error('结果待确认'), { code: 'RANCH_RESULT_UNKNOWN' });
    await routine.checkGrowthTasks(() => true);
    clock.now += 60_000;
    await routine.checkGrowthTasks(() => true);
    const current = routine.getCachedTaskSnapshot();
    assert.equal(current.tasks[0].canClaim, true);
    assert.equal(claimInputs.length, 1);
    assert.match(logs[0], /结果待确认.*RANCH_RESULT_UNKNOWN/);
});

test('daily task checks can run on consecutive patrols and stop after daily completion', async () => {
    const { clock, rules, claimInputs, routine } = harness();
    assert.equal(routine.areDailyTasksDone(), false);
    await routine.claimTasks();
    assert.equal(routine.getOverview(true).gifts[1].doneToday, false);

    clock.now++;
    rules.claimable = true;
    rules.completesDailyTasks = true;
    await routine.claimTasks();
    assert.equal(routine.getOverview(true).gifts[1].doneToday, true);
    assert.equal(routine.areDailyTasksDone(), true);

    clock.now++;
    rules.claimable = false;
    await routine.claimTasks();
    assert.deepEqual(claimInputs.map(input => input.dailyOnly), [true, true]);

    clock.date = '2026-12-02';
    assert.equal(routine.getOverview(true).gifts[1].doneToday, false);
    assert.equal(routine.areDailyTasksDone(), false);
});

test('share failure and unavailable welfare return to the hourly cadence', async () => {
    const { clock, rules, routine } = harness();
    await routine.claimShare();
    await routine.claimBenefit();
    assert.equal(routine.getShareRoutineState().nextCheckAt, clock.now + HOUR_MS);
    assert.equal(routine.getShareRoutineState().doneToday, false);
    assert.equal(routine.getBenefitRoutineState().nextCheckAt, clock.now + HOUR_MS);
    assert.equal(routine.getBenefitRoutineState().doneToday, false);

    clock.now += HOUR_MS;
    rules.benefit = true;
    await routine.claimBenefit();
    assert.equal(routine.getBenefitRoutineState().doneToday, true);
});

test('real claim quotes distinguish unfinished daily tasks and keep manual claims unfiltered', async () => {
    const daily = { id: '1', category: 'daily', claimed: false, canClaim: false, shareMultiple: 1, rewards: [] };
    const growth = { id: '2', category: 'growth', claimed: false, canClaim: false, shareMultiple: 1, rewards: [] };
    const rows = [daily, growth];
    const filename = require.resolve('../dist/services/ranch/actions');
    const realRequire = createRequire(filename);
    const modules = {
        './state': { loadRaw: async () => ({}), snapshot: raw => raw, taskList: reply => reply.tasks },
        './transport': {
            inScene: run => run(),
            rpc: async (action, input) => {
                if (action === 'claimTask') {
                    rows.find(task => task.id === input.id).claimed = true;
                    return { tasks: rows, items: [] };
                }
                assert.equal(action, 'tasks');
                return { tasks: rows };
            },
        },
        './operation-state': { forCurrentAccount: () => ({ withLock: run => run(), spend: (_request, run) => run() }) },
    };
    const module = { exports: {} };
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
        module, exports: module.exports,
        require: key => Object.hasOwn(modules, key) ? modules[key] : realRequire(key),
    }, { filename });
    const { prepareAction, operate } = module.exports;
    const skipped = await prepareAction('claimTasks', { all: true });
    assert.equal(skipped.skipped, true);
    assert.equal(skipped.dailyTasksClaimed, false);

    daily.canClaim = true;
    growth.canClaim = true;
    assert.equal((await prepareAction('claimTasks', { all: true, growthOnly: true })).count, 1);
    assert.equal((await prepareAction('claimTasks', { all: true, dailyOnly: true })).count, 1);
    assert.equal((await prepareAction('claimTasks', { all: true })).count, 2);

    const quote = await prepareAction('claimTasks', { taskId: daily.id });
    const result = await operate('claimTasks', { taskId: daily.id, expected: quote.expected });
    assert.equal(result.dailyTasksClaimed, true);
});
