<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router'
import type { GameSpace } from '@/components/space-transition'
import { NButton } from 'naive-ui/es/button'
import { NDropdown } from 'naive-ui/es/dropdown'
import { storeToRefs } from 'pinia'
import { computed, nextTick, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAccountPanelPresence } from '@/composables/useReconnectRefresh'
import { getSpaceMenu, routeSpace, settingsLocation } from '@/router/menu'
import { useAccountStore } from '@/stores/account'
import { useAppStore } from '@/stores/app'
import { useRanchStore } from '@/stores/ranch'
import { useRestaurantStore } from '@/stores/restaurant'

// 给目标页一次短暂的读取机会，较慢的请求继续使用页面自身的加载状态。
const MAX_HOLD_MS = 1200

const route = useRoute()
const router = useRouter()
const app = useAppStore()
const ranch = useRanchStore()
const { currentAccountId } = storeToRefs(useAccountStore())
const restaurant = useRestaurantStore()
const presence = useAccountPanelPresence()
const space = computed(() => routeSpace(route))
const spaces = { farm: '农场', ranch: '牧场', restaurant: '餐厅' }
const options = computed(() => Object.entries(spaces)
  .filter(([key]) => key !== space.value)
  .map(([key, name]) => ({ key, label: `去${name}` })))
const disabled = computed(() => app.spaceSwitching || ranch.busy || restaurant.busy)

const frame = () => new Promise<void>(resolve => window.requestAnimationFrame(() => resolve()))

function waitUntil(ready: () => boolean, timeout: number) {
  return new Promise<void>((resolve) => {
    if (ready())
      return resolve()
    const timer = window.setTimeout(done, timeout)
    const stop = watch(ready, ok => ok && done())
    function done() {
      window.clearTimeout(timer)
      stop()
      resolve()
    }
  })
}

/** 牧场页等待读取结果；农场页的数据由实时推送补齐，渲染两帧即可。 */
async function waitForDestination(target: GameSpace) {
  if (target === 'ranch') {
    await waitUntil(() => !ranch.loading && !ranch.busy && (!!ranch.state || !!ranch.error || !currentAccountId.value), MAX_HOLD_MS)
  }
  await nextTick()
  await frame()
  await frame()
}

function destinationOf(target: GameSpace): RouteLocationRaw {
  if (route.meta.settingsPage) {
    const location = settingsLocation(String(route.name), target)
    return {
      name: location.name,
      params: { ...route.params, ...location.params },
      query: { ...route.query, ...location.query },
      hash: route.hash,
    }
  }
  if (target === 'restaurant')
    return '/restaurant'
  if (route.name === 'farm' || route.name === 'ranch')
    return target === 'ranch' ? '/ranch' : '/farm'
  const baseName = String(route.name || 'dashboard').replace(/^ranch-/, '')
  const targetName = `${target === 'ranch' ? 'ranch-' : ''}${baseName}`
  const item = getSpaceMenu(target).find(entry => entry.name === targetName)
  return `/${item?.path ?? (target === 'ranch' ? 'ranch' : 'farm')}`
}

async function switchSpace(target: GameSpace) {
  if (disabled.value || target === space.value)
    return
  const destination = destinationOf(target)
  app.spaceSwitching = true
  try {
    if (destination === '/restaurant' && currentAccountId.value && presence.value === 'online')
      restaurant.prefetchOverview(String(currentAccountId.value))
    await router.push(destination)
    await nextTick()
    await waitForDestination(target)
  }
  finally {
    app.spaceSwitching = false
  }
  await nextTick()
  document.querySelector<HTMLElement>('.page-heading__title')?.focus({ preventScroll: true })
}
</script>

<template>
  <NDropdown trigger="click" :options="options" :disabled="disabled" @select="switchSpace">
    <NButton quaternary class="game-space-switch" :disabled="disabled" :aria-label="`当前${spaces[space]}，切换游戏空间`">
      <template #icon>
        <span class="ui-text-large-20 i-carbon-arrows-horizontal" aria-hidden="true" />
      </template>
      {{ spaces[space] }}
      <span class="i-carbon-chevron-down ml-1" aria-hidden="true" />
    </NButton>
  </NDropdown>
</template>
