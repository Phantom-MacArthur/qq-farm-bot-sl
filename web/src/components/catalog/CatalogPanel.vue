<script setup lang="ts">
import { NPagination } from 'naive-ui/es/pagination'

/* 图鉴/分析类列表页的统一外壳：单个农场面板，标题栏与内容区都出血贴边。
   各页签只往 slot 里塞自己的工具栏和内容，不再共用一个塞满条件渲染的上帝组件。
   面板与表格样式集中在这里，避免三个页签各写一遍。 */

defineProps<{
  loading?: boolean
  pageCount?: number
}>()

const page = defineModel<number>('page', { default: 1 })
</script>

<template>
  <section class="catalog-panel page-card-surface rounded-2xl panel-scroll-layout margin-shell"><span class="catalog-panel__content margin-content">
    <!-- 标题栏：各页签自己的搜索与筛选控件 -->
    <div class="catalog-toolbar panel-titlebar margin-shell"><span class="margin-content">
      <slot name="toolbar" />
    </span></div>

    <div v-if="loading" class="flex justify-center py-16">
      <div class="ui-loading-ring text-green-500" />
    </div>
    <div v-else class="catalog-body panel-scroll-body panel-scroll-body--bleed">
      <slot />
    </div>

    <div v-if="!loading && (pageCount || 1) > 1" class="catalog-pagination panel-footer--bleed">
      <NPagination v-model:page="page" :page-count="pageCount || 1" :page-slot="5" />
    </div>
  </span></section>
</template>

<style scoped>
/* 标题栏和内容区在卡片内独立控制留白。
   必须铺不透明白底——沿用半透的 --glass-card 会透出页面底色发灰。
   overflow: clip 只裁出血内容贴合圆角、不形成滚动容器，
   否则会把标题栏的吸顶困死在面板内（同 BookToolbar .book-card 的做法）。 */
.catalog-panel {
  display: flex;
  flex-direction: column;
  overflow: clip;
  --inset-top: var(--ui-main-card-inset); --inset-right: var(--ui-main-card-inset); --inset-bottom: var(--ui-main-card-inset); --inset-left: var(--ui-main-card-inset);
  background: var(--ui-surface-solid) !important;
}

/* 分页区已通过网格留出底部 12px，取消卡片内容层的重复外距。 */
.catalog-panel:has(> .catalog-panel__content > .catalog-pagination) {
  --inset-bottom: 0px;
}

.catalog-panel__content {
  margin: 0;
}

.catalog-panel .catalog-toolbar {
  margin: 0;
}

/* 标题栏使用全局 .panel-titlebar，目录滚动区贴齐卡片边缘。 */
/* 内容区左右贴边，纵向和横向滚动都交给同一个表格容器。 */
.catalog-body {
  display: flex;
  flex-direction: column;
  overflow: clip;
  margin: 0;
  background: var(--ui-surface-solid);
}

/* 与表格等宽，翻页按钮上下留白由网格行提供。 */
.catalog-pagination {
  display: grid;
  flex: none;
  grid-template-rows: 12px auto 12px;
  align-items: center;
  justify-content: center;
  border-top: 1px solid var(--ui-border);
}

.catalog-pagination > * {
  grid-row: 2;
}

/* 标题栏固定单行，控件宽度由全局内容适配模板负责，不再在页面中估算文案宽度。 */
.catalog-toolbar {
  flex-wrap: nowrap;
}

:deep(.catalog-tools) {
  display: flex;
  flex: 1 1 auto;
  min-width: 0;
  flex-wrap: nowrap;
  align-items: center;
  gap: 8px;
}

:deep(.catalog-tools__actions) {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
}

:deep(.catalog-table-scroll) {
  --catalog-table-head-height: 42px;
  --catalog-head-divider-top: calc(var(--catalog-table-head-height) - 1px);
  --catalog-head-gutter: var(--ui-table-head) 0 var(--catalog-head-divider-top),
    var(--ui-border) var(--catalog-head-divider-top) var(--catalog-table-head-height);
  min-height: 0;
  overflow: auto;
  overscroll-behavior-x: contain;
  scrollbar-gutter: stable;
  background: linear-gradient(var(--catalog-head-gutter), var(--ui-surface-solid) var(--catalog-table-head-height));
}

/* 只缩短原生纵向滚动条的轨道，表格仍使用同一滚动容器。 */
:deep(.catalog-table-scroll::-webkit-scrollbar:vertical) {
  background: linear-gradient(var(--catalog-head-gutter), transparent var(--catalog-table-head-height));
}

:deep(.catalog-table-scroll::-webkit-scrollbar-track:vertical) {
  margin-block-start: var(--catalog-table-head-height);
}

:deep(.catalog-table) {
  border-collapse: separate;
  border-spacing: 0;
}

:deep(.catalog-table thead) {
  position: sticky;
  z-index: 2;
  top: 0;
}

:deep(.catalog-table th) {
  height: var(--catalog-table-head-height, 42px);
  border-bottom: 1px solid var(--ui-border);
  color: var(--ui-muted);
  background: var(--ui-table-head);
}

:deep(.catalog-table td) {
  border-bottom: 1px solid var(--ui-border);
  background: var(--ui-surface-solid);
}

:deep(.catalog-table tbody tr:last-child td) {
  border-bottom: 0;
}

:deep(.catalog-table td:first-child) {
  background: var(--ui-surface-solid);
}

:deep(.catalog-table tbody tr:hover td:first-child) {
  background: var(--ui-bg-soft);
}

/* 种子表 / 道具表：按标题宽度排布，内容超长时裁切，不让相邻单元格文本叠压 */
:deep(.seed-table th),
:deep(.seed-table td),
:deep(.item-table th),
:deep(.item-table td) {
  overflow: hidden;
  text-overflow: ellipsis;
}

:deep(.seed-table),
:deep(.item-table) {
  background: var(--ui-surface-solid);
}

/* 种子表 / 道具表悬停不变色（含固定在左侧的首列）：整行保持原底色 */
:deep(.catalog-table.seed-table tbody tr:hover td),
:deep(.catalog-table.item-table tbody tr:hover td) {
  background: var(--ui-surface-solid);
}

:deep(.catalog-table.seed-table tbody tr:hover td:first-child),
:deep(.catalog-table.item-table tbody tr:hover td:first-child) {
  background: var(--ui-surface-solid);
}
</style>
