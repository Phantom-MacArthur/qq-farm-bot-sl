/**
 * 宠物旅行自动化：自动领初始道具 + 自动领奖 + 自动出游。
 *
 * 设计约束（与项目里其它自动任务一致）：
 *   - 一轮串行、步间隔 800ms，整轮挂进 automation-lock 的同一把全局锁。
 *   - 初始道具（见面礼）没有「待领」状态字段，ClaimInitialItem 空请求且服务端幂等，
 *     进程内成功领一次后置位，后续轮次不再重复请求。
 *   - 只在服务端明确给出的状态上发写请求：status=1 才领结算、有 state=1 的信才领信、
 *     战令有可领档才领、没有任何狗在旅行（status=2 / dog.state=2）才出发。
 *   - 每次写完重读一次旅行状态，绝不用旧快照继续判断下一笔。
 *   - 单轮写入有上限、失败只记日志不重试同一笔；跳过原因按天去重，避免 10 分钟一轮刷满日志。
 *
 * 狗的「旅行加点」= TravelPetDog.speed（界面显示的「旅行加快 +X%」= speed/100），
 * 按降序依次挑选：循环到的第一只能出游的狗就用它；轮到守护中的狗先收回再让它自己出游
 * （不是只处理排名第一的那只——两只狗里「高加点在休息、低加点在守护」时旧逻辑会一直卡死）。
 * 出发成功后若农场没有守护犬，再从剩下的狗里按降序挑一只可看护的补上。
 * 休息中的狗（state=3 或 restRemainingSec>0，界面有倒计时）一律不能出游。
 */
export {};

const TRAVEL_CHECK_INTERVAL_MS = 10 * 60 * 1000;
const INVITE_CHECK_INTERVAL_MS = 3 * 60 * 1000;
const RECEIVED_INVITE_RETRY_SEC = 30;
const COMPANION_WAIT_SEC = 15 * 60;
const COMPANION_FALLBACK_SLOT_SEC = 60;
const COLLECTION_CHECK_INTERVAL_MS = 30 * 60 * 1000;
const MAX_COLLECTION_ACTIVATIONS_PER_TICK = 6;
/** 与节令 19 / 神秘商人 37 / 稀有商店 7 分钟的相位错开。 */
const TRAVEL_CHECK_PHASE_MS = 3 * 60 * 1000;
/** 首跑避开登录后 150s 的节令/密友首跑。 */
const TRAVEL_INITIAL_DELAY_MS = 170_000;
const STEP_SPACER_MS = 800;
const MAX_LETTER_CLAIMS_PER_TICK = 5;
/** 收件箱一轮最多收几件赠卡：收一件重读一次，收满就留到下一轮。 */
const MAX_CARD_CLAIMS_PER_TICK = 5;
let onlinePeerIds = new Set<string>();
let departureLeaderGid = '';

function setTravelOnlinePeers(gids: unknown, leaderGid?: unknown): void {
    onlinePeerIds = new Set(Array.isArray(gids) ? gids.map(String) : []);
    departureLeaderGid = String(leaderGid || '');
}
/**
 * 本地补丁：读同游名单前先静默 1.5s。
 * 自动化一轮里 GetTravelInfo / 领奖 / refresh 连发，名单紧跟其后必撞 1000032；
 * 让网关窗口先过去再串行读两个列表。
 */
const INVITE_READ_QUIET_MS = 1500;

const TRAVEL_AUTOMATION_KEYS = [
    'travel_auto_claim_initial',
    'travel_auto_claim_letter',
    'travel_auto_claim_settle',
    'travel_auto_claim_pass',
    'travel_auto_claim_card',
    'travel_auto_claim_book_progress',
] as const;

function isTravelAutomationEnabled(automation: any = {}): boolean {
    return automation?.travel_auto_enabled === true;
}

function sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function number(value: any): number {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
}

/**
 * 是否已有旅行中：狗状态 state=2 是权威判据，行程剩余时间做兜底。
 * 不能用 trip.status 判——它是行程序号（第 1 次=1、第 2 次=2，领完结算=0），
 * 归家待结算时仍保留上一次的序号。settlePending 由服务层按结算单算好下发。
 */
function isTraveling(state: any): boolean {
    return (state?.dogs || []).some((dog: any) => dog?.busy === true || number(dog?.state) === 2)
        || number(state?.trip?.remainingSec) > 0;
}

/** 按旅行加点降序（同分按 id 降序，与配置表里越靠后的狗越高级一致）。 */
export function rankTravelDogs(dogs: any[]): any[] {
    return (Array.isArray(dogs) ? dogs : [])
        .filter(dog => dog && dog.unlocked === true)
        .slice()
        .sort((a: any, b: any) =>
            number(b.speedBonus) - number(a.speedBonus)
            || number(b.speed) - number(a.speed)
            || number(b.id) - number(a.id));
}

/**
 * 除「正被守护」之外，这只狗本身是否具备出游条件。
 * 守护中只是被农场占用，收回后即可出游，所以召回判断要用这个函数；
 * 用户的诉求就是「循环到守护中的狗，收回，再去出游」。
 */
export function canTravelIgnoringGuard(dog: any): boolean {
    if (!dog || dog.unlocked !== true) return false;
    if (dog.busy === true || number(dog.state) === 2) return false;
    if (dog.resting === true || number(dog.state) === 3 || number(dog.restRemainingSec) > 0) return false;
    if (dog.fatigued === true || number(dog.state) === 4) return false;
    return number(dog.state) === 0;
}

/**
 * 能出游的狗：已解锁、状态空闲、不在休息倒计时、不疲劳、不在守护。
 * 休息判定同时看 state 与 restRemainingSec：服务端休息结束时间戳是权威值，
 * state 有可能先归 0 而倒计时还没走完（或反过来），两处任一命中都不出游。
 */
export function canTravel(dog: any): boolean {
    if (!canTravelIgnoringGuard(dog)) return false;
    if (dog.guarding === true) return false;
    return true;
}

/**
 * 能挑起看护位的狗：已解锁、不是本次出游的那只、不在旅行/守护/疲劳。
 *
 * 休息中的狗**也算**：2026-12-12 实网验证，休息剩余 182 分钟的斑点狗发 DeployDog
 * 服务端直接受理（200，current_dog_id 变成它）。「不能出游」不等于「不能看家」，
 * 早先把它排除会让「一只出游 + 一只休息」的号白丢一个守护位。
 */
export function canGuard(dog: any, tripDogId: string): boolean {
    if (!dog || dog.unlocked !== true || String(dog.id) === String(tripDogId)) return false;
    // 已在看守的那只不用重复启用（补位逻辑只在 guardDogId 为空时走，这里是防御）
    if (dog.guarding === true) return false;
    if (dog.busy === true || number(dog.state) === 2) return false;
    if (dog.fatigued === true || number(dog.state) === 4) return false;
    return true;
}

function isGoldFood(food: any): boolean {
    const currencyId = food.shop?.currencyId || food.shop?.currency_id;
    return currencyId ? String(currencyId) === '1001' : food.currency === '金币';
}

function canBuyTravelFood(food: any, automation: any): boolean {
    return automation?.travel_auto_buy_food === true && !!food.shop?.goodsId && isGoldFood(food);
}

/** 自动优先补齐缺卡城市；高级食物只消耗库存，并优先用于尚未发现的高权重城市。 */
export function pickTravelFood(state: any, automation: any): any | null {
    const choice = String(automation?.travel_auto_food_choice || 'auto');
    const specific = /^[1-9]\d*$/.test(choice);
    const cities = new Map<string, any>((state?.cities || []).map((city: any) => [String(city.id), city]));
    const candidate = (food: any) => {
        const weights = Object.entries(food.cityWeights || {});
        const maxWeight = Math.max(0, ...weights.map(([, weight]) => number(weight)));
        const advanced = !isGoldFood(food);
        const owned = number(food.owned) > 0;
        const priority = advanced && owned && automation?.travel_auto_use_advanced_food === true
            && maxWeight > 0 && weights.some(([id, weight]) => number(weight) === maxWeight && cities.get(id)?.discovered === false);
        const score = weights.reduce((sum, [id, weight]) =>
            sum + (cities.get(id)?.cards || []).filter((card: any) => card.owned === false).length * number(weight), 0);
        return { food, available: owned || canBuyTravelFood(food, automation), advanced, priority, score };
    };
    return (state?.foods || [])
        .filter((food: any) => food?.unlocked === true && (!specific || String(food.id) === choice))
        .map(candidate)
        .filter((entry: ReturnType<typeof candidate>) => entry.available && (specific || !entry.advanced || entry.priority))
        .sort((a: ReturnType<typeof candidate>, b: ReturnType<typeof candidate>) =>
            Number(b.priority) - Number(a.priority) || b.score - a.score
            || number(b.food.level) - number(a.food.level)
            || number(b.food.unlockLevel) - number(a.food.unlockLevel)
            || number(b.food.rarity) - number(a.food.rarity)
            || number(b.food.id) - number(a.food.id))[0]?.food || null;
}

const EMBROIDERY_ID = '70110000';

/** 旧账号的熊猫方案并入自动玩具。 */
function travelToyChoice(automation: any): string {
    const choice = automation?.travel_auto_toy_choice;
    return choice === 'panda' || automation?.travel_auto_panda_collection === true ? 'auto' : String(choice || 'none');
}

/** 只有集齐普通明信片且仍缺熊猫藏品时，才携带绣花。 */
export function pickTravelToy(state: any, automation: any): any | null {
    const choice = travelToyChoice(automation);
    const available = (state?.toys || []).filter((toy: any) => number(toy.count) > 0);
    if (choice === 'auto' || choice === EMBROIDERY_ID) {
        const postcards = (state?.cities || []).flatMap((city: any) => city.cards || []);
        const missingPanda = state?.collections?.some((item: any) => item.city === '熊猫基地' && item.owned === false);
        if (postcards.length && postcards.every((card: any) => card.owned === true) && missingPanda) {
            const embroidery = available.find((toy: any) => String(toy.id) === EMBROIDERY_ID);
            if (embroidery) return embroidery;
        }
        if (choice === EMBROIDERY_ID) return null;
        return available.filter((toy: any) => String(toy.id) !== EMBROIDERY_ID)
            .sort((a: any, b: any) => number(b.rarity) - number(a.rarity))[0] || null;
    }
    return available.find((toy: any) => String(toy.id) === choice) || null;
}

async function runTravelAutomation(automation: any, deps: any, { inviteOnly = false, inviteTimerActive = false } = {}): Promise<any> {
    const {
        getTravelActivity,
        getTravelPass,
        claimTravelInitialItem,
        claimTravelLetter,
        claimTravelSettle,
        claimTravelPass,
        buyTravelFood,
        placeTravelItem,
        withdrawTravelDog,
        deployTravelDog,
        getTravelCardInbox,
        claimTravelCardGift,
        getBookProgress,
        claimBookProgressReward,
        getTravelCollectionItems,
        activateCollection,
        collectionCheckState,
        companionWait,
        getTravelInvites,
        sendTravelInvite,
        getServerTimeSec,
        log,
        // 初始道具幂等且无「待领」状态字段，用一个跨轮持有的标记只在进程内成功领一次，
        // 避免每 10 分钟多发一个空请求；失败不置位，下一轮重试。worker 传进程级对象。
        initialClaimState,
        sleep: pause = sleep,
    } = deps;

    const todayKey = () => new Date((number(getServerTimeSec?.()) + 8 * 3600) * 1000).toISOString().slice(0, 10);
    const skipLogged = new Map<string, string>();
    const tlog = (message: string, result: string, meta: any = {}) => {
        log('活动', message, { module: 'activity', event: '宠物旅行自动', result, ...meta });
    };
    const skip = (key: string, message: string, meta: any = {}) => {
        const day = todayKey();
        if (skipLogged.get(key) === day) return;
        skipLogged.set(key, day);
        tlog(message, 'skip', { action: key, ...meta });
    };
    const summary: any = {
        initial: 0, letters: 0, settle: 0, pass: 0, cards: 0, bookProgress: 0, collections: 0, accepted: 0, invited: 0,
        bought: 0, trip: 0, guard: 0, errors: 0,
    };
    const run = async (title: string, action: string, fn: () => Promise<any>) => {
        try {
            return await fn();
        } catch (error: any) {
            summary.errors++;
            tlog(`${title}失败: ${error?.message || error}`, 'error', { action });
            return null;
        }
    };

    if (!isTravelAutomationEnabled(automation)) {
        skip('disabled', '宠物旅行自动化开关未开启，跳过本轮');
        return { ...summary, skipped: true, reason: 'disabled' };
    }

    let state: any;
    try {
        state = await (inviteOnly && deps.getCurrentTravelTrip ? deps.getCurrentTravelTrip() : getTravelActivity());
    } catch (error: any) {
        tlog(`旅行状态读取失败: ${error?.message || error}`, 'error', { action: 'read-state' });
        return { skipped: true, reason: 'read-failed', ...summary, errors: 1 };
    }
    const refresh = async () => {
        state = await getTravelActivity();
        return state;
    };

    /**
     * 本地补丁：邀请窗口期内，把「读同游名单」提到本轮最前面。
     *
     * 原来的第 7 步排在领信 / 结算 / 战令 / 赠卡 / 多次 refresh 之后，
     * 网关对同一账号的紧邻请求限流（1000032），名单几乎必读降级，
     * 于是 degraded=true → 本轮不邀请。现在只要在窗口内，刚读到状态就先静默
     * 1.5s 再串行读两个列表，后面步骤复用这份快照，不再重复打名单接口。
     * 还没出发（没有窗口）的号不预读，避免每轮白 send 两个 RPC。
     */
    const ownUid = String(deps.getOwnUid?.() || '');
    const tripKey = (snapshot: any) => {
        const begin = number(snapshot?.trip?.beginTime);
        return begin > 0 ? [begin, String(snapshot?.trip?.dogId || '')].join(':') : '';
    };
    const initialTripKey = tripKey(state);
    const autoInvite = automation.travel_auto_invite === true && getTravelInvites && sendTravelInvite;
    const readInvitesWithQuiet = async (which: 'sent' | 'received') => {
        await pause(INVITE_READ_QUIET_MS);
        return run(which === 'sent' ? '读取同游候选名单' : '读取收到的同游邀请', 'read-invites', () => getTravelInvites(which));
    };
    let earlyInvites: any = null;
    const canReadEarly = !inviteOnly && !inviteTimerActive && autoInvite && initialTripKey && isTraveling(state)
        && state?.invites?.inviteOpen === true && !state.invites.alreadyCompanion;
    if (canReadEarly) earlyInvites = await readInvitesWithQuiet('sent');

    const validPeer = (row: any) => /^[1-9]\d{4,19}$/.test(String(row?.uid || '')) && String(row.uid) !== ownUid;
    const onlinePeers: ReadonlySet<string> = deps.getOnlinePeerIds?.() ?? onlinePeerIds;
    const prioritisePeers = (rows: any[]) => rows.slice().sort((a, b) => (
        Number(onlinePeers.has(String(b.uid))) - Number(onlinePeers.has(String(a.uid)))
    ));

    async function checkInvites() {
        if (!autoInvite) return false;
        if (!isTraveling(state)) {
            skip('invite-not-traveling', '当前没有宠物犬在旅行，暂无同游邀请窗口');
            return false;
        } else if (summary.accepted > 0 || state?.invites?.alreadyCompanion === true) {
            skip('invite-joined', '已有同行好友，本轮不再邀请');
            return false;
        } else if (state?.invites?.inviteOpen !== true) {
            skip('invite-closed', '同游邀请窗口未开启（出发已超过 60 分钟或已归来）');
            return false;
        } else {
            // 窗口期内已在开头读过就直接用那份快照；其余情况（本轮刚出发才开窗）
            // 仍按老位置读，但同样先静默再用拉长后的退避。
            const expectedTripKey = tripKey(state);
            const fresh = canReadEarly && expectedTripKey === initialTripKey
                ? earlyInvites
                : await readInvitesWithQuiet('sent');
            const sentRead = fresh && (fresh.sentRead ?? !fresh.degraded);
            const confirmedTrip = sentRead && deps.getCurrentTravelTrip
                ? await run('核对同游行程', 'verify-invite-trip', () => deps.getCurrentTravelTrip())
                : state;
            // 名单没读到 / 读取降级（网关 1000032）时一律不邀请：看不到 pending 就可能重复发。
            if (!fresh) {
                skip('invite-read-failed', '同游名单读取失败，本轮不邀请');
            } else if (!sentRead) {
                skip('invite-degraded', '同游候选名单未成功读取，本轮不邀请以免重复发送');
            } else if (!expectedTripKey || tripKey(confirmedTrip) !== expectedTripKey || !isTraveling(confirmedTrip)) {
                skip('invite-trip-changed', '无法确认同游名单仍属于当前行程，本轮跳过邀请');
            } else if (confirmedTrip?.invites?.inviteOpen === false || confirmedTrip?.invites?.alreadyCompanion === true) {
                skip('invite-window-changed', '复查发现邀请窗口已关闭或已有同行好友，本轮跳过邀请');
                return false;
            } else {
                const sent = fresh?.sent || [];
                const targets = [...new Map<string, any>(sent.filter((row: any) => validPeer(row)
                    && number(row.state) === 1 && row.pending !== true)
                    .map((row: any) => [String(row.uid), row])).values()];
                if (!targets.length) {
                    skip('invite-no-candidate', '当前没有可邀请的好友（已同行 / 旅行中 / 疲劳中 / 已发过邀请等待响应）');
                } else {
                    for (const [index, row] of prioritisePeers(targets).entries()) {
                        if (index > 0 && deps.getCurrentTravelTrip) {
                            const nextTrip = await run('核对同游行程', 'verify-invite-trip', deps.getCurrentTravelTrip);
                            if (tripKey(nextTrip) !== expectedTripKey || !isTraveling(nextTrip)
                                || nextTrip?.invites?.inviteOpen !== true || nextTrip?.invites?.alreadyCompanion === true) break;
                        }
                        const result = await run(`邀请「${row.nickname || row.uid}」同游`, 'send-invite', () => sendTravelInvite(row.uid));
                        if (result) {
                            summary.invited++;
                            tlog(`已邀请「${row.nickname || row.uid}」同游${result.note ? `（${result.note}）` : ''}`, 'success', {
                                action: 'send-invite', uid: String(row.uid || ''),
                            });
                        }
                        await pause(STEP_SPACER_MS);
                    }
                }
            }
        }
        return true;
    }

    if (inviteOnly) {
        const inviteWindow = await checkInvites();
        return { ...summary, inviteWindow };
    }

    // 0) 领出行初始道具（见面礼）：ClaimInitialItem 空请求、服务端幂等。
    //    服务端若在 TravelData.field 10 下发了 pending 标记就以它为准（true=待领）；
    //    没有这一层（老回包 / 已领过整段不下发）时回退到「本进程成功领一次」的标记。
    if (automation.travel_auto_claim_initial === true && claimTravelInitialItem) {
        const starterPending = state?.trip?.starterPending === true || state?.starterPending === true;
        const starterKnown = state?.trip?.starterKnown === true || state?.starterKnown === true;
        if (starterKnown && !starterPending) {
            skip('initial-claimed', '服务端已标记初始行囊领取完毕，跳过');
        } else if (!starterKnown && initialClaimState?.done === true) {
            skip('initial-done', '出行初始道具本进程已领取，跳过');
        } else {
            const result = await run('领取初始道具', 'claim-initial', () => claimTravelInitialItem());
            if (result) {
                if (initialClaimState) initialClaimState.done = true;
                if (result.alreadyClaimed === true) {
                    skip('initial-already-claimed', '出行初始道具服务端已领取，跳过');
                } else {
                    summary.initial++;
                    tlog('已领取出行初始道具（见面礼）', 'success', { action: 'claim-initial' });
                    await pause(STEP_SPACER_MS);
                    try { await refresh(); }
                    catch (error: any) {
                        summary.errors++;
                        tlog("领取初始道具后刷新状态失败: " + (error?.message || error), "error", { action: "refresh" });
                    }
                }
            }
        }
    }

    // 1) 领宠物寄回的信：ClaimLetter 请求固定 {letter_state:1}，一封一领，领完重读。
    if (automation.travel_auto_claim_letter === true) {
        for (let i = 0; i < MAX_LETTER_CLAIMS_PER_TICK; i++) {
            const pending = (state?.letters || []).filter((letter: any) => number(letter?.state) === 1);
            if (!pending.length) {
                if (i === 0) skip('no-letter', '当前没有待领取的宠物来信');
                break;
            }
            const result = await run('领取信件奖励', 'claim-letter', () => claimTravelLetter());
            if (!result) break;
            const rewards = (result.rewards || []).map((item: any) => `${item.id}×${item.count}`).join('、');
            summary.letters++;
            tlog(`已领取宠物来信${rewards ? `，获得 ${rewards}` : ''}`, 'success', { action: 'claim-letter' });
            await pause(STEP_SPACER_MS);
            try { await refresh(); }
            catch (error: any) {
                summary.errors++;
                tlog(`领信后刷新状态失败: ${error?.message || error}，本轮剩余领取留到下一轮`, 'error', { action: 'refresh' });
                return { skipped: true, reason: 'refresh-failed', ...summary };
            }
        }
    }

    // 本轮已经处理过结算（领成功 / 服务端说已领过），后面不再用同一份状态把出发卡死。
    let settleClearedThisTick = false;

    // 2) 领游历结算（游历日记那次旅行的奖励）：服务端按结算单算出 settlePending。
    //    本次旅行还在路上时 settle 是空的，绝不会误发 ClaimSettle。
    if (state?.settlePending === true || state?.trip?.settlePending === true) {
        const result = await run('领取游历结算', 'claim-settle', () => claimTravelSettle());
        if (result) {
            if (result.alreadyClaimed === true) {
                tlog('游历结算服务端已领取，刷新状态后继续出发', 'skip', { action: 'settle-already-claimed' });
            } else {
                summary.settle++;
                tlog('已领取游历结算（基础 / 随机 / 事件 / 剩余道具奖励）', 'success', { action: 'claim-settle' });
            }
            settleClearedThisTick = true;
            await pause(STEP_SPACER_MS);
            try { await refresh(); }
            catch (error: any) {
                summary.errors++;
                tlog(`结算后刷新状态失败: ${error?.message || error}，本轮不再出发`, 'error', { action: 'refresh' });
                return { skipped: true, reason: 'refresh-failed', ...summary };
            }
        }
    } else {
        skip('no-settle', '当前没有待领取的游历结算');
    }

    // 3) 领川蜀纪行战令：一次 Operate 76 领掉所有可领档位。
    if (automation.travel_auto_claim_pass === true) {
        const pass = await run('读取川蜀纪行战令', 'read-pass', () => getTravelPass());
        if (pass?.unlocked === false && pass?.claimable?.length) {
            const result = await run('领取川蜀纪行战令', 'claim-pass', () => claimTravelPass());
            if (result) {
                summary.pass++;
                const count = (result.claimed || []).length || (result.rewards || []).length;
                tlog(`已领取川蜀纪行奖励（${count} 份）`, 'success', { action: 'claim-pass' });
                await pause(STEP_SPACER_MS);
            }
        } else if (pass) {
            skip('no-pass', '川蜀纪行当前没有可领取的战令档位');
        }
    }

    // 4) 收好友赠来的明信片：收件箱 kind=1 是赠卡（kind=2 是求卡，要手工决定送不送）。
    //    一件一收、收完重读，重复卡由服务端折成碎片（道具 1010）一并进背包。
    if (automation.travel_auto_claim_card === true && getTravelCardInbox && claimTravelCardGift) {
        for (let i = 0; i < MAX_CARD_CLAIMS_PER_TICK; i++) {
            const read = await run('读取明信片收件箱', 'read-card-inbox', () => getTravelCardInbox());
            const inbox = Array.isArray(read) ? read : (read?.messages || []);
            const gifts = inbox.filter((row: any) => number(row?.kind) === 1 && String(row?.message || ''));
            if (!gifts.length) {
                if (i === 0) skip('no-card-gift', '明信片收件箱没有待收取的赠卡');
                break;
            }
            const target = gifts[0];
            const result = await run('收取好友赠卡', 'claim-card-gift', () => claimTravelCardGift(target.message));
            if (!result) break;
            summary.cards++;
            tlog(`已收取「${target.nickname || target.uid}」赠送的明信片${result.name ? `「${result.name}」` : ''}${result.fragments ? '（重复卡已折成碎片）' : ''}`, 'success', {
                action: 'claim-card-gift', uid: String(target.uid || ''), cardId: String(result.cardId || target.cardId || ''),
            });
            await pause(STEP_SPACER_MS);
        }
    }

    // 5) 空闲时优先用待处理邀请的 UID 和邀请码结伴出发。
    if (automation.travel_auto_claim_book_progress !== false && getBookProgress && claimBookProgressReward) {
        const progress = await run('读取收集奖励', 'read-book-progress', getBookProgress);
        for (const target of progress?.claimable || []) {
            const result = await run('领取收集奖励', 'claim-book-progress', () => claimBookProgressReward(target));
            if (!result) break;
            if (!result.alreadyClaimed) {
                summary.bookProgress++;
                tlog(`已领取收集奖励（${target} 种）`, 'success', { action: 'claim-book-progress', target });
            }
        }
    }

    const activatedCollectionIds = collectionCheckState?.activatedIds ?? new Set<string>();
    const collectionCheckTime = Date.now();
    if (getTravelCollectionItems && activateCollection
        && (!collectionCheckState || collectionCheckTime - collectionCheckState.lastAt >= COLLECTION_CHECK_INTERVAL_MS)) {
        if (collectionCheckState) collectionCheckState.lastAt = collectionCheckTime;
        const items = await run('读取文创藏品', 'read-collection-candidates', getTravelCollectionItems);
        for (const item of items || []) {
            if (item.activated) activatedCollectionIds.add(String(item.id));
        }
        const candidates = (items || []).filter((item: any) => item.starLevel === 0 && item.canUpgrade === true);
        for (const item of candidates.slice(0, MAX_COLLECTION_ACTIVATIONS_PER_TICK)) {
            const result = await run(`激活文创藏品「${item.name}」`, 'activate-collection', () => activateCollection({
                collectionId: item.id,
                expectedStarLevel: 0,
                expectedCosts: item.nextStarCosts.map((cost: any) => ({ itemId: Number(cost.itemId), count: Number(cost.count) })),
            }));
            if (!result) break;
            activatedCollectionIds.add(String(item.id));
            summary.collections++;
            tlog(`已激活文创藏品「${item.name}」`, 'success', { action: 'activate-collection', collectionId: String(item.id) });
            await pause(STEP_SPACER_MS);
        }
    }

    const acceptsInvites = automation.travel_auto_accept_invite === true && !!getTravelInvites;
    const nowSec = () => getServerTimeSec?.() ?? Date.now() / 1000;
    const leaderGid = deps.getDepartureLeaderGid?.() ?? departureLeaderGid;
    const leadingDeparture = !!leaderGid && leaderGid === ownUid && !!autoInvite;
    const coordinatedFollower = !!leaderGid && onlinePeers.has(leaderGid) && !!ownUid;
    const canWaitForCompanion = acceptsInvites && onlinePeers.size > 0 && !leadingDeparture;
    const waitForOnlineCompanion = () => {
        if (!companionWait || !canWaitForCompanion || companionWait.until) return;
        const fallbackSlot = coordinatedFollower
            ? [...onlinePeers, ownUid].filter(gid => gid !== leaderGid).sort().indexOf(ownUid)
            : 0;
        companionWait.until = nowSec() + COMPANION_WAIT_SEC + fallbackSlot * COMPANION_FALLBACK_SLOT_SEC;
    };
    if (companionWait && (!canWaitForCompanion || isTraveling(state))) companionWait.until = 0;
    if (summary.settle > 0) waitForOnlineCompanion();
    const canDepart = !isTraveling(state) && (settleClearedThisTick || (!state?.settlePending && !state?.trip?.settlePending));
    const incoming = acceptsInvites && canDepart
        ? await readInvitesWithQuiet('received')
        : null;
    const receivedRead = incoming && (incoming.receivedRead ?? !incoming.degraded);
    const companion = receivedRead
        ? prioritisePeers(incoming.received || []).find((row: any) => validPeer(row) && number(row.state) > 0 && !!row.inviteCode)
        : undefined;

    // 6) 开启旅行自动化的账号会尝试自动出游。
    const traveling = isTraveling(state);
    if (canDepart && receivedRead && !companion && coordinatedFollower) waitForOnlineCompanion();
    if (traveling) {
        const left = number(state?.trip?.remainingSec);
        skip('traveling', `已有宠物犬在旅行中${left > 0 ? `（剩余 ${Math.ceil(left / 60)} 分钟）` : ''}，跳过本次出发`);
    } else if (!settleClearedThisTick && (state?.settlePending === true || state?.trip?.settlePending === true)) {
        skip('settle-pending', '游历结算待领取，先结算再出发');
    } else if (acceptsInvites && !receivedRead) {
        summary.nextCheckSec = RECEIVED_INVITE_RETRY_SEC;
        skip('received-invites-unavailable', '未能读取收到的同游邀请，本轮暂缓出发');
    } else if (!companion && onlinePeers.size && companionWait?.until > nowSec()) {
        summary.nextCheckSec = Math.min(RECEIVED_INVITE_RETRY_SEC, Math.ceil(companionWait.until - nowSec()));
        skip('wait-companion', '等待在线好友发出同游邀请');
    } else {
        const automaticFood = !/^[1-9]\d*$/.test(String(automation.travel_auto_food_choice));
        const toyChoice = travelToyChoice(automation);
        const needsCardBook = (automaticFood || toyChoice === 'auto' || toyChoice === EMBROIDERY_ID) && deps.getOwnedTravelCardIds;
        const ownedCards = needsCardBook
            ? await run('读取已收录明信片', 'read-owned-cards', deps.getOwnedTravelCardIds)
            : undefined;
        const confirmDeparture = deps.getCurrentTravelTrip || refresh;
        const map = automaticFood && automation.travel_auto_use_advanced_food === true && deps.getTravelMap
            ? await run('读取游历地图', 'read-travel-map', deps.getTravelMap)
            : null;
        const visitedCities = map?.ok ? new Set<string>(map.cities.map((city: any) => String(city.id))) : null;
        const latest = await run('出发前核对行程', 'verify-departure', confirmDeparture);
        if (!latest) {
            skip('departure-unconfirmed', '未能确认出发状态，本轮不出发');
        } else if (isTraveling(latest)) {
            skip('traveling', '出发前复查发现已有宠物犬在旅行中，跳过本次出发');
        } else if ((!settleClearedThisTick || tripKey(latest) !== tripKey(state))
            && (latest?.settlePending === true || latest?.trip?.settlePending === true)) {
            skip('settle-pending', '出发前复查发现游历结算待领取，先结算再出发');
        } else if (state) {
            await startTrip(automation, deps, state, { summary, tlog, skip, run, pause, refresh: async () => {
                state = await refresh();
                return state;
            }, getState: () => state, ownedCards, visitedCities, companion, activatedCollectionIds, acceptsInvites });
            if (summary.departureDeferred) waitForOnlineCompanion();
            if (summary.trip && companionWait) companionWait.until = 0;
        }
    }

    if (summary.trip && autoInvite && summary.accepted === 0 && tripKey(state) === initialTripKey && deps.getCurrentTravelTrip) {
        const current = await run('核对新行程', 'verify-invite-trip', deps.getCurrentTravelTrip);
        if (current) state = current;
    }
    summary.inviteWindow = inviteTimerActive && !summary.trip
        ? !!autoInvite && isTraveling(state) && state?.invites?.inviteOpen === true && !state.invites.alreadyCompanion
        : await checkInvites();

    if (!summary.nextCheckSec) {
        const restTimes = rankTravelDogs(state?.dogs)
            .filter(dog => !dog.guarding || automation.travel_auto_guard_swap === true)
            .map(dog => number(dog.restRemainingSec))
            .filter(seconds => seconds > 0);
        summary.nextCheckSec = isTraveling(state)
            ? number(state?.trip?.remainingSec)
            : summary.trip || !restTimes.length ? 0 : Math.min(...restTimes);
    }
    tlog(`宠物旅行自动化本轮结束：初始道具 ${summary.initial}、领信 ${summary.letters}、结算 ${summary.settle}、战令 ${summary.pass}、赠卡 ${summary.cards}、接受邀请 ${summary.accepted}、邀请同游 ${summary.invited}、购买 ${summary.bought}、出发 ${summary.trip}、换岗 ${summary.guard}、异常 ${summary.errors}`,
        summary.errors ? 'error' : 'ok', summary);
    return { skipped: false, ...summary };
}

/**
 * 出发这一步：按加点降序循环选狗（守护中的先收回）→ 选高等级食物（缺货则按货币开关买）
 * → 选有库存的玩具 → PlaceItem → 农场空出看护位时补一只狗看护。
 * 任何一步读不到确认状态就停，不拿旧快照继续发写请求。
 */
async function startTrip(automation: any, deps: any, initialState: any, ctx: any): Promise<void> {
    const { summary, tlog, skip, run, pause, refresh, ownedCards, visitedCities, companion, activatedCollectionIds, acceptsInvites } = ctx;
    let state = initialState;
    /** 出发前农场已有的守护犬 id（空 = 本来没有狗在看守） */
    const guardBefore = String(initialState?.guardDogId || '');
    const choice = automation.travel_auto_dog_choice || 'auto';
    const selectedIds = new Set<string>(choice === 'auto' ? automation.travel_auto_dog_candidates || [] : [choice]);
    const rankCandidates = (dogs: any[]) => {
        const ranked = rankTravelDogs(dogs);
        const selected = ranked.filter(row => selectedIds.has(String(row.id)));
        return selected.length ? selected : ranked;
    };
    /** 本轮真正收回过的守护犬 id（空 = 没动守护位） */
    let withdrawnDogId = '';

    /** 不可出游原因，用于 skip 日志（旧版只打休息中的狗，看不出「另一只在守护」）。 */
    const describeDog = (row: any): string => {
        const name = row?.name || row?.id;
        // 「休息 + 守护」会同时成立（休息中的狗也能看护，收回后休息没走完就还是休息）
        const guardTag = row?.guarding === true ? '（在看守）' : '';
        if (row?.busy === true || number(row?.state) === 2) return `${name} 旅行中`;
        if (row?.resting === true || number(row?.state) === 3 || number(row?.restRemainingSec) > 0)
            return `${name} 休息剩余 ${Math.ceil(number(row?.restRemainingSec) / 60)} 分钟${guardTag}`;
        if (row?.fatigued === true || number(row?.state) === 4) return `${name} 疲劳中`;
        if (row?.guarding === true) return `${name} 守护中`;
        return `${name} 状态 ${number(row?.state)}`;
    };

    /**
     * 按旅行加点降序循环选出游狗。
     *
     * 2026-12-12 实网复核出的关键点：
     *   - 收回只解除「守护」占用，**不代表就能出游**：休息倒计时没走完的狗收回后依旧是
     *     休息中（休息中的狗本来就能看护，所以「休息 + 守护」会同时出现在一只狗身上）；
     *   - 所以收回后必须 refresh，并用**收回后的新快照从高到低重新扫一遍**。
     *     旧写法是在原数组上继续 for，拿着收回前的过期状态去判断/出发，
     *     遇到「收回后补了休息倒计时」就会把一只休息狗当出游狗发出去；
     *   - 同一只狗只收回一次，避免 refresh 后它仍带守护标记时重复发写请求。
     */
    const pickTripDog = async (): Promise<any | null> => {
        const allowSwap = automation.travel_auto_guard_swap === true;
        const triedWithdraw = new Set<string>();
        // 狗的数量不多；每成功收回一次就重置一轮重扫，最多 8 轮足够覆盖满编
        for (let round = 0; round < 8; round++) {
            let withdrew = false;
            for (const row of rankCandidates(state?.dogs)) {
                if (!canTravelIgnoringGuard(row)) continue;
                if (row.guarding !== true) return row;
                if (!allowSwap || triedWithdraw.has(String(row.id))) continue;
                triedWithdraw.add(String(row.id));
                const result = await run(`收回守护中的「${row.name || row.id}」`, 'withdraw-guard', () => deps.withdrawTravelDog());
                if (!result) return null;
                withdrawnDogId = String(result.dogId || row.id);
                await pause(STEP_SPACER_MS);
                try { state = await refresh(); }
                catch (error: any) {
                    summary.errors++;
                    tlog(`收回后刷新状态失败: ${error?.message || error}，本轮不出发`, 'error', { action: 'refresh' });
                    return null;
                }
                tlog(`已收回守护中的「${row.name || row.id}」，按最新状态重新选狗`, 'success', { action: 'withdraw-guard', dogId: row.id });
                // 收回后这只狗到底能不能出游，要看新快照：休息没结束的仍会被挡掉
                const fresh = rankTravelDogs(state?.dogs).find((item: any) => String(item.id) === String(row.id));
                if (fresh && !canTravelIgnoringGuard(fresh)) {
                    tlog(`「${fresh.name || fresh.id}」收回后仍不能出游（${describeDog(fresh)}），继续看下一只`, 'info', {
                        action: 'withdraw-blocked', dogId: fresh.id,
                    });
                }
                withdrew = true;
                break;
            }
            if (!withdrew) return null;
        }
        return null;
    };

    let departed = false;
    try {
        const toyChoice = travelToyChoice(automation);
        const requiresToy = /^[1-9]\d*$/.test(toyChoice);
        if (!companion && requiresToy && toyChoice !== EMBROIDERY_ID && !pickTravelToy(state, automation)) {
            skip('no-toy', '指定玩具缺货且商城无可购买商品，本轮不出发');
            return;
        }
        const dog = await pickTripDog();
        if (!dog) {
            const blocked = rankTravelDogs(state?.dogs).map(describeDog);
            skip('no-dog', blocked.length
                ? `没有可出游的宠物犬（${blocked.join('、')}）`
                : '没有可出游的宠物犬（都在旅行、守护或未解锁）');
            return;
        }

        let food, toy, foodCount;
        if (!companion) {
            // 缺货时按配置的携带份数补买，买完重读确认。
            let foodState = state;
            if (ownedCards || visitedCities) {
                // 背包里的实体卡来自行程快照，卡册补充已收录但背包里没有的卡。
                const cities = (state?.cities || []).map((city: any) => ({
                    ...city,
                    discovered: city.discovered || visitedCities?.has(String(city.id)) || city.cards?.some((card: any) => ownedCards?.has(String(card.id))) || false,
                    cards: (city.cards || []).map((card: any) => ({
                        ...card,
                        owned: card.owned || ownedCards?.has(String(card.id)) || false,
                    })),
                }));
                foodState = { ...state, cities };
            }
            const toyCollections = (state?.collections || []).map((item: any) => (
                activatedCollectionIds.has(String(item.id)) ? { ...item, owned: true } : item
            ));
            if (toyChoice === EMBROIDERY_ID && !pickTravelToy({ ...foodState, collections: toyCollections }, automation)) {
                skip('no-toy', '绣花缺货或尚未满足携带条件，本轮不出发');
                return;
            }
            food = pickTravelFood(foodState, visitedCities ? automation : { ...automation, travel_auto_use_advanced_food: false });
            if (!food) {
                skip('no-food', '没有可用库存或可用金币补买的行囊食物，跳过出发');
                return;
            }
            if (number(food.owned) <= 0) {
                if (!canBuyTravelFood(food, automation)) {
                    skip('no-food', '高等级食物库存为 0 且不允许自动购买，跳过出发');
                    return;
                }
                const buyCount = Math.max(1, Math.min(
                    Math.floor(number(automation.travel_auto_food_count)) || 1,
                    number(food.placeMax) || 1,
                    number(food.shop.oneBuyCount) || 1,
                ));
                const bought = await run(`购买「${food.name || food.id}」`, 'buy-food', () => deps.buyTravelFood(food.shop.goodsId, buyCount));
                if (!bought) return;
                summary.bought++;
                tlog(`已购买「${food.name || food.id}」×${buyCount}`, 'success', { action: 'buy-food', goodsId: food.shop.goodsId });
                await pause(STEP_SPACER_MS);
                try { state = await refresh(); }
                catch (error: any) {
                    summary.errors++;
                    tlog(`购买后刷新状态失败: ${error?.message || error}，本轮不出发`, 'error', { action: 'refresh' });
                    return;
                }
                const fresh = (state?.foods || []).find((row: any) => String(row.id) === String(food.id));
                if (!fresh || number(fresh.owned) <= 0) {
                    summary.errors++;
                    tlog(`购买后「${food.name || food.id}」库存仍为 0，本轮不出发`, 'error', { action: 'buy-food' });
                    return;
                }
                food = fresh;
                // 买完可能同时改了狗/玩具状态（服务端回包是全量状态），重新按加点确认出游狗。
                const afterBuy = rankTravelDogs(state?.dogs);
                if (!afterBuy.some((row: any) => String(row.id) === String(dog.id) && canTravel(row))) {
                    skip('dog-state-changed', '购买后宠物犬状态变化，本轮不出发，下一轮重新选狗');
                    return;
                }
            }

            toy = pickTravelToy({ ...state, cities: foodState.cities, collections: toyCollections }, automation);
            if (requiresToy && !toy) {
                skip('no-toy', '指定玩具缺货或尚未满足携带条件，本轮不出发');
                return;
            }
            foodCount = Math.max(1, Math.min(
                Math.floor(number(automation.travel_auto_food_count)) || 1,
                number(food.placeMax) || 1,
                number(food.owned),
            ));
        }
        const trip = await run(companion ? '接受邀请并同游出发' : '自动出发', 'place-item', () => deps.placeTravelItem({
            dogId: dog.id,
            ...(companion
                ? { companionUid: String(companion.uid), companionTripNumber: number(companion.state), inviteCode: companion.inviteCode }
                : { foodId: food.id, toyId: toy ? toy.id : '', foodCount, toyCount: 1 }),
        }, acceptsInvites));
        if (!trip) return;
        if (trip.departureDeferred) {
            summary.settle++;
            summary.departureDeferred = true;
            summary.nextCheckSec = 2;
            tlog('已补领上一趟游历结算，将重新检查同游邀请', 'success', { action: 'auto-settle' });
            return;
        }
        departed = true;
        summary.trip++;
        if (companion && trip.companionConfirmed) summary.accepted++;
        if (companion && !trip.companionConfirmed) {
            tlog('宠物已出发，服务端回包未确认好友同行', 'warn', { action: 'place-item' });
        }
        summary.nextCheckSec = number(trip.remainingSec);
        // autoSettled：出发时撞到 1049003「当前不能调整行囊」，服务层已自动补领上一趟结算并重发成功。
        if (trip.autoSettled)
            tlog('出发前发现上一趟游历结算未领，已自动领取并重新出发', 'success', { action: 'auto-settle', dogId: dog.id });
        if (companion) tlog(`已结伴出发：「${dog.name || dog.id}」不带行囊`, 'success', { action: 'place-item', dogId: dog.id });
        else tlog(`已出发：「${dog.name || dog.id}」带「${food.name || food.id}」×${foodCount}${toy ? ` + 「${toy.name || toy.id}」×1` : '（不带玩具）'}`, 'success', {
            action: 'place-item', dogId: dog.id, foodId: food.id, toyId: toy ? toy.id : '',
        });

        if (automation.travel_auto_guard_swap !== true) return;
        await pause(STEP_SPACER_MS);
        try { state = await refresh(); }
        catch (error: any) {
            summary.errors++;
            tlog(`出发后刷新状态失败: ${error?.message || error}，本轮不换岗`, 'error', { action: 'refresh' });
            return;
        }
        if (String(state?.guardDogId || '')) return;
        if (guardBefore && !withdrawnDogId) return;
        const guard = rankTravelDogs(state?.dogs).find((row: any) => canGuard(row, dog.id));
        if (!guard) {
            skip('no-guard', '出发后没有可看护的宠物犬（其它狗都在旅行或疲劳中，或只有这一只）');
            return;
        }
        const deployed = await run('启用另一条宠物犬看护', 'deploy-guard', () => deps.deployTravelDog(guard.id));
        if (!deployed) return;
        summary.guard++;
        tlog(`已让「${guard.name || guard.id}」接替看护`, 'success', { action: 'deploy-guard', dogId: guard.id });
    } finally {
        if (!departed && withdrawnDogId) {
            const fresh = await run('恢复守护前刷新状态', 'refresh', refresh);
            const original = rankTravelDogs(fresh?.dogs).find(row => String(row.id) === withdrawnDogId);
            if (fresh && !fresh.guardDogId && canGuard(original, '')) {
                const restored = await run('恢复守护位', 'restore-guard', () => deps.deployTravelDog(withdrawnDogId));
                if (restored) tlog(`已让「${original.name || withdrawnDogId}」恢复看护`, 'info', { action: 'restore-guard', dogId: withdrawnDogId });
            }
        }
    }
}

let travelAutomation: any = null;
let travelTickRunning = false;
let travelInviteTickRunning = false;
let lastIntervalMs = 0;
/** 进程级初始道具领取标记：成功一次后本进程不再重复请求（服务端本身幂等）。 */
const initialClaimState = { done: false };
const companionWait = { until: 0 };

/** 单轮定时器回调：注入 worker 进程内的旅行服务（连接上下文由 sendMsgAsync 持有）。 */
const collectionCheckState = { lastAt: -Infinity, activatedIds: new Set<string>() };

async function runTravelTick(scheduler: any, isReady: () => boolean, inviteOnly = false): Promise<void> {
    const { log } = require('../utils/utils');
    if (!isReady()) return;
    const { getAutomation } = require('../models/store');
    const { runExclusiveAutomationTask } = require('./automation-lock');
    const automation = getAutomation() || {};
    if (!isTravelAutomationEnabled(automation)) {
        if (scheduler) {
            scheduler.clear('travel_initial');
            scheduler.clear('travel_interval');
            scheduler.clear('travel_ready');
            scheduler.clear('travel_invite_interval');
            lastIntervalMs = 0;
        }
        return;
    }
    if (!travelAutomation) {
        const service = require('./activity-center');
        const collections = require('./collections');
        const { getServerTimeSec } = require('../utils/utils');
        travelAutomation = (config: any, options: { inviteOnly: boolean, inviteTimerActive: boolean }) => runTravelAutomation(config, {
            getTravelActivity: () => service.getTravelTrip(),
            getOwnedTravelCardIds: () => service.getOwnedTravelCardIds(),
            getTravelMap: () => service.getTravelMap(),
            getTravelPass: () => service.getTravelPass(),
            claimTravelInitialItem: () => service.claimTravelInitialItem(),
            initialClaimState,
            claimTravelLetter: () => service.claimTravelLetter(),
            claimTravelSettle: () => service.claimTravelSettle(),
            claimTravelPass: () => service.claimTravelPass(),
            buyTravelFood: (goodsId: unknown, count: unknown) => service.buyTravelFood(undefined, goodsId, count),
            placeTravelItem: (input: any, deferAfterSettlement: boolean) => service.placeTravelItemForAutomation(input, deferAfterSettlement),
            companionWait,
            withdrawTravelDog: () => service.withdrawTravelDog(),
            deployTravelDog: (dogId: unknown) => service.deployTravelDog(undefined, dogId),
            getBookProgress: () => service.getBookProgress(),
            getTravelCollectionItems: () => collections.getTravelCollectionItems(),
            activateCollection: (input: unknown) => collections.upgradeCollection(input),
            collectionCheckState,
            claimBookProgressReward: (target: unknown) => service.claimBookProgressReward(undefined, target),
            getTravelCardInbox: () => service.getTravelCardInbox(),
            claimTravelCardGift: (message: unknown) => service.claimTravelCardGift(undefined, message),
            getOwnUid: () => require('../utils/network').getUserState().gid,
            getTravelInvites: (which: 'sent' | 'received') => service.getTravelInvites(which),
            getCurrentTravelTrip: () => service.getCurrentTravelTrip(),
            sendTravelInvite: (uid: string) => service.sendTravelInviteFromCurrentList(uid),
            getServerTimeSec,
            log,
        }, options);
    }
    if (inviteOnly ? travelInviteTickRunning : travelTickRunning) return;
    if (inviteOnly) travelInviteTickRunning = true;
    else travelTickRunning = true;
    try {
        await runExclusiveAutomationTask('travel', async () => {
            if (!isReady()) return;
            try {
                const inviteTimerActive = scheduler?.has?.('travel_invite_interval') === true;
                if (inviteOnly && !inviteTimerActive) return;
                const result = await travelAutomation(getAutomation() || {}, { inviteOnly, inviteTimerActive });
                if (!inviteOnly) scheduleTravelRecheck(scheduler, isReady, result?.nextCheckSec);
                if (result?.inviteWindow === false) scheduler?.clear('travel_invite_interval');
                if (result?.inviteWindow && (!inviteTimerActive || result.trip)) {
                    scheduler?.setIntervalTask('travel_invite_interval', INVITE_CHECK_INTERVAL_MS, () => {
                        runTravelTick(scheduler, isReady, true).catch(() => null);
                    });
                }
            } catch (error: any) {
                log('活动', `宠物旅行自动化本轮异常: ${error?.message || error}`, {
                    module: 'activity', event: '宠物旅行自动', result: 'error',
                });
            }
        });
    } finally {
        if (inviteOnly) travelInviteTickRunning = false;
        else travelTickRunning = false;
    }
}

function scheduleTravelRecheck(scheduler: any, isReady: () => boolean, remainingSec: unknown): void {
    scheduler.clear('travel_ready');
    const delay = number(remainingSec) * 1000;
    if (delay > 0) {
        scheduler.setTimeoutTask('travel_ready', delay + 1000, () => {
            runTravelTick(scheduler, isReady).catch(() => null);
        });
    }
}

function startTravelTimer(scheduler: any, isReady: () => boolean): void {
    if (!isReady()) return;
    const { getAutomation } = require('../models/store');
    if (!isTravelAutomationEnabled(getAutomation())) {
        scheduler.clear('travel_initial');
        scheduler.clear('travel_interval');
        scheduler.clear('travel_ready');
        scheduler.clear('travel_invite_interval');
        lastIntervalMs = 0;
        return;
    }
    if (typeof scheduler.has === 'function' && scheduler.has('travel_interval') && lastIntervalMs === TRAVEL_CHECK_INTERVAL_MS) return;
    scheduler.clear('travel_initial');
    scheduler.clear('travel_interval');
    lastIntervalMs = TRAVEL_CHECK_INTERVAL_MS;
    scheduler.setTimeoutTask('travel_initial', TRAVEL_INITIAL_DELAY_MS, () => {
        runTravelTick(scheduler, isReady).catch(() => null);
    });
    scheduler.setIntervalTask('travel_interval', TRAVEL_CHECK_INTERVAL_MS, () => {
        runTravelTick(scheduler, isReady).catch(() => null);
    }, { phaseMs: TRAVEL_CHECK_PHASE_MS });
}

module.exports = {
    setTravelOnlinePeers,
    runTravelAutomation,
    startTravelTimer,
    scheduleTravelRecheck,
    isTravelAutomationEnabled,
    rankTravelDogs,
    canTravel,
    canTravelIgnoringGuard,
    canGuard,
    pickTravelFood,
    pickTravelToy,
    isTraveling,
    TRAVEL_AUTOMATION_KEYS,
    TRAVEL_CHECK_INTERVAL_MS,
    INVITE_CHECK_INTERVAL_MS,
    TRAVEL_CHECK_PHASE_MS,
    TRAVEL_INITIAL_DELAY_MS,
};
