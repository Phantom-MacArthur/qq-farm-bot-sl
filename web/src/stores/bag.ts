import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import { useAccountStore } from '@/stores/account'

export const useBagStore = defineStore('bag', () => {
  const accountStore = useAccountStore()
  const allItems = ref<any[]>([])
  const originalItems = ref<any[]>([])
  const systemItems = ref<any[]>([])
  const loading = ref(false)
  const loadedAccountId = ref('')
  const fetchError = ref('')
  let pendingFetch: Promise<any[] | undefined> | null = null
  let pendingAccountId = ''
  let revision = 0
  let loadedAt = 0

  function clearBag() {
    revision++
    pendingFetch = null
    pendingAccountId = ''
    loading.value = false
    loadedAccountId.value = ''
    fetchError.value = ''
    allItems.value = []
    originalItems.value = []
    systemItems.value = []
  }

  watch(() => accountStore.currentAccountId, clearBag, { flush: 'sync' })

  const items = computed(() => allItems.value)

  const dashboardItems = computed(() => {
    const targetIds = new Set([1011, 1012, 3001, 3002])
    return systemItems.value.filter((it: any) => targetIds.has(Number(it.id || 0)))
  })

  async function fetchBag(accountId: string, maxAgeMs = 0) {
    if (!accountId)
      return
    const requestedId = String(accountId)
    if (pendingFetch && pendingAccountId === requestedId)
      return pendingFetch
    if (loadedAccountId.value === requestedId && Date.now() - loadedAt < maxAgeMs)
      return dashboardItems.value
    if (loadedAccountId.value && loadedAccountId.value !== requestedId)
      clearBag()

    const requestRevision = ++revision
    function isCurrent() {
      const curId = String((accountStore.currentAccountId as { value?: string })?.value ?? accountStore.currentAccountId ?? '')
      return requestRevision === revision && curId === requestedId
    }
    fetchError.value = ''
    loading.value = true
    const request = (async () => {
      try {
        const res = await api.get('/api/bag', {
          timeout: 11000,
          headers: { 'x-account-id': requestedId },
          skipErrorToast: true,
        } as any)
        if (!isCurrent())
          return
        if (res.data.ok && res.data.data) {
          allItems.value = Array.isArray(res.data.data.items) ? res.data.data.items : []
          originalItems.value = Array.isArray(res.data.data.originalItems) ? res.data.data.originalItems : []
          systemItems.value = Array.isArray(res.data.data.systemItems) ? res.data.data.systemItems : []
          loadedAt = Date.now()
          loadedAccountId.value = requestedId
          return dashboardItems.value
        }
        fetchError.value = getApiErrorMessage(res.data, '背包读取失败')
      }
      catch (e) {
        if (isCurrent())
          fetchError.value = getApiErrorMessage(e, '背包读取失败')
      }
    })()
    pendingFetch = request
    pendingAccountId = requestedId
    try {
      return await request
    }
    finally {
      if (pendingFetch === request) {
        pendingFetch = null
        pendingAccountId = ''
        loading.value = false
      }
    }
  }

  async function useItem(accountId: string, itemId: number, count = 1, uid = 0) {
    const res = await api.post('/api/bag/use', { itemId, count, uid }, {
      headers: { 'x-account-id': accountId },
      skipErrorToast: true,
    } as any)
    if (res.data && res.data.ok === false)
      res.data.error = getApiErrorMessage(res.data, '操作失败')
    return res.data
  }

  async function sellItems(accountId: string, items: Array<{ id: number, count: number, uid?: number }>) {
    const res = await api.post('/api/bag/sell', { items }, {
      headers: { 'x-account-id': accountId },
      skipErrorToast: true,
    } as any)
    if (res.data && res.data.ok === false)
      res.data.error = getApiErrorMessage(res.data, '出售失败')
    return res.data
  }

  async function setItemsLocked(accountId: string, itemUids: number[], locked: boolean) {
    const res = await api.post('/api/bag/lock', { itemUids, locked }, {
      headers: { 'x-account-id': accountId },
      skipErrorToast: true,
    } as any)
    if (res.data && res.data.ok === false)
      res.data.error = getApiErrorMessage(res.data, '操作失败')
    return res.data
  }

  return {
    items,
    allItems,
    originalItems,
    systemItems,
    dashboardItems,
    loading,
    loadedAccountId,
    fetchError,
    fetchBag,
    clearBag,
    useItem,
    sellItems,
    setItemsLocked,
  }
})
