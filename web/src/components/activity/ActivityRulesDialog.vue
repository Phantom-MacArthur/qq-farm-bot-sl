<script setup lang="ts">
import type { ActivityRulesDto } from '@/stores/activity-center'
import { NCard } from 'naive-ui/es/card'
import { NModal } from 'naive-ui/es/modal'

withDefaults(defineProps<{
  open: boolean
  rules?: ActivityRulesDto | null
  title?: string
  closeLabel?: string
  compact?: boolean
}>(), {
  rules: null,
  title: '',
  closeLabel: '关闭活动说明',
})

const emit = defineEmits<{ close: [] }>()

function handleShowChange(show: boolean) {
  if (!show)
    emit('close')
}
</script>

<template>
  <NModal
    :show="open"
    :mask-closable="true"
    :close-on-esc="true"
    :auto-focus="false"
    :theme-overrides="compact ? { peers: { Scrollbar: { width: '0px', height: '0px' } } } : undefined"
    @update:show="handleShowChange"
  >
    <NCard
      class="activity-rules-dialog"
      :class="{ 'activity-rules-dialog--compact': compact }"
      role="dialog"
      aria-modal="true"
      :bordered="false"
      :theme-overrides="compact ? { paddingMedium: '12px' } : undefined"
      :title="title || rules?.title || '活动说明'"
      :closable="true"
      :aria-label="closeLabel"
      @close="emit('close')"
    >
      <div class="activity-rules-paper" :class="{ 'activity-rules-paper--scroll dialog-scroll': !compact }">
        <slot name="guide" />
        <slot>
          <div v-if="rules?.paragraphs.length" class="activity-rules-copy">
            <p v-for="(paragraph, index) in rules.paragraphs" :key="index">
              {{ paragraph }}
            </p>
          </div>
          <p v-else class="activity-rules-empty">
            暂无活动说明
          </p>
        </slot>
      </div>
    </NCard>
  </NModal>
</template>

<style scoped>
.activity-rules-dialog {
  width: min(520px, calc(100vw - 32px));
}

.activity-rules-dialog--compact {
  width: min(520px, calc(100vw - 24px));
  max-height: calc(100dvh - 24px);
  overflow: auto;
  overflow-wrap: anywhere;
}

.activity-rules-paper--scroll {
  max-height: min(68vh, 560px);
  overflow-y: auto;
}

.activity-rules-copy {
  display: grid;
  gap: 12px;
  padding-block-end: 12px;
  color: var(--ui-ink, var(--n-text-color));
  font-size: var(--ui-font-size-medium-14);
  line-height: 1.7;
}

.activity-rules-copy p {
  margin: 0;
  white-space: pre-line;
}

.activity-rules-copy p:first-child {
  font-weight: var(--fw-600);
}

.activity-rules-dialog--compact .activity-rules-copy {
  padding-block-end: 0;
}

.activity-rules-empty {
  margin: 0;
  padding: 32px 0;
  color: var(--ui-muted, var(--n-text-color-3));
  text-align: center;
}
</style>
