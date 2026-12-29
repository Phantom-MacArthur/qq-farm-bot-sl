<script setup lang="ts">
import { NModal } from 'naive-ui/es/modal'
import TradeDialogActions from '@/components/commerce/TradeDialogActions.vue'

const props = defineProps<{
  show: boolean
  title: string
  message?: string
  confirmText?: string
  hideConfirm?: boolean
  cancelText?: string
  danger?: boolean
  loading?: boolean
  disabled?: boolean
  width?: number
  allowPopupOverflow?: boolean
  flushBody?: boolean
  disableFocusTrap?: boolean
}>()

const emit = defineEmits<{ confirm: [], cancel: [], afterEnter: [] }>()

function cancel() {
  if (!props.loading)
    emit('cancel')
}
</script>

<template>
  <NModal :show="show" :trap-focus="!disableFocusTrap" :mask-closable="!loading" :close-on-esc="!loading" @update:show="!$event && cancel()" @after-enter="emit('afterEnter')">
    <section
      class="purchase-dialog mall-typography action-confirm"
      :class="{ 'action-confirm--popup-overflow': allowPopupOverflow }"
      :style="width ? { width: `min(${width}px, calc(100vw - 24px))` } : undefined"
      role="dialog"
      aria-modal="true"
      :aria-label="title"
    >
      <div class="action-confirm__body" :class="{ 'action-confirm__body--flush': flushBody }">
        <h2 class="purchase-intro">
          {{ title }}
        </h2>
        <p v-if="message" class="action-confirm__message">
          {{ message }}
        </p>
        <slot />
      </div>
      <TradeDialogActions
        :type="danger ? 'error' : 'primary'"
        :loading="loading"
        :disabled="disabled"
        :confirm-text="confirmText"
        :hide-confirm="hideConfirm"
        :cancel-text="cancelText"
        @confirm="emit('confirm')"
        @cancel="cancel"
      />
    </section>
  </NModal>
</template>

<style scoped src="./commerce/trade-dialog.css" />

<style scoped>
.action-confirm {
  --trade-dialog-actions-gap: 12px;
  width: min(280px, calc(100vw - 24px));
}

.action-confirm__body {
  display: flex;
  min-height: 0;
  flex-direction: column;
  gap: 12px;
  padding: 12px 12px 0;
  overflow-y: auto;
  scrollbar-width: none;
}

.action-confirm--popup-overflow {
  overflow: visible;
}

.action-confirm__body > :slotted(*) {
  flex-shrink: 0;
}

.action-confirm__body--flush {
  padding-inline: 0;
}

.action-confirm__body > .purchase-intro:has(+ .action-confirm__message),
.action-confirm__message {
  line-height: 16px;
}

.action-confirm__body > .purchase-intro:has(+ .action-confirm__message) {
  text-box-trim: trim-end;
  text-box-edge: cap alphabetic;
}

.action-confirm__message {
  align-self: center;
  inline-size: fit-content;
  max-inline-size: 100%;
  color: var(--ui-muted);
  font-size: var(--ui-font-size-small-13);
  text-align: start;
  text-box-trim: trim-start;
  text-box-edge: cap alphabetic;
  white-space: pre-line;
  overflow-wrap: anywhere;
}
</style>
