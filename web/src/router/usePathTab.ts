import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'

export function usePathTab<T extends string>(defaultTab: T | (() => T)) {
  const route = useRoute()
  const router = useRouter()
  const fallback = () => typeof defaultTab === 'function' ? defaultTab() : defaultTab
  return computed<T>({
    get: () => typeof route.params.tab === 'string' && route.params.tab ? route.params.tab as T : fallback(),
    set: (tab) => {
      if (!route.name)
        return
      const { tab: _oldTab, ...query } = route.query
      void router.push({
        name: route.name,
        params: { ...route.params, tab: tab === fallback() ? '' : tab },
        query,
        hash: route.hash,
      })
    },
  })
}
