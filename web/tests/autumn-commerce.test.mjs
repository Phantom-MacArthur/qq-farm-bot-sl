import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
const require = createRequire(import.meta.url)
const { createPinia, disposePinia } = require('pinia')
const ts = require('typescript')

function loadSource(relative, resolve = require) {
  const source = readFileSync(new URL(`../src/${relative}.ts`, import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } })
  const module = { exports: {} }
  new Function('require', 'module', 'exports', outputText)(resolve, module, module.exports)
  return module.exports
}

function store(t, name, api, account = 'a') {
  const pinia = createPinia()
  t.after(() => disposePinia(pinia))
  let current = account
  const previous = globalThis.localStorage
  globalThis.localStorage = { getItem: () => current }
  t.after(() => { globalThis.localStorage = previous })
  const imports = {
    '@/api': { __esModule: true, default: api, getApiErrorMessage: value => value?.message || 'error' },
    '@/utils/request-guard': loadSource('utils/request-guard'),
    '@/stores/toast': loadSource('stores/toast'),
  }
  const exports = loadSource(`stores/${name}`, id => imports[id] || require(id))
  return { value: exports[name === 'commerce' ? 'useCommerceStore' : 'useActivityCenterStore'](pinia), select: id => current = id }
}
test('new activity directory bindings survive normalization as independent pages', async (t) => {
  const { value } = store(t, 'activity-center', { get: async () => ({ data: { ok: true, data: { activities: ['wish', 'happy'].map((key, i) => ({ id: String(2026092400 + i * 100), name: key, gameplayKey: key, detailTarget: key, gameplayTargets: [key] })) } } }) })
  await value.refresh('a')
  assert.deepEqual(value.activities.map(a => a.gameplayKey), ['wish', 'happy'])
  assert.deepEqual(value.activities.map(a => a.detailTarget), ['wish', 'happy'])
})
test('switching mall tabs or accounts clears stale catalog and ignores delayed replies', async (t) => {
  const requests = []
  const { value, select } = store(t, 'commerce', { get: (_url, options) => new Promise(resolve => requests.push({ options, resolve })) })
  const reply = (index, slot, marker) => requests[index].resolve({ data: { ok: true, data: { slotType: slot, currencies: [], goods: [], marker } } })
  const initial = value.fetchMall('a', 1); reply(0, 1, 'normal'); await initial
  const svip = value.fetchMall('a', 4)
  assert.equal(value.mall, null)
  const normal = value.fetchMall('a', 1); reply(2, 1, 'new'); await normal
  reply(1, 4, 'old'); await svip
  assert.equal(value.mall.marker, 'new')
  select('b'); const other = value.fetchMall('b', 1)
  assert.equal(value.mall, null)
  reply(3, 1, 'b'); await other
  assert.equal(value.mall.marker, 'b')
})

test('switching between merchant and mall ignores delayed replies and clears inactive loading', async (t) => {
  const requests = []
  const { value } = store(t, 'commerce', { get: url => new Promise(resolve => requests.push({ url, resolve })) })
  const merchant = value.fetchMystery('a')
  const mall = value.fetchMall('a', 1)
  assert.equal(value.mysteryLoading, false)
  requests[1].resolve({ data: { ok: true, data: { slotType: 1, currencies: [], goods: [] } } })
  await mall
  requests[0].resolve({ data: { ok: true, data: { active: true, npc: { id: 1 } } } })
  await merchant
  assert.equal(value.mystery, null)
  assert.equal(value.mallLoading, false)

  const oldMall = value.fetchMall('a', 4)
  const currentMerchant = value.fetchMystery('a')
  assert.equal(value.mallLoading, false)
  requests[3].resolve({ data: { ok: true, data: { active: true, npc: { id: 2 } } } })
  await currentMerchant
  requests[2].resolve({ data: { ok: false, error: 'stale mall error' } })
  await oldMall
  assert.equal(value.mystery.npc.id, 2)
  assert.equal(value.error, '')
  assert.equal(value.mysteryLoading, false)
})

test('merchant clears previous account goods and invalidates pending loads on reset', async (t) => {
  const requests = []
  const { value, select } = store(t, 'commerce', { get: () => new Promise(resolve => requests.push(resolve)) })
  const initial = value.fetchMystery('a')
  requests[0]({ data: { ok: true, data: { active: true, npc: { id: 1 } } } })
  await initial
  select('b')
  const next = value.fetchMystery('b')
  assert.equal(value.mystery, null)
  value.reset()
  assert.equal(value.mysteryLoading, false)
  requests[1]({ data: { ok: true, data: { active: true, npc: { id: 2 } } } })
  await next
  assert.equal(value.mystery, null)
})

function purchaseAction() {
  return loadSource('utils/mall-purchase').getMallPurchaseAction
}

test('mall actions distinguish stock, entitlement and current currency balances', () => {
  const action = purchaseAction()
  const goods = { purchasable: true, purchaseStatus: 'available', isFree: false, price: { id: 1004, name: '钻石', count: 5, balance: 87 }, limit: null }
  assert.equal(action(goods).label, '购买')
  assert.equal(action(goods).enabled, true)
  assert.equal(action({ ...goods, price: { id: 1002, name: '点券', count: 42, balance: 13756 } }).enabled, true)
  assert.equal(action({ ...goods, price: { ...goods.price, balance: 4 } }).label, '余额不足')
  assert.equal(action({ ...goods, price: { ...goods.price, balance: null } }).label, '余额未确认')
  for (const [purchaseStatus, label] of [['sold_out', '售罄'], ['svip_required', 'SVIP 限定'], ['owned', '已拥有'], ['ad_required', '广告领取'], ['share_required', '需先分享'], ['unavailable', '暂不可购买']]) {
    const result = action({ ...goods, purchaseStatus, purchasable: false })
    assert.equal(result.label, label)
    assert.equal(result.enabled, false)
  }
  assert.equal(action({ ...goods, isFree: true, purchaseStatus: 'sold_out', purchasable: false }).label, '已领取')
  assert.equal(action({ ...goods, purchaseStatus: undefined, limit: { remaining: 0 } }).label, '售罄')
  assert.equal(action(goods, { isSvip: false, remainingDays: 0 }).enabled, false)
})

test('delayed diamond balance cannot leak across accounts or an account round trip', async (t) => {
  const requests = []
  const { value, select } = store(t, 'commerce', { get: (url, options) => new Promise(resolve => requests.push({ url, options, resolve })) })
  const catalog = () => ({ slotType: 1, currencies: [{ id: 1004, count: 0, balanceKnown: false }], goods: [{ id: 1007, purchasable: true, price: { id: 1004, count: 5, balance: null } }] })
  const reply = (index, data) => requests[index].resolve({ data: { ok: true, data } })
  const oldA = value.fetchMall('a'); reply(0, catalog()); await Promise.resolve()
  assert.equal(requests[1].url, '/api/diamond')
  select('b')
  const b = value.fetchMall('b'); reply(2, catalog()); await Promise.resolve()
  reply(3, { diamond: 2 }); await b
  assert.equal(value.mall.currencies[0].count, 2)
  assert.equal(value.mall.goods[0].price.balance, 2)
  select('a')
  const newA = value.fetchMall('a'); reply(4, catalog()); await Promise.resolve()
  reply(5, { diamond: 99 }); await newA
  reply(1, { diamond: 87 }); await oldA
  assert.equal(value.mall.currencies[0].count, 99)
  assert.equal(value.mall.goods[0].price.balance, 99)
  assert.deepEqual(requests.map(request => request.options.headers['x-account-id']), ['a', 'a', 'b', 'b', 'a', 'a'])
})

test('装扮卡片与购买弹窗共用报价及限购状态', () => {
  const { decorPurchaseBlock, decorPurchaseGoods } = loadSource('utils/mall-purchase')
  const item = {
    goodsId: 301, itemId: 90032, name: '蓝缎雅致', image: '/skin.png', itemCount: 1,
    priceId: 1005, currency: { name: '金豆豆', image: '/bean.png' }, price: 450, balance: 45443,
    limitCount: 2, bought: 1, unlocked: true,
  }
  assert.equal(decorPurchaseBlock(item), '')
  assert.deepEqual(decorPurchaseGoods(item).price, { id: 1005, name: '金豆豆', image: '/bean.png', count: 450, balance: 45443 })
  assert.equal(decorPurchaseGoods(item).limit.remaining, 1)
  for (const [change, label] of [
    [{ bought: 2 }, '限购已满'],
    [{ unlocked: false }, '未解锁'],
    [{ owned: true }, '已拥有'],
    [{ priceId: 0 }, '价格未确认'],
  ]) {
    assert.equal(decorPurchaseBlock({ ...item, ...change }), label)
    assert.equal(decorPurchaseGoods({ ...item, ...change }).purchasable, false)
  }
})

test('宠物装扮购买使用宠物商店编号并刷新当前账号的装扮列表', async (t) => {
  const calls = []
  const ok = data => ({ data: { ok: true, data } })
  const { value } = store(t, 'commerce', {
    post: async (url, body, options) => {
      calls.push([url, body, options.headers['x-account-id']])
      return ok({ getItems: [{ name: '蓝缎雅致', count: 1 }] })
    },
    get: async (url, options) => {
      calls.push([url, options.headers['x-account-id']])
      return ok({ skins: [{ goodsId: 301, owned: true }], fashion: [] })
    },
  })
  assert.equal(await value.buyShopGoods('a', { goodsId: 301, price: 450 }, 1, 3), true)
  assert.deepEqual(calls, [
    ['/api/shop-buy', { shopId: 3, goodsId: 301, price: 450, count: 1 }, 'a'],
    ['/api/pet-decor', 'a'],
  ])
  assert.equal(value.petDecor.skins[0].owned, true)
})
