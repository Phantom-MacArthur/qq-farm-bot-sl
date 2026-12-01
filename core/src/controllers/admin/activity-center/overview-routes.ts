import type { ActivityRouteContext } from './types';
import { cacheActivityDirectory } from '../../../services/activity-directory-cache';

export function mountActivityOverviewRoutes({ app, ctx, mountGet, withAccount }: ActivityRouteContext): void {
    app.get('/api/activity-center/activities', withAccount(async (accountId) => {
        const snapshot = await ctx.provider.getActivityDirectorySnapshot(accountId);
        cacheActivityDirectory('farm', snapshot);
        return snapshot;
    }));
    app.get('/api/activity-center/ranch-activities', withAccount(async (accountId) => {
        const snapshot = await ctx.provider.getRanchActivityDirectorySnapshot(accountId);
        cacheActivityDirectory('ranch', snapshot);
        return snapshot;
    }));
    mountGet('/api/activity-center/snapshot', 'getActivityCenterSnapshot');
}
