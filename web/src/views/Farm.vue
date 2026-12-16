<script setup lang="ts">
import { NTab } from 'naive-ui/es/tabs'
import { ref, watch } from 'vue'
import { usePathTab } from '@/router/usePathTab'
import FarmBagPanel from '@/components/farm/FarmBagPanel.vue'
import FarmDecorPanel from '@/components/farm/FarmDecorPanel.vue'
import FarmPanel from '@/components/farm/FarmPanel.vue'
import FarmTaskPanel from '@/components/farm/FarmTaskPanel.vue'
import PageTabs from '@/components/PageTabs.vue'

type FarmTab = 'farm' | 'bag' | 'decor' | 'task'
const currentTab = usePathTab<FarmTab>('farm')

const tabPanels: Record<FarmTab, any> = {
  farm: FarmPanel,
  bag: FarmBagPanel,
  decor: FarmDecorPanel,
  task: FarmTaskPanel,
}

const visitedTabs = ref<FarmTab[]>([currentTab.value])

watch(currentTab, (tab) => {
  if (!visitedTabs.value.includes(tab))
    visitedTabs.value.push(tab)
})
</script>

<template>
  <div class="page-stack flex flex-col" :class="currentTab === 'farm' ? 'farm-page--lands' : 'fixed-content-page'">
    <PageTabs v-model:value="currentTab" animated>
      <NTab name="farm">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-grid" />我的农场</span>
      </NTab>
      <NTab name="bag">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-box" />农场背包</span>
      </NTab>
      <NTab name="decor">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-paint-brush" />农场装扮</span>
      </NTab>
      <NTab name="task">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-task" />农场奖励</span>
      </NTab>
    </PageTabs>

    <div class="min-w-0 panel-fill">
      <div v-for="tab in visitedTabs" v-show="tab === currentTab" :key="tab" class="panel-fill">
        <component :is="tabPanels[tab]" :active="tab === currentTab" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.farm-page--lands {
  min-height: 0;
  overflow: clip;
}
</style>
