import type { Application, Request, Response } from 'express';
import type { AdminContext } from './context';
export {};

/**
 * Farm-related routes: status, automation, fertilizer, lands, seeds, bag,
 * daily-gifts, accounts start/stop, farm operate, analytics.
 */

const { getLevelExpProgress } = require('../../config/gameConfig');
const { getFarmRewardHistory } = require('../../services/farm-reward-history');

const {
    getAccId,
    handleApiError,
    resolveAccId,
} = require('./middleware');

function mountFarmRoutes(app: Application, ctx: AdminContext): void {
    // API: 完整状态
    app.get('/api/status', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.json({ ok: false, error: 'Missing x-account-id' });

        try {
            const data = ctx.provider.getStatus(id);
            if (data && data.status) {
                const { level, exp } = data.status;
                const progress = getLevelExpProgress(level, exp);
                data.levelProgress = progress;
            }
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.get('/api/diamond', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });

        try {
            const diamond = await ctx.provider.getDiamondBalance(id);
            res.json({ ok: true, data: { diamond: Math.max(0, Number(diamond) || 0) } });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    // API: 角色生涯（官方统计：累计收获/摘取与各作物收获明细）
    app.get('/api/career', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });

        try {
            const gid = Number(req.query.gid) || 0;
            const data = await ctx.provider.getCareerInfo(id, gid);
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.post('/api/automation', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) {
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        }

        try {
            let lastData = null;
            for (const [k, v] of Object.entries(req.body)) {
                lastData = await ctx.provider.setAutomation(id, k, v);
            }
            res.json({ ok: true, data: lastData || {} });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.post('/api/fertilizer/buy', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) {
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        }

        try {
            const type = String(req.body?.type || 'organic');
            const count = Number(req.body?.count) || 0;
            const bought = await ctx.provider.buyFertilizer(id, type, count);
            res.json({ ok: true, bought });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    // API: 检测化肥容器并自动购买
    app.post('/api/fertilizer/check-and-buy', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) {
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        }

        try {
            const buyOrganic = req.body?.buyOrganic ?? false;
            const buyNormal = req.body?.buyNormal ?? false;
            const organicCount = Number(req.body?.organicCount) || 0;
            const organicThresholdHours = Number(req.body?.organicThresholdHours) || 0;
            const normalCount = Number(req.body?.normalCount) || 0;
            const normalThresholdHours = Number(req.body?.normalThresholdHours) || 0;

            const result = await ctx.provider.checkAndBuyFertilizer(id, {
                buyOrganic,
                buyNormal,
                organicCount,
                organicThresholdHours,
                normalCount,
                normalThresholdHours,
            });
            res.json({ ok: true, ...result });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    // API: 农田详情
    app.get('/api/lands', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false });

        try {
            const data = await ctx.provider.getLands(id, req.query.includeCareer !== '0');
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    // API: 背包中当前可对自己农场使用的特殊互动道具。
    app.get('/api/farm/interaction-items', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });

        try {
            const data = await ctx.provider.getSelfInteractionItems(id);
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    // API: 在自己农场按地块编号顺序使用特殊互动道具。
    app.post('/api/farm/interaction-items/use-batch', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });

        try {
            const data = await ctx.provider.useSelfInteractionItemBatch(id, req.body?.itemId, req.body?.landIds);
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    // API: 在自己农场放置农场级道具（烟花桶 / 小兔子 / 发疯大葱），无需选地块。
    // 农场同时存在的互动道具数量有服务端上限，撞上限时要么先清理（cleanExisting），
    // 要么由服务端拒绝后自动清理重试一次（autoRetryAfterClean，默认开）。
    app.post('/api/farm/interaction-items/use-farm', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });

        try {
            const data = await ctx.provider.useSelfFarmPlacementItem(id, req.body?.itemId, {
                cleanExisting: req.body?.cleanExisting === true,
                autoRetryAfterClean: req.body?.autoRetryAfterClean !== false,
            });
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    // API: 清理自己农场已放置的农场级互动道具（点燃烟花 / 点掉兔子），腾出同时存在名额。
    // 抓包：农场主清理 = Farming{2: 一块作物地, 5:[item_id]}，回包带点燃奖励（6001 → 经验 1101×30）。
    app.post('/api/farm/interaction-items/clean-farm', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });

        try {
            const data = await ctx.provider.cleanOwnFarmPlacementItems(id, req.body?.itemId ?? 0);
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    // API: 种子列表
    app.get('/api/seeds', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false });

        try {
            const data = await ctx.provider.getSeeds(id);
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    // API: 背包物品
    app.get('/api/bag', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false });

        try {
            const data = await ctx.provider.getBag(id);
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    // API: 使用背包物品
    app.post('/api/bag/use', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });

        try {
            const { itemId, count, uid } = req.body;
            if (!itemId) return res.status(400).json({ ok: false, error: '缺少 itemId' });
            const data = await ctx.provider.useItem(id, Number(itemId), Math.max(1, Number(count) || 1), Number(uid) || 0);
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    // API: 出售背包物品
    app.post('/api/bag/sell', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });

        try {
            const { items } = req.body;
            if (!Array.isArray(items) || items.length === 0) {
                return res.status(400).json({ ok: false, error: '缺少出售物品列表' });
            }
            const data = await ctx.provider.sellItems(id, items);
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.post('/api/seeds/purchase', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        try {
            const data = await ctx.provider.purchaseSeed(id, req.body?.goodsId, req.body?.count);
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.get('/api/illustrated', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });

        try {
            const data = await ctx.provider.getIllustratedSnapshot(id);
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.get('/api/collections', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        try {
            res.json({ ok: true, data: await ctx.provider.getCollectionsSnapshot(id) });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.post('/api/collections/:action', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        try {
            res.json({ ok: true, data: await ctx.provider.operateCollections(id, String(req.params.action), req.body) });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.get('/api/illustrated/mutations', (_req: Request, res: Response) => {
        res.json({ ok: true, data: require('../../services/collections').getMutationCatalog() });
    });

    // API: 批量锁定/解锁果实、超变果实和种子。
    app.post('/api/bag/lock', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });

        try {
            const { itemUids, locked } = req.body || {};
            if (!Array.isArray(itemUids) || itemUids.length === 0) {
                return res.status(400).json({ ok: false, error: '缺少物品 UID 列表' });
            }
            if (typeof locked !== 'boolean') {
                return res.status(400).json({ ok: false, error: 'locked 必须为布尔值' });
            }
            const data = await ctx.provider.setItemsLocked(id, itemUids, locked);
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    // API: 页面打开或用户刷新时查询主人侧待拾取宠物礼包。
    app.get('/api/dog/skill-gifts', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });

        try {
            const data = await ctx.provider.getDogSkillGiftStatus(id);
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    // API: 用户手动拾取全部待领取的“同气连枝礼包”。
    app.post('/api/dog/skill-gifts/claim', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });

        try {
            const data = await ctx.provider.claimDogSkillGifts(id);
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    // API: 获取当前账号的宠物、护主剩余时间和狗粮库存。
    app.get('/api/pets', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });

        try {
            const data = await ctx.provider.getPetInfo(id);
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    // API: 宠物技能静态文案。真实点击技能图标不会发起独立 RPC。
    app.get('/api/pets/skills', (_req: Request, res: Response) => {
        try {
            const data = require('../../services/pets').getPetSkillCatalog();
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    // API: 使用狗粮。worker 调用经真实抓包确认的 DogService.AddFood（游戏内狗盆确认行为）。
    app.post('/api/pets/food/use', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });

        try {
            const itemId = Number(req.body?.itemId) || 0;
            const count = Math.max(1, Math.trunc(Number(req.body?.count) || 1));
            const uid = Math.max(0, Number(req.body?.uid) || 0);
            if (!itemId) return res.status(400).json({ ok: false, error: '缺少 itemId' });
            const data = await ctx.provider.useDogFood(id, itemId, count, uid);
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    // API: 激活未获得的宠物（DogService.ActivateDog，消耗背包中的宠物卡）。
    app.post('/api/pets/activate', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        try {
            const dogId = Math.max(0, Number(req.body?.dogId) || 0);
            if (!dogId) return res.status(400).json({ ok: false, error: '缺少 dogId' });
            res.json({ ok: true, data: await ctx.provider.activateDog(id, dogId) });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    // API: 上场已获得宠物（DogService.DeployDog）。
    app.post('/api/pets/deploy', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        try {
            const dogId = Math.max(0, Number(req.body?.dogId) || 0);
            if (!dogId) return res.status(400).json({ ok: false, error: '缺少 dogId' });
            res.json({ ok: true, data: await ctx.provider.deployDog(id, dogId) });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    // API: 收回当前宠物（DogService.WithdrawDog，真实请求体为空）。
    app.post('/api/pets/withdraw', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        try {
            res.json({ ok: true, data: await ctx.provider.withdrawDog(id) });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    // API: 获取宠物页守护记录（DogService.GetProtectLogs，真实点击抓包确认）。
    app.get('/api/pets/protect-logs', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        try {
            res.json({ ok: true, data: await ctx.provider.getPetProtectLogs(id) });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    // API: 获取背包种子列表
    app.get('/api/bag/seeds', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });

        try {
            const data = await ctx.provider.getBagSeeds(id);
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.get('/api/farm-reward-history', (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false });
        const area = req.query.area === 'farm' || req.query.area === 'ranch' ? req.query.area : undefined;
        return res.json({ ok: true, data: getFarmRewardHistory(id, area) });
    });

    // API: 每日礼包状态总览
    app.get('/api/daily-gifts', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false });

        try {
            const data = await ctx.provider.getDailyGifts(id);
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.get('/api/daily-completion', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false });
        try {
            res.json({ ok: true, data: await ctx.provider.getDailyCompletion(id) });
        } catch (error) {
            handleApiError(res, error);
        }
    });

    // API: 启动账号
    app.post('/api/accounts/:id/start', async (req: Request, res: Response) => {
        try {
            const accountId = resolveAccId(ctx, req.params.id);

            const ok = await ctx.provider.startAccount(accountId);
            if (!ok) {
                if (!accountId) return res.status(404).json({ ok: false, error: '账号不存在' });
                return res.status(409).json({
                    ok: false,
                    error: '账号启动失败或已取消，请查看账号状态',
                    data: { runtime: ctx.provider.getAccountRuntime?.(accountId), serverTime: Date.now() },
                });
            }
            res.json({ ok: true, data: { runtime: ctx.provider.getAccountRuntime?.(accountId), serverTime: Date.now() } });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    // API: 停止账号
    app.post('/api/accounts/:id/stop', async (req: Request, res: Response) => {
        try {
            const accountId = resolveAccId(ctx, req.params.id);

            const ok = await ctx.provider.stopAccount(accountId);
            if (!ok) {
                return res.status(404).json({ ok: false, error: 'Account not found' });
            }
            res.json({ ok: true, data: { runtime: ctx.provider.getAccountRuntime?.(accountId), serverTime: Date.now() } });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    // API: 对自己农场的指定地块手动施一次化肥。
    app.post('/api/farm/fertilize', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });

        try {
            const data = await ctx.provider.fertilizeOwnLand(id, req.body?.landId, req.body?.fertilizerType);
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.post('/api/farm/fertilize-all', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        if (!['normal', 'organic'].includes(req.body?.fertilizerType)) {
            return res.status(400).json({ ok: false, error: '化肥类型必须是 normal 或 organic' });
        }
        try {
            // landIds 可选：只给勾选的土地施肥。
            const landIds = Array.isArray(req.body?.landIds) ? req.body.landIds : undefined;
            const data = await ctx.provider.fertilizeAllOwnLands(id, req.body.fertilizerType, landIds);
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    // API: 农场一键操作
    app.post('/api/farm/operate', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false });

        try {
            const { opType, landId, seedIds } = req.body;
            const data = await ctx.provider.doFarmOp(id, opType, opType === 'plant_bag' ? seedIds : landId);
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    // API: 数据分析
    app.get('/api/analytics', async (req: Request, res: Response) => {
        try {
            const sortBy = req.query.sort || 'exp';
            const { getPlantRankings } = require('../../services/analytics');
            const data = getPlantRankings(sortBy);
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });


    // ============ 配置管理 API ============

    /**
     * GET /api/config/seeds — 种子列表
     */
    app.get('/api/config/seeds', async (req: Request, res: Response) => {
        try {
            const { getAllSeeds, getItemById, parseSells } = require('../../config/gameConfig');
            const { getCalibratedSeedPrice, isSeedInCatalog, isCatalogLoaded } = require('../../services/seed-price-cache');
            const { getPlantRankings } = require('../../services/analytics');
            const seeds = getAllSeeds();
            // 效率指标复用 analytics 单一计算源，避免前端重复实现同一套公式（前端只展示数值与拼接提示文本）
            const metricsBySeed = new Map<number, any>();
            for (const r of getPlantRankings('exp')) metricsBySeed.set(Number(r.seedId), r);
            // 补充 priceId 与校准标记：calibrated=false 时 price 为 2×sells 估算值（非真实购买价，利润列应留空）
            // limited=true 表示该种子确认不在普通种子商店目录（活动/解锁卡/神秘商人等限定渠道），
            // 永远拿不到购买价，利润列展示“限定”而不是空白。
            const catalogLoaded = isCatalogLoaded();
            const data = seeds.map((s: any) => {
                const item = getItemById(s.seedId);
                const sellsList = item ? parseSells(item.sells) : [];
                const priceId = sellsList.length > 0 ? sellsList[0].currencyId : 0;
                const calibrated = getCalibratedSeedPrice(s.seedId) != null;
                const limited = catalogLoaded && !isSeedInCatalog(s.seedId);
                const r = metricsBySeed.get(Number(s.seedId));
                const metrics = r ? {
                    seasons: r.seasons,
                    exp: r.exp,
                    baseGrowTime: r.baseGrowTime,
                    firstPhase: r.reduceSec,
                    fruitCount: r.fruitCount,
                    fruitPrice: r.fruitPrice,
                    seedPrice: r.seedPrice,
                    expPerHour: r.expPerHour,
                    normalFertilizerExpPerHour: r.normalFertilizerExpPerHour,
                    incomePerSeason: r.incomePerSeason,
                    profitPerHour: r.profitPerHour,
                    normalFertilizerProfitPerHour: r.normalFertilizerProfitPerHour,
                } : null;
                return { ...s, priceId, calibrated, limited, metrics };
            });
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    /**
     * POST /api/config/seeds/calibrate — 用在线账号的种子商店目录校准购买价。
     * 目录为全服标准目录，价格与服务端全局一致，任一在线账号拉取成功即可覆盖全部种子，
     * 无需聚合多个账号；仅当某账号 worker 请求失败时才顺延下一个（纯可靠性兜底）。
     */
    app.post('/api/config/seeds/calibrate', async (_req: Request, res: Response) => {
        try {
            const { getSeedPriceCalibrationSummary } = require('../../services/seed-price-cache');
            const accounts: any[] = (ctx.provider.getAccounts()?.accounts || []) as any[];
            const online = accounts.filter((a: any) => ctx.provider.isAccountRunning(a.id));
            if (online.length === 0) return res.json({ ok: false, error: '没有在线账号，无法校准；账号上线后的常规商店拉取也会自动校准' });
            // 成功即返回，只有该账号请求抛错才试下一个，避免首个 worker 失败就白白丢掉这次校准机会
            let lastError: any = null;
            for (const account of online) {
                try {
                    // worker 内的 getAvailableSeeds 成功拉取目录时顺带写入校准缓存
                    await ctx.provider.refreshSeedShopCatalog(account.id);
                    return res.json({ ok: true, data: { accountId: account.id, accountName: account.name || '', ...getSeedPriceCalibrationSummary() } });
                } catch (e: any) {
                    lastError = e;
                }
            }
            res.json({ ok: false, error: `所有在线账号校准均失败：${lastError?.message || '未知错误'}` });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    /**
     * GET /api/config/fruits — 果实列表
     */
    app.get('/api/config/fruits', async (_req: Request, res: Response) => {
        try {
            const { getAllFruits, getPlantByFruitId, getItemImageById, parseSells } = require('../../config/gameConfig');
            const fruits = getAllFruits();
            const data = fruits.map((fruit: any) => {
                const plant = getPlantByFruitId(fruit.id);
                const sellsList = parseSells(fruit.sells);
                const effectiveList = sellsList.length > 0 ? sellsList : parseSells(fruit.cond_sells);
                return {
                    id: fruit.id,
                    name: fruit.name,
                    type: fruit.type,
                    price: effectiveList.length > 0 ? effectiveList[0].price : 0,
                    priceId: effectiveList.length > 0 ? effectiveList[0].currencyId : 0,
                    sellCond: fruit.sell_cond || null,
                    condSells: fruit.cond_sells || null,
                    level: Number(fruit.level) || 0,
                    assetName: fruit.asset_name || '',
                    desc: fruit.desc || '',
                    effectDesc: fruit.effectDesc || '',
                    rarity: Number(fruit.rarity) || 0,
                    maxCount: Number(fruit.max_count) || 9999,
                    maxOwn: Number(fruit.max_own) || 9999,
                    plantId: plant ? plant.id : null,
                    seedId: plant ? plant.seed_id : null,
                    plantName: plant ? plant.name : null,
                    image: getItemImageById(fruit.id) || '',
                };
            });
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    /**
     * GET /api/config/items — 道具列表（排除种子和果实）
     */
    app.get('/api/config/items', async (req: Request, res: Response) => {
        try {
            const { getAllItems, getItemsByType, getItemImageById, parseSells } = require('../../config/gameConfig');
            const typeFilter = req.query.type ? Number(req.query.type) : null;
            const items = typeFilter ? getItemsByType(typeFilter) : getAllItems();
            const data = items.map((item: any) => {
                const sellsList = parseSells(item.sells);
                return {
                id: item.id,
                type: item.type,
                name: item.name,
                interactionType: item.interaction_type || '',
                priceId: sellsList.length > 0 ? sellsList[0].currencyId : 0,
                price: sellsList.length > 0 ? sellsList[0].price : 0,
                sellCond: item.sell_cond || null,
                condSells: item.cond_sells || null,
                level: Number(item.level) || 0,
                assetName: item.asset_name || '',
                iconRes: item.icon_res || '',
                maxCount: Number(item.max_count) || 9999,
                maxOwn: Number(item.max_own) || 9999,
                canUse: Number(item.can_use) || 0,
                desc: item.desc || '',
                effectDesc: item.effectDesc || '',
                traitId: Number(item.trait_id) || 0,
                layer: Number(item.layer) || 0,
                rarity: Number(item.rarity) || 0,
                rarityColor: item.rarity_color || '',
                jumps: item.jumps || '',
                image: getItemImageById(item.id) || '',
                };
            });
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

}

module.exports = { mountFarmRoutes };
