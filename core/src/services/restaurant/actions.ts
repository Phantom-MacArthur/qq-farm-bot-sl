import { isFarmOnlyFriend } from '../../config/restaurant-automation';

const { rpc, inScene, error } = require('./transport');
const { readSnapshot, readFriends } = require('./state');
const model = require('./model');
const dishes = require('./catalog').dishes;
const { log } = require('../../utils/utils');

const LABELS: Record<string, string> = {
    create: '餐厅开张',
    restock: '餐厅补货',
    replaceDish: '更换菜品',
    research: '菜品研发',
    trial: '菜品试做',
    revealRecipe: '查看试做配方',
    hire: '雇佣员工',
    changeJob: '调整工作',
    claimWage: '领取兼职工资',
    claimEmploymentReward: '领取雇佣结算物品',
    useItem: '使用餐厅道具',
    mooch: '蹭饭',
    cleanTrash: '清理餐厅垃圾',
    processOrders: '处理餐厅订单',
    markRecipeViewed: '查看菜谱',
    markResearchableRedDot: '清除研发提示',
    markResearchPopupViewed: '已读研发提示',
    claimTask: '领取任务奖励',
    dispatchStudy: '派遣偷师',
    recallStudy: '召回偷师',
    visitFriend: '查看好友餐厅',
    previewLayout: '预览装修布局',
    saveLayout: '保存装修布局',
    buyMallGoods: '购买餐厅商城商品',
    claimOpeningTask: '领取开业大吉任务奖励',
    claimOpeningTier: '领取开业大吉阶段奖励',
    claimOpeningAll: '一键领取开业大吉奖励',
    claimBattlePass: '领取爆单计划奖励',
    claimBattlePassAll: '一键领取爆单计划奖励',
};

function intValue(value: any, label: string, min = 0, max = Number.MAX_SAFE_INTEGER): number {
    const n = Number(value);
    if (!Number.isSafeInteger(n) || n < min || n > max) throw error('RESTAURANT_INVALID_INPUT', `${label}无效`);
    return n;
}

function gidValue(value: any): string {
    const gid = String(value ?? '').trim();
    if (isFarmOnlyFriend(gid)) throw error('RESTAURANT_INVALID_INPUT', '小果没有餐厅');
    if (!gid || !/^\d{1,20}$/.test(gid)) throw error('RESTAURANT_INVALID_INPUT', '好友 GID 无效');
    return gid;
}

function mergeRewards(list: any[]): any[] {
    const map = new Map<number, any>();
    for (const item of list) {
        if (!item || !item.itemId) continue;
        const prev = map.get(item.itemId);
        if (prev) {
            prev.amount += item.amount;
            prev.amountText = String(prev.amount);
        } else {
            map.set(item.itemId, { ...item });
        }
    }
    return Array.from(map.values());
}

function snapshotCosts(reply: any): any[] {
    return model.mapItemChanges(Array.isArray(reply?.costs) ? reply.costs : reply?.cost ? [reply.cost] : []);
}

function costText(costs: any[]): string {
    return costs.map(c => `${c.name} ×${Math.abs(c.amount)}`).join('、');
}

function logEvent(event: string, message: string): void {
    try {
        log('餐厅', message, { module: 'restaurant', event, result: 'ok' });
    } catch { /* 日志失败不影响操作结果 */ }
}

function normalizePlacementUpdates(raw: any): any[] {
    if (!Array.isArray(raw) || !raw.length) throw error('RESTAURANT_INVALID_INPUT', '请先选择要摆放的家具');
    if (raw.length > 80) throw error('RESTAURANT_INVALID_INPUT', '一次最多保存 80 个家具位置');
    return raw.map((item: any) => {
        const posRaw = item?.placement || item?.pos || item?.position || {};
        const instanceId = item?.instanceId ?? item?.instance_id;
        const itemId = item?.itemId ?? item?.item_id ?? item?.furnitureCfgId ?? item?.furniture_cfg_id ?? item?.furnitureId ?? item?.furniture_id;
        const hasNewPlacement = posRaw.zone_id !== undefined || posRaw.zoneId !== undefined;
        const placement: any = {
            zone_id: intValue(hasNewPlacement ? (posRaw.zone_id ?? posRaw.zoneId) : (posRaw.category ?? 102), '区域', 1, 999),
            position_x: intValue(hasNewPlacement ? (posRaw.position_x ?? posRaw.positionX ?? posRaw.x ?? 8) : (posRaw.subcategory ?? posRaw.x ?? 8), 'X 坐标', 0, 99),
            position_y: intValue(hasNewPlacement ? (posRaw.position_y ?? posRaw.positionY ?? posRaw.y ?? 8) : (posRaw.x ?? posRaw.y ?? 8), 'Y 坐标', 0, 99),
            direction: intValue(hasNewPlacement ? (posRaw.direction ?? 1) : (posRaw.y ?? 1), '朝向', 0, 9),
        };
        const placed: any = { placement };
        if (instanceId !== undefined && instanceId !== null && instanceId !== '' && Number(instanceId) > 0) {
            placed.instance_id = intValue(instanceId, '家具实例', 1, 2147483647);
        } else {
            placed.item_id = intValue(itemId, '家具编号', 1);
        }
        return placed;
    });
}

async function layoutRequest(payload: any) {
    const change: any = { removed_instance_ids: Buffer.alloc(0) };
    const skinId = payload.skinId;
    if (!skinId) {
        change.added = normalizePlacementUpdates(payload.placements);
        return { change };
    }
    const skin = require('./catalog').furniture[intValue(skinId, '皮肤编号', 1)];
    if (!skin || skin.skinId !== skinId) throw error('RESTAURANT_INVALID_INPUT', '家具皮肤不存在');
    const layout = (await rpc('get'))?.restaurant?.layout;
    if (skin.type === '地板') {
        const cells = (layout?.covers || []).flatMap((cover: any) => cover.cell_ids || []);
        if (!cells.length) throw error('RESTAURANT_NO_FLOOR', '未读取到可更换的地板');
        change.covers = [{ item_id: skinId, cell_ids: cells }];
    } else {
        const ids = new Set(payload.targetIds ?? [payload.targetId]);
        const targets = (layout?.furnitures || []).filter((f: any) => f.placement
            && model.num(f.item_id) === skin.baseId && model.num(f.skin?.skin_id) !== skinId);
        const selected = payload.targetIds ? targets : targets.filter((f: any) => ids.has(model.num(f.instance_id)));
        if (!ids.size || selected.length !== ids.size || selected.some((f: any) => !ids.has(model.num(f.instance_id))))
            throw error('RESTAURANT_TARGET_CHANGED', '目标家具已变化，请刷新后重新选择');
        change.updated = selected.map((f: any) => ({ instance_id: f.instance_id, item_id: f.item_id,
            placement: f.placement, skin: { skin_id: skinId } }));
    }
    return { change };
}

async function withFriendVisit<T>(gid: string, run: () => Promise<T>): Promise<T> {
    await rpc('enterFriend', { host_gid: gid, global_scene_id: 3, reason: 2 }, true);
    try {
        return await run();
    } finally {
        await rpc('leaveFriend', { host_gid: gid, global_scene_id: 3 }, true);
    }
}

async function operate(action: string, input: any = {}, automated = false): Promise<any> {
    const payload = input && typeof input === 'object' ? input : {};
    if (!Object.hasOwn(LABELS, action)) {
        throw error('RESTAURANT_UNKNOWN_ACTION', `不支持的餐厅操作：${action}（${Object.keys(LABELS).join('/')}）`);
    }
    return inScene(async () => {
        let notice = '';
        let costs: any[] = [];
        let rewards: any[] = [];
        let completed = 0;
        let event = '';
        let layoutPreview: any = null;
        let trialFeedback: { matchedIds: number[], missedIds: number[] } | undefined;
        let visit: any = null;

        switch (action) {
        case 'create': {
            const name = String(payload.name || '').trim();
            if (!name) throw error('RESTAURANT_INVALID_INPUT', '请填写餐厅名称');
            if (name.length > 20) throw error('RESTAURANT_INVALID_INPUT', '餐厅名称不能超过 20 个字');
            const cuisineId = intValue(payload.cuisineId ?? payload.cuisine_id, '菜系', 1, 99);
            const characterId = intValue(payload.avatar ?? payload.characterId ?? payload.character_id ?? 1, '餐厅形象', 1, 99);
            await rpc('create', { name, cuisine_id: cuisineId, character_id: characterId }, true);
            notice = `餐厅「${name}」开张成功`;
            event = 'restaurant_create';
            completed = 1;
            break;
        }
        case 'restock': {
            const raw = await rpc('get');
            const restaurant = raw?.restaurant;
            const slots = model.mapSlots(restaurant?.dish_slots);
            if (!slots.length) throw error('RESTAURANT_NO_SLOTS', '未读取到菜品槽位');
            const all = payload.all === true;
            if (all) {
                const targets = slots.filter(s => s.active && s.dishId > 0 && s.maxStock > 0 && s.stock < s.maxStock);
                if (!targets.length) throw error('RESTAURANT_NOTHING_TO_RESTOCK', '所有菜品库存已满，无需补货');
                if (automated) {
                    const total = targets.reduce((sum, slot) => sum + (slot.maxStock - slot.stock) * dishes[slot.dishId]?.cost, 0);
                    if (!Number.isSafeInteger(total) || !Number.isSafeInteger(payload.budget) || total > payload.budget)
                        throw error('RESTAURANT_STOCK_CHANGED', '库存变化，暂缓补货');
                }
                const reply = await rpc('restock', { all: {} }, true);
                costs = snapshotCosts(reply);
                completed = targets.length;
                notice = `已一键补货 ${targets.length} 个菜品槽位${costs.length ? `，消耗 ${costText(costs)}` : ''}`;
                event = 'restaurant_restock';
                break;
            }
            const slotId = intValue(payload.slotId ?? payload.slot_id, '槽位', 1, 99);
            const slot = slots.find(s => s.slotId === slotId);
            if (!slot) throw error('RESTAURANT_SLOT_NOT_FOUND', '菜品槽位不存在');
            if (payload.expectedDishId !== undefined && slot.dishId !== Number(payload.expectedDishId))
                throw error('RESTAURANT_SLOT_CHANGED', '槽位已变化，请刷新后重试');
            if (!slot.active || slot.dishId <= 0) throw error('RESTAURANT_SLOT_EMPTY', '该槽位尚未上架菜品');
            const remaining = slot.maxStock > 0 ? Math.max(0, slot.maxStock - slot.stock) : 0;
            if (remaining <= 0) throw error('RESTAURANT_STOCK_FULL', `${slot.dishName} 库存已满`);
            const requested = payload.count === undefined || payload.count === null || payload.count === ''
                ? remaining : intValue(payload.count, '补货数量', 1, remaining);
            const count = Math.min(requested, remaining);
            const reply = await rpc('restock', { slot: { slot_id: slot.slotId, dish_id: slot.dishId, count } }, true);
            costs = snapshotCosts(reply);
            completed = count;
            notice = `已为 ${slot.dishName} 补货 ${count} 份${costs.length ? `，消耗 ${costText(costs)}` : ''}`;
            event = 'restaurant_restock';
            break;
        }
        case 'replaceDish': {
            const slotId = intValue(payload.slotId ?? payload.slot_id, '槽位', 1, 99);
            const dishId = intValue(payload.dishId ?? payload.dish_id, '菜品', 1);
            if (payload.expectedDishId !== undefined) {
                const raw = await rpc('get');
                const current = model.mapSlots(raw?.restaurant?.dish_slots).find(s => s.slotId === slotId);
                if (!current?.unlocked || current.dishId !== Number(payload.expectedDishId))
                    throw error('RESTAURANT_SLOT_CHANGED', '槽位已变化，请刷新后重试');
            }
            await rpc('replaceDish', { slot_id: slotId, dish_id: dishId }, true);
            notice = `槽位 ${slotId} 已上架 ${model.dishName(dishId)}`;
            event = 'restaurant_replaceDish';
            completed = 1;
            break;
        }
        case 'research': {
            const recipeId = intValue(payload.recipeId ?? payload.recipe_id, '菜谱', 1);
            const reply = await rpc('research', { dish_id: recipeId }, true);
            costs = snapshotCosts(reply);
            const progress = model.mapRecipeProgress(reply.recipe);
            const seconds = progress?.researchDurationMs ? Math.max(1, Math.ceil(progress.researchDurationMs / 1000)) : 0;
            notice = `${model.dishName(recipeId)} 已开始研发${seconds ? `（约 ${seconds} 秒）` : ''}${costs.length ? `，消耗 ${costText(costs)}` : ''}`;
            event = 'restaurant_research';
            completed = 1;
            break;
        }
        case 'trial': {
            const recipeId = intValue(payload.recipeId ?? payload.recipe_id ?? payload.dishId ?? payload.dish_id, '菜谱', 1);
            const rawIds = Array.isArray(payload.ingredientIds ?? payload.ingredient_ids) ? (payload.ingredientIds ?? payload.ingredient_ids) : String(payload.ingredientIds ?? payload.ingredient_ids ?? '').split(/[\s,，]+/).filter(Boolean);
            const ingredientIds = rawIds.map((id: any) => intValue(id, '食材 ID', 1, 2147483647));
            if (!ingredientIds.length) throw error('RESTAURANT_INVALID_INPUT', '请填写食材 ID');
            const reply = await rpc('trial', { dish_id: recipeId, ingredient_ids: ingredientIds }, true);
            const matched = !!reply.matched;
            const slots = reply.slots || [];
            trialFeedback = {
                matchedIds: matched ? ingredientIds : slots.filter((slot: any) => slot.match).map((slot: any) => model.num(slot.ingredient_id)),
                missedIds: matched ? [] : slots.filter((slot: any) => !slot.match).map((slot: any) => model.num(slot.ingredient_id)),
            };
            const slotsText = slots.map((s: any) => `${model.itemName(model.num(s.ingredient_id))}${s.match ? '✓' : '✗'}`).join('、');
            notice = `${model.dishName(recipeId)} 试做${matched ? '成功，配方匹配' : '未匹配'}${slotsText ? `（${slotsText}）` : ''}`;
            rewards = reply.trial_progress ? [{ failCount: model.num(reply.trial_progress.fail_count), canReveal: !!reply.trial_progress.can_reveal }] as any : [];
            event = 'restaurant_trial';
            completed = 1;
            break;
        }
        case 'revealRecipe': {
            const recipeId = intValue(payload.recipeId ?? payload.recipe_id ?? payload.dishId ?? payload.dish_id, '菜谱', 1);
            const reply = await rpc('revealRecipe', { dish_id: recipeId }, true);
            costs = snapshotCosts(reply);
            const ids = (reply.ingredient_ids || []).map(model.num);
            trialFeedback = { matchedIds: ids, missedIds: [] };
            notice = `${model.dishName(recipeId)} 正确食材：${ids.map(model.itemName).join('、') || '无'}${costs.length ? `，消耗 ${costText(costs)}` : ''}`;
            event = 'restaurant_revealRecipe';
            completed = 1;
            break;
        }
        case 'changeJob': {
            const id = String(payload.employmentId);
            if (!automated || !/^[1-9]\d*$/.test(id)) throw error('RESTAURANT_INVALID_INPUT', '缺少可调岗的雇佣合同');
            const job = intValue(payload.role, '职位', 1, 3);
            const reply = await rpc('changeJob', { employment_id: id, job }, true);
            if (model.num(reply.staff?.job) !== job) throw error('RESTAURANT_JOB_FAILED', '未确认调岗结果');
            notice = `已将${reply.staff.profile?.name || '员工'}调整为${model.roleName(job)}`;
            event = 'restaurant_change_job';
            completed = 1;
            break;
        }
        case 'claimWage':
        case 'claimEmploymentReward': {
            const ids = payload.employmentIds;
            if (!automated || !Array.isArray(ids) || !ids.length || !ids.every(id => /^[1-9]\d*$/.test(id)))
                throw error('RESTAURANT_INVALID_INPUT', '缺少待领取的雇佣合同');
            const reply = await rpc(action, { employment_ids: ids }, true);
            rewards = model.mapItemChanges(reply.wage ? [reply.wage] : reply.rewards || []);
            completed = reply.employment_ids?.length || (rewards.length ? 1 : 0);
            if (!completed) return { status: 'skipped', completed: 0 };
            notice = action === 'claimWage' ? '已领取兼职工资' : '已领取雇佣结算物品';
            if (rewards.length) notice += '，获得' + costText(rewards);
            event = 'restaurant_employment_claim';
            break;
        }
        case 'hire': {
            const source = intValue(payload.source ?? 1, '候选来源', 1, 3);
            const staffCfgId = intValue(payload.staffCfgId ?? payload.staff_cfg_id ?? payload.cfgId ?? payload.cfg_id ?? 0, '员工编号', source === 2 ? 0 : 1);
            const optionId = intValue(payload.optionId ?? payload.option_id ?? payload.tierId ?? payload.tier_id ?? 1, '雇佣档位', 1, 99);
            const role = intValue(payload.role ?? payload.job ?? 2, '职位', 1, 3);
            const target: any = { source, tier_id: optionId, job: role };
            if (staffCfgId) target.cfg_id = staffCfgId;
            const targetId = payload.targetId ?? payload.target_id ?? payload.gid;
            if (source === 2 && (!targetId || String(targetId) === '0'))
                throw error('RESTAURANT_INVALID_INPUT', '请选择要雇佣的好友');
            if (targetId && String(targetId) !== '0') target.target_id = gidValue(targetId);
            if (!automated) {
                const employer = (await rpc('employOverview')).employer_state;
                const block = model.hireBlockReason(employer, 0, role);
                if (block) throw error('RESTAURANT_HIRE_FAILED', block);
                if (role === 1) {
                    const shop = model.mapRestaurant((await rpc('get')).restaurant);
                    if (!model.staffPlan(shop, employer).roles.includes(1))
                        throw error('RESTAURANT_HIRE_FAILED', '厨师已达到灶台数量上限');
                }
            }
            const reply = await rpc('hire', { targets: [target] }, true);
            costs = reply.total_cost ? model.mapItemChanges([reply.total_cost]) : [];
            const result = (reply.results || [])[0];
            if (model.num(result?.code) === 1054305) throw error('RESTAURANT_HIRE_FAILED', '店铺员工已满');
            if (result && model.num(result.code) > 0) throw error('RESTAURANT_HIRE_FAILED', `雇佣失败（错误码 ${model.num(result.code)}）`);
            const staff = result?.staff;
            const name = model.str(staff?.profile?.name) || `员工 ${staffCfgId}`;
            notice = `已雇佣 ${name}（${model.roleName(role)}）${costs.length ? `，消耗 ${costText(costs)}` : ''}`;
            event = 'restaurant_hire';
            completed = 1;
            break;
        }
        case 'useItem': {
            const id = intValue(payload.itemId, '道具', 1);
            const social = [6021, 6022, 390001].includes(id);
            if (automated || (!social && ![80041, 80042, 80043].includes(id)))
                throw error('RESTAURANT_INVALID_INPUT', '不支持使用此道具');
            const gid = payload.gid ? gidValue(payload.gid) : '';
            if ((id === 390001 && !gid) || (gid && (!social || (!model.mapFriends().some((f: any) => f.gid === gid) && !(await readFriends()).some((f: any) => f.gid === gid)))))
                throw error('RESTAURANT_INVALID_INPUT', '请选择有效的好友餐厅');
            const bag = await rpc('bag', { global_scene_id: 3 });
            const count = gid ? intValue(payload.count ?? 1, '使用数量', 1) : 1;
            const item = (bag.physical_items || []).find((v: any) =>
                model.num(v.id) === id && model.num(v.count) >= count && !v.locked);
            if (!item) throw error('RESTAURANT_ITEM_UNAVAILABLE', '道具可用数量不足，请刷新仓库');
            const target = social ? { host_gid: gid || gidValue(require('../../utils/network').getUserState().gid) } : undefined;
            if (gid) await rpc('enterFriend', { host_gid: gid, global_scene_id: 3, reason: 2 }, true);
            let reply: any;
            try {
                reply = await rpc('useItem', { item: { id, count, uid: item.uid }, target }, true);
            } finally {
                if (gid) {
                    try { await rpc('leaveFriend', { host_gid: gid, global_scene_id: 3 }, true); } catch { /* 外层恢复场景 */ }
                }
            }
            rewards = model.mapItemChanges(reply.items);
            const used = (reply.used_items || []).find((row: any) => model.num(row.id) === id);
            completed = used ? Math.abs(model.num(used.count)) : count;
            notice = '已使用' + model.itemName(id) + ' × ' + completed;
            event = 'restaurant_use_item';
            break;
        }
        case 'mooch': {
            const gid = gidValue(payload.gid);
            const mooch = () => rpc('mooch', { host_gid: gid }, true);
            const reply: any = automated ? await mooch() : await withFriendVisit(gid, mooch);
            const dishes = (reply.dishes || []).map((d: any) => `${model.dishName(model.num(d.dish_id))} ×${model.num(d.count)}`);
            costs = model.mapItemChanges(reply.lost_items);
            const details = [...dishes];
            if (model.num(reply.coin)) details.push(`美食金币 +${model.num(reply.coin)}`);
            if (model.num(reply.exp)) details.push(`经验 +${model.num(reply.exp)}`);
            if (costs.length) details.push(`损失 ${costText(costs)}`);
            notice = [reply.guard_catch ? '蹭饭被安保发现' : '蹭饭', ...details].join(' · ');
            completed = dishes.length;
            event = 'restaurant_mooch';
            break;
        }
        case 'cleanTrash': {
            const gidText = String(payload.gid ?? payload.ownerGid ?? payload.owner_gid ?? '').trim();
            if (gidText && !/^\d{1,20}$/.test(gidText)) throw error('RESTAURANT_INVALID_INPUT', '好友 GID 无效');
            let reply: any;
            if (gidText) {
                const clean = () => rpc('cleanTrash', { host_gid: gidText, trash_ids: Buffer.alloc(0) }, true);
                reply = automated ? await clean() : await withFriendVisit(gidText, clean);
            } else {
                reply = await rpc('cleanTrash', { trash_ids: Buffer.alloc(0) }, true);
            }
            rewards = model.mapItemChanges(reply.rewards || []);
            completed = model.num(reply.cleaned_count);
            notice = `已清理餐厅垃圾 ${completed} 处${rewards.length ? `，获得 ${rewards.map(r => `${r.name} ×${r.amount}`).join('、')}` : ''}`;
            event = 'restaurant_clean';
            break;
        }
        case 'processOrders': {
            if (payload.checkoutOrderId !== undefined) {
                const id = intValue(payload.checkoutOrderId, '订单号', 1, 0xffffffff);
                const reply = await rpc('orders', { checkout_order_ids: [id], timestamp: Date.now() }, true);
                if (reply.rejected_orders?.length) throw error('RESTAURANT_ORDER_REJECTED', '结账未被接受，请刷新订单');
                rewards = model.mapItemChanges(reply.rewards || []);
                event = 'restaurant_processOrders';
                notice = `已提交订单 #${id} 结账`;
                break;
            }
            const placeId = intValue(payload.placeId ?? payload.place_id ?? payload.tableId ?? payload.table_id, '餐桌', 1);
            const clientOrderId = intValue(payload.clientOrderId ?? payload.client_order_id ?? payload.orderId ?? payload.order_id ?? placeId, '订单号', 0);
            const reply = await rpc('orders', { orders: [{ place_id: placeId, client_order_id: clientOrderId }], timestamp: Date.now() }, true);
            const accepted = reply.accepted_orders || [];
            if (!accepted.length) throw error('RESTAURANT_ORDER_REJECTED', '订单未被接受，请刷新订单');
            notice = `已处理订单${accepted.length ? ` ${accepted.length} 单` : ''}`;
            completed = accepted.length;
            event = 'restaurant_processOrders';
            break;
        }
        case 'markRecipeViewed': {
            const recipeId = intValue(payload.recipeId ?? payload.recipe_id, '菜谱', 1);
            await rpc('recipeViewed', { dish_ids: [recipeId] }, true);
            return { status: 'confirmed', notice: '', snapshot: null, refreshRequired: false };
        }
        case 'markResearchableRedDot': {
            await rpc('researchableRedDot', {}, true);
            return { status: 'confirmed', notice: '', snapshot: null, refreshRequired: false };
        }
        case 'markResearchPopupViewed': {
            const recipeId = intValue(payload.recipeId ?? payload.recipe_id, '菜谱', 1);
            await rpc('researchPopupViewed', { dish_id: recipeId }, true);
            return { status: 'confirmed', notice: '', snapshot: null, refreshRequired: false };
        }
        case 'claimTask': {
            const taskId = intValue(payload.taskId ?? payload.task_id ?? payload.id, '任务', 1);
            const reply = await rpc('claimTask', { id: taskId, do_shared: false }, true);
            rewards = model.mapItemChanges(reply.items || []);
            notice = `已领取任务奖励${rewards.length ? `：${rewards.map(r => `${r.name} ×${r.amount}`).join('、')}` : ''}`;
            event = 'restaurant_task_claim';
            completed = 1;
            break;
        }
        case 'dispatchStudy': {
            const gid = gidValue(payload.gid ?? payload.hostGid ?? payload.host_gid);
            const recipeId = intValue(payload.recipeId ?? payload.recipe_id ?? payload.dishId ?? payload.dish_id, '菜谱', 1);
            const request: any = { host_gid: gid, dish_id: recipeId };
            const hostType = Number(payload.hostType ?? payload.host_type ?? 0);
            if (Number.isSafeInteger(hostType) && hostType > 0) request.host_type = hostType;
            // 托管在同一次进店中选菜、派遣。手动选菜时列表请求已退出好友场景。
            const dispatch = () => rpc('dispatchStudy', request, true);
            const reply: any = automated ? await dispatch() : await withFriendVisit(gid, dispatch);
            const cost = reply.preview?.max_tuition ? model.mapItemChanges([reply.preview.max_tuition])[0] : null;
            if (cost) costs = [cost];
            const sec = model.num(reply.preview?.plan_study_sec);
            notice = `已开始偷师 ${model.dishName(recipeId)}${sec ? `（约 ${Math.ceil(sec / 60)} 分钟）` : ''}${cost ? `，预计消耗 ${cost.name} ×${cost.amount}` : ''}`;
            event = 'restaurant_study_dispatch';
            completed = 1;
            break;
        }
        case 'recallStudy': {
            const dispatchId = intValue(payload.dispatchId ?? payload.dispatch_id, '偷师任务', 1);
            const reply = await rpc('recallStudy', { dispatch_id: dispatchId }, true);
            const gain = reply.gain_result || {};
            const gained = model.num(gain.gained_proficiency);
            const total = model.num(gain.total_proficiency);
            notice = `已召回偷师任务 #${dispatchId}${gained ? `，获得熟练度 +${gained}（当前 ${total}）` : ''}${gain.proficiency_full ? '，熟练度已满' : ''}`;
            event = 'restaurant_study_recall';
            completed = 1;
            break;
        }
        case 'visitFriend': {
            const gid = gidValue(payload.gid);
            await rpc('enterFriend', { host_gid: gid, global_scene_id: 3, reason: 2 }, true);
            let viewReply: any = null;
            let candidateReply: any = null;
            let leaveError = '';
            try {
                if (!payload.studyOnly) viewReply = await rpc('visitorView', { host_gid: gid });
                try {
                    candidateReply = await rpc('studyCandidates', { host_gid: gid });
                } catch (cause) { if (payload.studyOnly) throw cause; }
            } finally {
                try {
                    await rpc('leaveFriend', { host_gid: gid, global_scene_id: 3 }, true);
                } catch (cause: any) {
                    leaveError = String(cause?.message || cause || '离开好友餐厅失败');
                }
            }
            visit = {
                gid,
                ...(payload.studyOnly ? {} : model.mapVisitor(viewReply?.restaurant)),
                studyCandidates: model.mapStudyCandidates(candidateReply),
            };
            notice = leaveError ? `已读取好友餐厅，但离开好友场景失败：${leaveError}` : '已读取好友餐厅';
            return { status: 'confirmed', visit, notice, refreshRequired: false, completed: 1 };
        }
        case 'previewLayout':
        case 'saveLayout': {
            const request = await layoutRequest(payload);
            const preview = await rpc('previewLayout', request);
            layoutPreview = model.mapLayoutPreview(preview);
            const { change } = request;
            const quote = JSON.stringify([change, layoutPreview.costs.map((c: any) => [c.itemId, c.amount]), layoutPreview.decorChange?.newScore]);
            if (action === 'previewLayout') {
                return { status: 'confirmed', layoutPreview: { ...layoutPreview, quote }, notice: '已计算装修评分与消耗', refreshRequired: false };
            }
            if (payload.quote !== quote)
                throw error('RESTAURANT_LAYOUT_CHANGED', '位置、评分或费用已变化，请重新预览');
            if (layoutPreview.costs.some((c: any) => c.itemId !== 1034))
                throw error('RESTAURANT_LAYOUT_COST', '仅支持使用美食金币装修');
            const reply = await rpc('saveLayout', request, true);
            costs = model.mapItemChanges(reply?.costs || []);
            completed = change.added?.length || change.updated?.length || 1;
            notice = `装修已保存${costs.length ? `，消耗 ${costText(costs)}` : ''}`;
            event = 'restaurant_layout_save';
            layoutPreview = null;
            break;
        }
        case 'buyMallGoods': {
            const goodsId = intValue(payload.goodsId ?? payload.goods_id ?? payload.productId ?? payload.product_id ?? payload.id, '商品', 1);
            let buyNum = intValue(payload.count ?? payload.buyNum ?? payload.buy_num ?? 1, '购买数量', 1, 999);
            const requestedSlot = Number(payload.slotType ?? payload.slot_type ?? 0);
            const slots = Number.isSafeInteger(requestedSlot) && requestedSlot > 0 ? [requestedSlot] : [8, 9];
            let product: any = null;
            for (const slotType of slots) {
                let reply: any;
                try {
                    reply = await rpc('mallList', { slot_type: slotType, is_manual_open: true, global_scene_id: 3 });
                } catch {
                    continue;
                }
                const list = model.mapMallList(reply, slotType);
                const found = list.products.find((p: any) => p.productId === goodsId);
                if (found) {
                    product = found;
                    break;
                }
            }
            if (!product) throw error('RESTAURANT_MALL_PRODUCT_NOT_FOUND', '餐厅商城商品不存在或已下架');
            if (automated && payload.barley) {
                if (!model.isDailyBarley(product)) throw error('RESTAURANT_PRICE_CHANGED', '大麦商品信息已变化，已跳过购买');
            } else if (automated && (!product.isFree || product.price?.unitPrice !== 0 || product.price?.itemId === 1004)) {
                throw error('RESTAURANT_PRICE_CHANGED', '托管仅领取免费商品');
            }
            if (!product.canBuy) throw error('RESTAURANT_MALL_UNAVAILABLE', product.unavailableReason || '商品当前不可购买');
            if (!product.isFree && (payload.priceId !== product.price.itemId || payload.price !== product.price.count)) {
                throw error('RESTAURANT_PRICE_CHANGED', '商品价格已变化，请刷新后重新确认');
            }
            if (product.isFree) buyNum = 1;
            if (product.remaining !== null && buyNum > product.remaining) {
                throw error('RESTAURANT_MALL_LIMIT', `该商品剩余可购 ${product.remaining} 份`);
            }
            const reply = await rpc('mallBuy', { goods_id: goodsId, count: buyNum }, true);
            if (reply.success !== true) throw error('RESTAURANT_MALL_BUY_FAILED', '商城未确认购买成功，请刷新核对');
            rewards = model.mapItemChanges(reply.reward_items || product.rewards || []);
            if (!product.isFree && product.price?.itemId > 0) {
                costs = [{
                    itemId: product.price.itemId,
                    name: product.price.name,
                    amount: Number(product.price.count || 0) * buyNum,
                    amountText: String(Number(product.price.count || 0) * buyNum),
                    icon: product.price.icon,
                }];
            }
            notice = product.isFree
                ? `已领取 ${product.name} ×${buyNum}${rewards.length ? `，获得 ${rewards.map((r: any) => `${r.name} ×${r.amount}`).join('、')}` : ''}`
                : `已购买 ${product.name} ×${buyNum}${costs.length ? `，消耗 ${costText(costs)}` : ''}${rewards.length ? `，获得 ${rewards.map((r: any) => `${r.name} ×${r.amount}`).join('、')}` : ''}`;
            event = 'restaurant_mall_buy';
            completed = buyNum;
            break;
        }
        case 'claimOpeningTask':
        case 'claimOpeningTier':
        case 'claimOpeningAll': {
            const list = await rpc('activityList', { game_scene_id: 3 });
            const opening = model.mapOpeningActivity(list);
            if (!opening) throw error('RESTAURANT_ACTIVITY_NOT_FOUND', '未找到开业大吉活动');
            const targets = action === 'claimOpeningAll'
                ? [
                    ...opening.tasks.filter((t: any) => t.canClaim).map((t: any) => ({ kind: 'task', id: t.taskId })),
                    ...opening.tiers.filter((t: any) => t.canClaim).map((t: any) => ({ kind: 'tier', id: t.tierId })),
                ]
                : action === 'claimOpeningTask'
                    ? [{ kind: 'task', id: intValue(payload.taskId ?? payload.task_id, '任务', 1) }]
                    : [{ kind: 'tier', id: intValue(payload.tierId ?? payload.tier_id, '阶段奖励', 1) }];
            if (!targets.length) throw error('RESTAURANT_NOTHING_TO_CLAIM', '暂无可领取的开业大吉奖励');
            let claimed = 0;
            let lastError: any = null;
            for (const target of automated ? targets.slice(0, 4) : targets) {
                try {
                    const reply = target.kind === 'task'
                        ? await rpc('activityOperate', {
                            activity_id: opening.activityId,
                            operate_type: 82,
                            task_claim: { task_id: target.id },
                        }, true)
                        : await rpc('activityOperate', {
                            activity_id: opening.activityId,
                            operate_type: 83,
                            task_tier_claim: { tier_id: target.id },
                        }, true);
                    const awardRaw = target.kind === 'task' ? reply?.task_claim?.awards : reply?.task_tier_claim?.awards;
                    rewards.push(...model.mapItemChanges(awardRaw || []));
                    claimed += 1;
                } catch (err) {
                    lastError = err;
                    if (automated || targets.length === 1) throw err;
                }
            }
            if (!claimed && lastError) throw lastError;
            rewards = mergeRewards(rewards);
            notice = `已领取开业大吉奖励 ${claimed} 项${rewards.length ? `，获得 ${rewards.map((r: any) => `${r.name} ×${r.amount}`).join('、')}` : ''}`;
            event = 'restaurant_activity_claim';
            completed = claimed;
            break;
        }
        case 'claimBattlePass':
        case 'claimBattlePassAll': {
            const list = await rpc('activityList', { game_scene_id: 3 });
            const battlePass = model.mapBattlePassActivity(list);
            if (!battlePass) throw error('RESTAURANT_ACTIVITY_NOT_FOUND', '未找到爆单计划活动');
            const tierIds = action === 'claimBattlePassAll'
                ? battlePass.claimableTierIds
                : [intValue(payload.tierId ?? payload.tier_id, '奖励等级', 1)];
            if (!tierIds.length) throw error('RESTAURANT_NOTHING_TO_CLAIM', '暂无可领取的爆单计划奖励');
            let claimed = 0;
            let lastError: any = null;
            for (const tierId of automated ? tierIds.slice(0, 4) : tierIds) {
                try {
                    const reply = await rpc('activityOperate', {
                        activity_id: battlePass.activityId,
                        operate_type: 76,
                        growth_fund_claim: { tier_id: tierId },
                    }, true);
                    rewards.push(...model.mapItemChanges(reply?.growth_fund_claim?.awards || []));
                    claimed += 1;
                } catch (err) {
                    lastError = err;
                    if (automated || tierIds.length === 1) throw err;
                }
            }
            if (!claimed && lastError) throw lastError;
            rewards = mergeRewards(rewards);
            notice = `已领取爆单计划奖励 ${claimed} 档${rewards.length ? `，获得 ${rewards.map((r: any) => `${r.name} ×${r.amount}`).join('、')}` : ''}`;
            event = 'restaurant_battle_pass_claim';
            completed = claimed;
            break;
        }
        default:
            throw error('RESTAURANT_UNKNOWN_ACTION', `不支持的餐厅操作：${action}`);
        }

        // 托管在同一次场景访问内执行多项操作，不逐项重读整页。
        if (automated) {
            if (event) logEvent(event, '托管 · ' + notice);
            return { status: 'confirmed', notice, costs, rewards, completed };
        }
        let snapshot: any = null;
        let refreshRequired = false;
        try {
            snapshot = await readSnapshot(String(payload.view || 'overview'));
        } catch {
            refreshRequired = true;
        }
        if (event) logEvent(event, notice);
        return {
            status: 'confirmed',
            snapshot,
            refreshRequired,
            notice,
            costs,
            rewards,
            completed,
            layoutPreview,
            ...(trialFeedback ? { trialFeedback } : {}),
        };
    });
}

module.exports = { operate, withFriendVisit, LABELS, normalizePlacementUpdates };
