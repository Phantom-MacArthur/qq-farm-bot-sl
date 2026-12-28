import type { Request, Response } from 'express';
import { getYishuAutomationWindow } from '../../../config/yishuhuanfu';
import { cacheActivityDirectory, getCachedActivityDirectory, isDirectoryActivityOpen } from '../../../services/activity-directory-cache';

const seasonRoutes = new Set(['season', 'stellar', 'shop', 'pass', 'constellation']);
// 节令目录是常驻查询，领取由该接口读取到的当期状态校验。
const directoryRoutes = new Set(['activities', 'ranch-activities', 'snapshot', 'solar-terms']);
const timeLimitedRoutes: Record<string, string> = {
    qingmei: 'qingmei', qixi: 'qixi', 'charity-red-flower': 'charity',
    weather: 'weather', 'pet-diary': 'pet', travel: 'travel',
    'milk-tea': 'milk', muge: 'muge',
};

export async function allowActivityRequest(
    req: Request, res: Response, loadDirectory: (space: 'farm' | 'ranch') => Promise<any>,
): Promise<boolean> {
    const match = /^\/api\/(activity-center|activities)\/([^/]+)(?:\/([^/]+))?/.exec(req.path);
    if (!match) return true;
    const [, , route, id] = match;
    if (directoryRoutes.has(route)) return true;

    // 雪乡围炉的同享子活动不在展示目录中，操作由分享服务读取子活动窗口后校验。
    if (route === 'share-reward' && id === '2026122204') return true;

    const space = route === 'muge' ? 'ranch' : 'farm';
    const gameplay = seasonRoutes.has(route) ? 'stellar' : route === 'autumn' ? id : timeLimitedRoutes[route];
    if (!gameplay && route !== 'share-reward' && route !== 'yishuhuanfu') return true;
    let directory = getCachedActivityDirectory(space);
    if (!directory && route !== 'yishuhuanfu') {
        const snapshot = await loadDirectory(space);
        cacheActivityDirectory(space, snapshot);
        directory = { activities: snapshot.activities || [], scannedAt: Date.now(), serverTime: snapshot.serverTime };
    }
    const serverTime = directory?.serverTime;
    const now = serverTime && directory
        ? serverTime + Math.max(0, Date.now() - directory.scannedAt) / 1000
        : Date.now() / 1000;
    let active = false;
    if (route === 'yishuhuanfu') {
        const { start, end } = getYishuAutomationWindow();
        active = start <= now && now < end;
    } else {
        active = (directory?.activities || []).some((entry: any) => {
            const matches = route === 'share-reward' ? entry.activityIds?.includes(id)
                : entry.gameplayKey === gameplay || (gameplay === 'travel' && entry.name === '川蜀纪行');
            return matches && isDirectoryActivityOpen(entry, now);
        });
    }
    if (active) return true;
    res.status(409).json({ ok: false, error: '活动未开放、已结束或开放时间未确认，请先刷新活动目录', errorCode: 'ACTIVITY_INACTIVE' });
    return false;
}
