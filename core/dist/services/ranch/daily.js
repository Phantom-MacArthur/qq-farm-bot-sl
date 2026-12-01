"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const daily_completion_1 = require("../daily-completion");
/**
 * 牧场每日礼包与任务的自动领取。
 * 由牧场巡查调度按各项奖励的每小时检查时间触发；
 * 写入沿用牧场服务的报价 → 确认流程（账号队列、资源锁、回包核对），结果未知时当日不再重发。
 */
const { isUnlocked } = require('./transport');
const { prepareAction, operate } = require('./actions');
const dailyShare = require('./daily-share');
const dailyBenefit = require('./daily-benefit');
const { log } = require('../../utils/utils');
const gameDate = () => dailyShare.getState().dateKey;
function nextCheckAt(key) {
    const lastAt = (0, daily_completion_1.getLastRewardCheckAt)(key);
    return lastAt ? lastAt + daily_completion_1.REWARD_CHECK_INTERVAL_MS : 0;
}
function emptyState() {
    return { dateKey: gameDate(), doneToday: false, lastAt: 0, result: '', lastError: '' };
}
let share = emptyState();
let tasks = emptyState();
let benefit = emptyState();
function today(state) {
    return state.dateKey === gameDate() ? state : emptyState();
}
function shareClaimed() {
    return isUnlocked() && !!dailyShare.getState().claimed;
}
function rewardText(rewards) {
    return (rewards || []).map((item) => `${item.name} ×${item.count}`).join('、');
}
/** 回包无法确认时不自动重发，当日停止，等待人工刷新核对。 */
function isUnknown(error) {
    return error?.outcomeUnknown === true || ['RANCH_RESULT_UNKNOWN', 'PENDING_CONFIRMATION'].includes(error?.code);
}
async function claimShare() {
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
    (0, daily_completion_1.recordRewardCheck)('ranch_share', now);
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
    }
    catch (error) {
        const unknown = isUnknown(error);
        share = { ...share, doneToday: unknown, lastAt: now, result: 'error', lastError: String(error?.message || error) };
        log('牧场', `每日首次分享礼包领取失败：${share.lastError}`, { module: 'ranch', event: 'ranch_daily_share', result: 'error' });
    }
}
/**
 * 牧场成长任务里由客户端上报进度完成的任务直接调用上报接口。
 */
async function reportProgressTasks() {
    const quote = await prepareAction('reportEntry', { entry: 'friends' });
    if (quote.skipped)
        return;
    const outcome = await operate('reportEntry', { entry: 'friends', expected: quote.expected });
    if (outcome.status === 'confirmed')
        log('牧场', `牧场成长任务进度已上报 ${quote.count} 项`, { module: 'ranch', event: 'ranch_task_report', result: 'ok', count: quote.count });
}
async function claimTasks() {
    tasks = today(tasks);
    if (!isUnlocked()) {
        tasks = { ...tasks, doneToday: true, result: 'locked', lastError: '' };
        return;
    }
    const now = Date.now();
    (0, daily_completion_1.recordRewardCheck)('ranch_task', now);
    const dailyCheck = (0, daily_completion_1.beginDailyCheck)('ranch_task');
    const taskInput = { all: true, growthOnly: (0, daily_completion_1.isDailyComplete)('ranch_task') };
    try {
        try {
            await reportProgressTasks();
        }
        catch (error) {
            log('牧场', `牧场成长任务进度上报失败：${String(error?.message || error)}`, { module: 'ranch', event: 'ranch_task_report', result: 'error' });
        }
        const quote = await prepareAction('claimTasks', taskInput);
        if (quote.dailyTasksClaimed)
            (0, daily_completion_1.recordDailyMark)(dailyCheck, 'completed');
        if (quote.skipped) {
            tasks = { ...tasks, result: tasks.result === 'error' ? 'none' : (tasks.result || 'none'), lastError: '' };
            return;
        }
        const outcome = await operate('claimTasks', { ...taskInput, expected: quote.expected });
        if (outcome.dailyTasksClaimed)
            (0, daily_completion_1.recordDailyMark)(dailyCheck, 'completed');
        tasks = { ...tasks, lastAt: Date.now(), result: 'ok', lastError: '' };
        log('牧场', `领取牧场任务奖励 ${outcome.completed ?? quote.count} 项：${rewardText(outcome.rewards)}`, { module: 'ranch', event: 'ranch_task_claim', result: 'ok' });
    }
    catch (error) {
        const unknown = isUnknown(error);
        tasks = { ...tasks, doneToday: unknown, lastAt: now, result: 'error', lastError: String(error?.message || error) };
        log('牧场', `牧场任务奖励领取失败：${tasks.lastError}`, { module: 'ranch', event: 'ranch_task_claim', result: 'error' });
    }
}
async function claimBenefit() {
    benefit = today(benefit);
    const now = Date.now();
    (0, daily_completion_1.recordRewardCheck)('ranch_daily_benefit', now);
    try {
        const outcome = await dailyBenefit.claim();
        benefit = { ...benefit, doneToday: outcome.claimed, lastAt: outcome.claimed && !outcome.skipped ? now : 0, result: outcome.claimed ? 'ok' : 'none', lastError: '' };
        if (!outcome.skipped)
            log('牧场', `每日福利已领取：${rewardText(outcome.rewards)}`, { module: 'ranch', event: 'ranch_daily_benefit', result: 'ok' });
    }
    catch (error) {
        const unknown = isUnknown(error);
        benefit = { ...benefit, doneToday: unknown, lastAt: now, result: 'error', lastError: String(error?.message || error) };
        log('牧场', `每日福利领取失败：${benefit.lastError}`, { module: 'ranch', event: 'ranch_daily_benefit', result: 'error' });
    }
}
function getBenefitRoutineState() {
    benefit = today(benefit);
    return { doneToday: benefit.doneToday || !isUnlocked() || (0, daily_completion_1.isDailyComplete)('ranch_daily_benefit') || !!dailyBenefit.getCachedState()?.claimed, nextCheckAt: nextCheckAt('ranch_daily_benefit') };
}
/** 分享奖励以游戏端领取标记为准。 */
function getShareRoutineState() {
    share = today(share);
    return { doneToday: share.doneToday || !isUnlocked() || shareClaimed(), nextCheckAt: nextCheckAt('ranch_share') };
}
function getTaskRoutineState() {
    tasks = today(tasks);
    return { doneToday: tasks.doneToday || !isUnlocked(), nextCheckAt: nextCheckAt('ranch_task') };
}
/** 每日礼包页的牧场部分：键名与农场一致，前端用同一套格子展示。 */
function getOverview(taskEnabled, shareEnabled = true, benefitEnabled = true) {
    share = today(share);
    tasks = today(tasks);
    benefit = today(benefit);
    const unlocked = isUnlocked();
    return {
        unlocked,
        gifts: [
            { key: 'mall_free_gifts', label: '每日福利', enabled: benefitEnabled, doneToday: (0, daily_completion_1.isDailyComplete)('ranch_daily_benefit') || !!dailyBenefit.getCachedState()?.claimed || benefit.doneToday && benefit.result !== 'error', lastAt: benefit.lastAt, result: ['error', 'none'].includes(benefit.result) ? benefit.result : '', lastError: benefit.lastError },
            { key: 'task_claim', label: '每日任务', enabled: taskEnabled, doneToday: (0, daily_completion_1.isDailyComplete)('ranch_task'), lastAt: tasks.lastAt, result: tasks.result === 'error' ? 'error' : '', lastError: tasks.lastError },
            { key: 'daily_share', label: '分享礼包', enabled: shareEnabled, mode: 'auto_claim', doneToday: shareClaimed() || (share.doneToday && !['error', 'locked'].includes(share.result)), lastAt: share.lastAt,
                result: share.result === 'error' ? 'error' : '', lastError: share.lastError },
        ],
    };
}
module.exports = { claimShare, claimTasks, claimBenefit, getBenefitRoutineState, getShareRoutineState, getTaskRoutineState, getOverview };
//# sourceMappingURL=daily.js.map