<script setup lang="ts">
/**
 * 设置页标签面板：与「账号管理」同构 —— 一张 page-card-surface 里上半部是动作工具栏，
 * 下半部是内容区，两者用表头底色（var(--ui-table-head)）区分，而不是靠卡片之间的留白。
 * 默认槽放标题栏操作，body 槽放正文。
 */
defineProps<{ fitContent?: boolean }>()
</script>

<template>
  <div class="settings-panel page-card-surface rounded-2xl margin-shell" :class="fitContent ? 'settings-panel--fit-content' : 'panel-scroll-layout'"><div class="settings-panel__layout margin-content !m-0">
    <div class="settings-panel__toolbar panel-titlebar panel-titlebar--flush margin-shell">
      <div class="settings-panel__actions">
        <slot />
      </div>
    </div>
    <div class="settings-panel__body" :class="{ 'panel-scroll-body': !fitContent }">
      <slot name="body" />
    </div>
  </div></div>
</template>

<style scoped>
.settings-panel {
  display: flex;
  flex-direction: column;
}

.settings-panel__layout {
  display: flex;
  flex: 1 1 auto;
  min-height: 0;
  flex-direction: column;
}

.settings-panel--fit-content,
.settings-panel--fit-content > .settings-panel__layout {
  flex: none;
}

.settings-panel--solid {
  /* 半透的 --glass-card 叠在页面底色上会让卡片之间的空隙发灰，而内层卡片是双层叠加、
     反而更白，所以面板铺成不透明表面色，空隙与卡片就是同一个白底。 */
  background: var(--ui-surface-solid) !important;
  /* 圆角统一由面板裁切，子元素不再自己画一遍弧。
     用 clip 而不是 hidden：hidden 会创建滚动容器，吸顶的 panel-titlebar 会被困在面板内失效。 */
  overflow: clip;
}

.settings-panel__toolbar {
  position: relative;
  top: auto;
  flex: none;
}

.settings-panel__actions {
  display: flex;
  flex: 1 1 auto;
  min-width: 0;
  max-width: 100%;
  align-items: center;
  justify-content: flex-start;
  flex-wrap: nowrap;
  gap: 8px;
  overflow-x: auto;
  overflow-y: hidden;
}

/* 正文里可能有守住最小宽度的网格（如「常规设置」固定的两列模块卡），
   窄屏时让正文自己横向滚动，而不是顶穿卡片背景和描边。 */
.settings-panel__body {
  min-width: 0;
  max-width: 100%;
  overflow-x: auto;
}

.settings-panel__actions > :deep(*) {
  margin-block: var(--ui-settings-space);
}

.settings-panel__actions > :deep(:first-child) {
  margin-inline-start: var(--ui-settings-space);
}

.settings-panel__actions > :deep(:last-child) {
  margin-inline-end: var(--ui-settings-space);
}

.settings-panel__actions :deep(.n-button) {
  flex: 0 0 auto;
  width: auto;
}

.settings-panel__actions :deep(.n-button__content) {
  gap: 4px;
  white-space: nowrap;
}

.settings-panel__actions :deep(.settings-panel__action) {
  min-width: 105px;
  justify-content: flex-start;
}

.settings-panel__actions :deep(.settings-panel__action .n-button__content) {
  justify-content: flex-start;
}
</style>
