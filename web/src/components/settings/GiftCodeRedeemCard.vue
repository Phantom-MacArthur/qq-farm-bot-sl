<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import api, { getApiErrorMessage } from '@/api'
import { useAccountStore } from '@/stores/account'
import { getAccountRuntimeStatus, isAccountActive } from '@/utils/account-runtime'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'

const emit = defineEmits<{ cancel: [] }>()

const accountStore = useAccountStore()
const { accounts, currentAccountId } = storeToRefs(accountStore)

const code = ref('')
const selectedIds = ref<string[]>([])
const submitting = ref(false)
const results = ref<any[]>([])
const summary = ref('')
const error = ref('')
// 用户手动改过选择后，就不再跟随「当前账号」自动切换，避免切号把选择冲掉
const touched = ref(false)

const accountList = computed(() => (accounts.value || []) as any[])
const activeAccounts = computed(() => accountList.value.filter(acc => isAccountActive(acc)))
const selectedSet = computed(() => new Set(selectedIds.value))
const selectedCount = computed(() => selectedIds.value.length)
const activeSelectedCount = computed(() => selectedIds.value.filter(id => activeAccounts.value.some(acc => String(acc.id) === id)).length)

function nameOf(accountId: string) {
  const acc = accountList.value.find(item => String(item.id) === String(accountId))
  return acc?.name || acc?.nick || String(accountId)
}

function platformOf(accountId: string) {
  const acc = accountList.value.find(item => String(item.id) === String(accountId))
  return acc?.platform === 'wx' ? '微信' : 'QQ'
}

function runtimeText(accountId: string) {
  const acc = accountList.value.find(item => String(item.id) === String(accountId))
  if (!acc)
    return '未知'
  if (!isAccountActive(acc))
    return '离线'
  const status = getAccountRuntimeStatus(acc, Date.now())
  return status.text || '在线'
}

/** 回包能解出物品时展示「金币×100、种子×2」，解不出就退回服务端文案。 */
function formatRewardItems(items: any): string {
  if (!Array.isArray(items) || items.length === 0)
    return ''
  return items
    .map(item => `${item?.name || `物品#${item?.id ?? '?'}`}×${item?.count ?? 0}`)
    .join('、')
}

function resultText(item: any): string {
  if (item?.ok) {
    const reward = formatRewardItems(item.items)
    return reward ? `兑换成功：${reward}` : (item.message || '兑换成功')
  }
  return item.message || '兑换失败'
}

/**
 * 三种结果分开上色：成功灰、业务失败红、结果未知琥珀。
 * 「未知」不能显示成红色失败——用户会立刻重兑，可能撞上服务端的重复兑换限制。
 */
function resultTone(item: any): { icon: string, text: string } {
  if (item?.ok)
    return { icon: 'text-green-600 dark:text-green-400', text: 'text-gray-500 dark:text-gray-400' }
  if (item?.outcomeUnknown)
    return { icon: 'text-amber-600 dark:text-amber-400', text: 'text-amber-600 dark:text-amber-400' }
  return { icon: 'text-red-500 dark:text-red-400', text: 'text-red-500 dark:text-red-400' }
}

function toggle(id: string) {
  touched.value = true
  const index = selectedIds.value.indexOf(id)
  if (index >= 0)
    selectedIds.value.splice(index, 1)
  else
    selectedIds.value.push(id)
}

function selectOnline() {
  touched.value = true
  selectedIds.value = activeAccounts.value.map(acc => String(acc.id))
}

function selectCurrent() {
  touched.value = true
  const id = String(currentAccountId.value || '')
  selectedIds.value = id ? [id] : []
}

function clearSelection() {
  touched.value = true
  selectedIds.value = []
}

async function redeem() {
  const text = code.value.trim()
  if (!text) {
    error.value = '请输入口令码'
    return
  }
  if (selectedCount.value === 0) {
    error.value = '请至少选择一个账号'
    return
  }
  submitting.value = true
  error.value = ''
  summary.value = ''
  results.value = []
  try {
    const { data } = await api.post('/api/giftcode/redeem', {
      code: text,
      accountIds: selectedIds.value,
    }, { timeout: 60000 })
    if (data?.ok) {
      results.value = data.data?.results || []
      summary.value = data.message || ''
    }
    else {
      error.value = getApiErrorMessage(data, '兑换失败')
    }
  }
  catch (e: any) {
    error.value = getApiErrorMessage(e, '兑换失败')
  }
  finally {
    submitting.value = false
  }
}

onMounted(() => {
  const id = String(currentAccountId.value || '')
  if (id)
    selectedIds.value = [id]
  // 当前账号还没选出来（账号列表异步加载）时，等它到位再补一次
  if (!id) {
    const stop = watch(currentAccountId, (value) => {
      if (!touched.value && value)
        selectedIds.value = [String(value)]
      if (value)
        stop()
    })
  }
})
</script>

<template>
  <section class="flex flex-col gap-3">
    <div class="flex flex-col gap-2 rounded-lg border border-gray-100 p-3 dark:border-gray-700">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span class="ui-text-tiny-12 text-gray-500 dark:text-gray-400">
          在线 {{ activeAccounts.length }} / 共 {{ accountList.length }} 个账号，已选 {{ selectedCount }} 个
          <span v-if="selectedCount > activeSelectedCount" class="text-amber-600 dark:text-amber-400">
            （其中 {{ selectedCount - activeSelectedCount }} 个离线）
          </span>
        </span>
        <div class="flex items-center gap-2 ui-text-tiny-12">
          <button type="button" class="text-emerald-600 hover:underline disabled:opacity-40 dark:text-emerald-400" :disabled="submitting || activeAccounts.length === 0" @click="selectOnline">
            全选在线
          </button>
          <span class="text-gray-300 dark:text-gray-600">|</span>
          <button type="button" class="text-gray-600 hover:underline disabled:opacity-40 dark:text-gray-300" :disabled="submitting || !currentAccountId" @click="selectCurrent">
            仅当前账号
          </button>
          <span class="text-gray-300 dark:text-gray-600">|</span>
          <button type="button" class="text-gray-500 hover:underline disabled:opacity-40 dark:text-gray-400" :disabled="submitting || selectedCount === 0" @click="clearSelection">
            清空
          </button>
        </div>
      </div>

      <div v-if="accountList.length === 0" class="py-2 ui-text-tiny-12 text-gray-400">
        暂无账号
      </div>
      <div v-else class="flex flex-wrap gap-2">
        <button
          v-for="acc in accountList"
          :key="String(acc.id)"
          type="button"
          class="flex items-center gap-1.5 rounded-md border px-2.5 py-1 ui-text-tiny-12 transition"
          :class="selectedSet.has(String(acc.id))
            ? 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-700 dark:bg-emerald-900/25 dark:text-emerald-300'
            : 'border-gray-200 text-gray-600 hover:border-gray-300 dark:border-gray-700 dark:text-gray-300'"
          :disabled="submitting"
          @click="toggle(String(acc.id))"
        >
          <span
            class="h-1.5 w-1.5 rounded-full"
            :class="isAccountActive(acc) ? 'bg-green-500' : 'bg-gray-300 dark:bg-gray-600'"
          />
          <span class="font-medium">{{ acc.platform === 'wx' ? '微信' : 'QQ' }}</span>
          <span>{{ acc.name || acc.nick || String(acc.id) }}</span>
          <span class="ui-text-tiny-10 opacity-70">{{ runtimeText(String(acc.id)) }}</span>
        </button>
      </div>
    </div>

    <div class="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
      <BaseInput
        v-model="code"
        class="w-full"
        aria-label="口令码"
        type="text"
        placeholder="粘贴或输入游戏内发放的口令码"
        :disabled="submitting"
        @keyup.enter="redeem"
      />
      <div class="flex shrink-0 justify-end gap-2">
        <BaseButton variant="primary" size="sm" :loading="submitting" :disabled="submitting || selectedCount === 0" @click="redeem">
          确定
        </BaseButton>
        <BaseButton variant="secondary" size="sm" :disabled="submitting" @click="emit('cancel')">
          取消
        </BaseButton>
      </div>
    </div>

    <div v-if="summary" class="rounded-md bg-green-50 px-3 py-2 ui-text-tiny-12 text-green-700 dark:bg-green-900/20 dark:text-green-300">
      {{ summary }}
    </div>
    <div v-if="error" class="rounded-md bg-red-50 px-3 py-2 ui-text-tiny-12 text-red-600 dark:bg-red-900/20 dark:text-red-300">
      {{ error }}
    </div>

    <div v-if="results.length" class="divide-y rounded-md border border-gray-100 dark:divide-gray-700 dark:border-gray-700">
      <div v-for="item in results" :key="String(item.accountId)" class="flex items-start gap-2 px-3 py-1.5 ui-text-tiny-12">
        <span :class="resultTone(item).icon" class="shrink-0 pt-0.5">
          {{ item.ok ? '✔' : (item.outcomeUnknown ? '?' : '✘') }}
        </span>
        <span class="shrink-0 font-medium text-gray-700 dark:text-gray-200">
          {{ platformOf(String(item.accountId)) }} {{ nameOf(String(item.accountId)) }}
        </span>
        <span class="min-w-0 flex-1 break-words" :class="resultTone(item).text">
          {{ resultText(item) }}
        </span>
      </div>
    </div>
  </section>
</template>
