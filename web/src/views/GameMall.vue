<script setup lang="ts">
import { NTab } from 'naive-ui/es/tabs'
import { storeToRefs } from 'pinia'
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import MallCatalogPanel from '@/components/commerce/MallCatalogPanel.vue'
import MysteryShopPanel from '@/components/commerce/MysteryShopPanel.vue'
import RareShopPanel from '@/components/commerce/RareShopPanel.vue'
import PageTabs from '@/components/PageTabs.vue'
import { useCommerceStore } from '@/stores/commerce'

type MallTab = 'mall' | 'svip' | 'mystery' | 'limited' | 'props' | 'rare'

const route = useRoute()
const router = useRouter()
const { purchasingGoodsId, mysteryPurchasing, rareRefreshing, rarePurchasingIndex } = storeToRefs(useCommerceStore())
const tabs: Array<{ key: MallTab, label: string, icon: string }> = [
  { key: 'limited', label: '特惠商城', icon: 'i-carbon-timer' },
  { key: 'mall', label: '礼包商城', icon: 'i-carbon-shopping-bag' },
  { key: 'props', label: '道具商店', icon: 'i-carbon-store' },
  { key: 'rare', label: '稀有商店', icon: 'i-carbon-flash' },
  { key: 'mystery', label: '神秘商人', icon: 'i-carbon-store' },
  { key: 'svip', label: 'SVIP商城', icon: 'i-carbon-diamond-outline' },
]
// 默认落地页签取数组第一项：以后调上面的顺序，落地页会跟着变，不用另处维护。
const defaultTab = tabs[0]!.key
const tabKeys = new Set<string>(tabs.map(tab => tab.key))
// 未知或缺失的 tab 参数一律回落到默认页签，与改之前的 `?tab=mall` 链接仍正常打开。
const activeTab = computed<MallTab>(() => typeof route.query.tab === 'string' && tabKeys.has(route.query.tab) ? route.query.tab as MallTab : defaultTab)
const purchasing = computed(() => purchasingGoodsId.value !== null || mysteryPurchasing.value || rareRefreshing.value || rarePurchasingIndex.value !== null)

function selectTab(tab: MallTab) {
  if (purchasing.value || tab === activeTab.value)
    return
  // 只有默认页签不写 query，保证 `/farm/game-mall` 是干净链接；其余页签仍然显式入 URL，方便书签。
  router.replace({ query: { ...route.query, tab: tab === defaultTab ? undefined : tab }, hash: route.hash })
}
</script>

<template>
  <div class="mall-page mall-typography page-stack">
    <PageTabs :value="activeTab" @update:value="selectTab">
      <NTab v-for="tab in tabs" :key="tab.key" :name="tab.key" :disabled="purchasing && activeTab !== tab.key">
        <span class="inline-flex items-center gap-2">
          <span :class="tab.icon" />
          {{ tab.label }}
        </span>
      </NTab>
    </PageTabs>

    <MysteryShopPanel v-if="activeTab === 'mystery'" />
    <RareShopPanel v-else-if="activeTab === 'rare'" />
    <MallCatalogPanel v-else :slot-type="activeTab === 'svip' ? 4 : activeTab === 'limited' ? 5 : 1" :props-shop="activeTab === 'props'" />
  </div>
</template>

<style scoped>
:global(.page-scroll:has(.mall-page)) {
  overflow-y: hidden;
}

.page-stack.mall-page {
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  min-height: 0;
  color: var(--ui-ink);
}

.mall-page :deep(:is(.mall-card, .rare-page, .mystery-card)) {
  flex: 1 1 0;
}
</style>
