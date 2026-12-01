<script setup lang="ts">
import { ref } from 'vue'
import { usePanelUnavailable } from '@/composables/useReconnectRefresh'
import { useAccountStore } from '@/stores/account'
import RefreshButton from './RefreshButton.vue'

const props = defineProps<{
  title?: string
  disableReload?: boolean
  retry?: () => unknown
}>()

const accountStore = useAccountStore()
const unavailable = usePanelUnavailable()
const retrying = ref(false)

async function reload() {
  if (retrying.value || unavailable.value || props.disableReload)
    return
  if (!props.retry)
    return accountStore.reloadCurrentAccount()

  retrying.value = true
  try {
    await props.retry()
  }
  finally {
    retrying.value = false
  }
}
</script>

<template>
  <div class="offline-state">
    <span class="offline-state__badge" aria-hidden="true">
      <span class="offline-state__icon i-carbon-connection-signal-off" />
    </span>
    <strong class="offline-state__title" role="status">{{ title ?? '账号未运行' }}</strong>
    <slot name="action">
      <RefreshButton
        label="重新加载账号信息"
        :loading="retrying || accountStore.bulkKind === 'start'"
        :disabled="disableReload || unavailable || retrying || accountStore.bulkRunning || !accountStore.currentAccountId"
        @click="reload"
      />
    </slot>
  </div>
</template>
