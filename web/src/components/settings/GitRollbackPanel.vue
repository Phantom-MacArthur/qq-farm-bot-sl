<script setup lang="ts">
import { computed, ref, watch } from 'vue'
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
  revision: number
  activeCommit: string
  applySupported: boolean
  disabled: boolean
  rollbackError: string
}>()

const emit = defineEmits<{
  rollback: [commit: GitCommit]
}>()

const history = ref<GitHistory | null>(null)
const action = ref<'read' | 'next' | null>(null)
let requestId = 0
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
  if (next === 'next' && busy.value)
    return
  const previous = next === 'next' ? history.value : null
  if (next === 'next' && (!previous || previous.nextOffset === null))
    return

  const id = ++requestId
  action.value = next
  error.value = ''
  try {
    const { data } = await api.get<{ ok: boolean, data?: GitHistory }>('/api/system/update/git-history', {
      ...requestConfig,
      params: {
        offset: previous?.nextOffset ?? 0,
        head: previous?.head,
      },
    })
    if (!data?.ok || !data.data)
      throw new Error(getApiErrorMessage(data, '读取 Git 提交历史失败'))
    if (id !== requestId)
      return
    history.value = previous
      ? { ...data.data, commits: [...previous.commits, ...data.data.commits] }
      : data.data
  }
  catch (e) {
    if (id === requestId)
      error.value = getApiErrorMessage(e, '读取 Git 提交历史失败')
  }
  finally {
    if (id === requestId)
      action.value = null
  }
}

watch(() => props.revision, () => void loadHistory('read'), { immediate: true })
</script>

<template>
  <section
    class="git-history-card page-card-surface margin-shell"
    aria-labelledby="git-history-title"
  >
    <header class="flex shrink-0 flex-wrap items-center justify-between gap-2 p-3">
      <h2 id="git-history-title" class="ui-text-medium-14 font-semibold">
        Git 提交历史
      </h2>
    </header>
    <hr class="divider-top shrink-0">

    <div
      id="git-history-body"
      class="git-history-body"
      role="region"
      aria-labelledby="git-history-title"
    >
      <p v-if="action === 'read'" role="status" class="ui-text-medium-14 text-[var(--ui-muted)]">
        正在读取提交历史…
      </p>
      <template v-if="history">
        <p v-if="history.shallow" class="ui-text-medium-14 text-[var(--ui-muted)]">
          当前仓库只保存了部分 Git 历史。
        </p>
        <p v-if="!history.commits.length" class="ui-text-medium-14 text-[var(--ui-muted)]">
          当前分支没有你的提交。
        </p>
        <ul v-else class="panel-list list-divider">
          <li v-for="item in history.commits" :key="item.commit">
            <div class="git-history-row grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
              <div class="min-w-0">
                <p class="break-words ui-text-medium-14 font-medium">
                  {{ item.subject || '无提交说明' }}
                </p>
                <div class="flex flex-wrap items-center gap-x-2 pt-0.5 ui-text-tiny-12 text-[var(--ui-muted)]">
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
      <p v-if="error" role="alert" class="break-words ui-text-medium-14 text-red-700 dark:text-red-300">
        {{ error }}
      </p>
      <p v-if="rollbackError" role="alert" class="break-words ui-text-medium-14 text-red-700 dark:text-red-300">
        {{ rollbackError }}
      </p>
    </div>
  </section>
</template>

<style scoped>
.git-history-card {
  overflow: clip;
  flex: 1 1 auto;
}

.git-history-body {
  display: grid;
  grid-template-columns: 12px minmax(0, 1fr) 12px;
  row-gap: 12px;
  padding-block-start: 12px;
}
.git-history-body > :not(.panel-list) {
  grid-column: 2;
  justify-self: start;
}
.git-history-body > .panel-list {
  grid-column: 1 / -1;
}

.git-history-row {
  padding: 10px 12px;
}

.git-history-body > ul:first-child > li:first-child > .git-history-row {
  padding-block-start: 0;
}
.git-history-body > ul:last-child > li:last-child > .git-history-row {
  padding-block-end: 0;
}
</style>
