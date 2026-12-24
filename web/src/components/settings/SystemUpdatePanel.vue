<script setup lang="ts">
import type { GitCommit } from '@/components/settings/GitRollbackPanel.vue'
import type { ReleasesSummary, RollbackReleaseItem } from '@/components/settings/ReleaseRollbackPanel.vue'
import { NPopover } from 'naive-ui/es/popover'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import ActionConfirmDialog from '@/components/ActionConfirmDialog.vue'
import ConfirmModal from '@/components/ConfirmModal.vue'
import GitRollbackPanel from '@/components/settings/GitRollbackPanel.vue'
import ReleaseRollbackPanel from '@/components/settings/ReleaseRollbackPanel.vue'
import SettingsPanel from '@/components/settings/SettingsPanel.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useCopyFeedback } from '@/composables/useCopyFeedback'
import { useToastStore } from '@/stores/toast'

interface UpdateStatus {
  mode: 'source' | 'docker' | 'binary' | 'unknown'
  branch: string
  upstream: string
  shortCommit: string
  distCommit?: string
  startupCommit: string
  behindCount: number
  aheadCount: number
  dirtyFiles: string[]
  applyDirtyFiles?: string[]
  needsApply: boolean
  updateHint: string
  hostMaintenance: string
  unsupportedReason: string
  applySupported: boolean
  applyUnsupportedReason: string
  canCheck: boolean
  canPull: boolean
  canApply: boolean
  deployBusy: boolean
  job: {
    id: string
    status: 'running' | 'succeeded' | 'failed'
    phase: string
    detail?: string
    error?: string
  } | null
  releases: RollbackReleaseItem[]
  releasesSummary: ReleasesSummary
  keepBackups?: boolean
}

type UpdateAction = 'check' | 'pull' | 'apply' | 'rollback-git'
const actionErrors: Record<UpdateAction, string> = {
  'check': '检查更新失败',
  'pull': '拉取更新失败',
  'apply': '启动在线更新失败',
  'rollback-git': '启动 Git 回滚失败',
}

const toast = useToastStore()
const { copy: copyText } = useCopyFeedback()
const updateCommands = [
  { label: '源码更新', command: 'git pull --ff-only && bash update.sh all' },
  { label: '从 dist 更新', command: 'git pull --ff-only && bash update.sh all --prebuilt' },
  { label: '从本地压缩包更新', command: 'bash update.sh all --prebuilt --archive ./farm-build.tar.gz' },
]
async function copyUpdateCommand(command: string) {
  try {
    await copyText(command)
    toast.success('命令已复制')
  }
  catch {
    toast.error('复制命令失败')
  }
}
const requestConfig = { skipErrorToast: true, timeout: 90_000 }
const status = ref<UpdateStatus | null>(null)
const backupPanel = ref<InstanceType<typeof ReleaseRollbackPanel> | null>(null)
const hasOrphans = computed(() => {
  const summary = status.value?.releasesSummary
  return summary && summary.orphanHostCount + summary.orphanWebCount > 0
})
const historyRevision = ref(0)
const dirtyFilesExpanded = ref(false)
const loading = ref(false)
const action = ref<UpdateAction | null>(null)
const failure = ref('')
const confirmApplyOpen = ref(false)
const gitRollbackTarget = ref<GitCommit | null>(null)
const gitRollbackError = ref('')
const deploying = computed(() => !!status.value?.deployBusy || status.value?.job?.status === 'running')
const disabled = computed(() => loading.value || !!action.value || deploying.value)
const unavailableReason = computed(() => {
  const reason = status.value?.unsupportedReason || status.value?.applyUnsupportedReason || ''
  return reason.startsWith('仅通过 start.sh 启动的后台托管模式') ? '' : reason
})
const applyDirtyFiles = computed(() => status.value?.applyDirtyFiles ?? status.value?.dirtyFiles ?? [])
let pollTimer: ReturnType<typeof setTimeout> | undefined
let viewActive = true
let statusRevision = 0

function schedulePoll() {
  clearTimeout(pollTimer)
  if (viewActive && deploying.value) {
    pollTimer = setTimeout(() => {
      void loadStatus(true)
    }, 2000)
  }
}

function acceptStatus(next: UpdateStatus) {
  if (!viewActive)
    return
  const previousJob = status.value?.job
  if (next.job?.status === 'succeeded' && previousJob?.status === 'running' && previousJob.id === next.job.id)
    toast.success(next.job.phase || '更新已完成')
  statusRevision++
  status.value = next
  schedulePoll()
}

async function loadStatus(silent = false) {
  if (action.value || loading.value || !viewActive)
    return
  const revision = ++statusRevision
  if (!silent) {
    loading.value = true
    failure.value = ''
  }
  try {
    const { data } = await api.get('/api/system/update/status', requestConfig)
    if (revision !== statusRevision)
      return
    if (!data?.ok || !data.data)
      throw new Error(getApiErrorMessage(data, '获取更新状态失败'))
    acceptStatus(data.data)
  }
  catch (error) {
    if (revision === statusRevision && !silent)
      failure.value = getApiErrorMessage(error, '获取更新状态失败')
  }
  finally {
    if (!silent)
      loading.value = false
    schedulePoll()
  }
}

async function runAction(next: UpdateAction) {
  if (disabled.value || !status.value)
    return
  if ((next === 'check' && !status.value.canCheck)
    || (next === 'pull' && !status.value.canPull)
    || (next === 'apply' && !status.value.canApply)
    || (next === 'rollback-git' && (!status.value.applySupported || !gitRollbackTarget.value))) {
    return
  }
  action.value = next
  failure.value = ''
  if (next === 'rollback-git')
    gitRollbackError.value = ''
  statusRevision++
  let refreshAfterFailure = false
  try {
    const payload = next === 'rollback-git'
      ? { commit: gitRollbackTarget.value?.commit }
      : next === 'apply' ? { pullFirst: status.value.canPull } : {}
    const { data } = await api.post(
      `/api/system/update/${next}`,
      payload,
      requestConfig,
    )
    const nextStatus = next === 'check' ? data?.data : data?.data?.status
    if (!data?.ok || !nextStatus)
      throw new Error(getApiErrorMessage(data, actionErrors[next]))
    acceptStatus(nextStatus)
    if (next === 'check')
      historyRevision.value++
    if (!viewActive)
      return
    if (next === 'apply')
      toast.info(data.data.job ? '已开始更新，可以在这里查看进度' : '当前版本无需更新')
    if (next === 'pull')
      toast.info(data.data.pulled ? '代码已拉取，可以应用更新' : '当前没有可拉取的提交')
    if (next === 'rollback-git')
      toast.info('已开始准备 Git 回滚，可以在这里查看进度')
  }
  catch (error) {
    const message = getApiErrorMessage(error, actionErrors[next])
    if (next === 'rollback-git')
      gitRollbackError.value = message
    else
      failure.value = message
    refreshAfterFailure = true
  }
  finally {
    action.value = null
    if (next === 'apply')
      confirmApplyOpen.value = false
    if (next === 'rollback-git')
      gitRollbackTarget.value = null
    if (refreshAfterFailure)
      void loadStatus(true)
    else
      schedulePoll()
  }
}

function formatVersion(branch: string, commit?: string) {
  const shortCommit = commit?.slice(0, 7)
  return branch ? `${branch}(${shortCommit || '未知'})` : shortCommit || '未知'
}

onMounted(() => loadStatus())
onBeforeUnmount(() => {
  viewActive = false
  statusRevision++
  clearTimeout(pollTimer)
})
</script>

<template>
  <div class="system-update-panel min-w-0 panel-fill gap-3">
    <SettingsPanel class="settings-panel--solid" aria-label="版本更新" end-space>
      <span class="shrink-0 ui-text-medium-14 text-[var(--ui-muted)]">仅通过 start.sh 启动的后台托管模式支持网页一键版本更新</span>
      <BaseButton
        v-if="status && status.behindCount > 0 && status.canPull"
        size="sm"
        variant="secondary"
        :disabled="disabled"
        :loading="action === 'pull'"
        @click="runAction('pull')"
      >
        仅拉取代码
      </BaseButton>
      <BaseButton
        v-if="status?.applySupported"
        size="sm"
        variant="primary"
        :disabled="disabled || !status.canApply"
        :loading="action === 'apply'"
        @click="confirmApplyOpen = true"
      >
        {{ status.behindCount > 0 ? '拉取并更新' : '应用更新' }}
      </BaseButton>
      <span class="layout-flex-spacer" aria-hidden="true" />
      <div class="flex shrink-0 items-center gap-2">
        <NPopover trigger="click" placement="bottom-end">
          <template #trigger>
            <BaseButton size="sm" variant="text" aria-label="更新方法" title="更新方法">
              <template #icon><span class="i-carbon-information" aria-hidden="true" /></template>
            </BaseButton>
          </template>
          <div class="grid max-w-[min(33rem,80vw)] gap-2">
            <div v-for="method in updateCommands" :key="method.command" class="grid gap-1">
              <span>{{ method.label }}</span>
              <div class="flex items-center gap-2">
                <code class="min-w-0 break-all">{{ method.command }}</code>
                <BaseButton size="sm" variant="outline" @click="copyUpdateCommand(method.command)">复制</BaseButton>
              </div>
            </div>
          </div>
        </NPopover>
        <BaseButton size="sm" variant="primary" :disabled="disabled || (status != null && !status.canCheck)" :loading="action === 'check'" @click="status ? runAction('check') : loadStatus()">
          <template #icon><span class="i-carbon-renew" aria-hidden="true" /></template>
          {{ !loading && !status ? '重新读取' : '检查更新' }}
        </BaseButton>
        <BaseButton v-if="hasOrphans" size="sm" variant="danger" :disabled="disabled || !backupPanel || backupPanel.isBusy" @click="backupPanel?.requestCleanOrphans()">
          <template #icon><span class="i-carbon-trash-can" aria-hidden="true" /></template>
          清理残留
        </BaseButton>
      </div>
      <template #body>
        <p v-if="loading && !status" role="status" class="px-3 pt-3">正在读取版本状态…</p>
        <div v-if="status" class="gap-y-2 flex flex-col p-3">
          <dl class="flex flex-wrap items-center gap-x-8 gap-y-2 ui-text-medium-14">
            <div><dt class="inline text-[var(--ui-muted)]">运行版本</dt> <dd class="inline font-mono">{{ formatVersion(status.branch, status.startupCommit) }}</dd></div>
            <div><dt class="inline text-[var(--ui-muted)]">本地代码</dt> <dd class="inline font-mono">{{ formatVersion(status.branch, status.shortCommit) }}</dd>
              <dd class="ms-2 inline text-[var(--ui-muted)]">dist 版本（{{ status.distCommit || '未同步' }}）</dd>
            </div>
          </dl>
          <button
            v-if="status.dirtyFiles.length"
            type="button"
            class="flex items-center gap-1 text-start ui-text-medium-14 text-amber-700 dark:text-amber-300"
            :aria-expanded="dirtyFilesExpanded"
            aria-controls="system-update-dirty-files"
            @click="dirtyFilesExpanded = !dirtyFilesExpanded"
          >
            <span class="shrink-0" :class="dirtyFilesExpanded ? 'i-carbon-chevron-down' : 'i-carbon-chevron-right'" aria-hidden="true" />
            {{ applyDirtyFiles.length ? '有未提交的文件修改，面板更新已暂停。' : '本地构建产物有变化，拉取新提交时会先暂存这些文件。' }}
          </button>
          <ul v-if="status.dirtyFiles.length" v-show="dirtyFilesExpanded" id="system-update-dirty-files" class="list-none gap-y-1 font-mono ui-text-medium-14 text-amber-700 dark:text-amber-300 flex flex-col">
            <li v-for="file in applyDirtyFiles.length ? applyDirtyFiles : status.dirtyFiles" :key="file" class="break-all whitespace-pre-wrap">{{ file }}</li>
          </ul>
          <p v-if="status.behindCount > 0" class="ui-text-medium-14">有 {{ status.behindCount }} 个提交可更新。</p>
          <p v-if="status.needsApply && !status.canPull && !applyDirtyFiles.length" class="ui-text-medium-14">{{ status.updateHint }}</p>
          <p v-if="status.aheadCount > 0" class="ui-text-medium-14 text-amber-700 dark:text-amber-300">
            当前分支有 {{ status.aheadCount }} 个未推送的提交，面板更新已暂停。
          </p>
          <p v-if="unavailableReason" class="ui-text-medium-14 text-[var(--ui-muted)]">{{ unavailableReason }}</p>
          <p v-if="status.hostMaintenance" class="ui-text-medium-14 text-[var(--ui-muted)]">{{ status.hostMaintenance }}</p>
          <p v-if="deploying || status.job?.status === 'failed'" role="status" class="ui-text-medium-14">
            {{ (status.job?.status !== 'succeeded' && status.job?.phase) || '正在更新或回滚' }}
            <span v-if="status.job?.status !== 'succeeded' && (status.job?.error || status.job?.detail)"> · {{ status.job.error || status.job.detail }}</span>
          </p>
        </div>
        <p v-if="failure" role="alert" class="px-3 pt-3 ui-text-medium-14 text-red-700 dark:text-red-300">{{ failure }}</p>
        <div v-if="status" class="update-history">
          <ReleaseRollbackPanel
            ref="backupPanel"
            class="page-card-surface shrink-0 rounded-lg margin-shell"
            :releases="status.releases"
            :summary="status.releasesSummary"
            :mode="status.mode"
            :apply-supported="status.applySupported"
            :apply-unsupported-reason="status.applyUnsupportedReason"
            :deploy-busy="deploying"
            :disabled="loading || !!action"
            @status-updated="acceptStatus"
          />

          <GitRollbackPanel
            v-if="status.mode === 'source' && status.upstream"
            :key="status.upstream"
            :revision="historyRevision"
            :active-commit="status.startupCommit"
            :apply-supported="status.applySupported"
            :disabled="disabled"
            :rollback-error="gitRollbackError"
            @rollback="gitRollbackTarget = $event"
          />
        </div>
      </template>
    </SettingsPanel>

    <ActionConfirmDialog
      :show="confirmApplyOpen"
      :loading="action === 'apply'"
      title="确认更新助手"
      message="开始后台更新后，切换版本时面板可能短暂断开。"
      @cancel="!action && (confirmApplyOpen = false)"
      @confirm="runAction('apply')"
    />

    <ConfirmModal
      :show="!!gitRollbackTarget"
      :loading="action === 'rollback-git'"
      title="确认按 Git 提交回滚"
      compact
      :message="`准备提交 ${gitRollbackTarget?.shortCommit || ''} 对应的前后端。校验通过后再切换，面板可能短暂重连。`"
      type="primary"
      @cancel="!action && (gitRollbackTarget = null)"
      @confirm="runAction('rollback-git')"
    />
  </div>
</template>

<style scoped>
.update-history {
  display: grid;
  grid-template-columns: 12px minmax(0, 1fr) 12px;
  row-gap: 12px;
}

.update-history > * {
  grid-column: 2;
}

p + .update-history::before {
  content: '';
  grid-column: 2;
}
</style>
