<script setup lang="ts">
import { NCard } from 'naive-ui/es/card'
import { NModal } from 'naive-ui/es/modal'
import BaseButton from '@/components/ui/BaseButton.vue'

const props = defineProps<{
  show: boolean
  title?: string
  message?: string
  messageClass?: string
  confirmText?: string
  cancelText?: string
  type?: 'danger' | 'primary'
  isAlert?: boolean
  loading?: boolean
  compact?: boolean
  cardWidth?: number
  showCompactTitle?: boolean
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
      :style="cardWidth ? { width: `min(${cardWidth}px, calc(100vw - 32px))` } : undefined"
      role="dialog"
      aria-modal="true"
      :aria-label="compact ? title || '确认操作' : undefined"
      :bordered="false"
      :title="compact ? undefined : title || '确认操作'"
      :content-style="compact ? { padding: 0 } : undefined"
      :footer-style="compact ? { padding: 0 } : undefined"
      size="medium"
    >
      <div :class="{ 'confirm-card__body--compact': compact }">
        <div v-if="compact && showCompactTitle && title" class="confirm-card__title--compact">
          {{ title }}
        </div>
        <div v-if="$slots.preview" class="confirm-card__preview">
          <slot name="preview" />
        </div>
        <div v-if="message !== ''" class="confirm-card__message" :class="messageClass">
          {{ message ?? '确定要执行此操作吗？' }}
        </div>
        <slot />
      </div>
      <template #footer>
        <div class="flex justify-end" :class="compact ? 'confirm-card__actions--compact' : 'gap-2'">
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
            class="confirm-card__cancel"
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
  white-space: pre-line;
  color: var(--n-text-color);
  line-height: 1.65;
}

.confirm-card__body--compact {
  display: grid;
  gap: 12px;
  padding: 12px;
}

.confirm-card__title--compact {
  text-align: center;
  font-size: var(--ui-font-size-small-13);
  font-weight: var(--fw-400);
}

.confirm-card__preview {
  display: flex;
  max-height: 108px;
  flex-wrap: wrap;
  justify-content: center;
  gap: 12px;
  overflow-y: auto;
}

.confirm-card__actions--compact {
  gap: 12px;
  padding: 0 12px 12px;
}

.confirm-card__actions--compact .confirm-card__cancel {
  background-color: color-mix(in srgb, var(--ui-ink) 12%, var(--ui-surface-strong));
}

.confirm-card__actions--compact .confirm-card__cancel:enabled:is(:hover, :focus-visible) {
  background-color: color-mix(in srgb, var(--ui-ink) 18%, var(--ui-surface-strong));
}
</style>
