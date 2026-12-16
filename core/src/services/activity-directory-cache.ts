export type ActivityDirectorySpace = 'farm' | 'ranch';

interface ActivityDirectoryCatalog {
    activities: unknown[];
    scannedAt: number;
    serverTime?: number;
}

const { getDataFile } = require('../config/runtime-paths');
const { readJsonFile, writeJsonFileAtomic } = require('./json-db');

export function isDirectoryActivityOpen(entry: { startTime?: unknown; endTime?: unknown }, now: number): boolean {
    const start = Number(entry.startTime) || 0;
    const end = Number(entry.endTime) || 0;
    return (start > 0 || end > 0) && (!start || now >= start) && (!end || now < end);
}

export function getCachedActivityDirectory(space: ActivityDirectorySpace): ActivityDirectoryCatalog | null {
    const entry = readJsonFile(getDataFile('activity-directories.json'))?.[space];
    return Array.isArray(entry?.activities) && Number.isFinite(entry.scannedAt) ? entry : null;
}

export function cacheActivityDirectory(space: ActivityDirectorySpace, snapshot: { activities?: unknown; serverTime?: number }): void {
    if (!Array.isArray(snapshot?.activities)) return;
    const file = getDataFile('activity-directories.json');
    const previous = readJsonFile(file);
    try {
        writeJsonFileAtomic(file, {
            ...previous,
            [space]: { activities: snapshot.activities, scannedAt: Date.now(), serverTime: snapshot.serverTime },
        });
    } catch (error) {
        console.warn('[活动目录] 保存目录失败', error);
    }
}
