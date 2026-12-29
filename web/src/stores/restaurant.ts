import { defineStore } from 'pinia'
import { ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import { useAccountStore } from '@/stores/account'

export type RestaurantSection = 'overview' | 'personal' | 'recipes' | 'warehouse' | 'work' | 'friends' | 'mall'

export interface RestaurantFriend {
  gid: string
  name: string
  level: number
}

export interface RestaurantOperationResult {
  status: 'confirmed' | 'skipped'
  snapshot?: any
  notice?: string
  refreshRequired?: boolean
  sceneRestored?: boolean
  completed?: number
  costs?: Array<{ itemId: number, name: string, amount: number, amountText?: string, icon?: string }>
  rewards?: Array<{ itemId: number, name: string, amount: number, amountText?: string, icon?: string }>
  visit?: any
  layoutPreview?: any
  trialFeedback?: { matchedIds: number[], missedIds: number[] }
}

export const useRestaurantStore = defineStore('restaurant', () => {
  const account = useAccountStore()
  const state = ref<any>(null)
  const loading = ref(false)
  const busy = ref(false)
  const error = ref('')
  const receivedAt = ref(0)
  const visit = ref<any>(null)
  const layoutPreview = ref<any>(null)
  // 切页会卸载组件。只在同一账号内短暂复用各页快照和正在读取的请求。
  const snapshots = new Map<RestaurantSection, { expires: number, request: Promise<any> }>()
  let owner = ''
  let generation = 0
  let lastView: RestaurantSection = 'overview'

  function normalizeFriends(friends: RestaurantFriend[]) {
    // U+3164 等填充字符不会被 trim 清除。只替换整段不可见的昵称，保留正常昵称中的组合字符。
    for (const friend of friends) {
      if (!/[^\s\p{Default_Ignorable_Code_Point}\u2800]/u.test(friend.name ?? ''))
        friend.name = `好友 ${friend.gid}`
    }
    return friends
  }

  function setSnapshot(snapshot: any) {
    if (snapshot?.friends)
      normalizeFriends(snapshot.friends)
    state.value = snapshot
  }

  async function getSnapshot(accountId: string, view: RestaurantSection | 'studyHosts') {
    const response = await api.get('/api/restaurant', {
      params: { view },
      headers: { 'x-account-id': accountId },
      timeout: 45000,
      skipErrorToast: true,
    } as any)
    if (!response.data?.ok)
      throw new Error(response.data?.error || '餐厅数据读取失败')
    return response.data.data
  }

  async function loadStudyHosts(accountId: string): Promise<RestaurantFriend[]> {
    const snapshot = await getSnapshot(accountId, 'studyHosts')
    return normalizeFriends(snapshot.friends)
  }

  function current(id: string, version: number) {
    return id === owner && version === generation
      && String(account.currentAccountId || '') === id
  }

  function reset(accountId = '', keepSnapshots = false) {
    if (!keepSnapshots || owner !== accountId)
      snapshots.clear()
    generation++
    owner = accountId
    lastView = 'overview'
    state.value = null
    loading.value = false
    busy.value = false
    error.value = ''
    visit.value = null
    layoutPreview.value = null
  }

  function requestSnapshot(accountId: string, view: RestaurantSection, reuse: boolean) {
    const cached = snapshots.get(view)
    if (reuse && cached && cached.expires > Date.now())
      return cached.request

    const request = getSnapshot(accountId, view)
    const entry = { expires: Infinity, request }
    snapshots.set(view, entry)
    request.then((data) => {
      entry.expires = data?.exists && !Object.entries(data).some(([key, value]) => key.endsWith('Error') && value)
        ? Date.now() + 10000
        : 0
    }, () => {
      entry.expires = 0
    })
    return request
  }

  function prefetchOverview(accountId: string) {
    if (owner !== accountId)
      reset(accountId)
    void requestSnapshot(accountId, 'overview', true)
  }

  async function load(accountId: string, view: RestaurantSection = 'overview', reuse = false) {
    if (!accountId)
      return
    if (owner !== accountId)
      reset(accountId)
    if (busy.value)
      return
    const version = ++generation
    lastView = view
    loading.value = true
    error.value = ''
    try {
      const snapshot = await requestSnapshot(accountId, view, reuse)
      if (current(accountId, version)) {
        setSnapshot(snapshot)
        receivedAt.value = Date.now()
        if (view !== 'friends')
          visit.value = null
      }
    }
    catch (cause) {
      if (current(accountId, version))
        error.value = getApiErrorMessage(cause, '餐厅数据读取失败')
    }
    finally {
      if (current(accountId, version))
        loading.value = false
    }
  }

  async function reload(accountId: string) {
    await load(accountId, lastView)
  }

  async function operate(accountId: string, action: string, input: Record<string, unknown> = {}): Promise<RestaurantOperationResult | null> {
    if (!accountId || busy.value || loading.value || owner !== accountId)
      return null
    const version = generation
    snapshots.clear()
    busy.value = true
    error.value = ''
    try {
      const response = await api.post(`/api/restaurant/${action}`, { ...input, view: lastView }, {
        headers: { 'x-account-id': accountId },
        timeout: 45000,
        skipErrorToast: true,
      } as any)
      if (!response.data?.ok)
        throw new Error(response.data?.error || '餐厅操作未完成')
      if (!current(accountId, version))
        return null
      const result: RestaurantOperationResult = response.data.data
      if (result.snapshot)
        setSnapshot(result.snapshot)
      if (result.visit)
        visit.value = result.visit
      if (result.layoutPreview)
        layoutPreview.value = result.layoutPreview
      if (action === 'saveLayout')
        layoutPreview.value = null
      receivedAt.value = Date.now()
      return result
    }
    catch (cause) {
      if (current(accountId, version))
        error.value = getApiErrorMessage(cause, '餐厅操作未完成，请刷新核对')
      return null
    }
    finally {
      if (current(accountId, version))
        busy.value = false
    }
  }

  function clearVisit() {
    visit.value = null
  }

  function clearLayoutPreview() {
    layoutPreview.value = null
  }

  return { state, loading, busy, error, receivedAt, visit, layoutPreview, load, prefetchOverview, loadStudyHosts, reload, operate, reset, clearVisit, clearLayoutPreview }
})
