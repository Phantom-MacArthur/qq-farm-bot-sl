<script setup lang="ts">
import { NButton } from 'naive-ui/es/button'
import { computed, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import ConfirmModal from '@/components/ConfirmModal.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useToastStore } from '@/stores/toast'

export interface ReleaseCompatInfo {
  compatible: boolean
  outdated: boolean
  reasons: string[]
}

export interface RollbackReleaseItem {
  releaseId: string
  createdAt: number
  commit: string
  shortCommit: string
  commitSubject: string
  pairedWebReleaseId: string
  sizeBytes: number
  isActive: boolean
  isPrevious: boolean
  canRollback: boolean
  canDelete: boolean
  compat: ReleaseCompatInfo
}

export interface ReleasesSummary {
  totalCount: number
  compatibleCount: number
  outdatedCount: number
  totalSizeBytes: number
  outdatedSizeBytes: number
  orphanHostCount: number
  orphanWebCount: number
  orphanSizeBytes: number
}

const props = withDefaults(defineProps<{
  releases: RollbackReleaseItem[]
  summary: ReleasesSummary
  mode: 'source' | 'docker' | 'binary' | 'unknown'
  applySupported: boolean
  applyUnsupportedReason: string
  deployBusy: boolean
  disabled?: boolean
  manageBackups?: boolean
}>(), {
  manageBackups: true,
})

const emit = defineEmits<{
  statusUpdated: [status: any]
}>()

const toast = useToastStore()
const requestConfig = { skipErrorToast: true, timeout: 90_000 }

const selectedIds = ref<string[]>([])
const actionBusy = ref(false)
const actionError = ref('')
const deleteError = ref('')

const confirmRollbackOpen = ref(false)
const rollbackTarget = ref<RollbackReleaseItem | null>(null)

const confirmDeleteOpen = ref(false)
const deleteMode = ref<'single' | 'batch' | 'orphans'>('single')
const deleteTargets = ref<RollbackReleaseItem[]>([])

const isBusy = computed(() => Boolean(props.disabled || props.deployBusy || actionBusy.value))

const backups = computed(() => props.releases.filter(item => !item.isActive).slice(0, 3))
const backupBytes = computed(() => backups.value.reduce((sum, item) => sum + item.sizeBytes, 0))

watch(backups, (list) => {
  const allowedIds = new Set(list.filter(item => !item.isActive && item.canDelete).map(item => item.releaseId))
  selectedIds.value = selectedIds.value.filter(id => allowedIds.has(id))
}, { deep: true })

const selecting = ref(false)
const canSelect = computed(() => backups.value.some(item => item.canDelete))
const selectedSet = computed(() => new Set(selectedIds.value))
const hasOrphans = computed(() => props.summary.orphanHostCount + props.summary.orphanWebCount > 0)

const selectedItems = computed(() =>
  backups.value.filter(item => selectedSet.value.has(item.releaseId)),
)

const selectedBytes = computed(() =>
  selectedItems.value.reduce((sum, item) => sum + (item.sizeBytes || 0), 0),
)

/** 只在有可执行的批量操作时显示，避免常驻一排禁用按钮。 */
const showToolbar = computed(() =>
  props.manageBackups && (selecting.value || canSelect.value),
)

function releaseStatus(item: RollbackReleaseItem): { label: string, tone: 'warn' } | null {
  if (item.compat.compatible)
    return item.compat.outdated ? { label: '客户端版本不同', tone: 'warn' } : null
  return { label: item.compat.outdated ? '不兼容' : '无法校验', tone: 'warn' }
}

function formatBytes(bytes: number): string {
  const value = Math.max(0, Number(bytes) || 0)
  if (value < 1024)
    return `${value} B`
  if (value < 1024 * 1024)
    return `${(value / 1024).toFixed(1)} KB`
  if (value < 1024 * 1024 * 1024)
    return `${(value / (1024 * 1024)).toFixed(1)} MB`
  return `${(value / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

function formatReleaseTime(ms: number): string {
  if (!ms)
    return '-'
  const date = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function toggleItemSelected(releaseId: string, checked: boolean): void {
  const next = new Set(selectedIds.value)
  if (checked)
    next.add(releaseId)
  else
    next.delete(releaseId)
  selectedIds.value = [...next]
}

function toggleSelecting(): void {
  selecting.value = !selecting.value
  if (!selecting.value) clearSelection()
}

function clearSelection(): void {
  selectedIds.value = []
}

function rollbackDisabledReason(item: RollbackReleaseItem): string {
  if (props.deployBusy || props.disabled)
    return '当前已有更新或部署任务正在运行'
  if (!props.applySupported)
    return props.applyUnsupportedReason || '当前运行模式不支持网页内回滚'
  if (!item.compat.compatible)
    return item.compat.reasons.join('；') || '与当前运行环境不兼容'
  return ''
}

function requestRollback(item: RollbackReleaseItem): void {
  if (isBusy.value || !item.canRollback)
    return
  actionError.value = ''
  rollbackTarget.value = item
  confirmRollbackOpen.value = true
}

function requestDeleteSingle(item: RollbackReleaseItem): void {
  if (isBusy.value || !item.canDelete)
    return
  deleteError.value = ''
  deleteMode.value = 'single'
  deleteTargets.value = [item]
  confirmDeleteOpen.value = true
}

function requestBatchDelete(): void {
  if (isBusy.value || selectedItems.value.length === 0)
    return
  deleteError.value = ''
  deleteMode.value = 'batch'
  deleteTargets.value = [...selectedItems.value]
  confirmDeleteOpen.value = true
}

function requestCleanOrphans(): void {
  if (isBusy.value || !hasOrphans.value)
    return
  deleteError.value = ''
  deleteMode.value = 'orphans'
  deleteTargets.value = []
  confirmDeleteOpen.value = true
}

const rollbackConfirmMessage = computed(() => {
  const item = rollbackTarget.value
  if (!item)
    return ''
  const label = item.shortCommit || item.releaseId
  const webNote = item.pairedWebReleaseId ? '并同步切换对应前端页面，' : ''
  return `确定回滚到 ${label}（${formatReleaseTime(item.createdAt)}）吗？${webNote}切换期间挂机中的游戏连接保持在线，不会回滚账号数据或已发生的真实消耗。`
})

const deleteConfirmTitle = computed(() => {
  if (deleteMode.value === 'orphans')
    return '清理冗余备份文件'
  if (deleteMode.value === 'batch')
    return `批量删除 ${deleteTargets.value.length} 个历史版本`
  return '删除历史版本备份'
})

const deleteConfirmMessage = computed(() => {
  if (deleteMode.value === 'orphans') {
    return `确定清理未关联的冗余文件（旧版连接服务 ${props.summary.orphanHostCount} 个、旧网页端 ${props.summary.orphanWebCount} 个）吗？将永久删除对应 releases 目录，预计释放 ${formatBytes(props.summary.orphanSizeBytes)} 磁盘空间。`
  }
  const bytes = deleteTargets.value.reduce((sum, item) => sum + (item.sizeBytes || 0), 0)
  if (deleteMode.value === 'batch') {
    return `确定永久删除选中的 ${deleteTargets.value.length} 个历史版本及其独享的前端备份文件吗？预计释放 ${formatBytes(bytes)} 磁盘空间，删除后不可恢复。`
  }
  const target = deleteTargets.value[0]
  if (!target)
    return ''
  return `确定永久删除版本 ${target.shortCommit || target.releaseId} 及其对应的 releases 备份文件吗？预计释放 ${formatBytes(target.sizeBytes)} 磁盘空间。`
})

async function confirmRollback(): Promise<void> {
  const item = rollbackTarget.value
  if (!item || isBusy.value || !item.canRollback)
    return
  actionBusy.value = true
  actionError.value = ''
  try {
    const { data } = await api.post('/api/system/update/rollback', { releaseId: item.releaseId }, requestConfig)
    if (!data?.ok)
      throw new Error(getApiErrorMessage(data, '启动回滚失败'))
    if (data.data?.status)
      emit('statusUpdated', data.data.status)
    confirmRollbackOpen.value = false
    rollbackTarget.value = null
    toast.info('已在后台开始回滚，切换期间游戏连接保持在线')
  }
  catch (e) {
    actionError.value = getApiErrorMessage(e, '启动回滚失败')
    confirmRollbackOpen.value = false
  }
  finally {
    actionBusy.value = false
  }
}

async function confirmDelete(): Promise<void> {
  if (!props.manageBackups || isBusy.value)
    return
  actionBusy.value = true
  deleteError.value = ''
  try {
    const payload = deleteMode.value === 'orphans'
      ? { releaseIds: [], cleanOrphans: true }
      : { releaseIds: deleteTargets.value.map(item => item.releaseId), cleanOrphans: false }
    const { data } = await api.post('/api/system/update/releases/delete', payload, requestConfig)
    if (!data?.ok)
      throw new Error(getApiErrorMessage(data, '删除历史版本失败'))

    const deletedSet = new Set<string>(data.data?.deletedReleaseIds || [])
    selectedIds.value = selectedIds.value.filter(id => !deletedSet.has(id))
    if (data.data?.status)
      emit('statusUpdated', data.data.status)
    confirmDeleteOpen.value = false
    deleteTargets.value = []
    const freed = Number(data.data?.freedBytes) || 0
    toast.success(`已清理备份文件，释放 ${formatBytes(freed)} 磁盘空间`)
  }
  catch (e) {
    deleteError.value = getApiErrorMessage(e, '删除历史版本失败')
  }
  finally {
    actionBusy.value = false
  }
}

defineExpose({
  selectedIds,
  toggleItemSelected,
  clearSelection,
  requestRollback,
  requestDeleteSingle,
  requestBatchDelete,
  requestCleanOrphans,
  isBusy,
  confirmRollback,
  confirmDelete,
})
</script>

<template>
  <section class="rollback-panel" aria-labelledby="rollback-panel-title"><div class="rollback-panel__content">
    <header class="rollback-panel__head">
      <div class="rollback-panel__heading">
        <h5 id="rollback-panel-title" class="rollback-panel__title">
          本地版本备份
        </h5>
        <span v-if="backups.length > 0" class="rollback-panel__summary">
          {{ backups.length }} 个 · {{ formatBytes(backupBytes) }}
        </span>
      </div>

      <div v-if="showToolbar" class="rollback-panel__actions">
        <template v-if="selecting">
          <span class="rollback-panel__selection" aria-live="polite">
            已选 {{ selectedIds.length }} 项 · {{ formatBytes(selectedBytes) }}
          </span>
          <NButton size="medium" type="primary" secondary class="panel-multiselect-action toolbar-control" :disabled="isBusy || selectedIds.length === 0" @click="requestBatchDelete">
            <span class="i-carbon-trash-can" aria-hidden="true" />
            <span>清理</span>
          </NButton>
        </template>
        <span v-if="canSelect || selecting" class="layout-flex-spacer" aria-hidden="true" />
        <NButton
          v-if="canSelect || selecting"
          class="panel-multiselect-toggle toolbar-control"
          size="medium"
          :type="selecting ? 'default' : 'primary'"
          :secondary="!selecting"
          :disabled="isBusy"
          :aria-pressed="selecting"
          :aria-label="selecting ? '取消多选' : '多选'"
          @click="toggleSelecting"
        >
          <span class="i-carbon-checkbox-checked" aria-hidden="true" />
          <span class="panel-multiselect-toggle__label">{{ selecting ? '取消' : '多选' }}</span>
        </NButton>
      </div>
    </header>
    <hr class="border-0 border-t border-[var(--ui-border)]">

    <div v-if="backups.length === 0" class="rollback-empty">无</div>

    <div
      v-else
      class="release-list"
      role="list"
      aria-label="历史版本"
    >
      <div
        v-for="item in backups"
        :key="item.releaseId"
        class="release-item"
        :class="{
          'release-item--selected': selectedSet.has(item.releaseId),
          'release-item--outdated': item.compat.outdated,
        }"
        role="listitem"
      >
        <button
          v-if="selecting && item.canDelete"
          type="button"
          class="release-item__select"
          :disabled="isBusy"
          :aria-label="`选择版本 ${item.shortCommit || item.releaseId}`"
          :aria-pressed="selectedSet.has(item.releaseId)"
          @click="toggleItemSelected(item.releaseId, !selectedSet.has(item.releaseId))"
        />

        <div class="release-item__body">
          <div class="release-item__subject" :title="item.commitSubject || item.releaseId">
            {{ item.commitSubject || item.releaseId }}
          </div>
          <div class="release-item__meta">
            <code class="release-item__sha ui-text-tiny-12 font-mono" :title="item.pairedWebReleaseId ? '含对应前端页面' : undefined">{{ item.shortCommit || 'local' }}</code>
            <span>{{ formatReleaseTime(item.createdAt) }}</span>
            <span aria-hidden="true">·</span>
            <span>{{ formatBytes(item.sizeBytes) }}</span>
            <span
              v-if="releaseStatus(item)"
              class="release-badge"
              :class="`release-badge--${releaseStatus(item)!.tone}`"
            >
              {{ releaseStatus(item)!.label }}
            </span>
          </div>
          <div v-if="item.compat.reasons.length" class="release-item__reason">
            {{ item.compat.reasons.join(' · ') }}
          </div>
        </div>

        <div class="release-item__actions" :class="{ invisible: selecting }">
          <BaseButton
            variant="secondary"
            size="sm"
            :disabled="isBusy || !item.canRollback"
            :title="rollbackDisabledReason(item) || `回滚到 ${item.shortCommit || item.releaseId}`"
            @click="requestRollback(item)"
          >
            回滚
          </BaseButton>
          <BaseButton
            v-if="manageBackups"
            variant="ghost"
            size="sm"
            class="release-item__delete"
            :disabled="isBusy || !item.canDelete"
            :title="`删除 ${item.shortCommit || item.releaseId} 的备份`"
            :aria-label="`删除版本 ${item.shortCommit || item.releaseId}`"
            @click="requestDeleteSingle(item)"
          >
            <span class="i-carbon-trash-can" aria-hidden="true" />
          </BaseButton>
        </div>
      </div>
    </div>

    <div v-if="actionError" role="alert" class="rollback-panel__error">
      {{ actionError }}
    </div>

    <ConfirmModal
      :show="confirmRollbackOpen"
      :loading="actionBusy"
      title="确认版本回滚"
      compact
      :message="rollbackConfirmMessage"
      confirm-text="确认"
      type="primary"
      @close="!actionBusy && (confirmRollbackOpen = false)"
      @cancel="!actionBusy && (confirmRollbackOpen = false)"
      @confirm="confirmRollback"
    />

    <ConfirmModal
      :show="confirmDeleteOpen"
      :loading="actionBusy"
      :title="deleteConfirmTitle"
      :message="deleteConfirmMessage"
      confirm-text="确认删除"
      type="danger"
      @close="!actionBusy && (confirmDeleteOpen = false)"
      @cancel="!actionBusy && (confirmDeleteOpen = false)"
      @confirm="confirmDelete"
    >
      <p v-if="deleteError" role="alert" class="rollback-panel__error">
        {{ deleteError }}
      </p>
    </ConfirmModal>
  </div></section>
</template>

<style scoped>
.rollback-panel__content {
  display: grid;
  grid-template-columns: var(--ui-settings-space) minmax(0, 1fr) var(--ui-settings-space);
  gap: 12px;
  column-gap: 0;
  padding-block: var(--ui-settings-space);
}

.rollback-panel__content > * {
  grid-column: 1 / -1;
}
.rollback-panel__content > :is(header, .rollback-empty, .release-list, .rollback-panel__error) {
  grid-column: 2;
}

.rollback-panel {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 12px;
}

/* 与左侧「当前版本」同一套标题行：标题 + 摘要，右侧放操作。 */
.rollback-panel__head {
  display: flex;
  min-height: 32px;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
}

.rollback-panel__heading {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 8px;
}

.rollback-panel__title {
  color: var(--ui-ink);
  font-size: var(--ui-font-size-medium-14);
  font-weight: var(--fw-600);
  line-height: 20px;
  white-space: nowrap;
}

.rollback-panel__summary {
  padding: 1px 8px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  background: var(--ui-surface-soft);
  color: var(--ui-muted);
  font-size: var(--ui-font-size-tiny-11);
  font-weight: var(--fw-500);
  line-height: 18px;
  white-space: nowrap;
}

.rollback-panel__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

.rollback-panel__selection {
  color: var(--ui-muted);
  font-size: var(--ui-font-size-tiny-12);
  white-space: nowrap;
}

.rollback-panel__error {
  color: var(--ui-danger);
  font-size: var(--ui-font-size-tiny-12);
}

.rollback-empty {
  color: var(--ui-muted);
  font-size: var(--ui-font-size-tiny-12);
}

.release-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.release-item {
  display: flex;
  position: relative;
  min-height: 60px;
  flex-shrink: 0;
  align-items: center;
  gap: 10px;
  padding: 9px 10px 9px 12px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-control);
  background: var(--ui-surface-soft);
  transition:
    border-color 0.15s ease,
    background-color 0.15s ease;
}

.release-item:hover {
  border-color: var(--ui-border-strong);
}

.release-item--selected,
.release-item--selected:hover {
  border-color: var(--ui-primary);
}

.release-item--outdated .release-item__subject {
  color: var(--ui-muted);
}

.release-item__select {
  position: absolute;
  z-index: 1;
  inset: 0;
  border-radius: inherit;
  cursor: pointer;
}

.release-item__select:focus-visible {
  outline: 2px solid var(--ui-primary);
  outline-offset: -3px;
}

.release-item__body {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  gap: 3px;
}

.release-item__subject {
  overflow: hidden;
  color: var(--ui-ink);
  font-size: var(--ui-font-size-small-13);
  font-weight: var(--fw-500);
  line-height: 19px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.release-item__meta {
  display: flex;
  min-width: 0;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px 6px;
  color: var(--ui-muted);
  font-size: var(--ui-font-size-tiny-11);
  line-height: 17px;
}

.release-item__sha {
  color: var(--ui-primary);
  font-weight: var(--fw-600);
}

.release-badge {
  padding: 0 6px;
  border-radius: 999px;
  font-size: var(--ui-font-size-tiny-10);
  font-weight: var(--fw-600);
  line-height: 16px;
}

.release-badge--warn {
  background: var(--ui-warning-soft);
  color: var(--ui-warning);
}

.release-item__reason {
  color: var(--ui-warning);
  font-size: var(--ui-font-size-tiny-11);
  line-height: 1.45;
}

.release-item__actions {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 2px;
}

.release-item__delete {
  width: 30px;
  min-width: 30px;
  padding: 0 !important;
  color: var(--ui-muted);
}

.release-item__delete:not(:disabled):hover {
  color: var(--ui-danger);
}
</style>
