"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.submitAutomaticIllustratedClaim = submitAutomaticIllustratedClaim;
const node_crypto_1 = require("node:crypto");
const node_path_1 = __importDefault(require("node:path"));
const { getDataDir } = require('../config/runtime-paths');
const { logWarn } = require('../utils/utils');
const { readJsonFileStrict, writeJsonFileAtomic } = require('./json-db');
function readPendingClaims(file) {
    const state = readJsonFileStrict(file, () => ({}));
    if (!state || typeof state !== 'object' || Array.isArray(state)
        || Object.entries(state).some(([book, claim]) => !['1', '2', '3'].includes(book)
            || !Array.isArray(claim?.levels) || !claim.levels.length
            || claim.levels.some(level => !Number.isSafeInteger(level) || level <= 0)
            || (claim.retried !== undefined && typeof claim.retried !== 'boolean'))) {
        throw new Error('农场图鉴领奖记录格式错误');
    }
    return state;
}
async function submitAutomaticIllustratedClaim(automation, book, progress, route, send) {
    if (!automation.canContinue())
        return null;
    const accountKey = (0, node_crypto_1.createHash)('sha256').update(automation.accountId).digest('hex');
    const file = node_path_1.default.join(getDataDir(), 'illustrated-automation', `${accountKey}.json`);
    const store = (claim) => {
        const state = readPendingClaims(file);
        if (claim)
            state[book] = claim;
        else
            delete state[book];
        writeJsonFileAtomic(file, state);
    };
    let previous = readPendingClaims(file)[book];
    const eligible = [...new Set(progress.eligible)];
    if (eligible.some(level => !Number.isSafeInteger(level) || level <= 0))
        return null;
    const claimed = new Set(progress.claimed);
    if (previous) {
        const unresolved = previous.levels.filter(level => !claimed.has(level));
        if (!unresolved.length) {
            store();
            previous = undefined;
        }
        else if (previous.retried || !unresolved.every(level => eligible.includes(level))) {
            return null;
        }
    }
    if (!eligible.length)
        return null;
    let recorded = false;
    let sent = false;
    const attempt = { levels: eligible, createdAt: previous?.createdAt ?? Date.now(), retried: !!previous };
    let outcome;
    try {
        outcome = await send({
            beforeSend: () => {
                if (!automation.canContinue())
                    return new Error('图鉴奖励自动领取已暂停');
                store(attempt);
                recorded = true;
                return null;
            },
            onSent: () => { sent = true; },
        });
    }
    catch (error) {
        const rejected = error?.name === 'GatewayError' && !error.outcomeUnknown
            && error.serviceName === route.service && error.methodName === route.method;
        if (recorded && !sent)
            store(previous);
        else if (recorded && rejected)
            store(previous && { ...previous, retried: true });
        throw error;
    }
    const confirmed = new Set(outcome.claimed);
    const unresolved = attempt.levels.filter(level => !confirmed.has(level));
    try {
        store(unresolved.length ? { ...attempt, levels: unresolved } : undefined);
    }
    catch (error) {
        logWarn('图鉴', `更新领奖确认记录失败：${error.message}`);
    }
    return outcome.value;
}
//# sourceMappingURL=farm-illustrated-claim.js.map