import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { emitFarmReward } from './farm-activity-events';

function historyPath(accountId = process.env.FARM_ACCOUNT_ID) {
    if (!accountId) return null;
    const directory = process.env.FARM_DATA_DIR || path.join(__dirname, '../../data');
    return path.join(directory, 'farm-reward-history', `${Buffer.from(accountId).toString('hex')}.json`);
}

type RewardArea = 'farm' | 'ranch';

function rewardArea(record: { key?: string }): RewardArea {
    return record.key?.startsWith('ranch_') ? 'ranch' : 'farm';
}

function readRewardHistory(accountId?: string): any[] {
    const file = historyPath(accountId);
    if (!file) return [];
    try {
        const records = JSON.parse(readFileSync(file, 'utf8'));
        return Array.isArray(records) ? records : [];
    } catch {
        return [];
    }
}

export function getFarmRewardHistory(accountId?: string, area?: RewardArea): any[] {
    const records = readRewardHistory(accountId);
    return (area ? records.filter(record => rewardArea(record) === area) : records).slice(0, 100);
}

export function recordFarmReward(key: string, rewards: any[], name?: string) {
    emitFarmReward(name || (key === 'daily_share' ? '每日分享礼包' : '奖励'), rewards);
    const file = historyPath();
    if (!file) return;
    try {
        const records = [{ id: randomUUID(), key, name, rewards, claimedAt: Date.now() }, ...readRewardHistory()];
        const retained = { farm: 0, ranch: 0 };
        const recent = records.filter(record => ++retained[rewardArea(record)] <= 100);
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(`${file}.tmp`, JSON.stringify(recent), 'utf8');
        renameSync(`${file}.tmp`, file);
    } catch (error) {
        require('../utils/utils').logWarn('农场奖励', `保存领取记录失败: ${String(error)}`);
    }
}
