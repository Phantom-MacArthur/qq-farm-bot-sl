import { isFarmOnlyFriend } from '../../config/restaurant-automation';

const { rpc, inScene, isStaffLocked } = require('./transport');
const model = require('./model');
const { getUserState } = require('../../utils/network');

function withoutSelf(friends: any[]) {
    const own = String(getUserState().gid);
    return friends.filter(f => f.gid !== own && f.gid !== '0');
}
const { logWarn } = require('../../utils/utils');

async function optional(label: string, run: () => Promise<any>): Promise<{ ok: boolean, data?: any, error?: string }> {
    try {
        return { ok: true, data: await run() };
    } catch (cause: any) {
        logWarn('餐厅', `${label}读取失败：${cause?.message || cause}`, { module: 'restaurant', event: 'restaurant_read_failed', result: 'error' });
        return { ok: false, error: String(cause?.message || cause || '读取失败') };
    }
}

// 餐厅摘要来自场景 3 的 field 101，根 level 是农场等级。
async function readFriends(automated = false) {
    const cached = model.mapFriends();
    const known = new Map<string, any>(cached.map((f: any) => [f.gid, f]));
    const scene = { global_scene_id: 3 };
    let rows: any[] = [];
    try {
        rows = (await rpc('friends', scene)).game_friends || [];
    } catch (cause) {
        if (automated) throw cause;
        // 首次登录时 GetAll 可能尚未就绪，下方使用同步接口或已知好友补查。
    }
    if (!rows.length && !cached.length) rows = (await rpc('syncFriends', scene)).game_friends || [];
    const byGid = new Map(rows.filter(row => !isFarmOnlyFriend(row.gid)).map(row => [model.str(row.gid), row]));
    const ids = [...new Set([...byGid.keys(), ...known.keys()])].filter(id => !byGid.get(id)?.restaurant);
    for (let i = 0; i < ids.length; i += 50) {
        const details = () => rpc('friendDetails', { ...scene, gids: ids.slice(i, i + 50) });
        const result = automated ? { ok: true, data: await details() } : await optional('餐厅好友详情', details);
        if (!result.ok) break;
        for (const row of result.data.game_friends || []) {
            if (!isFarmOnlyFriend(row.gid)) byGid.set(model.str(row.gid), row);
        }
    }
    const mapped = mapRows([...byGid.values()]);
    return withoutSelf(mapped.concat(cached.filter((f: any) => !byGid.has(f.gid))));

    function mapRows(list: any[]) {
        return list.map(row => {
            const gid = model.str(row.gid);
            const base = known.get(gid);
            const brief = row.restaurant;
            return {
                gid, name: base?.name || row.remark || row.name || gid,
                avatarUrl: base?.avatarUrl || row.avatar_url || '',
                closeFriendLevel: base?.closeFriendLevel || 0,
                level: model.num(brief?.restaurant?.level),
                canMooch: !!brief?.social?.can_mooch,
                canClean: !!brief?.social?.can_clean_trash,
                canStudy: brief?.study ? !!brief.study.can_study : undefined,
            };
        });
    }
}

async function readSnapshot(view: string = 'overview'): Promise<any> {
    let getReply: any;
    try {
        getReply = await rpc('get');
    } catch (cause: any) {
        const message = String(cause?.message || cause || '');
        if (message.includes('餐厅') && (message.includes('不存在') || message.includes('未创建') || message.includes('未开设'))) {
            return { exists: false, canCreate: true, view, fetchedAt: Date.now() };
        }
        throw cause;
    }
    const raw = getReply?.restaurant;
    const mapped = model.mapRestaurant(raw);
    if (!raw || !mapped.info.name) {
        return { exists: false, canCreate: true, view, fetchedAt: Date.now() };
    }

    const needRecipes = view === 'overview' || view === 'recipes';
    const needEmploy = view === 'work';
    const needTasks = view === 'overview';
    const needStudy = view === 'overview';
    const needBag = view === 'overview' || view === 'mall' || view === 'warehouse' || view === 'friends';
    const needBuild = view === 'personal';
    const needMall = view === 'mall';
    const needActivities = view === 'overview';

    const recipeResult = needRecipes ? await optional('菜谱进度', () => rpc('recipeAll')) : { ok: true, data: null };
    let staffLocked = false;
    const readStaff = async (label: string, route: string) => {
        if (staffLocked || (!needEmploy && !(view === 'friends' && route !== 'records'))) return { ok: true, data: null, error: '' };
        return optional(label, async () => {
            try {
                return await rpc(route);
            } catch (cause) {
                if (!isStaffLocked(cause)) throw cause;
                staffLocked = true;
                return null;
            }
        });
    };
    const employResult = await readStaff('员工概览', 'employOverview');
    const candidateResult = await readStaff('人才市场', 'candidates');
    const recordsResult = await readStaff('雇佣记录', 'records');
    const taskResult = needTasks ? await optional('餐厅任务', () => rpc('tasks', { global_scene_id: 3 })) : { ok: true, data: null };
    const studyResult = needStudy ? await optional('偷师进度', () => rpc('studyDispatches')) : { ok: true, data: null };
    const cached = model.mapFriends();
    const needsHosts = studyResult.ok && studyResult.data?.records?.some((d: any) => model.num(d.dispatch_id) > 0);
    const friendResult = view === 'friends' || (!cached.length && (view === 'warehouse' || needsHosts))
        ? await optional('餐厅好友', readFriends) : { ok: true, data: cached, error: '' };
    const friends = withoutSelf(friendResult.ok ? friendResult.data : cached);
    const bagResult = needBag ? await optional('餐厅仓库', () => rpc('bag', { global_scene_id: 3 })) : { ok: true, data: null };
    const buildResult = needBuild ? await optional('装修仓库', () => rpc('buildInventory')) : { ok: true, data: null };
    const limitResult = needBuild ? await optional('装修上限', () => rpc('furnitureLimits')) : { ok: true, data: null };
    const learnersResult = view === 'friends' ? await optional('偷师收益', () => rpc('hostLearners')) : { ok: true, data: null };
    const activityResult = needActivities ? await optional('餐厅活动', () => rpc('activityList', { game_scene_id: 3 })) : { ok: true, data: null };
    const activities = activityResult.ok ? model.mapRestaurantActivities(activityResult.data) : { opening: null, battlePass: null };
    const mallResult: any = needMall ? await optional('餐厅商城', async () => {
        let profilesReply: any = null;
        try {
            profilesReply = await rpc('mallProfiles', { global_scene_id: 3 });
        } catch { /* 旧版可只尝试餐厅固定两个商城页签 */ }
        const profiles = model.mapMallProfiles(profilesReply);
        const tabs: any[] = [];
        for (const profile of profiles) {
            const tab: any = { ...profile, products: [], refreshSec: 0, refreshAtMs: 0, error: '' };
            try {
                const reply = await rpc('mallList', {
                    slot_type: profile.slotType,
                    is_manual_open: true,
                    global_scene_id: 3,
                });
                const list = model.mapMallList(reply, profile.slotType);
                tab.products = list.products;
                tab.refreshSec = list.refreshSec;
                tab.refreshAtMs = list.refreshAtMs;
            } catch (cause: any) {
                tab.error = String(cause?.message || cause || '读取失败');
            }
            tabs.push(tab);
        }
        return { profiles, tabs };
    }) : { ok: true, data: null };

    const recipeOverview = recipeResult.ok ? model.mapRecipeOverview(recipeResult.data, mapped.info.level) : null;
    const recipesReply = recipeOverview;
    const recipes = recipesReply ? recipesReply.recipes : [];
    const cuisineId = recipesReply?.cuisineId || mapped.cuisineId || 0;

    const employReply = employResult.ok ? employResult.data : null;
    const employerState = employReply?.employer_state;
    const employeeState = employReply?.employee_state;
    const selfEmployment = (employeeState?.active || []).map(model.mapEmployment).filter(Boolean)[0] || null;
    const candidates = candidateResult.ok ? model.mapCandidates(candidateResult.data?.candidates || []) : [];
    const plan = model.staffPlan(mapped, employerState);
    const hireBlock = model.hireBlockReason(employerState, plan.staffCount) || (!plan.role ? '暂无可用岗位' : '');
    for (const candidate of candidates) {
        if (candidate.hireable && hireBlock) {
            candidate.hireable = false;
            candidate.hireReason = hireBlock;
        }
    }
    if (view === 'friends') {
        const byGid = new Map(candidates.filter((c: any) => c.type === 2).map((c: any) => [c.person?.uid, c]));
        for (const friend of friends) {
            const c: any = byGid.get(friend.gid);
            if (!friend.level) friend.level = c?.host?.level || 0;
            friend.canHire = !!(c?.hireable && c.options.length);
        }
    }
    const tasks = taskResult.ok ? model.mapTasks(taskResult.data) : [];
    const dispatches = studyResult.ok
        ? (studyResult.data?.records || []).filter((d: any) => model.num(d.dispatch_id) > 0).map((d: any) => model.mapStudyDispatch(d, friends))
        : [];
    const limits = limitResult.ok ? model.mapFurnitureLimits(limitResult.data) : [];
    const hostLearners = learnersResult.ok ? model.mapHostLearners(learnersResult.data) : [];

    const state: any = {
        exists: true,
        view,
        fetchedAt: Date.now(),
        info: mapped.info,
        automation: view === 'overview' ? require('./automation').status() : undefined,
        cuisineId,
        cuisineName: cuisineId ? model.cuisineName(cuisineId) : '未选择菜系',
        decor: mapped.decor,
        stats: mapped.stats,
        layout: mapped.layout,
        expansion: mapped.expansion,
        businessForecast: mapped.businessForecast,
        learners: mapped.learners,
        social: mapped.social,
        employees: mapped.employees,
        slots: mapped.slots,
        orders: mapped.orders,
        recipes,
        recipeError: recipeResult.ok ? '' : recipeResult.error,
        employ: {
            locked: staffLocked,
            suggestedRole: plan.role,
            availableRoles: plan.roles,
            capacity: model.num(employerState?.max_staffs),
            slots: (employerState?.quotas || []).map((q: any) => ({
                role: model.num(q.job),
                roleName: model.roleName(q.job),
                count: model.num(q.count),
                max: model.num(q.max) || model.num(q.count),
                field3: model.num(q.max),
            })),
            selfJob: selfEmployment,
            hireState: model.num(employeeState?.hire_state),
            todayBuffs: model.mapBuffs(employeeState?.today_buffs),
            activeBuffs: model.mapBuffs(employReply?.active_buffs),
            records: recordsResult.ok ? model.mapEmploymentRecords(recordsResult.data) : [],
            pendingRewards: recordsResult.ok ? model.mapItemChanges(recordsResult.data?.pending_rewards || []) : [],
            field1: model.num(selfEmployment?.status),
        },
        candidates,
        candidateError: candidateResult.ok ? '' : candidateResult.error,
        tasks,
        taskError: taskResult.ok ? '' : taskResult.error,
        studyDispatches: dispatches,
        studyError: studyResult.ok ? '' : studyResult.error,
        bag: bagResult.ok ? model.mapBag(bagResult.data, 3) : { capacity: 0, usedSlots: 0, items: [] },
        bagError: bagResult.ok ? '' : bagResult.error,
        mall: mallResult.ok && mallResult.data
            ? { profiles: mallResult.data.profiles || [], tabs: mallResult.data.tabs || [], error: '' }
            : { profiles: [], tabs: [], error: mallResult.ok ? '' : mallResult.error },
        opening: activities.opening || null,
        battlePass: activities.battlePass || null,
        activityError: activityResult.ok ? '' : activityResult.error,
        build: buildResult.ok ? model.mapBuildInventory(buildResult.data) : { owned: [], items: [], categories: ['全部', '基础设施', '摆件', '墙饰', '地毯'] },
        buildError: buildResult.ok ? '' : buildResult.error,
        furnitureLimits: limits,
        hostLearners,
        hostTuition: learnersResult.ok ? model.mapHostTuition(learnersResult.data) : { earned: null, cap: null },
        hostLearnerError: learnersResult.ok ? '' : learnersResult.error,
        friends,
        friendError: friendResult.error || '',
        refreshRequired: false,
    };
    return state;
}

async function getState(view: string = 'overview'): Promise<any> {
    if (view === 'studyHosts') return inScene(async () => ({ friends: await readFriends() }));
    return inScene(() => readSnapshot(view));
}

module.exports = { getState, readSnapshot, readFriends };
