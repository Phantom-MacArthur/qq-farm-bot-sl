<script setup lang="ts">
import { NSwitch } from 'naive-ui/es/switch'
import SettingsPanel from '@/components/settings/SettingsPanel.vue'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import ConfirmModal from '@/components/ConfirmModal.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseTextarea from '@/components/ui/BaseTextarea.vue'
import { useToastStore } from '@/stores/toast'

interface DetectedSource {
  id: 'qq' | 'wx'
  platform: 'qq' | 'wx'
  label: string
  clientVersion: string
  packageVersion?: string
  settingsFile: string
  detectedAtMs: number
  cdnServer: string
  bundleVers: Record<string, string>
}

interface SyncSummary {
  configsUpdated: number
  updatedConfigFiles: string[]
  addedItems: number
  addedPlants: number
  addedIllustrated: number
  addedMutants: number
  addedItemNames: string[]
  imagesChecked: number
  imagesAdded: number
  imagesUpdated: number
  imagesSkipped: number
  imagesFailed: number
  mutantImagesAdded: number
  mutantImagesUpdated: number
  mutantImagesSkipped: number
  unmappedCount: number
  reloadedWorkers: number
  totalWorkers: number
}

interface GameResourceSyncStatus {
  activeCounts: {
    plants: number
    items: number
    seeds: number
    fruits: number
    illustrated: number
    mutants: number
    buffs: number
    goods: number
    images: number
    mutantImages: number
  }
  hasOverlay: boolean
  overlayFiles: {
    configs: number
    images: number
    mutantImages: number
  }
  lastSync: {
    syncedAt: number
    sourceId: string
    sourceLabel: string
    clientVersion: string
    cdnServer: string
    bundleVers: Record<string, string>
    summary: SyncSummary
  } | null
  detectedSources: DetectedSource[]
  job: {
    id: string
    status: 'running' | 'succeeded' | 'failed'
    phase: string
    progress: { current: number, total: number }
    startedAt: number
    finishedAt: number | null
    error: string
    summary: SyncSummary | null
    recentLogs: string[]
  } | null
}

const toast = useToastStore()
const loading = ref(false)
const submitting = ref(false)
const resetting = ref(false)
const confirmResetOpen = ref(false)
const actionError = ref('')
const restoreResult = ref<{ at: number, reloaded: number, restored: boolean } | null>(null)
const status = ref<GameResourceSyncStatus | null>(null)
type SourceMode = 'cache' | 'file' | 'text'
const sourceModes: { id: SourceMode, label: string }[] = [
  { id: 'cache', label: '本地缓存' },
  { id: 'file', label: '从文件导入' },
  { id: 'text', label: '从文本导入' },
]
const sourceMode = ref<SourceMode>('file')
const selectedCache = ref<'qq' | 'wx' | null>(null)
const selectedSource = computed(() => sourceMode.value === 'cache' ? selectedCache.value : 'settings')
const sourceTouched = ref(false)
const fileSettingsText = ref('')
const pastedSettingsText = ref('')
const settingsText = computed(() => sourceMode.value === 'file' ? fileSettingsText.value : pastedSettingsText.value)
const loadedFileName = ref('')
const forceAllImages = ref(false)
const fileInputRef = ref<HTMLInputElement | null>(null)
const dragOver = ref(false)

/** QQ Windows 客户端缓存小游戏包的目录；资源管理器地址栏可直接打开含 %APPDATA% 的路径。 */
const QQ_SETTINGS_DIR = '%APPDATA%\\QQEX\\miniapp\\temps\\miniapp_src'
const QQ_SETTINGS_HINT = `${QQ_SETTINGS_DIR}\\1112386029_…\\src\\settings.*.json`

let active = true
let pollTimer: ReturnType<typeof setTimeout> | null = null

function clearPollTimer() {
  if (pollTimer) {
    clearTimeout(pollTimer)
    pollTimer = null
  }
}

function schedulePollIfRunning() {
  clearPollTimer()
  if (!active || status.value?.job?.status !== 'running')
    return
  pollTimer = setTimeout(async () => {
    pollTimer = null
    if (!active)
      return
    const prevId = status.value?.job?.id
    await loadStatus({ silent: true })
    const job = status.value?.job
    if (job && job.id === prevId && job.status === 'failed')
      toast.error(job.error || '官方资源同步失败')
  }, 1000)
}

function syncDefaultSourceSelection(next: GameResourceSyncStatus) {
  if (!sourceTouched.value)
    sourceMode.value = next.detectedSources.length ? 'cache' : 'file'
  if (!next.detectedSources.some(source => source.id === selectedCache.value))
    selectedCache.value = next.detectedSources[0]?.id ?? null
}

async function loadStatus(options: { silent?: boolean } = {}) {
  if (!options.silent) {
    loading.value = true
    actionError.value = ''
  }
  try {
    const requestConfig = { skipErrorToast: true, timeout: 20_000 } as const
    const { data } = options.silent
      ? await api.get('/api/system/game-resources/status', requestConfig)
      : await api.post('/api/system/game-resources/scan', {}, requestConfig)
    if (!data?.ok || !data.data)
      throw new Error(getApiErrorMessage(data, '获取资源同步状态失败'))
    status.value = data.data
    syncDefaultSourceSelection(data.data)
    schedulePollIfRunning()
  }
  catch (e: any) {
    if (!options.silent)
      actionError.value = getApiErrorMessage(e, '获取资源同步状态失败')
  }
  finally {
    if (!options.silent)
      loading.value = false
  }
}

const isBusy = computed(() => status.value?.job?.status === 'running' || submitting.value || resetting.value)

function selectSourceMode(mode: SourceMode) {
  sourceTouched.value = true
  sourceMode.value = mode
  actionError.value = ''
  if (mode === 'cache' && !loading.value)
    void loadStatus()
}

function triggerFilePick() {
  fileInputRef.value?.click()
}

async function loadSettingsFile(file: File) {
  try {
    if (file.size > 128 * 1024)
      throw new Error('所选文件超过 128KB，请确认是否为官方 settings.*.json')
    fileSettingsText.value = await file.text()
    loadedFileName.value = file.name
    actionError.value = ''
  }
  catch (e: any) {
    actionError.value = getApiErrorMessage(e, '读取文件失败')
  }
}

async function handleFileSelected(event: Event) {
  const input = event.target as HTMLInputElement | null
  const file = input?.files?.[0]
  if (input)
    input.value = ''
  if (file)
    await loadSettingsFile(file)
}

async function handleDrop(event: DragEvent) {
  dragOver.value = false
  if (isBusy.value)
    return
  const file = event.dataTransfer?.files?.[0]
  if (file)
    await loadSettingsFile(file)
}

function clearLoadedSettings() {
  fileSettingsText.value = ''
  loadedFileName.value = ''
}

async function copyQqSettingsDir() {
  const text = QQ_SETTINGS_DIR
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
    }
    else {
      const area = document.createElement('textarea')
      area.value = text
      area.setAttribute('readonly', '')
      area.style.position = 'fixed'
      area.style.opacity = '0'
      document.body.appendChild(area)
      area.select()
      const copied = document.execCommand('copy')
      document.body.removeChild(area)
      if (!copied)
        throw new Error('copy failed')
    }
    toast.success('已复制目录，可粘贴到资源管理器地址栏打开')
  }
  catch {
    toast.warning(`复制失败，请手动复制：${text}`)
  }
}

const parsedPreview = computed(() => {
  const raw = settingsText.value.trim()
  if (!raw)
    return { valid: false, message: '', mainscene: '', bundleCount: 0 }
  try {
    const obj = JSON.parse(raw)
    const assets = obj?.assets && typeof obj.assets === 'object' ? obj.assets : obj
    const bundleVers = assets?.bundleVers
    if (!bundleVers || typeof bundleVers !== 'object' || !bundleVers.mainscene)
      return { valid: false, message: '缺少 assets.bundleVers.mainscene 字段', mainscene: '', bundleCount: 0 }
    return {
      valid: true,
      message: '',
      mainscene: String(bundleVers.mainscene),
      bundleCount: Object.keys(bundleVers).length,
    }
  }
  catch {
    return { valid: false, message: 'JSON 格式无效，请粘贴完整 settings.*.json 内容', mainscene: '', bundleCount: 0 }
  }
})

const canStartSync = computed(() => {
  if (isBusy.value || loading.value)
    return false
  if (selectedSource.value === 'settings')
    return parsedPreview.value.valid
  return Boolean(status.value?.detectedSources.some(s => s.id === selectedSource.value))
})

async function handleStartSync() {
  if (!canStartSync.value)
    return
  submitting.value = true
  actionError.value = ''
  try {
    const payload = {
      sourceMode: selectedSource.value,
      ...(selectedSource.value === 'settings' ? { settingsJson: settingsText.value.trim() } : {}),
      forceAllImages: forceAllImages.value,
    }
    const { data } = await api.post('/api/system/game-resources/sync', payload, { skipErrorToast: true, timeout: 30_000 } as any)
    if (!data?.ok)
      throw new Error(getApiErrorMessage(data, '启动官方资源同步失败'))
    status.value = data.data
    restoreResult.value = null
    schedulePollIfRunning()
    toast.info('已启动官方资源同步任务')
  }
  catch (e: any) {
    actionError.value = getApiErrorMessage(e, '启动官方资源同步失败')
  }
  finally {
    submitting.value = false
  }
}

async function handleConfirmReset() {
  if (!status.value || loading.value || isBusy.value)
    return
  const restored = status.value.hasOverlay
  resetting.value = true
  actionError.value = ''
  try {
    const { data } = await api.post('/api/system/game-resources/reset', {}, { skipErrorToast: true, timeout: 30_000 } as any)
    if (!data?.ok)
      throw new Error(getApiErrorMessage(data, '恢复内置资源失败'))
    status.value = data.data.status
    confirmResetOpen.value = false
    const reloaded = Number(data.data?.reload?.reloadedWorkers) || 0
    restoreResult.value = { at: Date.now(), reloaded, restored }
  }
  catch (e: any) {
    actionError.value = getApiErrorMessage(e, '恢复内置资源失败')
  }
  finally {
    resetting.value = false
  }
}

const activeSourceLabel = computed(() => {
  const current = status.value
  return current?.hasOverlay ? current.lastSync?.sourceLabel || '官方资源' : '内置资源'
})

const progressPercent = computed(() => {
  const prog = status.value?.job?.progress
  if (!prog || prog.total <= 0)
    return 0
  return Math.min(100, Math.round((prog.current / prog.total) * 100))
})

function formatSyncTime(ms: number | null | undefined): string {
  if (!ms)
    return '未同步'
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

function formatSummaryLine(summary: SyncSummary): string {
  const parts = [
    `配置更新 ${summary.configsUpdated} 份`,
    `新增作物 ${summary.addedPlants} / 物品 ${summary.addedItems} / 图鉴 ${summary.addedIllustrated}`,
    `图标 +${summary.imagesAdded} / 更新 ${summary.imagesUpdated} / 跳过 ${summary.imagesSkipped}`,
    `变异贴图 +${summary.mutantImagesAdded} / 更新 ${summary.mutantImagesUpdated}`,
  ]
  if (summary.imagesFailed > 0)
    parts.push(`失败 ${summary.imagesFailed}`)
  parts.push(`已热重载 ${summary.reloadedWorkers} 个账号`)
  return parts.join(' · ')
}

onMounted(() => {
  void loadStatus()
})

onBeforeUnmount(() => {
  active = false
  clearPollTimer()
})
</script>

<template>
  <SettingsPanel class="settings-panel--solid resource-sync-panel" aria-label="资源同步" end-space>
    <div class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 ui-text-medium-14">
      <span class="text-[var(--ui-muted)]">当前资源</span>
      <span v-if="status" class="inline-flex rounded-lg bg-[var(--ui-surface-soft)] px-2 py-1">{{ activeSourceLabel }}</span>
      <span v-if="status" class="ui-text-tiny-12 text-[var(--ui-muted)] tabular-nums">
        （植物 {{ status.activeCounts.plants }}
        · 物品 {{ status.activeCounts.items }}
        · 图鉴 {{ status.activeCounts.illustrated }}
        · 图标 {{ status.activeCounts.images }}）
      </span>
    </div>
    <span class="layout-flex-spacer" aria-hidden="true" />
    <div class="flex shrink-0 items-center gap-2">
      <BaseButton
        variant="secondary"
        size="sm"
        :loading="resetting && !confirmResetOpen"
        :disabled="!status || isBusy || loading"
        @click="status?.hasOverlay ? (confirmResetOpen = true) : handleConfirmReset()"
      >
        <template #icon><span class="i-carbon-reset" aria-hidden="true" /></template>
        恢复内置
      </BaseButton>
      <BaseButton
        variant="primary"
        size="sm"
        :loading="submitting || status?.job?.status === 'running'"
        :disabled="!canStartSync"
        @click="handleStartSync"
      >
        <template #icon>
          <span class="i-carbon-cloud-download" aria-hidden="true" />
        </template>
        同步资源
      </BaseButton>
    </div>
    <template #body>
      <p v-if="loading && !status" role="status" aria-label="正在读取资源状态" class="ui-text-medium-14 text-[var(--ui-muted)]">
        <span class="ui-loading-ring" aria-hidden="true" />
      </p>
      <div v-else-if="status" class="sync-workspace">
        <div class="sync-options">
          <div class="sync-sources" role="group" aria-label="选择同步来源">
            <span class="ui-text-medium-14 text-[var(--ui-muted)]">选择来源</span>
            <BaseButton
              v-for="mode in sourceModes"
              :key="mode.id"
              size="sm"
              :variant="sourceMode === mode.id ? 'soft-success' : 'secondary'"
              :aria-pressed="sourceMode === mode.id"
              :disabled="isBusy"
              @click="selectSourceMode(mode.id)"
            >
              {{ mode.label }}
            </BaseButton>
          </div>
          <div class="sync-force-toggle" title="默认只拉取新增或变更的图标与变异贴图">
            <NSwitch v-model:value="forceAllImages" size="small" :disabled="isBusy" aria-label="重新校验全部图标" />
            <span>重新校验全部图标</span>
          </div>
        </div>

        <div v-if="sourceMode === 'cache'" class="sync-sources" role="group" aria-label="选择本地缓存">
          <BaseButton
            v-for="src in status.detectedSources"
            :key="src.id"
            size="sm"
            :variant="selectedCache === src.id ? 'outline' : 'secondary'"
            class="sync-cache-option"
            :aria-pressed="selectedCache === src.id"
            :disabled="isBusy"
            :title="`mainscene@${src.bundleVers.mainscene}`"
            @click="selectedCache = src.id"
          >
            {{ src.label }}
          </BaseButton>
          <p v-if="!status.detectedSources.length" class="ui-text-medium-14 text-[var(--ui-muted)]">暂无可用的本地缓存</p>
        </div>

        <div v-else-if="sourceMode === 'file'" class="sync-import">
          <input
            ref="fileInputRef"
            type="file"
            accept=".json,application/json"
            class="hidden"
            @change="handleFileSelected"
          >
          <!-- 选择或拖入官方 settings.*.json；载入后显示解析结果。 -->
          <div
            class="sync-drop"
            :class="{ 'is-over': dragOver, 'is-loaded': parsedPreview.valid, 'is-invalid': !parsedPreview.valid && !!parsedPreview.message }"
            @dragenter.prevent="dragOver = true"
            @dragover.prevent="dragOver = true"
            @dragleave.prevent="dragOver = false"
            @drop.prevent="handleDrop"
          >
            <div class="sync-drop__content">
              <span class="sync-drop__icon" :class="parsedPreview.valid ? 'i-carbon-document-tasks' : 'i-carbon-document-import'" aria-hidden="true" />
              <div class="sync-drop__text">
                <template v-if="parsedPreview.valid">
                  <strong>{{ loadedFileName || '已选择的文件' }}</strong>
                  <small>mainscene@{{ parsedPreview.mainscene }} · {{ parsedPreview.bundleCount }} 个资源包</small>
                </template>
                <template v-else-if="parsedPreview.message">
                  <strong>{{ loadedFileName || '所选文件' }}无法识别</strong>
                  <small class="is-warn">{{ parsedPreview.message }}</small>
                </template>
                <template v-else>
                  <strong>选择或拖入 settings.*.json</strong>
                  <small>官方小游戏包里的资源清单，不超过 128KB</small>
                </template>
              </div>
              <BaseButton size="sm" variant="secondary" :disabled="isBusy" @click="triggerFilePick">
                {{ settingsText.trim() ? '重新选择' : '选择文件' }}
              </BaseButton>
              <BaseButton v-if="settingsText.trim()" size="sm" variant="text" :disabled="isBusy" @click="clearLoadedSettings">
                清除
              </BaseButton>
            </div>
          </div>

          <div class="sync-locate">
            <span>在装有 QQ 的 Windows 电脑上，文件位于</span>
            <code>{{ QQ_SETTINGS_HINT }}</code>
            <button type="button" class="sync-link" @click="copyQqSettingsDir">
              复制目录
            </button>
          </div>

        </div>

        <div v-else class="sync-import">
          <BaseTextarea
            v-model="pastedSettingsText"
            :rows="4"
            :disabled="isBusy"
            aria-label="资源清单 JSON"
            placeholder="把 settings.*.json 的完整内容粘贴到这里"
            class="ui-text-tiny-12 font-mono"
          />
          <p v-if="parsedPreview.valid" class="ui-text-tiny-12 text-[var(--ui-muted)]">
            mainscene@{{ parsedPreview.mainscene }} · {{ parsedPreview.bundleCount }} 个资源包
          </p>
          <p v-else-if="parsedPreview.message" role="status" class="ui-text-tiny-12 text-[var(--ui-warning)]">
            {{ parsedPreview.message }}
          </p>
        </div>

        <div
          v-if="status.job"
          class="sync-job"
          :class="`sync-job--${status.job.status}`"
          role="status"
        >
          <div class="sync-job__head">
            <span
              v-if="status.job.status === 'running'"
              class="sync-job__icon ui-loading-ring"
              aria-hidden="true"
            />
            <span
              v-else-if="status.job.status === 'succeeded'"
              class="sync-job__icon i-carbon-checkmark-filled"
              aria-hidden="true"
            />
            <span v-else class="sync-job__icon i-carbon-warning-filled" aria-hidden="true" />
            <span class="min-w-0 flex-1 truncate font-semibold">
              {{ status.job.phase }}
            </span>
            <span v-if="status.job.progress.total > 0" class="sync-job__progress-text">
              {{ status.job.progress.current }} / {{ status.job.progress.total }}
            </span>
          </div>
          <div v-if="status.job.status === 'running' && status.job.progress.total > 0" class="sync-progress">
            <div class="sync-progress__bar" :style="{ width: `${progressPercent}%` }" />
          </div>
          <div v-if="status.job.status === 'succeeded' && status.lastSync" class="sync-job__summary">
            {{ formatSyncTime(status.lastSync.syncedAt) }} 同步
          </div>
          <div v-if="status.job.summary" class="sync-job__summary">
            {{ formatSummaryLine(status.job.summary) }}
            <template v-if="status.job.summary.addedItemNames.length">
              · 新增条目：{{ status.job.summary.addedItemNames.join('、') }}
            </template>
          </div>
          <div v-if="status.job.error" class="sync-job__error">
            {{ status.job.error }}
          </div>
          <hr v-if="status.job.recentLogs.length" class="sync-job__divider">
          <pre v-if="status.job.recentLogs.length" class="sync-job__log">{{ status.job.recentLogs.slice(-6).join('\n') }}</pre>
        </div>

        <div v-else-if="restoreResult || status.lastSync" class="sync-job sync-job--succeeded" role="status">
          <div class="sync-job__head">
            <span class="sync-job__icon i-carbon-checkmark-filled" aria-hidden="true" />
            <span class="font-semibold">{{ restoreResult ? (restoreResult.restored ? '已恢复内置资源' : '已重新加载内置资源') : '官方资源同步完成' }}</span>
          </div>
          <div v-if="restoreResult" class="sync-job__summary">
            {{ formatSyncTime(restoreResult.at) }} {{ restoreResult.restored ? '恢复' : '重新加载' }} · 已热重载 {{ restoreResult.reloaded }} 个账号
          </div>
          <div v-else-if="status.lastSync" class="sync-job__summary">
            {{ formatSyncTime(status.lastSync.syncedAt) }} 同步 · {{ formatSummaryLine(status.lastSync.summary) }}
            <span v-if="status.lastSync.summary.addedItemNames.length">
              · 新增条目：{{ status.lastSync.summary.addedItemNames.join('、') }}
            </span>
          </div>
        </div>

        <ConfirmModal
          :show="confirmResetOpen"
          :loading="resetting"
          title="恢复为内置资源？"
          type="danger"
          confirm-text="恢复内置"
          message="将删除运行目录中同步的官方配置与图标覆盖层，并立即热重载恢复为版本内置资源，不影响 Git 仓库与账号数据。"
          @confirm="handleConfirmReset"
          @cancel="confirmResetOpen = false"
        />
      </div>
      <p v-if="actionError" role="alert" class="ui-text-tiny-12 text-red-600 dark:text-red-400">{{ actionError }}</p>
    </template>
  </SettingsPanel>
</template>

<style scoped>
.resource-sync-panel :deep(.settings-panel__body) > p {
  padding-inline: var(--ui-settings-space);
}

.resource-sync-panel :deep(.settings-panel__body) > p:first-child {
  padding-block-start: var(--ui-settings-space);
}

.sync-workspace {
  display: grid;
  grid-template-columns: var(--ui-settings-space) minmax(0, 1fr) var(--ui-settings-space);
  row-gap: 12px;
  padding-block-start: var(--ui-settings-space);
}
.sync-workspace > :not(.sync-job) {
  grid-column: 2;
}
.sync-workspace > .sync-job {
  grid-column: 1 / -1;
}
.sync-job > :not(.sync-job__divider) {
  padding-inline: var(--ui-settings-space);
}

.sync-options,
.sync-sources {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
}
.sync-options {
  justify-content: space-between;
}

.sync-cache-option[aria-pressed="true"] {
  --n-color: transparent !important;
  --n-color-hover: transparent !important;
  --n-color-pressed: transparent !important;
  --n-color-focus: transparent !important;
  --n-border: 1px solid var(--ui-primary) !important;
  --n-border-hover: var(--n-border) !important;
  --n-border-pressed: var(--n-border) !important;
  --n-border-focus: var(--n-border) !important;
  --n-text-color: var(--ui-ink) !important;
  --n-text-color-hover: var(--ui-ink) !important;
  --n-text-color-pressed: var(--ui-ink) !important;
  --n-text-color-focus: var(--ui-ink) !important;
}

.sync-link:focus-visible {
  outline: 2px solid var(--ui-primary);
  outline-offset: 2px;
}

.sync-import {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

/* 文件框：点选或拖入，载入后显示文件名与解析结果。 */
.sync-drop {
  display: flex;
  border: 1px dashed var(--ui-border-strong);
  border-radius: var(--ui-radius-control);
  background: color-mix(in srgb, var(--ui-surface-soft) 60%, transparent);
  transition:
    border-color 0.15s ease,
    background 0.15s ease;
}

.sync-drop__content {
  display: flex;
  flex: 1;
  min-width: 0;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px 12px;
  padding: 12px;
}

.sync-drop.is-over {
  border-color: var(--ui-primary);
  background: color-mix(in srgb, var(--ui-primary-soft) 55%, transparent);
}

.sync-drop.is-loaded {
  border-style: solid;
  border-color: color-mix(in srgb, var(--ui-primary) 35%, var(--ui-border));
  background: color-mix(in srgb, var(--ui-primary-soft) 40%, transparent);
}

.sync-drop.is-invalid {
  border-style: solid;
  border-color: color-mix(in srgb, var(--ui-warning) 40%, var(--ui-border));
}

.sync-drop__icon {
  flex-shrink: 0;
  color: var(--ui-muted);
  font-size: var(--ui-font-size-large-22);
}

.sync-drop.is-loaded .sync-drop__icon {
  color: var(--ui-primary);
}

.sync-drop__text {
  display: flex;
  min-width: 0;
  flex: 1 1 200px;
  flex-direction: column;
  gap: 2px;
}

.sync-drop__text strong {
  overflow: hidden;
  color: var(--ui-ink);
  font-size: var(--ui-font-size-small-13);
  font-weight: var(--fw-600);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sync-drop__text small {
  color: var(--ui-muted);
  font-size: var(--ui-font-size-tiny-12);
  font-variant-numeric: tabular-nums;
}

.sync-drop__text small.is-warn {
  color: var(--ui-warning);
}

.sync-locate {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  color: var(--ui-muted);
  font-size: var(--ui-font-size-tiny-12);
  line-height: 20px;
}

.sync-locate code {
  min-width: 0;
  color: var(--ui-ink);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: var(--ui-font-size-tiny-12);
  word-break: break-all;
}

.sync-link {
  padding: 0;
  border: 0;
  color: var(--ui-primary);
  background: transparent;
  font: inherit;
  font-size: var(--ui-font-size-tiny-12);
  cursor: pointer;
}

.sync-link:hover {
  text-decoration: underline;
}

.sync-force-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--ui-muted);
  font-size: var(--ui-font-size-tiny-12);
  cursor: pointer;
  user-select: none;
}

.sync-job {
  display: grid;
  min-width: 0;
  gap: 12px;
  border-top: 1px solid var(--ui-border);
}

.sync-job__head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-block-start: 12px;
  color: var(--ui-ink);
  font-size: var(--ui-font-size-small-13);
}

.sync-job__progress-text {
  flex-shrink: 0;
  color: var(--ui-muted);
  font-size: var(--ui-font-size-tiny-12);
  font-variant-numeric: tabular-nums;
}

.sync-job__icon {
  flex-shrink: 0;
  font-size: var(--ui-font-size-large-15);
}

.sync-job--running .sync-job__icon {
  color: var(--ui-blue);
}

.sync-job--succeeded .sync-job__icon {
  color: var(--ui-primary);
}

.sync-job--failed .sync-job__icon {
  color: var(--ui-danger);
}

.sync-progress {
  height: 4px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--ui-border);
}

.sync-progress__bar {
  height: 100%;
  background: var(--ui-blue);
  transition: width 0.25s ease;
}

.sync-job__summary {
  color: var(--ui-ink);
  font-size: var(--ui-font-size-tiny-12);
  line-height: 1.5;
}

.sync-job__error {
  color: var(--ui-danger);
  font-size: var(--ui-font-size-tiny-12);
  line-height: 1.5;
}

.sync-job__divider {
  inline-size: 100%;
  margin: 0;
  border: 0;
  border-top: 1px solid var(--ui-border);
}

.sync-job__log {
  margin: 0;
  background: transparent;
  color: var(--ui-muted);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: var(--ui-font-size-tiny-11);
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-all;
}
</style>
