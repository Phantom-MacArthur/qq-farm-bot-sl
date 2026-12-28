import type { Socket } from 'socket.io-client'
import { defineStore } from 'pinia'
import { io } from 'socket.io-client'
import { computed, ref, watch } from 'vue'
import api, { confirmAccountConnection, getApiErrorMessage } from '@/api'
import { LOG_CACHE_LIMIT } from '@/constants/log-filters'
import { useAccountStore } from '@/stores/account'
import { appendLogs, replaceLogs } from '@/utils/log-buffer'

// Define interfaces for better type checking
interface DailyGift {
  key: string
  label: string
  enabled?: boolean
  doneToday: boolean
  lastAt?: number
  updatedAt?: number
  completedCount?: number
  totalCount?: number
  tasks?: any[]
  currentTask?: any | null
  mode?: 'check_only' | 'auto_claim'
  checkedToday?: boolean
  checkStatus?: 'unchecked' | 'entry_available' | 'entry_unavailable' | 'already_claimed' | 'check_failed'
  canShare?: boolean | null
  isVip?: boolean | null
  hasGift?: boolean | null
  canClaim?: boolean | null
  result?: string
  lastError?: string
  checkIntervalMs?: number
  nextAt?: number
}

interface DailyGiftsResponse {
  date: string
  timeZone?: string
  growth: DailyGift
  gifts: DailyGift[]
  ranch?: { unlocked: boolean, gifts: Array<Partial<DailyGift> & { key: string }> }
}

export const useStatusStore = defineStore('status', () => {
  const accountStore = useAccountStore()
  const status = ref<any>(null)
  const logs = ref<any[]>([])
  const dailyGifts = ref<DailyGiftsResponse | null>(null)
  const dailyGiftsLoading = ref(false)
  const dailyGiftsError = ref('')
  let dailyGiftsSequence = 0
  let dailyGiftsLoadedAt = 0
  watch(() => accountStore.currentAccountId, () => {
    dailyGiftsSequence++
    dailyGiftsLoadedAt = 0
    dailyGifts.value = null
    dailyGiftsLoading.value = false
    dailyGiftsError.value = ''
  }, { flush: 'sync' })
  const diamondBalance = ref(0)
  const loading = ref(false)
  const error = ref('')
  const realtimeConnected = ref(false)
  const realtimeReconnecting = ref(false)
  const realtimeReconnectCount = ref(0)
  const serverWebBuildId = ref('')
  const realtimeLogsEnabled = ref(true)
  const currentRealtimeAccountId = ref('')

  const currentAccountConnected = computed(() => {
    const accountId = String(accountStore.currentAccountId || '')
    return !!accountId
      && String(status.value?.accountId || '') === accountId
      && !!status.value?.connection?.connected
  })

  let socket: Socket | null = null
  let hasRealtimeConnected = false
  let reconnectDelayTimer: ReturnType<typeof setTimeout> | null = null
  let statusRequestSequence = 0
  let diamondRequestSequence = 0

  function normalizeStatusPayload(input: any) {
    return (input && typeof input === 'object') ? { ...input } : {}
  }

  function newerTask(current: DailyGift, incoming?: DailyGift): DailyGift {
    return incoming && (incoming.updatedAt ?? 0) > (current.updatedAt ?? 0) ? incoming : current
  }

  function mergeFarmTasks(overview: DailyGiftsResponse, incoming: { growth?: DailyGift, daily?: DailyGift }) {
    const growth = newerTask(overview.growth, incoming.growth)
    const daily = overview.gifts.find(gift => gift.key === 'task_claim')
    const latestDaily = daily && newerTask(daily, incoming.daily)
    if (growth === overview.growth && latestDaily === daily)
      return overview
    const gifts = latestDaily && latestDaily !== daily
      ? overview.gifts.map(gift => gift === daily ? latestDaily : gift)
      : overview.gifts
    return { ...overview, growth, gifts }
  }

  const LOG_FLUSH_INTERVAL_MS = 16
  const LOG_PENDING_LIMIT = LOG_CACHE_LIMIT * 2
  let pendingLogs: any[] = []
  let logFlushTimer: ReturnType<typeof setTimeout> | null = null
  let logRequestSequence = 0
  const selectedLogAccountId = computed(() => String(accountStore.currentAccountId || 'all'))
  // 首次订阅可能晚于历史日志请求，只有实际切换账号才清除日志。
  watch(selectedLogAccountId, () => {
    logRequestSequence++
    dropPendingLogs()
    logs.value.splice(0)
  }, { flush: 'sync' })

  function normalizeLogEntry(input: any) {
    const entry = (input && typeof input === 'object') ? { ...input } : {}
    const ts = Number(entry.ts) || Date.parse(String(entry.time || '')) || Date.now()
    return {
      ...entry,
      ts,
      time: entry.time || new Date(ts).toISOString().replace('T', ' ').slice(0, 19),
    }
  }

  function dropPendingLogs() {
    if (logFlushTimer !== null)
      clearTimeout(logFlushTimer)
    logFlushTimer = null
    pendingLogs = []
  }

  function queueRealtimeLogs(entries: any[]) {
    if (!entries.length)
      return
    appendLogs(pendingLogs, entries, LOG_PENDING_LIMIT)
    if (logFlushTimer === null) {
      logFlushTimer = setTimeout(() => {
        const batch = pendingLogs
        pendingLogs = []
        logFlushTimer = null
        appendLogs(logs.value, batch.map(normalizeLogEntry), LOG_CACHE_LIMIT)
      }, LOG_FLUSH_INTERVAL_MS)
    }
  }

  function handleRealtimeStatus(payload: any) {
    const body = (payload && typeof payload === 'object') ? payload : {}
    const accountId = String(body.accountId || '')
    if (currentRealtimeAccountId.value && accountId !== currentRealtimeAccountId.value)
      return
    if (body.status && typeof body.status === 'object') {
      statusRequestSequence++
      loading.value = false
      status.value = normalizeStatusPayload(body.status)
      if (accountId === String(accountStore.currentAccountId || '') && dailyGifts.value) {
        dailyGifts.value = mergeFarmTasks(dailyGifts.value, {
          growth: status.value.farmGrowthTask,
          daily: status.value.farmDailyTask,
        })
      }
      accountStore.applyRuntimeSnapshot(accountId, { runtime: body.status?.accountRuntime })
      confirmAccountConnection(accountId, !!status.value.connection?.connected)
      error.value = ''
    }
  }

  function handleRealtimeLog(payload: any) {
    if (!realtimeLogsEnabled.value || String(payload?.accountId || '') !== selectedLogAccountId.value)
      return
    queueRealtimeLogs([payload])
  }

  function handleRealtimeLogBatch(payload: any) {
    if (!realtimeLogsEnabled.value || String(payload?.accountId || '') !== selectedLogAccountId.value)
      return
    if (Array.isArray(payload.logs))
      queueRealtimeLogs(payload.logs)
  }

  function handleRealtimeLogsSnapshot(payload: any) {
    // 筛选启用时实时日志已暂停，全量快照会把筛选结果覆盖回全量日志，
    // 导致列表在「筛选结果」和「全部日志」之间来回跳。
    if (!realtimeLogsEnabled.value || String(payload?.accountId || '') !== selectedLogAccountId.value)
      return
    const body = (payload && typeof payload === 'object') ? payload : {}
    const list = Array.isArray(body.logs) ? body.logs : []
    dropPendingLogs()
    replaceLogs(logs.value, list.slice(-LOG_CACHE_LIMIT).map(normalizeLogEntry), LOG_CACHE_LIMIT)
  }

  function clearReconnectDelayTimer() {
    if (reconnectDelayTimer) {
      clearTimeout(reconnectDelayTimer)
      reconnectDelayTimer = null
    }
  }

  function handleReconnectAttempt() {
    if (!hasRealtimeConnected)
      return
    clearReconnectDelayTimer()
    realtimeReconnecting.value = true
  }

  function ensureRealtimeSocket() {
    if (socket)
      return socket

    socket = io('/', {
      path: '/socket.io',
      autoConnect: false,
      transports: ['websocket'],
      auth: {
        accountId: currentRealtimeAccountId.value || 'all',
      },
    })

    socket.on('connect', () => {
      clearReconnectDelayTimer()
      const wasConnected = hasRealtimeConnected
      hasRealtimeConnected = true
      if (wasConnected && !realtimeConnected.value)
        realtimeReconnectCount.value++
      realtimeConnected.value = true
      realtimeReconnecting.value = false
      if (currentRealtimeAccountId.value) {
        socket?.emit('subscribe', { accountId: currentRealtimeAccountId.value })
      }
      else {
        socket?.emit('subscribe', { accountId: 'all' })
      }
    })

    socket.on('ready', (payload: any) => {
      const id = String(payload?.webBuildId || '').trim()
      if (id)
        serverWebBuildId.value = id
    })

    socket.on('panel:version', (payload: any) => {
      const id = String(payload?.webBuildId || '').trim()
      if (id)
        serverWebBuildId.value = id
    })

    socket.on('disconnect', (reason: any) => {
      dropPendingLogs()
      realtimeConnected.value = false
      if (hasRealtimeConnected && String(reason || '') !== 'io client disconnect' && !reconnectDelayTimer && !realtimeReconnecting.value) {
        reconnectDelayTimer = setTimeout(() => {
          reconnectDelayTimer = null
          if (!realtimeConnected.value && hasRealtimeConnected)
            realtimeReconnecting.value = true
        }, 600)
      }
    })

    socket.on('connect_error', (err) => {
      realtimeConnected.value = false
      if (hasRealtimeConnected && String(err?.message || '') !== 'Unauthorized') {
        clearReconnectDelayTimer()
        realtimeReconnecting.value = true
      }
      console.error('[realtime] 连接失败:', err.message)
    })

    socket.on('status:update', handleRealtimeStatus)
    socket.on('log:new', handleRealtimeLog)
    socket.on('log:batch', handleRealtimeLogBatch)
    socket.on('logs:snapshot', handleRealtimeLogsSnapshot)
    ;(socket.io as any)?.on?.('reconnect_attempt', handleReconnectAttempt)
    return socket
  }

  function connectRealtime(accountId: string) {
    const nextAccountId = String(accountId || '').trim()
    const accountChanged = nextAccountId !== currentRealtimeAccountId.value
    currentRealtimeAccountId.value = nextAccountId
    if (accountChanged) {
      statusRequestSequence++
      status.value = null
      loading.value = false
      error.value = ''
    }
    if (nextAccountId && (accountChanged || (!status.value && !loading.value)))
      void fetchStatus(nextAccountId)

    const client = ensureRealtimeSocket()
    client.auth = {
      accountId: currentRealtimeAccountId.value || 'all',
    }

    if (client.connected) {
      client.emit('subscribe', { accountId: currentRealtimeAccountId.value || 'all' })
      return
    }
    client.connect()
  }

  function disconnectRealtime() {
    clearReconnectDelayTimer()
    dropPendingLogs()
    hasRealtimeConnected = false
    realtimeReconnecting.value = false
    if (!socket)
      return
    socket.off('connect')
    socket.off('ready')
    socket.off('panel:version')
    socket.off('disconnect')
    socket.off('connect_error')
    socket.off('status:update', handleRealtimeStatus)
    socket.off('log:new', handleRealtimeLog)
    socket.off('log:batch', handleRealtimeLogBatch)
    socket.off('logs:snapshot', handleRealtimeLogsSnapshot)
    ;(socket.io as any)?.off?.('reconnect_attempt', handleReconnectAttempt)
    socket.disconnect()
    socket = null
    realtimeConnected.value = false
  }

  async function fetchStatus(accountId: string) {
    if (!accountId)
      return
    const sequence = ++statusRequestSequence
    loading.value = true
    try {
      const response = await api.get('/api/status', {
        headers: { 'x-account-id': accountId },
      })
      const { data } = response
      if (sequence !== statusRequestSequence)
        return
      if (data.ok) {
        status.value = normalizeStatusPayload(data.data)
        confirmAccountConnection(String(status.value.accountId || ''), !!status.value.connection?.connected, response)
        error.value = ''
      }
      else {
        error.value = getApiErrorMessage(data, '获取状态失败')
      }
    }
    catch (e: any) {
      if (sequence === statusRequestSequence)
        error.value = getApiErrorMessage(e, '获取状态失败')
    }
    finally {
      if (sequence === statusRequestSequence)
        loading.value = false
    }
  }

  async function fetchLogs(accountId: string, options: any = {}) {
    if (!accountId && options.accountId !== 'all')
      return
    const request = ++logRequestSequence
    const params: any = { limit: LOG_CACHE_LIMIT, ...options }
    const headers: any = {}
    if (accountId && accountId !== 'all') {
      headers['x-account-id'] = accountId
    }
    else {
      params.accountId = 'all'
    }

    try {
      const { data } = await api.get('/api/logs', { headers, params })
      if (request === logRequestSequence && data.ok && Array.isArray(data.data)) {
        dropPendingLogs()
        replaceLogs(logs.value, data.data.slice(-LOG_CACHE_LIMIT).map(normalizeLogEntry), LOG_CACHE_LIMIT)
      }
    }
    catch (e: any) {
      console.error(e)
    }
  }

  async function fetchDiamond(accountId: string) {
    const id = String(accountId || '').trim()
    if (!id)
      return
    const sequence = ++diamondRequestSequence
    diamondBalance.value = 0

    try {
      const { data } = await api.get('/api/diamond', {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      if (data.ok && sequence === diamondRequestSequence)
        diamondBalance.value = Math.max(0, Number(data.data?.diamond) || 0)
    }
    catch {
      // Supplementary balance data should not disrupt the dashboard.
    }
  }

  async function fetchDailyGifts(accountId: string, maxAgeMs = 0) {
    if (!accountId || accountId !== String(accountStore.currentAccountId || '') || dailyGiftsLoading.value)
      return
    if (dailyGifts.value && Date.now() - dailyGiftsLoadedAt < maxAgeMs)
      return
    const sequence = ++dailyGiftsSequence
    dailyGiftsLoading.value = true
    dailyGiftsError.value = ''
    try {
      const { data } = await api.get('/api/daily-gifts', {
        timeout: 11000,
        headers: { 'x-account-id': accountId },
        skipErrorToast: true,
      } as any)
      if (sequence !== dailyGiftsSequence)
        return
      if (data.ok) {
        dailyGiftsLoadedAt = Date.now()
        const overview: DailyGiftsResponse = data.data
        const current = mergeFarmTasks(overview, {
          growth: dailyGifts.value?.growth,
          daily: dailyGifts.value?.gifts.find(gift => gift.key === 'task_claim'),
        })
        dailyGifts.value = String(status.value?.accountId || '') === accountId
          ? mergeFarmTasks(current, { growth: status.value.farmGrowthTask, daily: status.value.farmDailyTask })
          : current
      }
      else {
        dailyGiftsError.value = getApiErrorMessage(data, '获取每日奖励失败')
      }
    }
    catch (e) {
      if (sequence === dailyGiftsSequence)
        dailyGiftsError.value = getApiErrorMessage(e, '获取每日奖励失败')
    }
    finally {
      if (sequence === dailyGiftsSequence)
        dailyGiftsLoading.value = false
    }
  }

  function setRealtimeLogsEnabled(enabled: boolean) {
    if (realtimeLogsEnabled.value !== enabled) {
      logRequestSequence++
      realtimeLogsEnabled.value = enabled
      if (!enabled)
        dropPendingLogs()
    }
  }

  return {
    status,
    logs,
    dailyGifts,
    dailyGiftsLoading,
    dailyGiftsError,
    diamondBalance,
    loading,
    error,
    realtimeConnected,
    realtimeReconnecting,
    realtimeReconnectCount,
    serverWebBuildId,
    currentAccountConnected,
    realtimeLogsEnabled,
    fetchStatus,
    fetchDiamond,
    fetchLogs,
    fetchDailyGifts,
    setRealtimeLogsEnabled,
    connectRealtime,
    disconnectRealtime,
  }
})
