<script setup lang="ts">
import { ref } from 'vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import { usePanelFloatingScrollbars } from '@/composables/useFloatingScrollbar'

defineProps<{ loading: boolean, disabled: boolean, embedded?: boolean }>()
const emit = defineEmits<{ refresh: [] }>()
const panel = ref<HTMLElement | null>(null)
usePanelFloatingScrollbars(panel)
</script>

<template>
  <section ref="panel" class="decor-shop-frame panel-scroll-layout margin-shell"
    :class="embedded ? 'decor-shop-frame--embedded' : 'page-card-surface rounded-2xl'"
  ><div class="margin-content layout-inset-0">
    <div class="panel-titlebar panel-titlebar--flush shrink-0 margin-shell"><span class="margin-content">
      <slot v-if="$slots.toolbar" name="toolbar" />
      <template v-else>
        <slot name="filters" />
        <div class="page-toolbar__actions">
          <RefreshButton title="刷新装扮商店" size="medium" :loading="loading" :disabled="disabled" @click="emit('refresh')" />
        </div>
      </template>
    </span></div>
    <div class="panel-scroll-body panel-end-space">
      <slot />
    </div>
  </div></section>
</template>

<style scoped>
.decor-shop-frame {
  --inset-bottom: 0px;
}
.decor-shop-frame--embedded {
  flex: 1 1 auto;
}
</style>
