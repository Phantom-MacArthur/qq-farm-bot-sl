export {};
/**
 * 低级农场 API - protobuf 请求、商店、铲除
 */

const protobuf = require('protobufjs');
const { sendMsgAsync, getUserState, networkEvents } = require('../../utils/network');
const { types } = require('../../utils/proto');
const { toLong, toNum, sleep, randomDelay, log, logWarn } = require('../../utils/utils');

// 操作限制更新回调 (由 friend.js 设置)
let onOperationLimitsUpdate: ((limits: any) => void) | null = null;
function setOperationLimitsCallback(callback: (limits: any) => void): void {
    onOperationLimitsUpdate = callback;
}

/**
 * 通用植物操作请求
 */
async function sendPlantRequest(
    RequestType: any,
    ReplyType: any,
    method: string,
    landIds: number[],
    hostGid: number | string,
): Promise<any> {
    const body = RequestType.encode(RequestType.create({
        land_ids: landIds,
        host_gid: toLong(hostGid),
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.plantpb.PlantService', method, body);
    return ReplyType.decode(replyBody);
}

function decodeChangedLands(replyType: any, body: Uint8Array): any {
    const reply = replyType.decode(body);
    if (reply.land?.length) networkEvents.emit('ownFarmLandsUpdated', reply.land);
    return reply;
}

async function getAllLands(): Promise<any> {
    const forecast = require('../level-forecast');
    const revision = forecast.getLandForecastRevision();
    const body = types.AllLandsRequest.encode(types.AllLandsRequest.create({})).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.plantpb.PlantService', 'AllLands', body);
    const reply = types.AllLandsReply.decode(replyBody);
    forecast.rememberLandForecast(reply.lands, getUserState(), revision);
    networkEvents.emit('ownFarmLandsUpdated', reply.lands, true);
    // 更新操作限制
    if (reply.operation_limits && onOperationLimitsUpdate) {
        onOperationLimitsUpdate(reply.operation_limits);
    }
    return reply;
}

async function harvest(landIds: number[], isAll = true): Promise<any> {
    const state = getUserState();
    const body = types.HarvestRequest.encode(types.HarvestRequest.create({
        land_ids: landIds,
        host_gid: toLong(state.gid),
        is_all: isAll,
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.plantpb.PlantService', 'Harvest', body);
    return decodeChangedLands(types.HarvestReply, replyBody);
}

async function waterLand(landIds: number[]): Promise<any> {
    const state = getUserState();
    return sendPlantRequest(types.WaterLandRequest, types.WaterLandReply, 'WaterLand', landIds, state.gid);
}

async function farming(landIds: number[], socialEventItemIds: Array<number | string> = []): Promise<any> {
    const state = getUserState();
    const body = encodeOwnFarmingRequest(landIds, state.gid, socialEventItemIds);
    const { body: replyBody } = await sendMsgAsync('gamepb.plantpb.PlantService', 'Farming', body);
    return decodeChangedLands(types.FarmingReply, replyBody);
}

/**
 * 自家单点/一键务农。官方抓包会显式编码两个值为 0 的场景字段；不能依赖 proto3 默认省略。
 * 青蛙使坏瓶属于农场级社交事件，存在时还会以 packed int64 写入 field 5。
 * 好友帮助务农使用 field_4=2，由 friend/api.ts 单独编码。
 */
function encodeOwnFarmingRequest(
    landIds: number[],
    hostGid: number | string,
    socialEventItemIds: Array<number | string> = [],
): Uint8Array {
    const normalizedSocialEventItemIds = [...new Set(
        (Array.isArray(socialEventItemIds) ? socialEventItemIds : [])
            .map((value: number | string) => toNum(value))
            .filter((value: number) => value > 0),
    )];
    return types.FarmingRequest.encode(types.FarmingRequest.create({
        land_ids: landIds,
        host_gid: toLong(hostGid),
        field_3: 0,
        field_4: 0,
        social_event_item_ids: normalizedSocialEventItemIds.map((value: number) => toLong(value)),
    })).finish();
}

// 普通肥料 ID
const NORMAL_FERTILIZER_ID: number = 1011;
// 有机肥料 ID
const ORGANIC_FERTILIZER_ID: number = 1012;
const MAX_ORGANIC_FERTILIZE_OPERATIONS: number = 240;
const MAX_ORGANIC_FERTILIZE_ROUNDS: number = 20;

const FERTILIZER_EMPTY_TTL_MS: number = 5 * 60 * 1000;
const fertilizerEmptyUntil: Map<number, number> = new Map();

function isFertilizerEmptyError(error: any): boolean {
    return isFertilizerStockError(error)
        && /容器不足|容器为空/.test([error?.errorMessage, error?.error_message, error?.message].join(' '));
}

function markFertilizerContainerEmpty(fertilizerId: number): void {
    fertilizerEmptyUntil.set(toNum(fertilizerId), Date.now() + FERTILIZER_EMPTY_TTL_MS);
}

function clearFertilizerContainerEmpty(fertilizerId: number): void {
    fertilizerEmptyUntil.delete(toNum(fertilizerId));
}

function isFertilizerContainerEmpty(fertilizerId: number): boolean {
    const key: number = toNum(fertilizerId);
    const until: number = fertilizerEmptyUntil.get(key) || 0;
    if (!until) return false;
    if (Date.now() >= until) {
        fertilizerEmptyUntil.delete(key);
        return false;
    }
    return true;
}

networkEvents?.on?.('itemChanges', (items: any[]) => {
    for (const change of items) {
        const id = toNum(change?.item?.id);
        if ((id === NORMAL_FERTILIZER_ID || id === ORGANIC_FERTILIZER_ID) && toNum(change?.delta) > 0) {
            clearFertilizerContainerEmpty(id);
        }
    }
});

async function fertilizeOne(landId: number, fertilizerId: number = NORMAL_FERTILIZER_ID): Promise<any> {
    return fertilizeBatch([landId], fertilizerId);
}

async function requestFertilize(landIds: number[], fertilizerId: number): Promise<any> {
    const body = types.FertilizeRequest.encode(types.FertilizeRequest.create({
        land_ids: landIds.map((landId: number) => toLong(landId)),
        fertilizer_id: toLong(fertilizerId),
    })).finish();
    try {
        const { body: replyBody } = await sendMsgAsync('gamepb.plantpb.PlantService', 'Fertilize', body);
        const reply = decodeChangedLands(types.FertilizeReply, replyBody);
        clearFertilizerContainerEmpty(fertilizerId);
        return reply;
    } catch (error) {
        if (isFertilizerEmptyError(error)) markFertilizerContainerEmpty(fertilizerId);
        throw error;
    }
}

// 官方一键施肥：一条请求提交多个地块，每个地块只施一次。
async function fertilizeBatch(landIds: number[], fertilizerId: number): Promise<any> {
    const reply = await requestFertilize(landIds, fertilizerId);
    if (reply.operation_limits && onOperationLimitsUpdate) {
        onOperationLimitsUpdate(reply.operation_limits);
    }
    return reply;
}

function getGatewayErrorCode(error: any): number {
    const fromField = toNum(error?.code ?? error?.errorCode ?? error?.error_code);
    if (fromField > 0) return fromField;
    const match = String(error?.message || '').match(/\bcode=(\d+)\b/i);
    return match ? toNum(match[1]) : 0;
}

function isSkippableFertilizeLandError(error: any): boolean {
    const code = getGatewayErrorCode(error);
    return code === 1001024 || code === 1001025;
}

function isFertilizerStockError(error: any): boolean {
    return getGatewayErrorCode(error) === 1000019;
}

function logFertilizerStockSkip(error: any): void {
    log('施肥', '肥料不足，已停止本次施肥，继续其他打理动作', {
        module: 'farm', event: '施肥', result: 'skip', code: getGatewayErrorCode(error),
    });
}

/**
 * 自动施肥保留逐块执行方式；手动一键施肥使用 fertilizeBatch。
 * 游戏中拖动施肥间隔很短，这里用 50ms
 */
async function fertilize(landIds: number[], fertilizerId: number = NORMAL_FERTILIZER_ID, propagateErrors: boolean = false): Promise<number> {
    if (isFertilizerContainerEmpty(fertilizerId)) return 0;
    let successCount: number = 0;
    for (const landId of landIds) {
        try {
            await requestFertilize([landId], fertilizerId);
            successCount++;
        } catch (error) {
            if (isFertilizerStockError(error)) {
                logFertilizerStockSkip(error);
                break;
            } else if (isSkippableFertilizeLandError(error)) {
                log('施肥', `第 ${landId} 块地当前不能施肥，已跳过`, {
                    module: 'farm',
                    event: '施肥',
                    result: 'skip',
                    landId,
                    code: getGatewayErrorCode(error),
                });
            } else if (propagateErrors) {
                throw error;
            } else {
                break;
            }
        }
        if (landIds.length > 1) await sleep(50);  // 50ms 间隔
    }
    return successCount;
}

/**
 * 有机肥循环施肥:
 * 按地块顺序循环施肥，失败或达到单次操作上限时停止。
 */
async function fertilizeOrganicLoop(landIds: number[] | any[], propagateErrors: boolean = false): Promise<number> {
    const ids: number[] = (Array.isArray(landIds) ? landIds : []).filter(Boolean);
    if (ids.length === 0 || isFertilizerContainerEmpty(ORGANIC_FERTILIZER_ID)) return 0;

    let successCount: number = 0;
    let idx: number = 0;
    const operationLimit = Math.min(
        MAX_ORGANIC_FERTILIZE_OPERATIONS,
        ids.length * MAX_ORGANIC_FERTILIZE_ROUNDS,
    );

    while (successCount < operationLimit) {
        const landId = ids[idx];
        try {
            await requestFertilize([landId], ORGANIC_FERTILIZER_ID);
            successCount++;
        } catch (error) {
            if (isFertilizerStockError(error)) {
                logFertilizerStockSkip(error);
                break;
            }
            if (propagateErrors) throw error;
            break;
        }

        idx = (idx + 1) % ids.length;
        await randomDelay(1000, 1500);
    }

    if (successCount >= operationLimit) {
        logWarn('施肥', `有机肥循环达到单次上限 ${operationLimit}，已停止继续请求`);
    }

    return successCount;
}

async function removePlant(landIds: number[]): Promise<any> {
    const body = types.RemovePlantRequest.encode(types.RemovePlantRequest.create({
        land_ids: landIds.map(id => toLong(id)),
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.plantpb.PlantService', 'RemovePlant', body);
    return decodeChangedLands(types.RemovePlantReply, replyBody);
}

async function upgradeLand(landId: number): Promise<any> {
    const body = types.UpgradeLandRequest.encode(types.UpgradeLandRequest.create({
        land_id: toLong(landId),
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.plantpb.PlantService', 'UpgradeLand', body);
    const reply = types.UpgradeLandReply.decode(replyBody);
    if (reply.land && toNum(reply.land.id) === landId && toNum(reply.land.level) > 0) {
        networkEvents.emit('farmLandUpgraded');
    }
    return reply;
}

async function unlockLand(landId: number, doShared: boolean = false): Promise<any> {
    const body = types.UnlockLandRequest.encode(types.UnlockLandRequest.create({
        land_id: toLong(landId),
        do_shared: !!doShared,
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.plantpb.PlantService', 'UnlockLand', body);
    return types.UnlockLandReply.decode(replyBody);
}

// ============ 商店 API ============

async function getShopProfiles(): Promise<any> {
    const body = types.ShopProfilesRequest.encode(types.ShopProfilesRequest.create({})).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.shoppb.ShopService', 'ShopProfiles', body);
    return types.ShopProfilesReply.decode(replyBody);
}

async function getShopInfo(shopId: number): Promise<any> {
    const body = types.ShopInfoRequest.encode(types.ShopInfoRequest.create({
        shop_id: toLong(shopId),
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.shoppb.ShopService', 'ShopInfo', body);
    return types.ShopInfoReply.decode(replyBody);
}

async function buyGoods(goodsId: number, num: number, price: number): Promise<any> {
    const body = types.BuyGoodsRequest.encode(types.BuyGoodsRequest.create({
        goods_id: toLong(goodsId),
        num: toLong(num),
        price: toLong(price),
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.shoppb.ShopService', 'BuyGoods', body);
    return types.BuyGoodsReply.decode(replyBody);
}

// ============ 变异图鉴 ============

async function readMutantBook(): Promise<void> {
    const body: Uint8Array = types.ReadMutantBookRequest.encode(types.ReadMutantBookRequest.create({})).finish();
    await sendMsgAsync('gamepb.mutantpb.MutantService', 'ReadMutantBook', body);
}

// ============ 种植编码 ============

function encodePlantRequest(seedId: number | string, landIds: number[]): Uint8Array {
    const writer = protobuf.Writer.create();
    const itemWriter = writer.uint32(18).fork();
    itemWriter.uint32(8).int64(seedId);
    const idsWriter = itemWriter.uint32(18).fork();
    for (const id of landIds) {
        idsWriter.int64(id);
    }
    idsWriter.ldelim();
    itemWriter.ldelim();
    return writer.finish();
}

module.exports = {
    decodeChangedLands,
    setOperationLimitsCallback,
    sendPlantRequest,
    getAllLands,
    harvest,
    waterLand,
    farming,
    encodeOwnFarmingRequest,
    fertilizeOne,
    fertilizeBatch,
    fertilize,
    isSkippableFertilizeLandError,
    isFertilizerStockError,
    logFertilizerStockSkip,
    fertilizeOrganicLoop,
    isFertilizerContainerEmpty,
    NORMAL_FERTILIZER_ID,
    ORGANIC_FERTILIZER_ID,
    removePlant,
    upgradeLand,
    unlockLand,
    getShopProfiles,
    getShopInfo,
    buyGoods,
    encodePlantRequest,
    readMutantBook,
};
