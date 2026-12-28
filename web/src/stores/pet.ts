import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'

export interface PetInfo {
  id: number
  name: string
  image: string
  rarity: number
  rarityLabel: string
  skills: PetSkillInfo[]
  skillDescription: string
  obtainCondition: string
  price: number
  level: number
  status: number
  owned: boolean
  activatable: boolean
  active: boolean
}

export interface PetSkillInfo {
  skillId?: number
  name: string
  description: string
  triggerRate?: number
  dailyLimit?: number
  usedCount?: number
  remainingCount?: number
  source: 'game-config' | 'client-static'
}

export interface DogFoodInfo {
  id: number
  name: string
  image: string
  duration: number
  count: number
}

export interface PetSnapshot {
  dogs: PetInfo[]
  foods: DogFoodInfo[]
  protectDuration: number
  maxProtectDuration: number
  remainingDuration: number
  pendingGiftCount: number
  activeDogId: number
  activeControlSupported: boolean
  guardianRecordsSupported: boolean
  skillCatalog: {
    source: 'client-static'
    requestVerified: boolean
    requestMethod: null
    skillsByPetId: Record<number, PetSkillInfo[]>
  }
}

export interface PetProtectLog {
  id: string
  friendGid: number
  friendName: string
  friendAvatar: string
  timestamp: number
  stolenCount: number
  protectedGold: number
  dogId: number
  dogName: string
}

export const usePetStore = defineStore('pet', () => {
  const snapshot = ref<PetSnapshot | null>(null)
  const loading = ref(false)
  const usingFood = ref(false)
  const operatingDogId = ref(0)
  const protectLogs = ref<PetProtectLog[]>([])
  const protectLogsTotal = ref(0)
  const protectLogsLoading = ref(false)
  const protectLogsLoaded = ref(false)
  const protectLogsError = ref('')
  const claimingGifts = ref(false)
  const giftError = ref('')
  const error = ref('')
  const accountId = ref('')
  let requestSequence = 0
  let protectLogsSequence = 0
  let protectLogsAccountId = ''
  let giftRequestSequence = 0

  const dogs = computed(() => snapshot.value?.dogs || [])
  const foods = computed(() => snapshot.value?.foods || [])
  const activeDog = computed(() => dogs.value.find(dog => dog.active) || null)

  function clear() {
    requestSequence++
    protectLogsSequence++
    protectLogsAccountId = ''
    giftRequestSequence++
    snapshot.value = null
    loading.value = false
    usingFood.value = false
    operatingDogId.value = 0
    protectLogs.value = []
    protectLogsTotal.value = 0
    protectLogsLoading.value = false
    protectLogsLoaded.value = false
    protectLogsError.value = ''
    claimingGifts.value = false
    giftError.value = ''
    error.value = ''
    accountId.value = ''
  }

  async function fetchProtectLogs(requestedAccountId: string) {
    const id = String(requestedAccountId || '').trim()
    if (!id || (protectLogsAccountId === id && protectLogsLoading.value))
      return false
    if (protectLogsAccountId !== id) {
      protectLogsAccountId = id
      protectLogs.value = []
      protectLogsTotal.value = 0
      protectLogsLoaded.value = false
    }
    const sequence = ++protectLogsSequence
    protectLogsLoading.value = true
    protectLogsError.value = ''
    try {
      const res = await api.get('/api/pets/protect-logs', {
        headers: { 'x-account-id': id },
        timeout: 11000,
        skipErrorToast: true,
      } as any)
      if (sequence !== protectLogsSequence || protectLogsAccountId !== id)
        return false
      if (!res.data?.ok)
        throw new Error(getApiErrorMessage(res.data, '获取守护记录失败'))
      protectLogs.value = (res.data.data?.logs || []) as PetProtectLog[]
      protectLogsTotal.value = Number(res.data.data?.total || protectLogs.value.length)
      protectLogsLoaded.value = true
      return true
    }
    catch (cause: any) {
      if (sequence === protectLogsSequence && protectLogsAccountId === id)
        protectLogsError.value = getApiErrorMessage(cause, '获取守护记录失败')
      return false
    }
    finally {
      if (sequence === protectLogsSequence)
        protectLogsLoading.value = false
    }
  }

  async function fetchPetInfo(requestedAccountId: string) {
    const id = String(requestedAccountId || '').trim()
    if (!id || (loading.value && accountId.value === id))
      return false

    const sequence = ++requestSequence
    accountId.value = id
    loading.value = true
    giftError.value = ''
    error.value = ''
    try {
      const res = await api.get('/api/pets', {
        headers: { 'x-account-id': id },
        timeout: 11000,
        skipErrorToast: true,
      } as any)
      if (sequence !== requestSequence || accountId.value !== id)
        return false
      if (!res.data?.ok) {
        error.value = getApiErrorMessage(res.data, '无法读取宠物信息')
        return false
      }
      snapshot.value = res.data.data as PetSnapshot
      return true
    }
    catch (cause: any) {
      if (sequence !== requestSequence || accountId.value !== id)
        return false
      error.value = getApiErrorMessage(cause, '无法读取宠物信息')
      return false
    }
    finally {
      if (sequence === requestSequence && accountId.value === id)
        loading.value = false
    }
  }

  async function claimDogSkillGifts(requestedAccountId: string) {
    const id = String(requestedAccountId || '').trim()
    if (!id || claimingGifts.value)
      return null

    const sequence = ++giftRequestSequence
    claimingGifts.value = true
    giftError.value = ''
    try {
      const res = await api.post('/api/dog/skill-gifts/claim', {}, {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      if (!res.data?.ok || res.data?.data?.error) {
        if (sequence === giftRequestSequence && accountId.value === id)
          giftError.value = getApiErrorMessage(res.data?.data?.error ? res.data.data : res.data, '拾取礼包失败')
        return null
      }

      const data = res.data.data || {}
      if (sequence !== giftRequestSequence || accountId.value !== id)
        return null
      if (snapshot.value) {
        snapshot.value = {
          ...snapshot.value,
          pendingGiftCount: Math.max(0, Number(data.pending || 0)),
        }
      }
      return data
    }
    catch (cause: any) {
      if (sequence === giftRequestSequence && accountId.value === id)
        giftError.value = getApiErrorMessage(cause, '拾取礼包失败')
      return null
    }
    finally {
      if (sequence === giftRequestSequence)
        claimingGifts.value = false
    }
  }

  async function useDogFood(requestedAccountId: string, itemId: number, count = 1, uid = 0) {
    const id = String(requestedAccountId || '').trim()
    if (!id || usingFood.value)
      return null

    usingFood.value = true
    error.value = ''
    try {
      const res = await api.post('/api/pets/food/use', { itemId, count, uid }, {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      if (!res.data?.ok) {
        error.value = getApiErrorMessage(res.data, '使用狗粮失败')
        return null
      }
      if (accountId.value === id && res.data?.data)
        snapshot.value = res.data.data as PetSnapshot
      return res.data.data
    }
    catch (cause: any) {
      error.value = getApiErrorMessage(cause, '使用狗粮失败')
      return null
    }
    finally {
      usingFood.value = false
    }
  }

  async function activateDog(requestedAccountId: string, dogId: number) {
    const id = String(requestedAccountId || '').trim()
    if (!id || operatingDogId.value)
      return null
    operatingDogId.value = dogId
    error.value = ''
    try {
      const res = await api.post('/api/pets/activate', { dogId }, { headers: { 'x-account-id': id }, skipErrorToast: true } as any)
      if (!res.data?.ok) {
        error.value = getApiErrorMessage(res.data, '宠物激活失败')
        return null
      }
      if (accountId.value === id)
        snapshot.value = res.data.data as PetSnapshot
      return res.data.data
    }
    catch (cause: any) {
      error.value = getApiErrorMessage(cause, '宠物激活失败')
      return null
    }
    finally {
      operatingDogId.value = 0
    }
  }

  async function deployDog(requestedAccountId: string, dogId: number) {
    const id = String(requestedAccountId || '').trim()
    if (!id || operatingDogId.value)
      return null
    operatingDogId.value = dogId
    error.value = ''
    try {
      const res = await api.post('/api/pets/deploy', { dogId }, { headers: { 'x-account-id': id }, skipErrorToast: true } as any)
      if (!res.data?.ok) {
        error.value = getApiErrorMessage(res.data, '宠物上场失败')
        return null
      }
      if (accountId.value === id)
        snapshot.value = res.data.data as PetSnapshot
      return res.data.data
    }
    catch (cause: any) {
      error.value = getApiErrorMessage(cause, '宠物上场失败')
      return null
    }
    finally {
      operatingDogId.value = 0
    }
  }

  async function withdrawDog(requestedAccountId: string, dogId: number) {
    const id = String(requestedAccountId || '').trim()
    if (!id || operatingDogId.value)
      return null
    operatingDogId.value = dogId
    error.value = ''
    try {
      const res = await api.post('/api/pets/withdraw', {}, { headers: { 'x-account-id': id }, skipErrorToast: true } as any)
      if (!res.data?.ok) {
        error.value = getApiErrorMessage(res.data, '宠物收回失败')
        return null
      }
      if (accountId.value === id)
        snapshot.value = res.data.data as PetSnapshot
      return res.data.data
    }
    catch (cause: any) {
      error.value = getApiErrorMessage(cause, '宠物收回失败')
      return null
    }
    finally {
      operatingDogId.value = 0
    }
  }

  return {
    snapshot,
    dogs,
    foods,
    activeDog,
    loading,
    usingFood,
    operatingDogId,
    protectLogs,
    protectLogsTotal,
    protectLogsLoading,
    protectLogsLoaded,
    protectLogsError,
    claimingGifts,
    giftError,
    error,
    accountId,
    fetchPetInfo,
    fetchProtectLogs,
    claimDogSkillGifts,
    useDogFood,
    activateDog,
    deployDog,
    withdrawDog,
    clear,
  }
})
