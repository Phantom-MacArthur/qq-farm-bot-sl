import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

const require = createRequire(import.meta.url)
const { createPinia, disposePinia } = require('pinia')
const ts = require('typescript')

function harness(t, responses, post) {
  const pinia = createPinia()
  t.after(() => disposePinia(pinia))
  const requests = []
  const notices = []
  const api = {
    get: async (url) => {
      requests.push(url)
      return { data: { ok: true, data: await responses.shift() } }
    },
    post,
  }
  const imports = {
    '@/api': { __esModule: true, default: api },
    './toast': { useToastStore: () => ({
      success: message => notices.push(['success', message]),
      error: message => notices.push(['error', message]),
    }) },
  }
  const source = readFileSync(new URL('../src/stores/travel.ts', import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } })
  const module = { exports: {} }
  new Function('require', 'module', 'exports', outputText)(id => imports[id] || require(id), module, module.exports)
  let now = Date.UTC(2026, 11, 25)
  t.mock.method(Date, 'now', () => (now += 1000))
  return { store: module.exports.useTravelStore(pinia), requests, notices }
}

async function openTrip(store, accountId) {
  store.selectAccount(accountId)
  assert.equal(await store.loadSection(accountId, 'trip', undefined, false), true)
}

const initial = {
  trip: { beginTime: 10, dogId: '1' }, collections: [],
  invites: { sent: [{ uid: '1' }], received: [{ uid: '2' }] },
}

test('分区刷新仅保留读取失败的一侧，成功返回空名单的一侧清空', async (t) => {
  const { store, requests } = harness(t, [
    initial,
    { sentRead: false, receivedRead: true, degraded: true, sent: [], received: [] },
  ])
  await openTrip(store, 'account')
  await store.loadInvites('account')
  assert.deepEqual(store.activity.invites.sent, [{ uid: '1' }])
  assert.deepEqual(store.activity.invites.received, [])
  assert.deepEqual(requests, ['/api/activity-center/travel/trip', '/api/activity-center/travel/invites'])
})

test('行程刷新跳过名单时保留同一趟行程的发出名单，换行程后清掉旧名单', async (t) => {
  const skipped = { sentRead: false, receivedRead: false, sent: [], received: [] }
  const { store } = harness(t, [
    initial,
    { trip: initial.trip, invites: skipped },
    { trip: { beginTime: 11, dogId: '1' }, invites: skipped },
  ])
  await openTrip(store, 'account')
  await store.loadSection('account', 'trip')
  assert.deepEqual(store.activity.invites.sent, [{ uid: '1' }])
  await store.loadSection('account', 'trip')
  assert.deepEqual(store.activity.invites.sent, [])
  assert.deepEqual(store.activity.invites.received, [{ uid: '2' }])
})

test('切号后丢弃旧账号的持卡回包，空名单仍作为当前账号的有效缓存', async (t) => {
  let finish
  const oldRows = new Promise(resolve => { finish = resolve })
  const { store, notices } = harness(t, [initial, oldRows, initial, []])
  await openTrip(store, 'a')
  const old = store.loadCardHolders('a', '1700001')
  await openTrip(store, 'b')
  await store.loadCardHolders('b', '1700001')
  finish([{ uid: '1', name: '旧账号好友', count: 3 }])
  assert.equal(await old, null)
  assert.deepEqual(store.cardHolders['1700001'], [])
  assert.deepEqual(notices, [])
})

test('切号后旧赠卡成功或失败都不提示，也不刷新新账号的纪念册', async (t) => {
  for (const succeeds of [true, false]) {
    await t.test(succeeds ? '旧赠送成功' : '旧赠送失败', async (t) => {
      let resolvePost, rejectPost
      const post = new Promise((resolve, reject) => {
        resolvePost = resolve
        rejectPost = reject
      })
      const { store, notices, requests } = harness(t, [initial, initial], () => post)
      await openTrip(store, 'a')
      const old = store.giftCard('a', '11111', '1700001')
      await openTrip(store, 'b')
      if (succeeds)
        resolvePost({ data: { ok: true, data: { name: '明信片' } } })
      else
        rejectPost(new Error('赠卡失败'))
      assert.equal(await old, null)
      assert.deepEqual(notices, [])
      assert.deepEqual(requests, ['/api/activity-center/travel/trip', '/api/activity-center/travel/trip'])
    })
  }
})

test('独立读取日记后切回行程重用快照，手动刷新仍会请求行程', async (t) => {
  const diary = { createdAt: 100, text: '旅行记录' }
  const { store, requests } = harness(t, [initial, [diary], initial])
  await openTrip(store, 'account')
  assert.equal(await store.loadSection('account', 'diaries', undefined, false), true)
  assert.deepEqual(store.diaries, [diary])
  assert.equal(await store.loadSection('account', 'trip', undefined, false), true)
  assert.deepEqual(requests, ['/api/activity-center/travel/trip', '/api/activity-center/travel/diaries'])
  assert.equal(await store.loadSection('account', 'trip'), true)
  assert.equal(requests.at(-1), '/api/activity-center/travel/trip')
  assert.equal(requests.length, 3)
})
