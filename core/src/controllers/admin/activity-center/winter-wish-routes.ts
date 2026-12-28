import type { Request } from 'express';
import type { ActivityRouteContext } from './types';

export function mountWinterWishActivityRoutes({ app, ctx, withAccount, mountGet }: ActivityRouteContext): void {
    mountGet('/api/activity-center/winter-wish', 'getWinterWishActivity');
    mountGet('/api/activity-center/winter-wish/history', 'getWinterWishHistory');
    app.post('/api/activity-center/winter-wish/draw', withAccount((accountId: string, req: Request) => (
        ctx.provider.drawWinterWish(accountId, req.body?.count ?? 1)
    )));
    app.post('/api/activity-center/winter-wish/exchange', withAccount((accountId: string, req: Request) => (
        ctx.provider.exchangeWinterWishGoods(accountId, req.body?.goodsId, req.body?.count ?? 1)
    )));
}
