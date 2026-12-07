<script setup lang="ts">
import { computed, ref, watch, watchEffect } from 'vue'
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
const historyCard = ref<HTMLElement | null>(null)
const historyHeader = ref<HTMLElement | null>(null)
const historyBody = ref<HTMLElement | null>(null)
const historyList = ref<HTMLElement | null>(null)
const minimumHistoryHeight = ref(0)

watchEffect((onCleanup) => {
  const card = historyCard.value
  const header = historyHeader.value
  const body = historyBody.value
  const list = historyList.value
  const rows = Array.from(list?.children ?? []).slice(0, 3)
  const lastRow = rows[rows.length - 1]
  if (!card || !header || !body || !list || !lastRow) {
    minimumHistoryHeight.value = 0
    return
  }

  const measure = () => {
    minimumHistoryHeight.value = Math.ceil(
      lastRow.getBoundingClientRect().bottom - card.getBoundingClientRect().top
      + body.scrollTop + card.offsetHeight - card.clientHeight - card.clientTop,
    )
  }
  const observer = new ResizeObserver(measure)
  observer.observe(header)
  observer.observe(list)
  rows.forEach(row => observer.observe(row))
  measure()
  onCleanup(() => observer.disconnect())
}, { flush: 'post' })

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
    ref="historyCard"
    class="git-history-card page-card-surface panel-scroll-layout margin-shell"
    :style="{ minHeight: `max(128px, ${minimumHistoryHeight}px)` }"
    aria-labelledby="git-history-title"
  >
    <header ref="historyHeader" class="m-3 flex shrink-0 flex-wrap items-center justify-between gap-2">
      <h2 id="git-history-title" class="text-sm font-semibold">
        Git 提交历史
      </h2>
    </header>
    <hr class="m-0 mb-3 shrink-0 border-0 border-t border-[var(--ui-border)]">

    <div
      id="git-history-body"
      ref="historyBody"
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
        <ul v-else ref="historyList" class="panel-list list-divider">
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
  flex: 1 1 auto;
}

.git-history-body {
  overscroll-behavior: contain;
  scrollbar-width: none;
}

.git-history-body > p,
.git-history-more {
  margin: 12px 12px;
}

.git-history-body > p:first-child,
.git-history-body > ul:first-child > li:first-child > .git-history-row {
  margin-top: 0;
}

.git-history-row {
  margin: 10px 12px;
}
</style>
