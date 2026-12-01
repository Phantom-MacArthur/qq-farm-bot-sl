import { StorageSerializers, useStorage } from '@vueuse/core'
import { computed, onMounted, ref, watch } from 'vue'
import api from '@/api'
import { usePanelUnavailable } from './useReconnectRefresh'

export function usePublicCatalog<T>(endpoint: string, fallback: T, isCatalog: (value: unknown) => value is T) {
  const unavailable = usePanelUnavailable()
  const cached = useStorage<T | null>(`public_catalog_v1:${endpoint}`, null, undefined, {
    deep: false,
    serializer: StorageSerializers.object,
    writeDefaults: false,
  })
  const catalog = computed(() => isCatalog(cached.value) ? cached.value : fallback)
  const loading = ref(false)

  async function load() {
    if (loading.value)
      return
    loading.value = true
    try {
      const { data } = await api.get(endpoint, {
        headers: { 'x-account-id': false },
        skipErrorToast: true,
      } as any)
      if (data?.ok && isCatalog(data.data))
        cached.value = data.data
    }
    catch { /* 继续展示最近一次公共目录，首次读取失败时使用随网页发布的版本。 */ }
    finally {
      loading.value = false
    }
  }

  onMounted(load)
  watch(unavailable, (offline) => {
    if (!offline)
      void load()
  })

  return { catalog, load, loading, unavailable }
}
