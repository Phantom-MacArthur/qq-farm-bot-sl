const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const protobuf = require('protobufjs');
const root = new protobuf.Root().loadSync(path.join(__dirname, '../src/proto/taskpb.proto'), { keepCase: true });
const types = Object.fromEntries(['TaskInfoRequest', 'TaskInfoReply', 'ClaimTaskRewardRequest', 'ClaimTaskRewardReply']
    .map(name => [name, root.lookupType(`gamepb.taskpb.${name}`)]));

function loadTaskService(taskInfo, { autoClaim = true, onClaim, logWarn = () => {}, strategy = 'level', purchase } = {}) {
    const mock = (name, exports) => { const id = require.resolve(`../dist/${name}`); require.cache[id] = { id, filename: id, loaded: true, exports }; };
    const names = { 1001: '金币', 1101: '经验', 1002: '点券', 80001: '化肥' };
    mock('utils/proto', { types });
    mock('utils/utils', { toLong: v => v, toNum: v => Number(v) || 0, log() {}, logWarn, sleep: async () => {}, getSystemDateKey: () => '2026-11-19' });
    mock('models/store', { isAutomationOn: () => autoClaim, getPlantingStrategy: () => strategy });
    if (purchase) mock('services/farm/planting', { purchaseGrowthTaskSeed: purchase });
    mock('services/farm-reward-history', { recordFarmReward() {} });
    mock('services/scheduler', { createScheduler: () => ({ setTimeoutTask() {}, clearAll() {} }) });
    mock('config/gameConfig', {
        getItemById: id => (names[id] ? { name: names[id] } : undefined),
        getItemImageById: id => (id === 80001 ? '' : `/game-config/seed_images_named/seed_images/${id}.png`),
    });
    mock('utils/network', {
        networkEvents: { on() {}, off() {} },
        sendMsgAsync: async (_service, method) => {
            const replyType = types[`${method}Reply`];
            const reply = method === 'ClaimTaskReward'
                ? { task_info: onClaim() }
                : { task_info: typeof taskInfo === 'function' ? taskInfo() : taskInfo };
            return { body: Buffer.from(replyType.encode(replyType.fromObject(reply)).finish()) };
        },
    });
    delete require.cache[require.resolve('../dist/utils/reward-items')];
    const id = require.resolve('../dist/services/task');
    delete require.cache[id];
    return require(id);
}

test('指定作物的成长任务按任务表识别种植目标和剩余数量', async () => {
    const service = loadTaskService({
        growth_tasks: [{ id: 100008, desc: '种植 6 个大白菜', progress: 1, total_progress: 6, is_unlocked: true }],
    });
    await service.checkAndClaimGrowthTasks(() => true);
    const { updatedAt, ...target } = service.getGrowthPlantingTarget();
    assert.ok(updatedAt > 0);
    assert.deepEqual(target, { taskId: 100008, cropName: '大白菜', remaining: 5 });
});

test('收获类成长任务和已完成的种植任务不会产生种植目标', async () => {
    for (const task of [
        { id: 100009, desc: '完成6次收获', progress: 1 },
        { id: 100008, desc: '种植6个大白菜', progress: 6 },
    ]) {
        const service = loadTaskService({ growth_tasks: [{ ...task, total_progress: 6, is_unlocked: true }] }, { autoClaim: false });
        await service.checkAndClaimGrowthTasks(() => true);
        assert.equal(await service.getGrowthPlantingTarget(), null);
    }
});

test('成长任务下发奖励的名称、图标与数量，金币/经验旧 ID 归一到配置表 ID', async () => {
    const service = loadTaskService({
        growth_tasks: [{
            id: 101, desc: '收获 10 次', progress: 3, total_progress: 10, is_unlocked: true, task_type: 1,
            rewards: [{ id: 1, count: 500 }, { id: 2, count: 30 }, { id: 1002, count: 0 }],
            extra_rewards: [{ id: 80001, count: 2 }],
        }],
    });
    const state = await service.getGrowthTaskStateLikeApp(true);
    assert.deepEqual(state.tasks[0].rewards, [
        { id: 1001, count: 500, extra: false, name: '金币', image: '/game-config/seed_images_named/seed_images/1001.png' },
        { id: 1101, count: 30, extra: false, name: '经验', image: '/game-config/seed_images_named/seed_images/1101.png' },
        { id: 80001, count: 2, extra: true, name: '化肥', image: '' },
    ]);
    assert.deepEqual(state.currentTask.rewards, state.tasks[0].rewards);
});

test('成长任务没有奖励字段时返回空列表', async () => {
    const service = loadTaskService({ growth_tasks: [{ id: 102, desc: '升级', progress: 0, total_progress: 1, is_unlocked: true }] });
    const state = await service.getGrowthTaskStateLikeApp(true);
    assert.deepEqual(state.tasks[0].rewards, []);
});

test('关闭自动领奖时农场巡查仍同步进度，种植读取只使用巡查快照', async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: 100_000 });
    let progress = 1;
    let claims = 0;
    const service = loadTaskService(() => ({
        growth_tasks: [{ id: 100008, desc: '种植6个大白菜', progress, total_progress: 6, is_unlocked: true }],
        daily_tasks: [{ id: 201, progress, total_progress: 6, is_unlocked: true }],
    }), { autoClaim: false, onClaim: () => { claims++; } });
    await service.checkAndClaimGrowthTasks(() => true);
    progress = 6;
    assert.equal(service.getGrowthPlantingTarget().remaining, 5);
    await service.checkAndClaimGrowthTasks(() => true);
    assert.equal(service.getCachedGrowthTaskState().currentTask.progress, 1);
    t.mock.timers.tick(60_000);
    await service.checkAndClaimGrowthTasks(() => true);
    const snapshot = service.getCachedGrowthTaskState();
    assert.equal(snapshot.currentTask.progress, 6);
    assert.equal(snapshot.currentTask.isClaimed, false);
    assert.equal(service.getCachedDailyTaskState().completedCount, 1);
    assert.equal(service.getCachedDailyTaskState().claimableCount, 1);
    assert.equal(claims, 0);
});

test('农场巡查自动领取已完成的成长任务并同步下一项', async () => {
    let claims = 0;
    const service = loadTaskService({
        growth_tasks: [{ id: 100008, progress: 6, total_progress: 6, is_unlocked: true }],
    }, {
        onClaim: () => {
            claims++;
            return { growth_tasks: [{ id: 100009, progress: 0, total_progress: 6, is_unlocked: true }] };
        },
    });
    await service.checkAndClaimGrowthTasks(() => true);
    assert.equal(claims, 1);
    assert.equal(service.getCachedGrowthTaskState().currentTask.id, 100009);
});

test('本轮连续补领已达标的下一档，服务端返回旧档时不会重复领取', async () => {
    const first = { id: 100008, progress: 6, total_progress: 6, is_unlocked: true };
    const second = { id: 100009, progress: 6, total_progress: 6, is_unlocked: true };
    let claims = 0;
    const service = loadTaskService({ growth_tasks: [first] }, {
        onClaim: () => {
            claims++;
            if (claims > 2) throw new Error('重复领取');
            return { growth_tasks: [claims === 1 ? second : { ...second, progress: 0 }] };
        },
    });
    await service.checkAndClaimGrowthTasks(() => true);
    assert.equal(claims, 2);
    assert.equal(service.getCachedGrowthTaskState().currentTask.progress, 0);

    let repeatedClaims = 0;
    const staleService = loadTaskService({ growth_tasks: [first] }, {
        onClaim: () => {
            repeatedClaims++;
            if (repeatedClaims > 1) throw new Error('重复领取');
            return { growth_tasks: [first] };
        },
    });
    await staleService.checkAndClaimGrowthTasks(() => true);
    assert.equal(repeatedClaims, 1);
});

test('小时检查只补买指定种子的任务差额，刷新进度后连续领奖', async () => {
    let progress = 4;
    let claims = 0;
    let purchases = 0;
    const service = loadTaskService(() => ({
        growth_tasks: [{ id: 100007, desc: '购买6个大白菜种子', progress, total_progress: 6, is_unlocked: true }],
    }), {
        strategy: 'growth_task',
        purchase: async (name, remaining, stillNeeded) => {
            purchases++;
            assert.equal(name, '大白菜');
            assert.equal(remaining, 2);
            assert.equal(await stillNeeded(), true);
            progress += remaining;
            return true;
        },
        onClaim: () => ({
            growth_tasks: claims++ === 0 ? [{ id: 100008, progress: 6, total_progress: 6, is_unlocked: true }] : [],
        }),
    });
    await service.checkAndClaimGrowthTasks(() => true);
    assert.equal(purchases, 0);
    await service.checkAndClaimGrowthTasks(() => true, { buySeed: true });
    assert.equal(purchases, 1);
    assert.equal(claims, 2);
});

test('农场成长任务领奖失败会记录服务端原因和错误码', async () => {
    const warnings = [];
    const service = loadTaskService({
        growth_tasks: [{ id: 100008, desc: '种植白菜', progress: 6, total_progress: 6, is_unlocked: true }],
    }, {
        onClaim: () => { throw Object.assign(new Error('网关拒绝'), { errorMessage: '任务状态已变化', code: 123 }); },
        logWarn: (_module, message) => warnings.push(message),
    });
    await service.checkAndClaimGrowthTasks(() => true);
    assert.match(warnings[0], /种植白菜.*任务状态已变化.*123/);
});

test('每日任务按物品合计奖励，并统计已领取数量', async () => {
    const service = loadTaskService({
        tasks: [
            { id: 201, desc: '浇水', progress: 5, total_progress: 5, is_unlocked: true, is_claimed: true, task_type: 2, rewards: [{ id: 1, count: 100 }] },
            { id: 202, desc: '除草', progress: 1, total_progress: 5, is_unlocked: true, task_type: 2, rewards: [{ id: 1001, count: 200 }, { id: 2, count: 10 }] },
        ],
    });
    const state = await service.getTaskDailyStateLikeApp(true);
    assert.equal(state.claimedCount, 1);
    assert.deepEqual(state.rewards.map(r => [r.id, r.count]), [[1001, 300], [1101, 10]]);
});
