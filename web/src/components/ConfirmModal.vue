<script setup lang="ts">
import { NCard } from 'naive-ui/es/card'
import { NModal } from 'naive-ui/es/modal'
import BaseButton from '@/components/ui/BaseButton.vue'

const props = defineProps<{
  show: boolean
  title?: string
  message?: string
  confirmText?: string
  cancelText?: string
  type?: 'danger' | 'primary'
  isAlert?: boolean
  loading?: boolean
  compact?: boolean
}>()

const emit = defineEmits<{
  (e: 'confirm'): void
  (e: 'cancel'): void
}>()

function handleShowChange(show: boolean) {
  if (!show && !props.loading)
    emit('cancel')
}
</script>

<template>
  <NModal
    :show="show"
    :mask-closable="!loading"
    :close-on-esc="!loading"
    :auto-focus="false"
    @update:show="handleShowChange"
  >
    <NCard
      class="confirm-card"
      :class="{ 'confirm-card--compact': compact }"
      role="dialog"
      aria-modal="true"
      :aria-label="compact ? title || '确认操作' : undefined"
      :bordered="false"
      :title="compact ? undefined : title || '确认操作'"
      size="medium"
    >
      <p v-if="message !== ''" class="confirm-card__message">
        {{ message ?? '确定要执行此操作吗？' }}
      </p>
      <slot />
      <template #footer>
        <div class="flex justify-end gap-2">
          <button
            v-if="confirmText === '关闭'"
            type="button"
            class="ui-close-button"
            aria-label="关闭"
            :disabled="loading"
            @click="emit('confirm')"
          >
            <span class="i-carbon-close" aria-hidden="true" />
          </button>
          <BaseButton
            v-else
            :variant="type === 'danger' ? 'danger' : 'primary'"
            :loading="loading"
            @click="emit('confirm')"
          >
            {{ confirmText || '确定' }}
          </BaseButton>
          <BaseButton
            v-if="!isAlert"
            variant="secondary"
            :disabled="loading"
            @click="emit('cancel')"
          >
            {{ cancelText || '取消' }}
          </BaseButton>
        </div>
      </template>
    </NCard>
  </NModal>
</template>

<style scoped>
.confirm-card {
  width: min(420px, calc(100vw - 32px));
}

.confirm-card__message {
  margin: 0;
  white-space: pre-line;
  color: var(--n-text-color);
  line-height: 1.65;
}

.confirm-card--compact :deep(.n-card__content),
.confirm-card--compact :deep(.n-card__footer) {
  display: grid;
  grid-template-columns: 12px minmax(0, 1fr) 12px;
  padding: 0;
}

.confirm-card--compact :deep(.n-card__content) {
  grid-template-rows: 12px auto 12px;
}

.confirm-card--compact :deep(.n-card__footer) {
  grid-template-rows: auto 12px;
}

.confirm-card--compact :deep(.n-card__content) > * {
  grid-area: 2 / 2;
}

.confirm-card--compact :deep(.n-card__footer) > * {
  grid-column: 2;
}
</style>
