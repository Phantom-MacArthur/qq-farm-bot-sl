const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const HOUR_MS = 60 * 60_000;

function harness() {
    const clock = { now: 1_000_000 };
    const auto = { ranch_illustrated: true, ranch_check_minutes: 30 };
    const quotes = [];
    const ownQuotes = [];
    const writes = [];
    const errors = [];
    const checks = new Map();
    const raw = { cells: { facilities: [] }, bag: {} };
    const filename = require.resolve('../dist/services/ranch/automation');
    const realRequire = createRequire(filename);
    const modules = {
        '../../models/store': { getAutomation: () => auto },
        './transport': { isUnlocked: () => true, inScene: fn => fn({}) },
        './state': { loadRaw: async () => raw, snapshot: () => ({ facilities: [], serverTime: clock.now }), inventory: () => [] },
        './actions': {
            prepareAction: async (action, input) => {
                if (action !== 'claimIllustrated') {
                    ownQuotes.push(action);
                    return { label: action, skipped: true };
                }
                quotes.push(input.kind);
                if (input.kind === 'normal') clock.now += clock.normalCheckDelay || 0;
                if (clock.disableDuringQuote) auto.ranch_illustrated = false;
                return { expected: {}, label: '图鉴', costItems: [], skipped: !!clock.emptyBooks };
            },
            operate: async (_action, input) => {
                // Model the existing persistent action guard: subsequent quotes must not resend.
                if (clock.pending) throw Object.assign(new Error('pending'), { code: 'PENDING_CONFIRMATION' });
                writes.push(input.kind);
                if (clock.unknown) { clock.pending = true; throw Object.assign(new Error('unknown'), { outcomeUnknown: true }); }
                return { status: 'confirmed' };
            },
        },
        './context': { getAmbientSendContext: () => null, runWithSendContext: (_context, fn) => fn() },
        './daily': {},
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
    return { clock, auto, quotes, ownQuotes, writes, errors, routine: module.exports };
}

test('checks both ranch books on startup and hourly even after a claim', async () => {
    const h = harness();
    assert.equal(h.routine.getRoutineState().doneToday, false);
    await h.routine.run();
    assert.deepEqual(h.writes, ['normal', 'giant']);
    assert.equal(h.errors.some(args => args[2]?.result === 'error'), false);
    h.clock.now += HOUR_MS - 1;
    h.routine.resetSchedule();
    assert.equal(h.routine.getRoutineState().doneToday, true);
    assert.equal(h.routine.getRoutineState().nextCheckAt, h.clock.now + 1);
    await h.routine.run();
    assert.equal(h.writes.length, 2);
    h.clock.now++;
    assert.equal(h.routine.getRoutineState().doneToday, false);
    await h.routine.run();
    assert.deepEqual(h.writes, ['normal', 'giant', 'normal', 'giant']);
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
    assert.deepEqual(h.quotes, ['normal', 'giant']);
    assert.deepEqual(h.ownQuotes, ['clean', 'clean']);
    h.clock.now = start + HOUR_MS;
    await h.routine.run();
    assert.deepEqual(h.quotes, ['normal', 'giant', 'normal', 'giant']);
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
    assert.deepEqual(h.quotes, ['normal', 'giant']);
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
    assert.deepEqual(h.quotes, ['normal', 'giant']);
    h.clock.now += 50 * 60_000;
    await h.routine.run(); assert.deepEqual(h.writes, ['normal']);
    assert.deepEqual(h.quotes, ['normal', 'giant', 'normal', 'giant']);
    assert.equal(h.clock.pending, true);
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
