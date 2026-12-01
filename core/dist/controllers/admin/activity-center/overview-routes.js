"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.mountActivityOverviewRoutes = mountActivityOverviewRoutes;
const activity_directory_cache_1 = require("../../../services/activity-directory-cache");
function mountActivityOverviewRoutes({ app, ctx, mountGet, withAccount }) {
    app.get('/api/activity-center/activities', withAccount(async (accountId) => {
        const snapshot = await ctx.provider.getActivityDirectorySnapshot(accountId);
        (0, activity_directory_cache_1.cacheActivityDirectory)('farm', snapshot);
        return snapshot;
    }));
    app.get('/api/activity-center/ranch-activities', withAccount(async (accountId) => {
        const snapshot = await ctx.provider.getRanchActivityDirectorySnapshot(accountId);
        (0, activity_directory_cache_1.cacheActivityDirectory)('ranch', snapshot);
        return snapshot;
    }));
    mountGet('/api/activity-center/snapshot', 'getActivityCenterSnapshot');
}
//# sourceMappingURL=overview-routes.js.map