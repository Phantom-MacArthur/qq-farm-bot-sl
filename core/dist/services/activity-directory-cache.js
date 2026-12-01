"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getCachedActivityDirectory = getCachedActivityDirectory;
exports.cacheActivityDirectory = cacheActivityDirectory;
const { getDataFile } = require('../config/runtime-paths');
const { readJsonFile, writeJsonFileAtomic } = require('./json-db');
function getCachedActivityDirectory(space) {
    const entry = readJsonFile(getDataFile('activity-directories.json'))?.[space];
    return Array.isArray(entry?.activities) && Number.isFinite(entry.scannedAt) ? entry : null;
}
function cacheActivityDirectory(space, snapshot) {
    if (!Array.isArray(snapshot?.activities))
        return;
    const file = getDataFile('activity-directories.json');
    const previous = readJsonFile(file);
    try {
        writeJsonFileAtomic(file, {
            ...previous,
            [space]: { activities: snapshot.activities, scannedAt: Date.now() },
        });
    }
    catch (error) {
        console.warn('[活动目录] 保存目录失败', error);
    }
}
//# sourceMappingURL=activity-directory-cache.js.map