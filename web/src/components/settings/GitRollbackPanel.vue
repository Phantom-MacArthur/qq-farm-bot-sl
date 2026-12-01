<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'

export interface GitCommit {
  commit: string
  shortCommit: string
  subject: string
  committedAt: number
}

interface GitHistory {
  head: string
  commits: GitCommit[]
  nextOffset: number | null
  shallow: boolean
}

const props = defineProps<{
  activeCommit: string
  applySupported: boolean
  disabled: boolean
  rollbackError: string
}>()

const emit = defineEmits<{
  rollback: [commit: GitCommit]
}>()

const history = ref<GitHistory | null>(null)
const historyExpanded = ref(true)
const action = ref<'read' | 'refresh' | 'next' | null>(null)
const error = ref('')
const busy = computed(() => props.disabled || action.value !== null)
const requestConfig = { skipErrorToast: true, timeout: 90_000 }
const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

function requestRollback(commit: GitCommit) {
  if (busy.value || !props.applySupported)
    return
  emit('rollback', commit)
}

async function loadHistory(next: NonNullable<typeof action.value>) {
  if (action.value || (props.disabled && next !== 'read'))
    return
  const previous = next === 'next' ? history.value : null
  if (next === 'next' && (!previous || previous.nextOffset === null))
    return

  action.value = next
  error.value = ''
  try {
    const { data } = await api.get<{ ok: boolean, data?: GitHistory }>('/api/system/update/git-history', {
      ...requestConfig,
      params: {
        offset: previous?.nextOffset ?? 0,
        head: previous?.head,
        refresh: next === 'refresh' ? 1 : undefined,
      },
    })
    if (!data?.ok || !data.data)
      throw new Error(getApiErrorMessage(data, '读取 Git 提交历史失败'))
    history.value = previous
      ? { ...data.data, commits: [...previous.commits, ...data.data.commits] }
      : data.data
  }
  catch (e) {
    error.value = getApiErrorMessage(e, next === 'refresh' ? '同步 Git 提交失败' : '读取 Git 提交历史失败')
  }
  finally {
    action.value = null
  }
}

onMounted(() => void loadHistory('read'))
</script>

<template>
  <section
    class="git-history-card page-card-surface panel-scroll-layout margin-shell"
    :class="{ 'git-history-card--expanded': historyExpanded }"
    aria-labelledby="git-history-title"
  >
    <header class="m-4 flex shrink-0 flex-wrap items-center justify-between gap-2">
      <h2 id="git-history-title" class="text-sm font-semibold">
        Git 提交历史
      </h2>
      <div class="ml-auto flex flex-wrap items-center justify-end gap-2">
        <BaseButton
          size="sm"
          variant="secondary"
          :aria-expanded="historyExpanded"
          aria-controls="git-history-body"
          @click="historyExpanded = !historyExpanded"
        >
          <template #icon>
            <span :class="historyExpanded ? 'i-carbon-chevron-up' : 'i-carbon-chevron-down'" aria-hidden="true" />
          </template>
          {{ historyExpanded ? '收起历史' : '展开历史' }}
        </BaseButton>
        <BaseButton
          size="sm"
          variant="secondary"
          :disabled="busy"
          :loading="action === 'refresh'"
          @click="loadHistory('refresh')"
        >
          {{ history?.shallow ? '同步完整历史' : '同步提交' }}
        </BaseButton>
      </div>
    </header>

    <div
      v-show="historyExpanded"
      id="git-history-body"
      class="git-history-body panel-scroll-body"
      role="region"
      aria-labelledby="git-history-title"
      tabindex="0"
    >
      <p v-if="action === 'read'" role="status" class="text-sm text-[var(--ui-muted)]">
        正在读取提交历史…
      </p>
      <template v-if="history">
        <p v-if="history.shallow" class="text-sm text-[var(--ui-muted)]">
          当前仓库只保存了部分 Git 历史。
        </p>
        <p v-if="!history.commits.length" class="text-sm text-[var(--ui-muted)]">
          当前分支没有你的提交。
        </p>
        <ul v-else class="panel-list list-divider">
          <li v-for="item in history.commits" :key="item.commit" class="margin-shell">
            <div class="git-history-row grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
              <div class="min-w-0">
                <p class="break-words text-sm font-medium">
                  {{ item.subject || '无提交说明' }}
                </p>
                <div class="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-[var(--ui-muted)]">
                  <code :title="item.commit" class="font-mono">{{ item.shortCommit }}</code>
                  <span v-if="item.committedAt">{{ dateFormat.format(item.committedAt) }}</span>
                  <span v-if="activeCommit === item.commit">当前后端</span>
                </div>
              </div>
              <BaseButton
                size="sm"
                variant="secondary"
                :aria-label="`回滚到 ${item.shortCommit}`"
                :disabled="busy || !applySupported"
                @click="requestRollback(item)"
              >
                回滚
              </BaseButton>
            </div>
          </li>
        </ul>
        <BaseButton
          v-if="history.nextOffset !== null"
          class="git-history-more"
          size="sm"
          variant="secondary"
          :disabled="busy"
          :loading="action === 'next'"
          @click="loadHistory('next')"
        >
          加载更多
        </BaseButton>
      </template>
      <p v-if="error" role="alert" class="break-words text-sm text-red-700 dark:text-red-300">
        {{ error }}
      </p>
      <p v-if="rollbackError" role="alert" class="break-words text-sm text-red-700 dark:text-red-300">
        {{ rollbackError }}
      </p>
    </div>
  </section>
</template>

<style scoped>
.git-history-card {
  overflow: clip;
}

.git-history-card--expanded {
  flex: 1 1 auto;
  min-height: 128px;
}

.git-history-body {
  overscroll-behavior: contain;
  scrollbar-width: none;
}

.git-history-body > p,
.git-history-more {
  margin: 12px 16px;
}

.git-history-body > p:first-child {
  margin-top: 0;
}

.git-history-row {
  margin: 10px 16px;
}
</style>
