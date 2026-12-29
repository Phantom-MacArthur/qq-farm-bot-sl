import ingredients from '../../config/restaurantIngredients.json';
import type { RestaurantConfig } from '../../config/restaurant-automation';
import { RESTAURANT_DEFAULTS, restaurantEnabled } from '../../config/restaurant-automation';
import { getLastPeriodicCheckAt } from '../daily-completion';

const network = require('../../utils/network');
const { isGatewayHealthyForBusiness, isGatewayYieldError, nextBusinessBackoffMs } = require('../../utils/low-priority-gate');
const { getAutomation, getFriendBlacklist } = require('../../models/store');
const { logWarn, getServerTimeSec } = require('../../utils/utils');
const { inScene, isUnlocked, isStaffLocked, rpc } = require('./transport');
const { runWithSendContext } = require('../ranch/context');
const { operate, withFriendVisit } = require('./actions');
const model = require('./model');
const dishes = require('./catalog').dishes;
const { readFriends } = require('./state');

// 试配只使用候选材料，不调用收费的查看配方接口。每次失败必须排除新材料。
async function trialCost(recipe: any, active: () => boolean): Promise<number | null> {
    const id = recipe.recipeId;
    const count = ingredients.counts[id];
    const candidates: number[] = dishes[id].ingredients;
    const previous = recipe.trialProgress.ingredientIds;
    const order = [...new Set<number>([...previous, ...(ingredients.suggestions[id] || []), ...candidates])]
        .filter(i => candidates.includes(i));
    const hits = new Set<number>();
    const misses = new Set<number>();
    while (active() && count && misses.size <= candidates.length - count) {
        const ids = [...hits, ...order.filter(i => !hits.has(i) && !misses.has(i))].slice(0, count);
        if (ids.length !== count) break;
        const reply = await rpc('trial', { dish_id: id, ingredient_ids: ids }, true);
        if (reply.matched) {
            const costs = model.mapItemChanges(reply.research_cost);
            if (costs.some((c: any) => c.itemId !== 1034 || c.amount < 0)) return null;
            return costs.length ? costs.reduce((n: number, c: any) => n + c.amount, 0) : dishes[id].researchCost;
        }
        const before = misses.size;
        for (const slot of reply.slots || []) {
            const item = model.num(slot.ingredient_id);
            if (ids.includes(item)) (slot.match ? hits : misses).add(item);
        }
        if (before === misses.size || hits.size >= count) break;
    }
    return null;
}

let lastReport = '';
// 好友缓存可能包含已解除关系的玩家。仅在当前账号的托管中暂避，不改用户黑名单。
const unavailableHosts = new Map<string, number>();
function skipNonFriend(gid: string, error: any) {
    if (Number(error?.code) !== 1002002 && !/\bcode=1002002\b|不是好友无法拜访/.test(String(error?.message))) return false;
    unavailableHosts.set(gid, Date.now() + 30 * 60_000);
    return true;
}

let studyCursor = 0;
let friendCursor = 0;
let retryAt = 0;
let retryDelay = 0;
function backOff() {
    retryDelay = nextBusinessBackoffMs(retryDelay);
    retryAt = Date.now() + retryDelay;
    lastReport = '网关响应异常，稍后重试';
}
function connectionFailed(error: any) {
    return isGatewayYieldError(error) || /请求超时|stage=pending/.test(String(error?.message));
}

let nextSocialAt = 0;
let nextRewardsAt = 0;
const SOCIAL_MS = 60_000;
const REWARDS_MS = 300_000;
const FRIEND_BATCH = 3;

function studyHosts(preferred: string, list: any[]): string[] {
    const ids = new Set<string>();
    const hasSummary = list.some(f => f.canStudy !== undefined);
    for (const { gid, canStudy } of list) {
        if (hasSummary && !canStudy) continue;
        if (/^[1-9]\d{0,19}$/.test(gid)) ids.add(gid);
    }
    if (preferred) return ids.has(preferred) ? [preferred] : [];
    const friends = [...ids];
    if (!friends.length) return [];
    const start = studyCursor % friends.length;
    return friends.slice(start).concat(friends.slice(0, start)).slice(0, 3);
}

const keys = Object.keys(RESTAURANT_DEFAULTS) as (keyof RestaurantConfig)[];

export function status() {
    const config = getAutomation();
    const lastAt = getLastPeriodicCheckAt('restaurant_routine');
    return {
        enabled: restaurantEnabled(config),
        lastAt,
        nextAt: restaurantEnabled(config) && lastAt ? Math.max(retryAt, lastAt + config.restaurant_interval_seconds * 1000) : 0,
        report: lastReport,
    };
}

export function restockPlan(slots: any[], budget: number) {
    const result = [];
    const low = slots.filter(s => s.unlocked && s.active && s.dishId > 0 && s.stock >= 0 && s.stock < s.maxStock);
    low.sort((a, b) => a.stock / a.maxStock - b.stock / b.maxStock || a.slotId - b.slotId);
    for (const slot of low) {
        const cost = dishes[slot.dishId]?.cost;
        if (!Number.isSafeInteger(cost) || cost < 0) continue;
        const missing = slot.maxStock - slot.stock;
        const count = cost ? Math.min(missing, Math.floor(budget / cost)) : missing;
        if (count > 0) {
            result.push({ slotId: slot.slotId, expectedDishId: slot.dishId, count, cost: count * cost });
            budget -= count * cost;
        }
    }
    return result;
}

export function placementPlan(slots: any[], recipes: any[], level: number, fill = true, upgrade = false) {
    const taken = new Set(slots.map(s => s.dishId));
    const progress = new Map(recipes.map(r => [r.recipeId, r]));
    const candidates = Object.keys(dishes).map(Number).filter(id => {
        const dish = dishes[id];
        const recipe = progress.get(id);
        return !taken.has(id) && dish.level <= level && !recipe?.levelLocked
            && (dish.type === 'side' || recipe?.mastered);
    }).sort((a, b) => dishes[b].level - dishes[a].level || dishes[b].profit - dishes[a].profit || a - b);
    const result = [];
    for (const slot of [...slots].sort((a, b) => (dishes[a.dishId]?.level || 0) - (dishes[b.dishId]?.level || 0))) {
        if (!slot.unlocked || ![1, 2].includes(slot.kind)) continue;
        if (slot.dishId ? !upgrade || !slot.active || !dishes[slot.dishId] : !fill) continue;
        const dishId = candidates.find(id => !taken.has(id) && (dishes[id].type === 'side' ? 2 : 1) === slot.kind
            && (!slot.dishId || dishes[id].level > dishes[slot.dishId].level
                || (!slot.stock && dishes[id].level === dishes[slot.dishId].level && dishes[id].profit > dishes[slot.dishId].profit)));
        if (dishId) {
            taken.add(dishId);
            result.push({ slotId: slot.slotId, dishId, expectedDishId: slot.dishId });
        }
    }
    return result;
}

function pendingIds(records: any[]): string[] {
    return [...new Set(records.map(r => model.str(r.employment_id)).filter(id => /^[1-9]\d*$/.test(id)))];
}

export function chooseHire(candidates: any[], cfg: RestaurantConfig, budget: number, role: number) {
    return candidates.filter(c => c.hireable && !c.employerShop && (c.type === 2
        ? cfg.restaurant_friend_hire && Number(c.person?.uid) > 0
        : cfg.restaurant_hire && c.staffCfgId > 0 && (c.type === 1 || c.type === 3)))
        .flatMap(c => c.options.filter((o: any) => o.durationSec === cfg.restaurant_hours * 3600
            && o.wage > 0 && o.wage <= budget)
            .map((o: any) => ({
                staffCfgId: c.staffCfgId, optionId: o.optionId, source: c.type, role,
                targetId: Number(c.person?.uid || 0), wage: o.wage,
                match: c.buffs.some((b: any) => b.scopeRole === role),
            })))
        .filter(c => Number.isSafeInteger(c.targetId) && c.targetId >= 0)
        .sort((a, b) => Number(b.match) - Number(a.match) || a.wage - b.wage)[0];
}

async function check(cfg: RestaurantConfig, active: () => boolean) {
    const raw = (await rpc('get'))?.restaurant;
    if (!raw?.profile?.name) return '请先手动开设餐厅';
    const shop = model.mapRestaurant(raw);
    const notes: string[] = [];
    let completed = 0;
    let budget = 0;
    const step = async (label: string, fn: () => Promise<void>) => {
        if (!active()) return;
        try {
            await fn();
        } catch (e: any) {
            if (!active()) return;
            if (connectionFailed(e)) throw e;
            if (isStaffLocked(e)) return;
            notes.push(label + '失败');
            logWarn('餐厅', '托管 · ' + label + '失败：' + e.message, { module: 'restaurant', event: 'restaurant_routine', result: 'error' });
        }
    };
    const submit = async (action: string, payload: any = {}, estimate = 0) => {
        if (!active()) throw new Error('托管已暂停');
        // 写请求超时也不能把同一笔预算再花一次。
        budget -= estimate;
        const result = await operate(action, payload, true);
        completed += result.completed || 0;
        const costs = result.costs || [];
        const barley = action === 'buyMallGoods' && payload.barley;
        if (costs.some((c: any) => c.itemId !== (barley ? 1036 : 1034))) {
            budget = 0;
            throw new Error('消耗币种与预期不符，已停止本轮支出');
        }
        if (barley) return; // 厨神券不计入美食金币预算。
        const spent = costs.reduce((n: number, c: any) => n + Math.abs(c.amount), 0);
        budget = Math.max(0, budget - Math.max(0, spent - estimate));
    };

    if (cfg.restaurant_clean && shop.social.trashes.length)
        await step('清理垃圾', () => submit('cleanTrash'));
    if (cfg.restaurant_checkout) await step('订单结账', async () => {
        const now = getServerTimeSec() * 1000;
        const due = shop.orders.filter((o: any) => o.endMs > 0 && o.endMs <= now && o.orderId > 0 && o.orderId <= 0xffffffff);
        for (const o of due.slice(0, 6)) await submit('processOrders', { checkoutOrderId: o.orderId });
    });
    let slots = shop.slots;
    const needPlace = slots.some((s: any) => s.unlocked && (
        (cfg.restaurant_place && !s.dishId) || (cfg.restaurant_upgrade && s.dishId && s.active)));
    const excluded = new Set(getFriendBlacklist().map(String));
    for (const [gid, until] of unavailableHosts) {
        if (until > Date.now()) excluded.add(gid);
        else unavailableHosts.delete(gid);
    }
    excluded.add(String(network.getUserState().gid));
    const socialDue = Date.now() >= nextSocialAt;
    const hiring = socialDue && (cfg.restaurant_hire || cfg.restaurant_friend_hire);
    const checkStudy = socialDue && cfg.restaurant_study;
    const researchDue = socialDue && cfg.restaurant_research;
    let recipesLoaded = false;
    let recipes: any[] = [];
    if (needPlace || checkStudy || researchDue) await step('读取菜谱', async () => {
        recipes = model.mapRecipeOverview(await rpc('recipeAll'), shop.info.level).recipes;
        recipesLoaded = true;
        if (!needPlace) return;
        const plan = placementPlan(slots, recipes, shop.info.level, cfg.restaurant_place, cfg.restaurant_upgrade);
        for (const item of plan) await submit('replaceDish', item);
        if (plan.length) slots = model.mapSlots((await rpc('get'))?.restaurant?.dish_slots);
    });
    if (!slots.some((s: any) => s.kind === 1 && s.dishId)) notes.push('暂无主菜在售');
    const refill = slots.filter((s: any) => s.active && s.dishId && s.stock < s.maxStock);
    const needsRestock = cfg.restaurant_restock && refill.length > 0;
    const research = researchDue && !recipes.some(r => r.status === 4)
        && recipes.filter(r => r.canResearch && Number.isSafeInteger(dishes[r.recipeId]?.researchCost))
            .sort((a, b) => b.profit - a.profit || a.recipeId - b.recipeId)[0];
    if (needsRestock || research || hiring || checkStudy) await step('读取余额', async () => {
        const bag = model.mapBag(await rpc('bag', { global_scene_id: 3 }));
        const coins = bag.currencies.find((c: any) => c.itemId === 1034)?.count;
        if (!Number.isSafeInteger(coins)) throw new Error('未读取到美食金币');
        budget = Math.max(0, coins - cfg.restaurant_reserve);
    });
    if (needsRestock) await step('补货', async () => {
        const plan = restockPlan(refill, budget);
        if (!plan.length) {
            notes.push('余额不足或成本未知，暂缓补货');
            return;
        }
        // 预算能覆盖所有缺口时合并为一次补货，否则本轮优先补最缺货的槽位。
        const full = plan.length === refill.length && plan.every(item =>
            refill.some(s => s.slotId === item.slotId && s.maxStock - s.stock === item.count));
        if (full) await submit('restock', { all: true, budget }, plan.reduce((sum, item) => sum + item.cost, 0));
        else await submit('restock', plan[0], plan[0].cost);
    });
    let researchStarted = false;
    if (research) await step('研发', async () => {
        const cost = dishes[research.recipeId].researchCost;
        if (cost > budget) notes.push('余额不足，暂缓研发');
        else {
            const quoted = await trialCost(research, active);
            if (quoted === null) notes.push('试配未确认或费用不符，暂缓研发');
            else if (quoted > budget) notes.push('余额不足，暂缓研发');
            else {
                await submit('research', { recipeId: research.recipeId }, quoted);
                researchStarted = true;
            }
        }
    });
    // 先完成本店经营，较慢的跨店请求留在补货之后。
    if (socialDue) nextSocialAt = Date.now() + SOCIAL_MS;
    let studyIdle = false;
    if (socialDue) await step('偷师进度', async () => {
        const reply = await rpc('studyDispatches');
        let occupied = false;
        for (const record of reply.records || []) {
            const d = model.mapStudyDispatch(record);
            if (!d.canRecall) continue;
            // DONE 仍占用派遣位，需 RecallStudy 结算熟练度后才能继续。
            const done = d.status === 2 || (d.durationSec > 0 && d.elapsedSec >= d.durationSec
                && model.tsMs(d.recallReadyAt) <= getServerTimeSec() * 1000);
            if (done) await submit('recallStudy', { dispatchId: d.dispatchId });
            else occupied = true;
        }
        studyIdle = !occupied;
    });

    let friends: any[] = [];
    if (socialDue && (cfg.restaurant_mooch || cfg.restaurant_friend_clean || (checkStudy && studyIdle && !researchStarted)))
        await step('餐厅好友', async () => {
            friends = (await readFriends(true)).filter((f: any) => !excluded.has(f.gid));
        });
    const hosts = cfg.restaurant_study && studyIdle ? studyHosts(cfg.restaurant_host, friends) : [];
    const needStudy = hosts.length > 0;
    if (checkStudy && studyIdle && !researchStarted && !needStudy) notes.push(cfg.restaurant_host ? '指定偷师好友不可用' : '暂无可偷师好友');
    if (hiring || (socialDue && cfg.restaurant_wages)) await step('员工概览', async () => {
        const { employer_state: employer, employee_state: employee } = await rpc('employOverview');
        if (cfg.restaurant_wages) {
            // 本人兼职工资和雇佣记录中的待领物品分别结算。
            const contracts = [...(employee?.active || []), ...(employee?.history || [])];
            const pending = contracts.filter(e => model.num(e.status) === 2);
            const ids = pendingIds(pending);
            if (ids.length) await step('兼职工资', () => submit('claimWage', { employmentIds: ids }));
            await step('雇佣结算', async () => {
                const { records = [] } = await rpc('records');
                const claimable = records.filter((r: any) => !model.num(r.claimed_at) && r.claimable_rewards?.length);
                const rewardIds = pendingIds(claimable);
                if (rewardIds.length) await submit('claimEmploymentReward', { employmentIds: rewardIds });
            });
        }
        if (!hiring || !employer) return;
        const { role, movable, staffCount } = model.staffPlan(shop, employer);
        if (!role) return;
        if (movable) {
            await step('调整工作', () => submit('changeJob', { employmentId: movable.employmentId, role }));
            return;
        }
        if (budget <= 0 || model.hireBlockReason(employer, staffCount, role)) return;
        await step('雇佣', async () => {
            const list = (await rpc('candidates')).candidates || [];
            const eligible = model.mapCandidates(list).filter((c: any) => c.type !== 2 || !excluded.has(c.person?.uid));
            const hire = chooseHire(eligible, cfg, budget, role);
            if (hire) await submit('hire', hire, hire.wage);
            else notes.push('暂无符合条件的员工');
        });
    });

    if (needStudy && recipesLoaded && !researchStarted) await step('派遣偷师', async () => {
        for (const gid of hosts) {
            if (!active()) return;
            if (!cfg.restaurant_host) studyCursor++;
            let dispatched = false;
            try {
                await withFriendVisit(gid, async () => {
                    const reply = await rpc('studyCandidates', { host_gid: gid });
                    const choices = model.mapStudyCandidates(reply).filter((c: any) =>
                        c.dish.hasIcon && c.dish.type === 'main' && c.dish.level <= shop.info.level
                        && c.expectedProficiency > 0 && c.totalProficiency < c.proficiencyCap
                        && !recipes.some(r => r.recipeId === c.recipeId && (r.levelLocked || r.status !== 0))
                        && c.cost?.itemId === 1034 && c.cost.amount >= 0 && c.cost.amount <= budget);
                    const [best] = choices.sort((a: any, b: any) => b.dish.profit - a.dish.profit
                        || a.cost.amount - b.cost.amount);
                    if (!best) return;
                    dispatched = true;
                    await submit('dispatchStudy', { gid, recipeId: best.recipeId }, best.cost.amount);
                });
            } catch (error: any) {
                if (!dispatched && skipNonFriend(gid, error)) continue;
                if (dispatched || cfg.restaurant_host || !/105410[256]|非双向好友/.test(String(error.message))) throw error;
            }
            if (dispatched) return;
        }
        notes.push('暂无符合条件的偷师菜谱');
    });
    const targets = friends.filter(f => !unavailableHosts.has(f.gid)
        && ((cfg.restaurant_friend_clean && f.canClean) || (cfg.restaurant_mooch && f.canMooch)));
    const start = friendCursor % (targets.length || 1);
    for (const friend of targets.slice(start).concat(targets.slice(0, start)).slice(0, FRIEND_BATCH)) {
        friendCursor++;
        if (!active()) return;
        const target = { gid: friend.gid };
        await step('拜访好友', async () => {
            try {
                await withFriendVisit(friend.gid, async () => {
                    if (cfg.restaurant_friend_clean && friend.canClean)
                        await step('清理好友垃圾', () => submit('cleanTrash', target));
                    if (cfg.restaurant_mooch && friend.canMooch)
                        await step('蹭饭', () => submit('mooch', target));
                });
            } catch (error) {
                if (!skipNonFriend(friend.gid, error)) throw error;
            }
        });
    }
    // 短间隔时将奖励放到非社交轮，避免同一轮连续查询任务、活动和商城。
    const deferRewards = !nextRewardsAt && socialDue && cfg.restaurant_interval_seconds < 60
        && (cfg.restaurant_mooch || cfg.restaurant_friend_clean || checkStudy || hiring);
    if (deferRewards) nextRewardsAt = Date.now();
    else if (Date.now() >= nextRewardsAt) {
        if (cfg.restaurant_tasks) await step('餐厅任务', async () => {
            const tasks = model.mapTasks(await rpc('tasks', { global_scene_id: 3 }));
            for (const task of tasks.filter((t: any) => t.canClaim).slice(0, 5))
                await submit('claimTask', { taskId: task.taskId });
        });
        if (cfg.restaurant_opening || cfg.restaurant_pass) await step('读取活动', async () => {
            const { opening, battlePass } = model.mapRestaurantActivities(await rpc('activityList', { game_scene_id: 3 }));
            if (cfg.restaurant_opening && (opening?.claimableTaskCount || opening?.claimableTierCount))
                await step('开业大吉', () => submit('claimOpeningAll'));
            if (cfg.restaurant_pass && battlePass?.claimableCount)
                await step('爆单计划', () => submit('claimBattlePassAll'));
        });
        if (cfg.restaurant_free_gifts || cfg.restaurant_buy_barley) await step('餐厅商城', async () => {
            for (const slotType of cfg.restaurant_free_gifts ? [8, 9] : [9]) {
                const list = await rpc('mallList', { slot_type: slotType, global_scene_id: 3, is_manual_open: false });
                const { products } = model.mapMallList(list, slotType);
                if (cfg.restaurant_free_gifts) {
                    for (const p of products.filter((p: any) => p.canBuy && p.isFree && !p.price.unitPrice && p.price.itemId !== 1004 && p.remaining > 0).slice(0, 2))
                        await submit('buyMallGoods', { slotType, goodsId: p.productId, count: 1 });
                }
                if (slotType !== 9 || !cfg.restaurant_buy_barley) continue;
                const barley = products.find(model.isDailyBarley);
                if (!barley) continue;
                const bag = model.mapBag(await rpc('bag', { global_scene_id: 3 }));
                const tickets = bag.currencies.find((c: any) => c.itemId === 1036)?.count || 0;
                const count = Math.min(barley.remaining, Math.floor(tickets / barley.price.count));
                if (count > 0) await submit('buyMallGoods', {
                    barley: true, slotType, goodsId: barley.productId, count,
                    priceId: barley.price.itemId, price: barley.price.count,
                });
            }
        });
        nextRewardsAt = Date.now() + REWARDS_MS;
    }
    return [completed ? '完成 ' + completed + ' 项' : notes.length ? '' : '暂无待处理事项', ...notes].filter(Boolean).join(' · ');
}

export async function run(enabled: () => boolean) {
    const cfg: RestaurantConfig = getAutomation();
    if (!enabled() || !restaurantEnabled(cfg)) return;
    if (!isUnlocked()) {
        lastReport = '餐厅尚未解锁';
        return;
    }
    if (Date.now() < retryAt) return;
    if (!isGatewayHealthyForBusiness(network.getGatewayLoad())) return backOff();
    if (!network.isGatewayIdleForBackground()) {
        lastReport = '网关繁忙，等待下轮巡检';
        return;
    }
    const active = () => {
        if (!enabled() || Date.now() < retryAt) return false;
        if (!isGatewayHealthyForBusiness(network.getGatewayLoad())) {
            backOff();
            return false;
        }
        const current = getAutomation();
        return keys.every(key => cfg[key] === current[key]);
    };
    try {
        const result = await runWithSendContext({
            check: () => active() ? null : new Error('餐厅托管设置已变更'),
            onSent: () => {},
        }, () => inScene(async () => ({ report: await check(cfg, active) })));
        if (!active()) return;
        if (result.sceneRestored === false) return backOff();
        retryDelay = retryAt = 0;
        lastReport = result.report;
    } catch (error: any) {
        if (active()) {
            if (connectionFailed(error)) backOff();
            else lastReport = '巡检失败，请查看运行日志';
            logWarn('餐厅', '托管 · ' + error.message, { module: 'restaurant', event: 'restaurant_routine', result: 'error' });
        }
    }
}
