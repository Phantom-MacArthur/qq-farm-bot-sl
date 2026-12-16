<script setup lang="ts">
import { useResizeObserver } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, nextTick, onBeforeUnmount, provide, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import PageHeader from '@/components/PageHeader.vue'
import Sidebar from '@/components/Sidebar.vue'
import { SPACE_TRANSITION_STYLE, spaceTransition } from '@/components/space-transition'
import { useAppStore } from '@/stores/app'

const route = useRoute()
const { activityUsesCustomLayout, layoutMinWidth } = storeToRefs(useAppStore())
const customActivityLayout = computed(() => ['activity-center', 'ranch-activity-center'].includes(String(route.name)) && activityUsesCustomLayout.value)
const showPageHeader = computed(() => !route.meta.fullBleed && !customActivityLayout.value)
const scrolled = ref(false)
const scrollEl = ref<HTMLElement | null>(null)
const pageTabsTarget = ref<HTMLElement | null>(null)
provide('page-tabs-target', pageTabsTarget)

function measureScrollbar() {
  const el = scrollEl.value
  if (!el)
    return
  // 页头右边缘与滚动区对齐：经典滚动条占位时让出它的宽度。
  const scrollbarWidth = `${Math.max(0, el.offsetWidth - el.clientWidth)}px`
  const bottomInset = `${Math.max(0, document.documentElement.clientHeight - el.getBoundingClientRect().bottom)}px`
  const parent = el.parentElement
  if (parent && parent.style.getPropertyValue('--scrollbar-w') !== scrollbarWidth)
    parent.style.setProperty('--scrollbar-w', scrollbarWidth)
  if (el.style.getPropertyValue('--page-bottom-inset') !== bottomInset)
    el.style.setProperty('--page-bottom-inset', bottomInset)
}

function onPageScroll(event: Event) {
  const el = event.target as HTMLElement
  scrolled.value = el.scrollTop > 2
}

watch(() => route.fullPath, async () => {
  scrolled.value = false
  await nextTick()
  scrollEl.value?.scrollTo({ top: 0 })
  measureScrollbar()
}, { immediate: true })
// 尺寸回调只安排测量；写入布局变量推迟到下一帧，避免观察通知期间改变被观察区域。
let scrollbarFrame: number | undefined
useResizeObserver(scrollEl, () => {
  scrollbarFrame ??= requestAnimationFrame(() => {
    scrollbarFrame = undefined
    measureScrollbar()
  })
})
onBeforeUnmount(() => {
  if (scrollbarFrame !== undefined)
    cancelAnimationFrame(scrollbarFrame)
})
</script>

<template>
  <div class="liquid-layout w-full flex overflow-hidden" :data-space-phase="spaceTransition?.phase" :style="{ '--app-min-width': `${layoutMinWidth}px`, ...SPACE_TRANSITION_STYLE }">
    <Sidebar />

    <main class="app-main relative h-full min-h-0 min-w-0 flex flex-1 flex-col overflow-hidden">
      <div class="app-content min-h-0 flex flex-1 flex-col overflow-hidden" :class="{ 'is-scrolled': scrolled }">
        <div v-if="showPageHeader" class="page-header-bar">
          <div class="page-header-content">
            <PageHeader />
            <div ref="pageTabsTarget" class="page-tabs-host" />
          </div>
        </div>
        <div
          ref="scrollEl"
          class="page-scroll custom-scrollbar flex-1"
          :class="[
            route.meta.fullBleed ? 'page-scroll--bleed overflow-hidden' : 'overflow-y-auto',
            {
              'page-scroll--fill': customActivityLayout,
            },
          ]"
          @scroll.passive="onPageScroll"
        >
          <RouterView v-slot="{ Component, route: currentRoute }">
            <div :key="currentRoute.name ?? currentRoute.path" class="page-view min-h-0 min-w-0 w-full flex flex-1 flex-col">
              <component :is="Component" />
            </div>
          </RouterView>
        </div>
      </div>
    </main>

  </div>
</template>

<style scoped>
.liquid-layout {
  flex: 1 1 0%;
  min-height: 0;
  /* 最小宽度包含侧栏；外层统一横向滚动，页头、侧栏与正文一起移动。 */
  min-width: var(--app-min-width);
}

.liquid-layout:has(.pet-travel__body--coop) {
  min-width: min(var(--app-min-width), 640px);
}

/* 滚动条补偿直接生效，不能被全局动效规则变成 padding/margin 过渡。 */
.app-content,
.page-header-bar,
.page-scroll {
  transition-property: none;
}

/* 页头和内容共用左右留白，顶栏透出页面原有的渐变背景。 */
.app-content {
  --page-pad: 12px;
  /* 滚动条占位包含在右侧留白内。 */
  --page-pad-end: max(0px, calc(var(--page-pad) - var(--scrollbar-w, 0px)));
  --sticky-top: 12px;
}

.page-header-bar {
  position: relative;
  z-index: 20;
  flex-shrink: 0;
  display: grid;
  grid-template-columns: var(--page-pad) minmax(0, 1fr) calc(var(--page-pad-end) + var(--scrollbar-w, 0px));
  grid-template-rows: 10px auto var(--header-end-space, 6px);
  background: transparent;
}

.page-header-content {
  grid-area: 2 / 2;
}

.page-header-bar:has(.page-tabs) {
  --header-end-space: 0px;
}

.page-tabs-host:empty {
  display: none;
}

.page-scroll {
  position: relative;
  z-index: 0;
  display: grid;
  min-height: 0;
  grid-template-columns: var(--page-start-space, var(--page-pad)) minmax(0, 1fr) var(--page-end-space, var(--page-pad-end));
  grid-template-rows: var(--page-top-space, 12px) minmax(var(--page-content-min, min-content), 1fr) var(--page-tail-space, var(--page-pad-bottom, var(--page-pad)));
  isolation: isolate;
  scrollbar-gutter: stable;
}

.page-scroll--bleed {
  --page-start-space: 0px;
  --page-end-space: 0px;
  --page-top-space: 0px;
  --page-tail-space: 0px;
  --page-content-min: 0px;
}

.page-scroll > .page-view {
  grid-area: 2 / 2;
}

/* 活动详情隐藏通用页头；普通详情沿用页面滚动，游戏外壳保留内部滚动。 */
.page-scroll--fill {
  --page-top-space: 0px;
}

.page-scroll--fill :deep(.activity-shell) {
  flex: 1 1 auto;
  min-height: 0;
}
</style>
