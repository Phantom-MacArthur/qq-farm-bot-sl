export {};

const { getItemById, getItemImageById, getPlantByFruitId } = require('../config/gameConfig');
const { sendMsgAsync } = require('../utils/network');
const { types } = require('../utils/proto');
const { toLong, toNum, logWarn } = require('../utils/utils');

export interface CareerHarvestItem {
    seedId: number;
    fruitId: number;
    name: string;
    image: string;
    harvestCount: number;
}

export interface RanchCareerInfo {
    level: number;
    exp: number;
    harvest: number;
    mature: number;
    steal: number;
    products: { id: number; count: number }[];
}

export interface CareerInfo {
    gid: number;
    items: CareerHarvestItem[];
    totalHarvestCount: number;
    totalStealCount: number;
    name: string;
    avatar: string;
    level: number;
    exp: number;
    platform: number;
    openId: string;
    ranch: RanchCareerInfo | null;
    restaurant: ReturnType<typeof restaurantCareer>;
}

function restaurantCareer(info: any) {
    if (!info) return null;
    const { dishInfo, cuisineName } = require('./restaurant/model');
    // 总表与主菜、配餐分表统计的是同一批销量，不重复相加。
    const sold = info.sold_dishes?.length ? info.sold_dishes : [...(info.main_sold_dishes || []), ...(info.side_sold_dishes || [])];
    return {
        name: String(info.name || ''),
        level: toNum(info.level),
        exp: toNum(info.exp),
        cuisine: cuisineName(info.cuisine_id),
        decorLevel: toNum(info.decor_level),
        decorScore: toNum(info.decor_score),
        totalSold: toNum(info.total_sold),
        mainSold: toNum(info.total_main_sold),
        sideSold: toNum(info.total_side_sold),
        moochCount: toNum(info.freeload_count),
        flowers: toNum(info.received_flower_count),
        items: sold.map((item: any) => {
            const dish = dishInfo(item.id);
            return { seedId: dish.recipeId, name: dish.name, image: dish.hasIcon ? dish.icon : '', harvestCount: toNum(item.count) };
        }),
    };
}

async function getCareerInfo(gid: number): Promise<CareerInfo> {
    const numericGid: number = toNum(gid);
    if (!numericGid) throw new Error('缺少有效的角色 GID');

    const body: Uint8Array = types.CareerInfoGetRequest.encode(types.CareerInfoGetRequest.create({
        gid: toLong(numericGid),
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.careerpb.CareerService', 'CareerInfoGet', body);
    const reply: any = types.CareerInfoGetReply.toObject(
        types.CareerInfoGetReply.decode(replyBody),
        { longs: Number, defaults: true },
    );

    const items: CareerHarvestItem[] = (reply.harvest_items || reply.harvestItems || []).map((item: any) => {
        const fruitId: number = toNum(item.fruit_id ?? item.fruitId);
        const config = getItemById(fruitId);
        const plant = getPlantByFruitId(fruitId);
        return {
            seedId: fruitId,
            fruitId,
            name: config?.name || plant?.name || `果实${fruitId}`,
            image: getItemImageById(fruitId),
            harvestCount: toNum(item.harvest_count ?? item.harvestCount),
        };
    });

    const ranch = reply.ranch;
    return {
        gid: toNum(reply.gid) || numericGid,
        items,
        totalHarvestCount: toNum(reply.total_harvest_count ?? reply.totalHarvestCount),
        totalStealCount: toNum(reply.total_steal_count ?? reply.totalStealCount),
        name: String(reply.name || ''),
        avatar: String((reply.avatar_url ?? reply.avatarUrl) || ''),
        level: toNum(reply.level),
        exp: toNum(reply.exp),
        platform: toNum(reply.platform),
        openId: String((reply.open_id ?? reply.openId) || ''),
        restaurant: restaurantCareer(reply.restaurant),
        ranch: ranch ? {
            level: toNum(ranch.level),
            exp: toNum(ranch.exp),
            harvest: toNum(ranch.total_harvest_count),
            mature: toNum(ranch.total_mature_count),
            steal: toNum(ranch.total_steal_count),
            products: ranch.harvest_items.map((item: any) => ({ id: toNum(item.item_id), count: toNum(item.harvest_count) })),
        } : null,
    };
}

async function getCareerInfoOrNull(gid: number, propagateErrors: boolean = false): Promise<CareerInfo | null> {
    try {
        return await getCareerInfo(gid);
    } catch (error: any) {
        if (propagateErrors) throw error;
        logWarn('生涯', `查询失败: ${error && error.message ? error.message : error}`);
        return null;
    }
}

module.exports = { getCareerInfo, getCareerInfoOrNull };
