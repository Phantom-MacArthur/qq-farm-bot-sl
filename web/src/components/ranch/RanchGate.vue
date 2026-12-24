<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { watch } from 'vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import OfflineState from '@/components/ui/OfflineState.vue'
import { useAccountPanelPresence } from '@/composables/useReconnectRefresh'
import { useRanchStore } from '@/stores/ranch'
import { useToastStore } from '@/stores/toast'

/** 首次读取失败时使用离线界面，已有数据时用轻提示展示错误。 */
defineProps<{ forceOffline?: boolean }>()
const emit = defineEmits<{ retry: [] }>()
const ranch = useRanchStore()
const { state, error, networkError } = storeToRefs(ranch)
const toast = useToastStore()
const presence = useAccountPanelPresence()
watch(error, (message) => {
  if (message && state.value && presence.value !== 'offline')
    toast.error(message)
}, { immediate: true })
</script>

<template>
  <slot v-if="forceOffline || presence === 'offline' || (!state && (error || networkError))" name="offline" :retry="presence === 'online' ? () => emit('retry') : undefined">
    <OfflineState :retry="presence === 'online' ? () => emit('retry') : undefined" />
  </slot>
  <div v-else-if="!state && !error" class="ranch-gate__loading" role="status" aria-label="正在读取牧场">
    <span class="ui-loading-ring" />
  </div>
  <EmptyState v-else-if="state && !state.unlocked" title="牧场尚未开放" :description="state.reason" icon="i-carbon-locked" />
  <slot v-else />
</template>

<style scoped>
.ranch-gate__loading {
  display: grid;
  min-height: 280px;
  place-items: center;
  color: var(--ui-primary);
  font-size: var(--ui-font-size-large-15);
}

</style>
