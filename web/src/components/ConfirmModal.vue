<script setup lang="ts">
import { NCard } from 'naive-ui/es/card'
import { NModal } from 'naive-ui/es/modal'
import BaseButton from '@/components/ui/BaseButton.vue'
import TradeDialogActions from '@/components/commerce/TradeDialogActions.vue'

const props = defineProps<{
  show: boolean
  title?: string
  message?: string
  messageClass?: string
  confirmText?: string
  type?: 'danger' | 'primary'
  isAlert?: boolean
  loading?: boolean
  compact?: boolean
  cardWidth?: number | string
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
      class="confirm-card ui-dialog-card"
      :style="cardWidth ? { width: typeof cardWidth === 'number' ? `min(${cardWidth}px, calc(100vw - 32px))` : cardWidth } : undefined"
      role="dialog"
      aria-modal="true"
      :aria-label="compact ? title || '确认操作' : undefined"
      :bordered="false"
      :title="compact ? undefined : title || '确认操作'"
      :content-style="compact ? { padding: 0 } : undefined"
      :footer-style="compact ? { padding: 0 } : undefined"
      size="medium"
    >
      <div class="confirm-card__body" :class="{ 'ui-dialog-stack': compact, 'confirm-card__body--trade': compact && !isAlert }">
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
        <TradeDialogActions v-if="!isAlert" :flush="!compact" :loading="loading" @confirm="emit('confirm')" @cancel="emit('cancel')" />
        <div v-else class="confirm-card__actions flex justify-end" :class="{ 'confirm-card__actions--compact': compact }">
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
            {{ confirmText || '确认' }}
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

.confirm-card__body {
  display: grid;
  gap: 12px;
}

.confirm-card__body--trade {
  padding-block-end: 0;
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

.confirm-card__actions {
  gap: 12px;
}

.confirm-card__actions--compact {
  padding: 0 12px 12px;
}

</style>
