import { beginDailyCheck, getLastRewardCheckAt, isDailyComplete, recordDailyMark, recordRewardCheck, REWARD_CHECK_INTERVAL_MS } from '../daily-completion';

/**
 * 牧场每日礼包与任务的自动领取。
 * 由牧场巡查调度按各项奖励的每小时检查时间触发；
 * 写入沿用牧场服务的报价 → 确认流程（账号队列、资源锁、回包核对），结果未知时当日不再重发。
 */

const { isUnlocked } = require('./transport');
const { prepareAction, operate } = require('./actions');
const { readTaskSnapshot } = require('./state');
const dailyShare = require('./daily-share');
const dailyBenefit = require('./daily-benefit');
const { log } = require('../../utils/utils');
const gameDate = () => dailyShare.getState().dateKey;
function nextCheckAt(key: 'ranch_share' | 'ranch_daily_benefit'): number {
    const lastAt = getLastRewardCheckAt(key);
    return lastAt ? lastAt + REWARD_CHECK_INTERVAL_MS : 0;
}

interface RoutineState {
    dateKey: string;
    doneToday: boolean;
    lastAt: number;
    result: string;
    lastError: string;
}

function emptyState(): RoutineState {
    return { dateKey: gameDate(), doneToday: false, lastAt: 0, result: '', lastError: '' };
}

let share: RoutineState = emptyState();
let tasks: RoutineState = emptyState();
let benefit: RoutineState = emptyState();
let taskSnapshot: { tasks: unknown[]; updatedAt: number } | undefined;
let growthClaimBlockedOn = '';

function taskErrorDetail(error: any): string {
    const message = error?.errorMessage || error?.error_message || error?.message || String(error);
    return error?.code ? `${message}（错误码 ${error.code}）` : message;
}

function today(state: RoutineState): RoutineState {
    return state.dateKey === gameDate() ? state : emptyState();
}

function shareClaimed(): boolean {
    return isUnlocked() && !!dailyShare.getState().claimed;
}

function rewardText(rewards: any[]): string {
    return (rewards || []).map((item: any) => `${item.name} ×${item.count}`).join('、');
}

/** 回包无法确认时不自动重发，当日停止，等待人工刷新核对。 */
function isUnknown(error: any): boolean {
    return error?.outcomeUnknown === true || ['RANCH_RESULT_UNKNOWN', 'PENDING_CONFIRMATION'].includes(error?.code);
}

async function claimShare(): Promise<void> {
    share = today(share);
    if (!isUnlocked()) {
        share = { ...share, doneToday: true, result: 'locked', lastError: '' };
        return;
    }
    if (shareClaimed()) {
        share = { ...share, doneToday: true, result: share.result || 'already_claimed' };
        return;
    }
    const now = Date.now();
    recordRewardCheck('ranch_share', now);
    try {
        const quote = await prepareAction('claimDailyShare');
        if (quote.skipped) {
            share = { ...share, doneToday: true, lastAt: now, result: 'already_claimed', lastError: '' };
            return;
        }
        const outcome = await operate('claimDailyShare', { expected: quote.expected });
        share = { ...share, doneToday: true, lastAt: Date.now(), result: outcome.status === 'skipped' ? 'already_claimed' : 'ok', lastError: '' };
        if (outcome.status !== 'skipped')
            log('牧场', `每日首次分享礼包已领取：${rewardText(outcome.rewards)}`, { module: 'ranch', event: 'ranch_daily_share', result: 'ok' });
    } catch (error: any) {
        const unknown = isUnknown(error);
        share = { ...share, doneToday: unknown, lastAt: now, result: 'error', lastError: String(error?.message || error) };
        log('牧场', `每日首次分享礼包领取失败：${share.lastError}`, { module: 'ranch', event: 'ranch_daily_share', result: 'error' });
    }
}

/**
 * 牧场成长任务里由客户端上报进度完成的任务直接调用上报接口。
 */
async function reportProgressTasks(canClaim: () => boolean): Promise<boolean> {
    const quote = await prepareAction('reportEntry', { entry: 'friends' });
    if (quote.skipped || !canClaim()) return false;
    const outcome = await operate('reportEntry', { entry: 'friends', expected: quote.expected });
    if (outcome.status === 'confirmed')
        log('牧场', `牧场成长任务进度已上报 ${quote.count} 项`, { module: 'ranch', event: 'ranch_task_report', result: 'ok', count: quote.count });
    return outcome.status === 'confirmed';
}

async function claimTasks(canClaim: () => boolean = () => true): Promise<void> {
    tasks = today(tasks);
    if (!isUnlocked()) {
        tasks = { ...tasks, doneToday: true, result: 'locked', lastError: '' };
        return;
    }
    const now = Date.now();
    const dailyCheck = beginDailyCheck('ranch_task');
    const taskInput = { all: true, dailyOnly: true };
    try {
        if (!canClaim() || tasks.doneToday || isDailyComplete('ranch_task')) return;
        const quote = await prepareAction('claimTasks', taskInput);
        if (quote.dailyTasksClaimed) recordDailyMark(dailyCheck, 'completed');
        if (quote.skipped || !canClaim()) {
            tasks = { ...tasks, result: tasks.result === 'error' ? 'none' : (tasks.result || 'none'), lastError: '' };
            return;
        }
        const outcome = await operate('claimTasks', { ...taskInput, expected: quote.expected });
        if (outcome.dailyTasksClaimed) recordDailyMark(dailyCheck, 'completed');
        tasks = { ...tasks, lastAt: Date.now(), result: 'ok', lastError: '' };
        log('牧场', `领取牧场任务奖励 ${outcome.completed ?? quote.count} 项：${rewardText(outcome.rewards)}`, { module: 'ranch', event: 'ranch_task_claim', result: 'ok' });
    } catch (error: any) {
        if (error?.code === 'RANCH_PATROL_YIELD') throw error;
        const unknown = isUnknown(error);
        tasks = { ...tasks, doneToday: unknown, lastAt: now, result: 'error', lastError: taskErrorDetail(error) };
        log('牧场', `牧场任务奖励领取失败：${tasks.lastError}`, { module: 'ranch', event: 'ranch_task_claim', result: 'error' });
    }
}

async function checkGrowthTasks(canClaim: () => boolean): Promise<void> {
    if (!isUnlocked()) return;
    let rows: any[];
    try {
        const current = await readTaskSnapshot();
        taskSnapshot = current;
        rows = current.tasks;
    } catch (error: any) {
        if (error?.code === 'RANCH_PATROL_YIELD') throw error;
        log('牧场', `牧场成长任务读取失败：${taskErrorDetail(error)}`, { module: 'ranch', event: 'ranch_task_check', result: 'error' });
        return;
    }
    if (!canClaim() || growthClaimBlockedOn === gameDate()) return;
    try {
        if (rows.some(task => task.entry === 'friends' && task.unlocked && !task.claimed && !task.canClaim)
            && await reportProgressTasks(canClaim)) {
            const current = await readTaskSnapshot();
            taskSnapshot = current;
            rows = current.tasks;
        }
        if (!canClaim() || !rows.some(task => task.category === 'growth' && task.canClaim)) return;
        const input = { all: true, growthOnly: true };
        const quote = await prepareAction('claimTasks', input);
        if (quote.skipped || !canClaim()) return;
        const outcome = await operate('claimTasks', { ...input, expected: quote.expected });
        log('牧场', `领取牧场成长任务奖励 ${outcome.completed ?? quote.count} 项：${rewardText(outcome.rewards)}`, { module: 'ranch', event: 'ranch_task_claim', result: 'ok' });
        taskSnapshot = await readTaskSnapshot();
    } catch (error: any) {
        if (error?.code === 'RANCH_PATROL_YIELD') throw error;
        if (isUnknown(error)) growthClaimBlockedOn = gameDate();
        log('牧场', `牧场成长任务处理失败：${taskErrorDetail(error)}`, { module: 'ranch', event: 'ranch_task_claim', result: 'error' });
    }
}

async function claimBenefit(): Promise<void> {
    benefit = today(benefit);
    const now = Date.now();
    recordRewardCheck('ranch_daily_benefit', now);
    try {
        const outcome = await dailyBenefit.claim();
        benefit = { ...benefit, doneToday: outcome.claimed, lastAt: outcome.claimed && !outcome.skipped ? now : 0, result: outcome.claimed ? 'ok' : 'none', lastError: '' };
        if (!outcome.skipped) log('牧场', `每日福利已领取：${rewardText(outcome.rewards)}`, { module: 'ranch', event: 'ranch_daily_benefit', result: 'ok' });
    } catch (error: any) {
        const unknown = isUnknown(error);
        benefit = { ...benefit, doneToday: unknown, lastAt: now, result: 'error', lastError: String(error?.message || error) };
        log('牧场', `每日福利领取失败：${benefit.lastError}`, { module: 'ranch', event: 'ranch_daily_benefit', result: 'error' });
    }
}

function getBenefitRoutineState(): { doneToday: boolean, nextCheckAt: number } {
    benefit = today(benefit);
    return { doneToday: benefit.doneToday || !isUnlocked() || isDailyComplete('ranch_daily_benefit') || !!dailyBenefit.getCachedState()?.claimed, nextCheckAt: nextCheckAt('ranch_daily_benefit') };
}

/** 分享奖励以游戏端领取标记为准。 */
function getShareRoutineState(): { doneToday: boolean, nextCheckAt: number } {
    share = today(share);
    return { doneToday: share.doneToday || !isUnlocked() || shareClaimed(), nextCheckAt: nextCheckAt('ranch_share') };
}

function areDailyTasksDone(): boolean {
    tasks = today(tasks);
    return tasks.doneToday || !isUnlocked() || isDailyComplete('ranch_task');
}

/** 每日礼包页的牧场部分：键名与农场一致，前端用同一套格子展示。 */
function getOverview(taskEnabled: boolean, shareEnabled = true, benefitEnabled = true): any {
    share = today(share);
    tasks = today(tasks);
    benefit = today(benefit);
    const unlocked = isUnlocked();
    return {
        unlocked,
        gifts: [
            { key: 'mall_free_gifts', label: '每日福利', enabled: benefitEnabled, doneToday: isDailyComplete('ranch_daily_benefit') || !!dailyBenefit.getCachedState()?.claimed || benefit.doneToday && benefit.result !== 'error', lastAt: benefit.lastAt, result: ['error', 'none'].includes(benefit.result) ? benefit.result : '', lastError: benefit.lastError },
            { key: 'task_claim', label: '每日任务', enabled: taskEnabled, doneToday: isDailyComplete('ranch_task'), lastAt: tasks.lastAt, result: tasks.result === 'error' ? 'error' : '', lastError: tasks.lastError },
            { key: 'daily_share', label: '分享礼包', enabled: shareEnabled, mode: 'auto_claim', doneToday: shareClaimed() || (share.doneToday && !['error', 'locked'].includes(share.result)), lastAt: share.lastAt,
                result: share.result === 'error' ? 'error' : '', lastError: share.lastError },
        ],
    };
}

module.exports = {
    claimShare, claimTasks, checkGrowthTasks, claimBenefit, getBenefitRoutineState, getShareRoutineState, areDailyTasksDone, getOverview,
    getCachedTaskSnapshot: () => taskSnapshot,
};
