<script setup lang="ts">
import { NButton } from 'naive-ui/es/button'

defineProps<{
  loading?: boolean
  disabled?: boolean
  confirmText?: string
  hideConfirm?: boolean
  cancelText?: string
  type?: 'primary' | 'error'
  flush?: boolean
}>()

const emit = defineEmits<{ confirm: [], cancel: [] }>()
</script>

<template>
  <footer class="trade-dialog-actions" :class="{ 'trade-dialog-actions--flush': flush, 'trade-dialog-actions--single': hideConfirm }">
    <NButton v-if="!hideConfirm" :type="type || 'primary'" :loading="loading" :disabled="loading || disabled" @click="emit('confirm')">
      {{ confirmText || '确认' }}
    </NButton>
    <NButton :disabled="loading" @click="emit('cancel')">{{ cancelText || '取消' }}</NButton>
  </footer>
</template>

<style scoped>
.trade-dialog-actions {
  display: grid;
  flex-shrink: 0;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--trade-dialog-actions-gap, 10px);
  padding: 12px;
}

.trade-dialog-actions :deep(.n-button) {
  height: var(--ui-content-item-control-height-30);
  font-size: var(--ui-font-size-small-13);
  font-weight: var(--fw-400);
}

.trade-dialog-actions--single {
  grid-template-columns: minmax(0, 1fr);
}

.trade-dialog-actions--flush {
  padding: 0;
}
</style>
