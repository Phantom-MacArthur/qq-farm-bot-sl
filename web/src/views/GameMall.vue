<script setup lang="ts">
import { NTab } from 'naive-ui/es/tabs'
import { storeToRefs } from 'pinia'
import { computed } from 'vue'
import { usePathTab } from '@/router/usePathTab'
import MallCatalogPanel from '@/components/commerce/MallCatalogPanel.vue'
import MysteryShopPanel from '@/components/commerce/MysteryShopPanel.vue'
import RareShopPanel from '@/components/commerce/RareShopPanel.vue'
import PageTabs from '@/components/PageTabs.vue'
import { useCommerceStore } from '@/stores/commerce'

type MallTab = 'mall' | 'svip' | 'mystery' | 'limited' | 'props' | 'rare'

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
const activeTab = usePathTab<MallTab>(defaultTab)
const purchasing = computed(() => purchasingGoodsId.value !== null || mysteryPurchasing.value || rareRefreshing.value || rarePurchasingIndex.value !== null)

function selectTab(tab: MallTab) {
  if (purchasing.value || tab === activeTab.value)
    return
  activeTab.value = tab
}
</script>

<template>
  <div class="mall-page mall-typography page-stack fixed-content-page">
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
.page-stack.mall-page {
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  min-height: 0;
  color: var(--ui-ink);
}

</style>
