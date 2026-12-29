const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

async function loadRestaurant() {
    const root = new protobuf.Root();
    await root.load([
        path.join(__dirname, '../src/proto/restaurantpb.proto'),
        path.join(__dirname, '../src/proto/taskpb.proto'),
        path.join(__dirname, '../src/proto/mallpb.proto'),
        path.join(__dirname, '../src/proto/activitypb.proto'),
    ], { keepCase: true });
    return root.lookup('gamepb.restaurantpb');
}

function roundTrip(ns, name, value) {
    const Type = ns.lookupType(name);
    return Type.decode(Type.encode(Type.fromObject(value)).finish());
}

function hex(ns, name, value) {
    const Type = ns.lookupType(name);
    return Buffer.from(Type.encode(Type.fromObject(value)).finish()).toString('hex');
}

test('餐厅协议按本机客户端 schema 编码创建、补货、雇佣和清理请求', async () => {
    const ns = await loadRestaurant();
    const create = roundTrip(ns, 'CreateRestaurantRequest', { name: '泉畔食坊', cuisine_id: 2, character_id: 1 });
    assert.equal(create.name, '泉畔食坊');
    assert.equal(Number(create.cuisine_id), 2);
    assert.equal(Number(create.character_id), 1);

    const restock = roundTrip(ns, 'RestockDishRequest', { slot: { slot_id: 1, dish_id: 1902001, count: 40 } });
    assert.equal(Number(restock.slot.slot_id), 1);
    assert.equal(Number(restock.slot.dish_id), 1902001);
    assert.equal(Number(restock.slot.count), 40);
    assert.equal(hex(ns, 'RestockDishRequest', { all: {} }), '1200');

    const replace = roundTrip(ns, 'ReplaceDishRequest', { slot_id: 1, dish_id: 1902002 });
    assert.equal(Number(replace.slot_id), 1);
    assert.equal(Number(replace.dish_id), 1902002);

    assert.equal(hex(ns, 'HireStaffRequest', { targets: [{ source: 1, tier_id: 1, job: 1, cfg_id: 19 }] }), '0a080801180120013013');
    assert.equal(hex(ns, 'CleanTrashRequest', { trash_ids: Buffer.alloc(0) }), '1200');
    assert.equal(hex(ns, 'CleanTrashRequest', { host_gid: '1218027757' }).startsWith('08'), true);
});

test('MarkRecipeViewedRequest 的菜谱 ID 是 packed varint', async () => {
    const ns = await loadRestaurant();
    assert.equal(hex(ns, 'MarkRecipeViewedRequest', { dish_ids: [1902001] }), '0a03b18b74');
});

test('GetRestaurantReply 能解出餐厅资料、菜品槽位、装修布局和社交信息', async () => {
    const ns = await loadRestaurant();
    const decoded = roundTrip(ns, 'GetRestaurantReply', {
        restaurant: {
            profile: { name: '泉畔食坊', level: 2, exp: 1000, avatar_id: 1 },
            status: 1,
            dish_slots: { main_slot: [{ slot_id: 1, unlocked: true, slot_type: 1, dish_id: 1902001, remaining: 31, capacity: 60 }] },
            layout: {
                layout_id: 1,
                version: 6,
                furnitures: [{
                    instance_id: 2,
                    item_id: 18110001,
                    level: 1,
                    placement: { zone_id: 106, position_x: 9, position_y: 1, direction: 2 },
                    skin: { skin_id: 0 },
                }],
            },
            score: { total_score: 554, next_decor_level_score: 6200 },
            social: { can_clean_trash: true, trashes: [{ trash_id: 7, item: { id: 6020, count: 1 } }] },
        },
    });
    const r = decoded.restaurant;
    assert.equal(r.profile.name, '泉畔食坊');
    assert.equal(Number(r.profile.level), 2);
    assert.equal(Number(r.dish_slots.main_slot[0].remaining), 31);
    assert.equal(Number(r.layout.furnitures[0].placement.zone_id), 106);
    assert.equal(Number(r.layout.furnitures[0].placement.position_x), 9);
    assert.equal(Number(r.score.total_score), 554);
    assert.equal(Number(r.social.trashes[0].item.id), 6020);
});

test('GetStaffCandidatesResponse 保留系统员工与好友候选的餐厅归属', async () => {
    const decoded = roundTrip(await loadRestaurant(), 'GetStaffCandidatesResponse', {
        candidates: [
            { target: { name: '乐呵呵', avatar_id: 113, source: 1 }, state: 1, working_job: 1, cfg_id: 16, hire_costs: [{ tier_id: 1, wage: 336, hire_sec: 21600 }] },
            { target: { gid: '1014343107', name: '山有木兮木有枝', source: 2 }, shop: { name: '川味食堂', level: 8 }, employer_shop: { name: '云菜小馆', level: 3 }, state: 2, working_job: 2 },
        ],
    });
    assert.equal(decoded.candidates[0].target.name, '乐呵呵');
    assert.equal(Number(decoded.candidates[0].cfg_id), 16);
    assert.equal(Number(decoded.candidates[0].hire_costs[0].wage), 336);
    assert.equal(Number(decoded.candidates[1].target.source), 2);
    assert.equal(decoded.candidates[1].shop.name, '川味食堂');
    assert.equal(decoded.candidates[1].employer_shop.name, '云菜小馆');
});

test('偷师、访客餐厅、装修与任务协议字段可编码/解码', async () => {
    const ns = await loadRestaurant();
    const candidates = roundTrip(ns, 'GetStudyCandidatesReply', {
        candidates: [{ dish_id: 1901003, total_proficiency: 1, proficiency_cap: 5, preview: { plan_study_sec: 720, expected_proficiency: 2, max_tuition: { id: 1034, count: 600 } } }],
    });
    assert.equal(Number(candidates.candidates[0].dish_id), 1901003);
    assert.equal(Number(candidates.candidates[0].preview.plan_study_sec), 720);
    assert.equal(Number(candidates.candidates[0].preview.max_tuition.count), 600);

    const dispatches = roundTrip(ns, 'GetStudyDispatchesReply', {
        records: [{ dispatch_id: 1, state: 1, host_gid: '1218027757', dish_id: 1901003, learned_sec: 15, plan_study_sec: 720, expected_proficiency: 2 }],
    });
    assert.equal(Number(dispatches.records[0].dispatch_id), 1);
    assert.equal(String(dispatches.records[0].host_gid), '1218027757');
    assert.equal(Number(dispatches.records[0].plan_study_sec), 720);

    const visitor = roundTrip(ns, 'GetRestaurantVisitorViewReply', {
        restaurant: {
            brief: { name: '巴蜀饭铺', level: 8 },
            layout: { furnitures: [{ instance_id: 1, item_id: 18050001, placement: { zone_id: 106, position_x: 3, position_y: 2, direction: 1 } }] },
            score: { total_score: 723, decor_level: 2 },
        },
    });
    assert.equal(visitor.restaurant.brief.name, '巴蜀饭铺');
    assert.equal(Number(visitor.restaurant.layout.furnitures[0].placement.position_x), 3);
    assert.equal(Number(visitor.restaurant.score.total_score), 723);

    const preview = roundTrip(ns, 'PreviewSaveLayoutRequest', {
        change: { added: [{ item_id: 18090003, placement: { zone_id: 102, position_x: 9, position_y: 7, direction: 1 } }] },
    });
    assert.equal(Number(preview.change.added[0].item_id), 18090003);
    assert.equal(Number(preview.change.added[0].placement.position_y), 7);

    const task = roundTrip(ns, 'TaskInfoReply', {
        task_info: { tasks: [{ id: 600002, progress: 5, is_claimed: true, is_unlocked: true, total_progress: 5, desc: '接待5名顾客', task_type: 8, rewards: [{ id: 1036, count: 20 }] }] },
    });
    assert.equal(Number(task.task_info.tasks[0].id), 600002);
    assert.equal(task.task_info.tasks[0].is_claimed, true);
    assert.equal(Number(task.task_info.tasks[0].rewards[0].id), 1036);
});

test('餐厅商城场景入口、商城列表与购买协议', async () => {
    const ns = await loadRestaurant();
    const mall = ns.root.lookup('gamepb.mallpb');

    const profilesReq = roundTrip(mall, 'GetMallProfilesRequest', { global_scene_id: 3 });
    assert.equal(Number(profilesReq.global_scene_id), 3);
    const profiles = roundTrip(mall, 'GetMallProfilesReply', {
        mall_profiles: [
            { id: 1, mall_type: 8, show_name: '餐厅礼包' },
            { id: 2, mall_type: 9, show_name: '餐厅限时' },
        ],
    });
    assert.equal(Number(profiles.mall_profiles[0].mall_type), 8);
    assert.equal(profiles.mall_profiles[1].show_name, '餐厅限时');

    assert.equal(hex(mall, 'GetMallListBySlotTypeRequest', { slot_type: 8, is_manual_open: true, global_scene_id: 3 }), '080810011803');
    const list = roundTrip(mall, 'GetMallListBySlotTypeResponse', {
        goods_list: [{
            goods_id: 2026122801,
            name: '10份小份外卖',
            slot_type: 8,
            reward_items: [{ id: 80041, count: 10 }],
            price: { id: 1034, count: 84 },
            purchase_limit: { limit_type: 4, bought_count: 2, limit_count: 5 },
            is_available: true,
            discount_text: '8.4折',
            discount_price: 71,
            promotion_end_time: 1800000000,
        }],
        refresh_countdown: 300,
    });
    const goods = list.goods_list[0];
    assert.equal(Number(goods.goods_id), 2026122801);
    assert.equal(Number(goods.reward_items[0].count), 10);
    assert.equal(Number(goods.price.id), 1034);
    assert.equal(Number(goods.purchase_limit.limit_count), 5);
    assert.equal(Number(goods.discount_price), 71);

    const buyReq = roundTrip(mall, 'PurchaseRequest', { goods_id: 2026122801, count: 2 });
    assert.equal(Number(buyReq.goods_id), 2026122801);
    assert.equal(Number(buyReq.count), 2);
    const bought = roundTrip(mall, 'PurchaseResponse', {
        goods_id: 2026122801,
        success: true,
        reward_items: [{ id: 80041, count: 20 }],
        purchase_limit: { limit_type: 4, bought_count: 4, limit_count: 5 },
    });
    assert.equal(bought.success, true);
    assert.equal(Number(bought.reward_items[0].count), 20);
    assert.equal(Number(bought.purchase_limit.bought_count), 4);
});

test('餐厅开业大吉与爆单计划活动协议', async () => {
    const ns = await loadRestaurant();
    const activity = ns.root.lookup('gamepb.activitypb');

    const taskReq = roundTrip(activity, 'RestaurantActivityOperateRequest', {
        activity_id: 301,
        operate_type: 82,
        task_claim: { task_id: 1001 },
    });
    assert.equal(Number(taskReq.activity_id), 301);
    assert.equal(Number(taskReq.operate_type), 82);
    assert.equal(Number(taskReq.task_claim.task_id), 1001);

    const tierReq = roundTrip(activity, 'RestaurantActivityOperateRequest', {
        activity_id: 301,
        operate_type: 83,
        task_tier_claim: { tier_id: 3 },
    });
    assert.equal(Number(tierReq.task_tier_claim.tier_id), 3);

    const passReq = roundTrip(activity, 'RestaurantActivityOperateRequest', {
        activity_id: 222,
        operate_type: 76,
        growth_fund_claim: { tier_id: 4 },
    });
    assert.equal(Number(passReq.activity_id), 222);
    assert.equal(Number(passReq.growth_fund_claim.tier_id), 4);

    const body = roundTrip(activity, 'ActivityData', {
        task: {
            tier_points: 30,
            tasks: [{ task_id: 1001, progress: 4, target: 4, status: 2, desc: '累计摆放4套桌椅', unlock_day: 1, reward: [{ id: 1036, count: 10 }] }],
            tiers: [{ tier_id: 1, threshold: 10, status: 2, reward: [{ id: 80041, count: 1 }] }],
        },
    });
    assert.equal(Number(body.task.tier_points), 30);
    assert.equal(Number(body.task.tasks[0].task_id), 1001);
    assert.equal(body.task.tasks[0].desc, '累计摆放4套桌椅');
    assert.equal(Number(body.task.tiers[0].threshold), 10);

    const claimReply = roundTrip(activity, 'ActivityOperateReply', {
        task_claim: { claimed_task_ids: [1001], awards: [{ id: 1036, count: 10 }] },
        task_tier_claim: { claimed_tier_ids: [1], awards: [{ id: 80041, count: 1 }] },
        growth_fund_claim: { claimed_tier_ids: [4], awards: [{ id: 1036, count: 20 }], claimed_tiers: [{ group_id: 1, tier_id: 4 }] },
    });
    assert.equal(Number(claimReply.task_claim.claimed_task_ids[0]), 1001);
    assert.equal(Number(claimReply.task_tier_claim.awards[0].id), 80041);
    assert.equal(Number(claimReply.growth_fund_claim.claimed_tiers[0].group_id), 1);
    assert.equal(Number(claimReply.growth_fund_claim.awards[0].count), 20);

    const fund = roundTrip(activity, 'ActivityData', {
        growth_fund: {
            unlocked: false,
            score: 150,
            level: 4,
            groups: [{ group_id: 1, unlocked: true, level: 4, has_claimable_reward: true, tiers: [{ tier_id: 4, free_reward: [{ id: 1036, count: 20 }], reached: true, claimable: true }] }],
            tiers: [{ tier_id: 4, group_id: 1, free_reward: [{ id: 1036, count: 20 }], reached: true, claimable: true }],
        },
    });
    assert.equal(Number(fund.growth_fund.score), 150);
    assert.equal(Number(fund.growth_fund.level), 4);
    assert.equal(Number(fund.growth_fund.groups[0].tiers[0].tier_id), 4);
    assert.equal(Number(fund.growth_fund.tiers[0].free_reward[0].id), 1036);
});

test('餐厅协议均已注册，场景 3 不接受其他场景的数据', async () => {
    const { loadProto, types } = require('../dist/utils/proto');
    await loadProto();
    const { ROUTES } = require('../dist/services/restaurant/transport');
    const { validateSceneLogin } = require('../dist/utils/network');
    for (const [, , request, reply] of Object.values(ROUTES)) {
        assert.ok(types[request], request);
        assert.ok(types[reply], reply);
    }
    const reply = types.PlayerSceneLoginReply;
    const scene = reply.decode(reply.encode({ global_scene_id: 3, restaurant_scene_ext_data: Buffer.from([1]) }).finish());
    validateSceneLogin(scene, 3);
    assert.throws(() => validateSceneLogin(scene, 2), /场景/);
    assert.throws(() => validateSceneLogin({ global_scene_id: 3, farm_scene_ext_data: [1] }, 3), /场景/);
});

test('爆单计划按等级合并免费和进阶奖励，独立判断领取状态', () => {
    const { mapBattlePassActivity } = require('../dist/services/restaurant/model');
    const free = { tier_id: 1, free_reward: [{ id: 1036, count: 50 }], state: 2 };
    const paid = { tier_id: 1, reward: [{ id: 101673, count: 1 }], claimable: true };
    const read = (unlocked, freeClaimed, paidClaimed) => mapBattlePassActivity({ activities: [{
        growth_fund: {
            tiers: [{ ...free, free_claimed: freeClaimed }],
            groups: [{ group_id: 1, level: 1, unlocked, tiers: [free, { ...paid, paid_claimed: paidClaimed }] }],
        },
    }] });
    const pass = read(false, false, false);
    assert.equal(pass.level, 1);
    assert.equal(pass.tiers.length, 1);
    assert.deepEqual(pass.claimableTierIds, [1]);
    assert.deepEqual(pass.tiers[0].freeRewards.map(r => [r.name, r.amount]), [['厨神券', 50]]);
    assert.deepEqual(pass.tiers[0].paidRewards.map(r => [r.name, r.amount]), [['梦幻星月礼包', 1]]);
    assert.deepEqual(read(false, true, false).claimableTierIds, []);
    assert.deepEqual(read(true, true, false).claimableTierIds, [1]);
    assert.deepEqual(read(true, true, true).claimableTierIds, []);
});

test('爆单计划分组使用各组的 reward、paid_claimed 和解锁状态，按等级配对', () => {
    const { mapBattlePassActivity } = require('../dist/services/restaurant/model');
    const tier = (tier_id, id, count, state) => ({
        tier_id, reward: [{ id, count }], state, paid_claimed: state === 3, claimable: state === 2,
    });
    const free = [tier(1, 1036, 50, 3), tier(2, 80041, 1, 2), tier(3, 6021, 1, 1)];
    const paid = [tier(3, 1036, 50, 1), tier(2, 6022, 1, 2), tier(1, 101673, 1, 2)];
    const read = unlocked => mapBattlePassActivity({ activities: [{ growth_fund: {
        pass_type: 3, unlocked: true, tiers: free,
        groups: [
            { group_id: 1, unlocked: true, tiers: free },
            { group_id: 2, unlocked, tiers: paid },
        ],
    } }] });
    const pass = read(false);
    assert.equal(pass.unlocked, false);
    assert.deepEqual(pass.tiers.map(t => [t.tierId, t.freeRewards[0].itemId, t.paidRewards[0].itemId]), [
        [1, 1036, 101673], [2, 80041, 6022], [3, 6021, 1036],
    ]);
    assert.equal(pass.tiers[0].freeClaimed, true);
    assert.equal(pass.tiers[0].paidClaimed, false);
    assert.deepEqual(pass.claimableTierIds, [2]);
    assert.deepEqual(read(true).claimableTierIds, [1, 2]);
    paid[2] = tier(1, 101673, 1, 3);
    assert.equal(read(true).tiers[0].paidClaimed, true);
    assert.deepEqual(read(true).claimableTierIds, [2]);
});

test('餐厅概览读取虚拟余额，仓库仅显示实体道具', async () => {
    const { mapBag } = require('../dist/services/restaurant/model');
    const ns = await loadRestaurant();
    const reply = roundTrip(ns, 'GetBagReply', {
        global_scene_id: 3, curr_grid_num: 1,
        physical_items: [{ id: 6021, count: 2 }],
        virtual_items: [{ id: 1004, count: 12 }, { id: 1034, count: 20000 }, { id: 1036, count: 50 }, { id: 1035, count: 3600 }],
    });
    const bag = mapBag(reply);
    assert.deepEqual(bag.currencies.map(i => [i.itemId, i.count]), [[1004, 12], [1034, 20000], [1036, 50], [1035, 3600]]);
    assert.deepEqual(bag.items.map(i => i.itemId), [6021]);
    assert.equal(bag.usedSlots, 1);
});

test('餐厅菜谱状态区分配餐可上架与主菜未掌握', () => {
    const model = require('../dist/services/restaurant/model');
    const side = model.mapRecipeProgress({ dish_id: 1900403, recipe_state: 0, proficiency: 0 });
    assert.equal(side.isSide, true);
    assert.equal(side.mastered, true);
    assert.equal(side.statusName, '可上架');
    assert.equal(side.canResearch, false);
    assert.equal(side.proficiencyMax, 0);
    const main = model.mapRecipeProgress({ dish_id: 1901004, recipe_state: 0, proficiency: 3 });
    assert.equal(main.isSide, false);
    assert.equal(main.mastered, false);
    assert.equal(main.notMastered, true);
    assert.equal(main.proficiencyMax, 4);
    const masteredMain = model.mapRecipeProgress({ dish_id: 1902004, recipe_state: 2 });
    assert.equal(masteredMain.mastered, true);
});

test('菜谱按餐厅等级和客户端每道菜的熟练度上限判断', () => {
    const { mapRecipeOverview } = require('../dist/services/restaurant/model');
    const { recipes } = mapRecipeOverview({ recipes: {
        1900403: { recipe_state: 1 },
        1901001: { recipe_state: 0 },
        1901004: { recipe_state: 1 },
    } }, 5);
    const [side, first, locked] = recipes;
    assert.equal(side.levelLocked, true);
    assert.equal(side.mastered, false);
    assert.equal(side.canTrial, false);
    assert.equal(first.proficiencyMax, 1);
    assert.equal(locked.proficiencyMax, 4);
    assert.equal(locked.canResearch, false);
});

test('餐厅上架、替换和补货前校验槽位，菜品已变化时不发写请求', async (t) => {
    const transport = require('../dist/services/restaurant/transport');
    const actionPath = require.resolve('../dist/services/restaurant/actions');
    const cached = require.cache[actionPath];
    delete require.cache[actionPath];
    t.after(() => {
        if (cached) require.cache[actionPath] = cached;
        else delete require.cache[actionPath];
    });
    t.mock.method(transport, 'inScene', fn => fn());
    const rpc = t.mock.method(transport, 'rpc', async () => ({
        restaurant: { dish_slots: { main_slot: [{ slot_id: 1, unlocked: true, dish_id: 1901001, capacity: 20, remaining: 1 }] } },
    }));
    const { operate } = require(actionPath);
    for (const [action, expectedDishId] of [['replaceDish', 0], ['replaceDish', 1901002], ['restock', 1901002]]) {
        await assert.rejects(operate(action, { slotId: 1, dishId: 1901004, expectedDishId }), /槽位已变化/);
    }
    assert.deepEqual(rpc.mock.calls.map(c => c.arguments[0]), ['get', 'get', 'get']);
});

test('家具目录末尾的红点支持超过 32 位的皮肤 ID', async () => {
    const ns = await loadRestaurant();
    const id = 180100010009;
    const packed = protobuf.Writer.create().int64(id).finish();
    const red = protobuf.Writer.create().uint32(18).bytes(packed).uint32(34).bytes(packed).finish();
    const bytes = protobuf.Writer.create().uint32(58).bytes(red).finish();
    const { red_dot } = ns.lookupType('GetBuildInventoryReply').decode(bytes);
    assert.deepEqual(red_dot.new_skin_ids.map(Number), [id]);
    assert.deepEqual(red_dot.unlocked_skin_ids.map(Number), [id]);
});

test('餐厅礼包商店不限购商品允许缺省可购标记，仍校验其他限制', () => {
    const { mapMallProduct } = require('../dist/services/restaurant/model');
    const product = { goods_id: 4003, price: { id: 1036, count: 84 } };
    assert.equal(mapMallProduct(product, 8).canBuy, true);
    assert.equal(mapMallProduct(product, 9).canBuy, false);
    for (const attrs of [{ is_free: true }, { ad_only: true }, { is_owned: true },
        { purchase_limit: { limit_type: 1, limit_count: 1 } }, { share: { share_only: true } }])
        assert.equal(mapMallProduct({ ...product, ...attrs }, 8).canBuy, false);
});

test('生涯第 18 字段解析餐厅销量，分表与总表不重复累计', async t => {
    const { loadProto, types } = require('../dist/utils/proto');
    await loadProto();
    const type = types.CareerInfoGetReply;
    assert.equal(type.fields.restaurant.id, 18);
    const main = [{ id: 1901001, count: 23 }];
    const side = [{ id: 1900001, count: 7 }];
    const restaurant = { name: '测试店', level: 6, exp: 123, total_sold: 30, total_main_sold: 23,
        total_side_sold: 7, sold_dishes: [...main, ...side], main_sold_dishes: main, side_sold_dishes: side };
    t.mock.method(require('../dist/utils/network'), 'sendMsgAsync', async () => ({ body: type.encode({ restaurant }).finish() }));
    const { getCareerInfo } = require('../dist/services/career');
    const data = (await getCareerInfo(123)).restaurant;
    assert.equal(data.name, '测试店');
    assert.equal(data.totalSold, 30);
    assert.deepEqual(data.items.map(item => item.harvestCount), [23, 7]);
    assert.equal(data.items[0].image, '/restaurant-assets/dishes/1901001.png');
    restaurant.sold_dishes = [];
    assert.deepEqual((await getCareerInfo(123)).restaurant.items, data.items);
});
