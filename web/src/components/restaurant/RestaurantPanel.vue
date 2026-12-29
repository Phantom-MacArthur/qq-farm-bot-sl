<script setup lang="ts">
defineProps<{ scrollable?: boolean }>()
</script>

<template>
  <section class="margin-shell restaurant-panel page-card-surface" :class="{ 'panel-scroll-layout': scrollable }">
    <header class="panel-titlebar panel-titlebar--flush margin-shell">
      <div class="margin-content">
        <slot name="header" />
      </div>
    </header>
    <div v-if="$slots.filters" class="restaurant-panel__filters">
      <slot name="filters" />
    </div>
    <div class="margin-content restaurant-panel__body" :class="{ 'panel-scroll-body': scrollable }">
      <slot />
    </div>
  </section>
</template>

<style scoped>
.restaurant-panel {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.panel-titlebar {
  position: relative;
  top: auto;
  flex: none;
}

.restaurant-panel__filters {
  flex: none;
  padding: var(--ui-main-card-inset);
}

.restaurant-panel__filters + .restaurant-panel__body {
  padding-top: 0;
}

.panel-titlebar > .margin-content {
  justify-content: space-between;
}

.restaurant-panel__body {
  gap: var(--ui-card-grid-gap);
  font-size: var(--ui-font-size-tiny-12);
}
</style>
