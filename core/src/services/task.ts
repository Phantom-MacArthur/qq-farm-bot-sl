import { beginDailyCheck, isDailyComplete, recordDailyMark } from './daily-completion';
import taskCatalog from '../gameConfig/ranch/MCTask.json';
/**
 * 任务系统 - 自动领取任务奖励
 */

const { isAutomationOn, getPlantingStrategy } = require('../models/store');
const { sendMsgAsync } = require('../utils/network');
const { types } = require('../utils/proto');
const { toLong, toNum, log, logWarn, sleep, getSystemDateKey } = require('../utils/utils');
const { describeRewardItems, mergeRewardItems } = require('../utils/reward-items');
const { recordFarmReward } = require('./farm-reward-history');

const growthPlantingTasks = new Map(taskCatalog
    .filter(task => task.task_type === '成长任务' && task.condition === '种植N个X种子')
    .map(task => [task.id, task.desc]));
const growthSeedPurchaseTasks = new Map(taskCatalog
    .filter(task => task.task_type === '成长任务' && task.condition === '购买道具')
    .map(task => [task.id, task.desc]));
const GROWTH_CHECK_INTERVAL_MS = 60_000;
let growthSnapshot: { tasks: any[]; at: number } | null = null;
let dailySnapshot: ReturnType<typeof describeDailyTasks> | undefined;
let nextGrowthCheckAt = 0;

async function readGrowthTasks(): Promise<any[]> {
    const reply = await getTaskInfo();
    if (!reply.task_info) throw new Error('成长任务状态未返回');
    const normalized = normalizeTaskInfo(reply.task_info);
    const at = Date.now();
    growthSnapshot = { tasks: normalized.growthTasks, at };
    dailySnapshot = describeDailyTasks(normalized.dailyTasks, at);
    return growthSnapshot.tasks;
}

function getGrowthPlantingTarget(): { taskId: number; cropName: string; remaining: number; updatedAt: number } | null {
    if (!growthSnapshot?.at) return null;
    const current = growthSnapshot.tasks.find(task => task.is_unlocked && !task.is_claimed);
    if (!current) return null;
    const taskId = toNum(current.id);
    const description = growthPlantingTasks.get(taskId);
    const match = /^种植\s*([1-9]\d*)\s*(?:个|株)\s*(.+)$/.exec(description || '');
    if (!match || (current.desc && current.desc.replace(/\s+/g, '') !== description?.replace(/\s+/g, ''))) return null;
    const total = toNum(current.total_progress);
    const progress = toNum(current.progress);
    if (!Number.isSafeInteger(progress) || progress < 0 || total !== Number(match[1]) || progress >= total) return null;
    return { taskId, cropName: match[2], remaining: total - progress, updatedAt: growthSnapshot.at };
}

let checking: boolean = false;
let taskClaimLastAt: number = 0;

function getGrowthSeedPurchaseTarget(tasks: any[]) {
    const current = tasks.find(task => task.is_unlocked && !task.is_claimed);
    if (!current) return null;
    const taskId = toNum(current.id);
    const description = growthSeedPurchaseTasks.get(taskId);
    const match = /^购买\s*([1-9]\d*)\s*个\s*(.+)种子$/.exec(description || '');
    const progress = toNum(current.progress);
    const total = toNum(current.total_progress);
    if (!match || (current.desc && current.desc.replace(/\s+/g, '') !== description?.replace(/\s+/g, ''))
        || total !== Number(match[1]) || !Number.isSafeInteger(progress) || progress < 0 || progress >= total) return null;
    return { taskId, cropName: match[2], remaining: total - progress };
}

/** 复用农场巡查节拍检查成长奖励。 */
async function checkAndClaimGrowthTasks(canContinue: () => boolean, { buySeed = false } = {}): Promise<void> {
    if (!canContinue() || checking || Date.now() < nextGrowthCheckAt) return;
    checking = true;
    nextGrowthCheckAt = Date.now() + GROWTH_CHECK_INTERVAL_MS;
    try {
        let tasks = await readGrowthTasks();
        const canClaim = () => canContinue() && isAutomationOn('task');
        const canBuy = () => buySeed && canContinue() && (isAutomationOn('task') || getPlantingStrategy() === 'growth_task');
        const claimed = new Set<number>();
        let triedBuying = false;
        while (canContinue()) {
            if (canClaim() && await completeClientReportedTasks(tasks, canClaim) && canClaim()) tasks = await readGrowthTasks();
            const task = canClaim() ? analyzeTaskList(tasks, 'growth').find(task => !claimed.has(task.id)) : undefined;
            if (task) {
                if (!await doClaim(task)) break;
                claimed.add(task.id);
                if (!canContinue()) break;
                tasks = growthSnapshot?.at ? growthSnapshot.tasks : await readGrowthTasks();
                continue;
            }
            if (triedBuying || !canBuy()) break;
            const target = getGrowthSeedPurchaseTarget(tasks);
            if (!target) break;
            triedBuying = true;
            const { purchaseGrowthTaskSeed } = require('./farm/planting');
            const submitted = await purchaseGrowthTaskSeed(target.cropName, target.remaining, async () => {
                if (!canBuy()) return false;
                tasks = await readGrowthTasks();
                const latest = getGrowthSeedPurchaseTarget(tasks);
                return canBuy() && latest?.taskId === target.taskId && latest.remaining === target.remaining;
            });
            if (submitted && canContinue()) tasks = await readGrowthTasks();
        }
    } catch (error: any) {
        logWarn('任务', `成长任务检查失败：${errorDetail(error)}`);
    } finally {
        checking = false;
    }
}

function errorDetail(error: any): string {
    const message = error?.errorMessage || error?.error_message || error?.message || String(error);
    return error?.code ? `${message}（错误码 ${error.code}）` : message;
}

// ============ 任务 API ============

async function getTaskInfo(): Promise<any> {
    const body: Uint8Array = types.TaskInfoRequest.encode(types.TaskInfoRequest.create({})).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.taskpb.TaskService', 'TaskInfo', body);
    return types.TaskInfoReply.decode(replyBody);
}

async function claimTaskReward(taskId: number, doShared: boolean = false): Promise<any> {
    const body: Uint8Array = types.ClaimTaskRewardRequest.encode(types.ClaimTaskRewardRequest.create({
        id: toLong(taskId),
        do_shared: doShared,
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.taskpb.TaskService', 'ClaimTaskReward', body);
    return types.ClaimTaskRewardReply.decode(replyBody);
}

async function claimDailyReward(type: number, pointIds: number[]): Promise<any> {
    if (!types.ClaimDailyRewardRequest || !types.ClaimDailyRewardReply) {
        return { items: [] };
    }
    const body: Uint8Array = types.ClaimDailyRewardRequest.encode(types.ClaimDailyRewardRequest.create({
        type: Number(type) || 0,
        point_ids: (pointIds || []).map((id: number) => toLong(id)),
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.taskpb.TaskService', 'ClaimDailyReward', body);
    return types.ClaimDailyRewardReply.decode(replyBody);
}

async function reportClientProgress(taskId: number, progress: number): Promise<any> {
    if (!types.ClientReportProgressRequest || !types.ClientReportProgressReply) {
        return null;
    }
    const body: Uint8Array = types.ClientReportProgressRequest.encode(types.ClientReportProgressRequest.create({
        task_id: toLong(taskId),
        progress: toLong(progress),
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.taskpb.TaskService', 'ClientReportProgress', body);
    return types.ClientReportProgressReply.decode(replyBody);
}

// ============ 任务分析 ============

function formatTask(t: any, category: string = 'main'): any {
    return {
        id: toNum(t.id),
        desc: t.desc || `任务#${toNum(t.id)}`,
        category,
        progress: toNum(t.progress),
        totalProgress: toNum(t.total_progress),
        isClaimed: t.is_claimed,
        isUnlocked: t.is_unlocked,
        shareMultiple: toNum(t.share_multiple),
        rewards: (t.rewards || []).map((r: any) => ({ id: toNum(r.id), count: toNum(r.count) })),
        canClaim: t.is_unlocked && !t.is_claimed && toNum(t.progress) >= toNum(t.total_progress) && toNum(t.total_progress) > 0
    };
}

/**
 * 分析任务列表，找出可领取的任务
 */
function analyzeTaskList(tasks: any[], category: string = 'main'): any[] {
    const claimable: any[] = [];
    for (const task of tasks) {
        const t: any = formatTask(task, category);
        if (t.id > 0 && t.canClaim) {
            claimable.push(t);
        }
    }
    return claimable;
}

/**
 * 计算奖励摘要
 */
function getRewardSummary(items: any[]): string {
    const summary: string[] = [];
    for (const item of items) {
        const id: number = toNum(item.id);
        const count: number = toNum(item.count);
        if (id === 1 || id === 1001) summary.push(`金币${count}`);
        else if (id === 2 || id === 1101) summary.push(`经验${count}`);
        else if (id === 1002) summary.push(`点券${count}`);
        else summary.push(`物品#${id}x${count}`);
    }
    return summary.join('/');
}

/**
 * 任务奖励展示信息：普通奖励在前、额外奖励在后，补齐名称与图标。
 */
function describeTaskRewards(task: any): any[] {
    return [...describeRewardItems(task && task.rewards, false), ...describeRewardItems(task && task.extra_rewards, true)];
}

interface NormalizedTaskInfo {
    growthTasks: any[];
    dailyTasks: any[];
    otherTasks: any[];
    actives: any[];
}

function normalizeTaskInfo(taskInfo: any): NormalizedTaskInfo {
    const source: any = taskInfo && typeof taskInfo === 'object' ? taskInfo : {};
    const growthTasks: any[] = [];
    const dailyTasks: any[] = [];
    const otherTasks: any[] = [];
    const seenIds = new Set<number>();

    const append = (task: any, target: any[]): void => {
        if (!task || typeof task !== 'object') return;
        if ([4, 5].includes(toNum(task.task_type))) return;
        const id: number = toNum(task.id);
        if (id > 0) {
            if (seenIds.has(id)) return;
            seenIds.add(id);
        }
        target.push(task);
    };

    for (const task of (Array.isArray(source.tasks) ? source.tasks : [])) {
        const taskType: number = toNum(task && task.task_type);
        if (taskType === 4 || taskType === 5) continue;
        if (taskType === 1) append(task, growthTasks);
        else if (taskType === 2) append(task, dailyTasks);
        else append(task, otherTasks);
    }
    for (const task of (Array.isArray(source.growth_tasks) ? source.growth_tasks : [])) {
        append(task, growthTasks);
    }
    for (const task of (Array.isArray(source.daily_tasks) ? source.daily_tasks : [])) {
        append(task, dailyTasks);
    }

    return {
        growthTasks,
        dailyTasks,
        otherTasks,
        actives: Array.isArray(source.actives) ? source.actives : [],
    };
}

async function checkAndClaimActives(actives: any[], dailyCheck: ReturnType<typeof beginDailyCheck>): Promise<{ scanned: number; claimed: number; errors: number }> {
    const list: any[] = Array.isArray(actives) ? actives : [];
    let scanned: number = 0;
    let claimed: number = 0;
    let errors: number = 0;
    for (const active of list) {
        const activeType: number = toNum(active.type);
        const rewards: any[] = active.rewards || [];
        const claimable: any[] = rewards.filter((r: any) => toNum(r.status) === 2);
        if (!claimable.length) continue;
        scanned += claimable.length;
        const pointIds: number[] = claimable.map((r: any) => toNum(r.point_id))
            .filter((n: number) => n > 0 && (activeType !== 1 || !isDailyComplete('farm_task', `active:${n}`)));
        if (!pointIds.length) continue;
        const typeName: string = activeType === 1 ? '日活跃' : (activeType === 2 ? '周活跃' : `活跃${activeType}`);
        try {
            log('活跃', `${typeName} 发现 ${pointIds.length} 个可领取奖励`, {
                module: 'task', event: '扫描活跃奖励', result: 'ok', activeType, count: pointIds.length
            });
            const reply: any = await claimDailyReward(activeType, pointIds);
            const items: any[] = reply.items || [];
            if (activeType === 1 && items.length > 0) {
                for (const id of pointIds) recordDailyMark(dailyCheck, 'completed', { item: `active:${id}` });
            }
            recordFarmReward('task_claim', describeRewardItems(items), `${typeName}奖励`);
            if (items.length > 0) {
                log('活跃', `${typeName} 领取: ${getRewardSummary(items)}`, {
                    module: 'task', event: '领取活跃奖励', result: 'ok', activeType, count: items.length
                });
            }
            claimed += pointIds.length;
            await sleep(300);
        } catch (e: any) {
            errors += 1;
            log('活跃', `${typeName} 领取失败: ${e.message}`, {
                module: 'task', event: '领取活跃奖励', result: 'error', activeType
            });
        }
    }
    return { scanned, claimed, errors };
}

// ============ 客户端上报类成长任务 ============

const CLIENT_REPORT_COND_TYPES: Set<number> = new Set([15, 25]);

function pickClientReportedTasks(tasks: any[]): any[] {
    const picked: any[] = [];
    for (const task of (Array.isArray(tasks) ? tasks : [])) {
        const taskId: number = toNum(task && task.id);
        const totalProgress: number = toNum(task && task.total_progress);
        if (taskId <= 0 || !CLIENT_REPORT_COND_TYPES.has(toNum(task && task.cond_type))) continue;
        if (!task.is_unlocked || task.is_claimed || totalProgress <= 0) continue;
        if (toNum(task.progress) >= totalProgress) continue;
        picked.push(task);
    }
    return picked;
}

async function completeClientReportedTasks(growthTasks: any[], canContinue: () => boolean): Promise<boolean> {
    let advanced: boolean = false;
    for (const task of pickClientReportedTasks(growthTasks)) {
        if (!canContinue()) break;
        const taskId: number = toNum(task.id);
        const totalProgress: number = Math.max(1, toNum(task.total_progress));
        const desc: string = task.desc || `成长任务#${taskId}`;
        try {
            const reply: any = await reportClientProgress(taskId, totalProgress);
            const updated: any = normalizeTaskInfo(reply && reply.task_info)
                .growthTasks.find((t: any) => toNum(t.id) === taskId);
            if (toNum(updated && updated.progress) >= totalProgress) {
                advanced = true;
                log('任务', `成长任务进度已补齐: ${desc} (${totalProgress}/${totalProgress})`, {
                    module: 'task', event: '上报成长任务', result: 'ok', taskId, totalProgress
                });
            } else {
                logWarn('任务', `成长任务进度上报未生效: ${desc}`, {
                    module: 'task', event: '上报成长任务', result: 'ignored', taskId
                });
            }
        } catch (e: any) {
            logWarn('任务', `成长任务进度上报失败: ${desc} - ${errorDetail(e)}`, {
                module: 'task', event: '上报成长任务', result: 'error', taskId
            });
        }
    }
    return advanced;
}

// ============ 自动领取 ============

async function checkAndClaimTasks(canContinue: () => boolean = () => true, scope: 'daily' | 'other' = 'daily'): Promise<void> {
    const canClaim = () => canContinue() && isAutomationOn('task');
    if (checking || !canClaim() || (scope === 'daily' && isDailyComplete('farm_task'))) return;
    checking = true;
    try {
        const dailyCheck = beginDailyCheck('farm_task');
        const reply: any = await getTaskInfo();
        if (!reply.task_info || !canContinue()) return;

        const normalized = normalizeTaskInfo(reply.task_info);
        if (scope === 'other') {
            for (const task of analyzeTaskList(normalized.otherTasks, 'main')) {
                if (!canClaim()) return;
                await doClaim(task);
            }
            if (canClaim()) await checkAndClaimActives(normalized.actives, dailyCheck);
            return;
        }
        dailySnapshot = describeDailyTasks(normalized.dailyTasks, Date.now());

        const dailyClaimable: any[] = analyzeTaskList(normalized.dailyTasks, 'daily')
            .filter(task => !isDailyComplete('farm_task', `task:${task.id}`));
        const confirmed = new Set<number>();
        for (const task of dailyClaimable) {
            if (!canClaim()) break;
            if (await doClaim(task)) {
                confirmed.add(task.id);
                recordDailyMark(dailyCheck, 'completed', { item: `task:${task.id}` });
            }
        }
        const dailyTasks = normalized.dailyTasks.filter(task => toNum(task.id) > 0);
        if (dailyTasks.length >= 3 && dailyTasks.every(task => task.is_claimed || isDailyComplete('farm_task', `task:${toNum(task.id)}`))) {
            recordDailyMark(dailyCheck, 'completed');
        }
        if (confirmed.size) {
            const updated = normalized.dailyTasks.map(task => confirmed.has(toNum(task.id)) ? { ...task, is_claimed: true } : task);
            dailySnapshot = describeDailyTasks(updated, Date.now());
        }
    } catch (e: any) {
        logWarn('任务', `检查任务失败: ${e.message}`, {
            module: 'task', event: '扫描任务', result: 'error'
        });
    } finally {
        checking = false;
    }
}

async function doClaim(task: any): Promise<boolean> {
    try {
        const useShare: boolean = task.shareMultiple > 1;
        const multipleStr: string = useShare ? ` (${task.shareMultiple}倍)` : '';

        const claimReply: any = await claimTaskReward(task.id, useShare);
        const items: any[] = claimReply.items || [];
        const rewardStr: string = items.length > 0 ? getRewardSummary(items) : '无';

        const categoryName: string = task.category === 'daily' ? '每日任务' : (task.category === 'growth' ? '成长任务' : '任务');
        recordFarmReward('task_claim', describeRewardItems(items), `${categoryName} · ${task.desc}`);
        log('任务', `领取(${categoryName}): ${task.desc}${multipleStr} → ${rewardStr}`, {
            module: 'task', event: '领取任务', result: 'ok', taskId: task.id, shared: useShare
        });
        taskClaimLastAt = Date.now();
        await sleep(300);
        if (task.category === 'growth') {
            // 领奖已确认，后续快照失败也不能把这笔领奖判为失败。
            if (claimReply.task_info)
                growthSnapshot = { tasks: normalizeTaskInfo(claimReply.task_info).growthTasks, at: Date.now() };
            else if (growthSnapshot)
                growthSnapshot.at = 0;
        }
        return true;
    } catch (error: any) {
        if (task.category === 'growth' || task.category === 'daily') {
            const categoryName = task.category === 'growth' ? '成长任务' : '每日任务';
            logWarn('任务', `${categoryName}领奖失败：${task.desc} · ${errorDetail(error)}`, {
                module: 'task', event: '领取任务', result: 'error', taskId: task.id, code: error?.code,
            });
        }
        return false;
    }
}

function cleanupTaskSystem(): void {
    checking = false;
    growthSnapshot = null;
    dailySnapshot = undefined;
    nextGrowthCheckAt = 0;
}

function describeGrowthTaskState(growthList: any[], updatedAt: number) {
    const tasks: any[] = growthList.map((t: any) => {
        const progress: number = Math.max(0, toNum(t && t.progress));
        const totalProgress: number = Math.max(0, toNum(t && t.total_progress));
        const isClaimed: boolean = !!(t && t.is_claimed);
        const isUnlocked: boolean = !!(t && t.is_unlocked);
        const isCompleted: boolean = totalProgress > 0 && progress >= totalProgress;
        return {
            id: toNum(t && t.id),
            desc: (t && t.desc) || `成长任务#${toNum(t && t.id)}`,
            progress,
            totalProgress,
            isClaimed,
            isUnlocked,
            isCompleted,
            rewards: describeTaskRewards(t),
        };
    });
    const activeTasks: any[] = tasks.filter((t: any) => t.isUnlocked && !t.isClaimed);
    const currentTask: any | null = activeTasks[0] || tasks[0] || null;
    return {
        key: 'growth_task',
        label: '成长任务',
        updatedAt,
        // Growth tasks are a chain, not a daily checklist. An empty server
        // list means the chain is complete; a completed current task is
        // claimable and will be replaced by the next task after claiming.
        doneToday: false,
        completedCount: currentTask ? Math.min(currentTask.progress, currentTask.totalProgress) : 0,
        totalCount: currentTask ? currentTask.totalProgress : 0,
        currentTask,
        tasks,
    };
}

function describeDailyTasks(tasks: any[], updatedAt: number) {
    const dailyAll = tasks.map(task => !task.is_claimed && isDailyComplete('farm_task', `task:${toNum(task.id)}`)
        ? { ...task, is_claimed: true } : task);
    const completedDaily: any[] = dailyAll.filter((t: any) => {
        const progress: number = toNum(t && t.progress);
        const totalProgress: number = toNum(t && t.total_progress);
        return !!t.is_claimed || totalProgress > 0 && progress >= totalProgress;
    });
    const completedCount: number = Math.min(3, completedDaily.length);
    const pendingDaily: any[] = dailyAll.filter((t: any) => {
        const isUnlocked: boolean = !!(t && t.is_unlocked);
        const isClaimed: boolean = !!(t && t.is_claimed);
        const totalProgress: number = toNum(t && t.total_progress);
        return isUnlocked && !isClaimed && totalProgress > 0;
    });
    const dailyClaimable: any[] = analyzeTaskList(dailyAll, 'daily');
    const claimedCount: number = dailyAll.filter((t: any) => !!(t && t.is_claimed)).length;
    return {
        key: 'task_claim',
        label: '每日任务',
        date: getSystemDateKey(),
        updatedAt,
        // 每日任务总数按 3 计算，完成口径为 progress >= total_progress
        doneToday: completedCount >= 3,
        lastClaimAt: taskClaimLastAt,
        claimableCount: dailyClaimable.length,
        pendingCount: pendingDaily.length,
        claimedCount,
        completedCount,
        totalCount: 3,
        // 当天全部每日任务的奖励合计
        rewards: dailyAll.length ? mergeRewardItems(...dailyAll.map(describeTaskRewards)) : [],
    };
}

module.exports = {
    getCachedDailyTaskState: () => dailySnapshot && dailySnapshot.date === getSystemDateKey() ? dailySnapshot : undefined,
    getCachedGrowthTaskState: () => growthSnapshot?.at ? describeGrowthTaskState(growthSnapshot.tasks, growthSnapshot.at) : undefined,
    checkAndClaimTasks,
    checkAndClaimGrowthTasks,
    cleanupTaskSystem,
    claimTaskReward,
    doClaim, // 供手动领取使用
    normalizeTaskInfo,
    getTaskInfo,
    getGrowthPlantingTarget,
    getTaskClaimDailyState: () => ({
        key: 'task_claim',
        doneToday: isDailyComplete('farm_task'),
        lastClaimAt: taskClaimLastAt,
    }),
    getTaskDailyStateLikeApp: async (propagateErrors: boolean = false, taskInfo = getTaskInfo()) => {
        try {
            const reply: any = await taskInfo;
            const ti: any = reply && reply.task_info ? reply.task_info : {};
            const dailyAll: any[] = normalizeTaskInfo(ti).dailyTasks;
            return describeDailyTasks(dailyAll, Date.now());
        } catch (error) {
            if (propagateErrors) throw error;
            return {
                key: 'task_claim',
                doneToday: false,
                lastClaimAt: taskClaimLastAt,
                claimableCount: 0,
                pendingCount: 0,
                claimedCount: 0,
                completedCount: 0,
                totalCount: 3,
                rewards: [],
            };
        }
    },
    getGrowthTaskStateLikeApp: async (propagateErrors: boolean = false, taskInfo = getTaskInfo()) => {
        try {
            const reply: any = await taskInfo;
            const ti: any = reply && reply.task_info ? reply.task_info : {};
            const growthList: any[] = normalizeTaskInfo(ti).growthTasks;
            return describeGrowthTaskState(growthList, Date.now());
        } catch (error) {
            if (propagateErrors) throw error;
            return {
                key: 'growth_task',
                doneToday: false,
                completedCount: 0,
                totalCount: 0,
                tasks: [],
            };
        }
    },
};
