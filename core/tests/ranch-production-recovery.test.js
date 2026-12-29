const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function loadRanchModule(filename, overrides, globals = {}) {
    const resolved = require.resolve(`../dist/services/ranch/${filename}`);
    const realRequire = createRequire(resolved);
    const module = { exports: {} };
    vm.runInNewContext(fs.readFileSync(resolved, 'utf8'), {
        module, exports: module.exports, ...globals,
        require: name => Object.hasOwn(overrides, name) ? overrides[name] : realRequire(name),
    }, { filename: resolved });
    return module.exports;
}

function productionHarness({ reads, writes }) {
    const context = require('../dist/services/ranch/context');
    const activity = [];
    let sent = 0;
    const actions = loadRanchModule('actions', {
        './transport': {
            inScene: fn => fn(),
            rpc: async (_action, _payload, writing) => {
                assert.equal(writing, true);
                context.getAmbientSendContext().onSent('gamepb.animalpb.AnimalService', 'TriggerProduce');
                sent++;
                const result = writes.shift();
                if (result instanceof Error) throw result;
                return result;
            },
        },
        './state': {
            loadRaw: async () => {
                const state = reads.shift();
                if (state instanceof Error) throw state;
                assert.ok(state);
                return state;
            },
            snapshot: raw => raw.cells,
        },
        './operation-state': { forCurrentAccount: () => ({
            withLock: run => run(),
            spend: () => assert.fail('Production must not use the persistent confirmation ledger'),
        }) },
        '../stats': { recordOperation: (...args) => activity.push(args) },
    });
    return { run: () => actions.operate('produce', { direct: true, all: true }), activity, sent: () => sent };
}

function ranch(count, canDeliver) {
    return {
        cells: { facilities: [{ instance_id: '9', ranch: { animals: [{
            ranch_inst_id: '9', animal_inst_id: 1, produce_count: count, can_deliver: canDeliver, delivering_until_ms: '0',
        }] } }] },
        bag: {},
    };
}

test('a lost production reply is confirmed by the updated animal and the next operation sends nothing', async () => {
    const after = ranch(2, false);
    const h = productionHarness({ reads: [ranch(1, true), after, after], writes: [new Error('timeout')] });
    const result = await h.run();
    assert.equal(result.status, 'confirmed');
    assert.equal(result.completed, 1);
    assert.equal(result.snapshot, after.cells);
    assert.equal((await h.run()).status, 'skipped');
    assert.equal(h.sent(), 1);
    assert.deepEqual(h.activity, [['produce', 1, 'ranch']]);
});

test('an unsuccessful production refresh lets the next operation proceed from a fresh state', async () => {
    const reply = { ranches: [], op_results: [{ facility_inst_id: '9', kind: 1, target_id: '1', rewards: [] }] };
    const h = productionHarness({
        reads: [ranch(1, true), new Error('disconnected'), ranch(1, true), ranch(2, false)],
        writes: [new Error('timeout'), reply],
    });
    const result = await h.run();
    assert.equal(result.status, 'skipped');
    assert.equal(result.refreshRequired, true);
    assert.equal((await h.run()).status, 'confirmed');
    assert.equal(h.sent(), 2);
    assert.deepEqual(h.activity, [['produce', 1, 'ranch']]);
});

test('legacy records do not reserve live balances or trigger a replay', async (t) => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-production-records-'));
    t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
    const account = 'test-production';
    const file = path.join(dataDir, 'ranch-operations', `${crypto.createHash('sha256').update(account).digest('hex')}.json`);
    fs.mkdirSync(path.dirname(file));
    const purchase = { id: 'purchase', target: 'ranch:buy:10', costs: [{ resourceKey: 'item:1001', amount: '15' }] };
    const legacy = [
        { id: 'produce', target: 'ranch:produce:all', costs: [] },
        { id: 'old-produce', target: 'ranch:legacy', label: '孵化生产', costs: [] },
        purchase,
    ];
    fs.writeFileSync(file, JSON.stringify(legacy));
    const ledger = loadRanchModule('operation-state', { '../../config/runtime-paths': { getDataDir: () => dataDir } }, {
        process: { env: { FARM_ACCOUNT_ID: account } },
    }).forCurrentAccount();
    const wallet = { resourceKey: 'item:1001', total: '20', locked: '5', state: 'known' };
    const plan = { ...purchase, balances: [wallet] };
    const context = require('../dist/services/ranch/context');
    let sends = 0;
    await assert.rejects(ledger.spend(plan, async () => {
        context.getAmbientSendContext().onSent('mall', 'Purchase');
        sends++;
        throw new Error('timeout');
    }), { outcomeUnknown: true });
    assert.equal(sends, 1);
    wallet.total = '19';
    await assert.rejects(ledger.spend(plan, () => assert.fail('insufficient balance')), { code: 'INSUFFICIENT_BALANCE' });
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), legacy);
});
