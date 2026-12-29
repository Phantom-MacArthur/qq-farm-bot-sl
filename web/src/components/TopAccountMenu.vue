<script setup lang="ts">
import type { Account } from '@/stores/account'
import { storeToRefs } from 'pinia'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { useRoute } from 'vue-router'
import api, { getApiErrorMessage } from '@/api'
import AccountCareerModal from '@/components/AccountCareerModal.vue'
import AccountModal from '@/components/AccountModal.vue'
import RemarkModal from '@/components/RemarkModal.vue'
import { useAccountPresence, useReconnectRefresh } from '@/composables/useReconnectRefresh'
import { routeSpace, settingsLocation } from '@/router/menu'
import { getPlatformClass, getPlatformLabel, useAccountStore } from '@/stores/account'
import { useStatusStore } from '@/stores/status'

// 仿 origin 的 TopAccountMenu：头像 + 昵称 + 平台角标的触发器，
// 下拉内切换账号、改备注、添加账号、跳转设置管理账号。
const accountStore = useAccountStore()
const route = useRoute()
const statusStore = useStatusStore()
const { accounts, currentAccount } = storeToRefs(accountStore)
const { status } = storeToRefs(statusStore)
const presence = useAccountPresence()
const isOffline = computed(() => presence.value === 'offline')
const presenceLabel = computed(() => presence.value === 'online' ? '在线' : presence.value === 'offline' ? '离线' : '连接中')

const showAccountDropdown = ref(false)
const showAccountModal = ref(false)
const showRemarkModal = ref(false)
const showCareerModal = ref(false)
const careerLoading = ref(false)
const careerError = ref('')
const careerItems = ref<any[]>([])
const careerProfile = ref<Record<string, any>>({})
const accountToEdit = ref<any>(null)
const failedAvatars = ref(new Set<string>())

const dropdownId = useId()
const menuSurface = ref<HTMLElement | null>(null)
const triggerEl = ref<HTMLElement | null>(null)
const dropdownPos = ref({ top: 0, left: 0, width: 320, maxHeight: 420 })

function onScroll() {
  if (showAccountDropdown.value)
    updateDropdownPos()
}

function onResize() {
  if (showAccountDropdown.value)
    updateDropdownPos()
}

onMounted(() => {
  window.addEventListener('scroll', onScroll, true)
  window.addEventListener('resize', onResize)
})

onBeforeUnmount(() => {
  window.removeEventListener('scroll', onScroll, true)
  window.removeEventListener('resize', onResize)
})

const platform = computed(() => getPlatformLabel(currentAccount.value?.platform))

function cleanText(value: unknown) {
  return String(value || '').trim()
}

function liveAccountName() {
  const name = cleanText(status.value?.status?.name)
  return name && name !== '未登录' ? name : ''
}

function liveAccountAvatar() {
  return cleanText(status.value?.status?.avatarUrl || status.value?.status?.avatar)
}

function accountDisplayName(acc?: Account | null) {
  if (!acc)
    return '选择账号'

  const liveName = currentAccount.value?.id === acc.id ? liveAccountName() : ''
  const nick = cleanText(liveName || acc.nick)
  const remark = cleanText(acc.name)
  if (nick && remark && nick !== remark)
    return `${nick} (${remark})`
  if (nick)
    return nick
  if (remark)
    return remark
  // 昵称与备注都没有时给个占位名，不回退到 id：id 是内部主键，展示出来会被误读成序号
  return acc.uin ? cleanText(acc.uin) : '未命名账号'
}

// 副标题只展示真实 QQ 号（uin）。
// 微信账号的 uin 为空，不能回退到 id：id 是内部主键（"1"、"4"），拿来展示会被误读成序号。
// id 作为业务标识仍由 acc.id 直接使用，不受这里影响。
function accountSubtitle(acc?: Account | null) {
  if (!acc)
    return ''
  return cleanText(acc.uin)
}

function avatarSource(acc?: Account | null) {
  if (!acc)
    return ''
  const explicit = currentAccount.value?.id === acc.id
    ? cleanText(liveAccountAvatar() || acc.avatar)
    : cleanText(acc.avatar)
  if (explicit)
    return explicit
  const qq = cleanText(acc.uin)
  if (qq && /^\d+$/.test(qq))
    return `https://q1.qlogo.cn/g?b=qq&nk=${qq}&s=100`
  return ''
}

function avatarKey(acc?: Account | null) {
  return cleanText(acc?.id || acc?.uin || '')
}

function shouldShowAvatar(acc?: Account | null) {
  const key = avatarKey(acc)
  return !!avatarSource(acc) && !!key && !failedAvatars.value.has(key)
}

function markAvatarFailed(acc?: Account | null) {
  const key = avatarKey(acc)
  if (!key)
    return
  const next = new Set(failedAvatars.value)
  next.add(key)
  failedAvatars.value = next
}

function avatarInitial(acc?: Account | null) {
  return accountDisplayName(acc).replace(/[()（）\s]/g, '').slice(0, 1) || '账'
}

const displayName = computed(() => accountDisplayName(currentAccount.value))
const currentAvatarSrc = computed(() => avatarSource(currentAccount.value))
const currentSubtitle = computed(() => accountSubtitle(currentAccount.value))

async function openDropdown() {
  updateDropdownPos()
  showAccountDropdown.value = true
  await nextTick()
  updateDropdownPos()
  menuSurface.value?.querySelector<HTMLElement>('button')?.focus()
}

function closeDropdown() {
  showAccountDropdown.value = false
  triggerEl.value?.focus()
}

function toggleDropdown() {
  if (showAccountDropdown.value) {
    closeDropdown()
    return
  }
  openDropdown()
}

function updateDropdownPos() {
  const el = triggerEl.value
  if (!el)
    return

  const rect = el.getBoundingClientRect()
  const viewportGap = 8
  const width = Math.min(320, window.innerWidth - viewportGap * 2)
  const left = Math.min(
    Math.max(viewportGap, rect.right - width),
    window.innerWidth - width - viewportGap,
  )

  const top = Math.min(rect.bottom + viewportGap, Math.max(viewportGap, window.innerHeight - 160))
  dropdownPos.value = {
    top,
    maxHeight: Math.max(0, window.innerHeight - top - viewportGap),
    left,
    width,
  }
}

function onMenuFocusout(event: FocusEvent) {
  const next = event.relatedTarget as Node | null
  if (!menuSurface.value?.contains(next) && !triggerEl.value?.contains(next))
    showAccountDropdown.value = false
}

function selectAccount(acc: any) {
  accountStore.setCurrentAccount(acc)
  closeDropdown()
}

function openAddAccount() {
  accountToEdit.value = null
  showAccountModal.value = true
  closeDropdown()
}

function openRemarkModal(acc: any) {
  accountToEdit.value = acc
  showRemarkModal.value = true
  closeDropdown()
}

async function handleAccountSaved() {
  await accountStore.fetchAccounts()
  showAccountModal.value = false
  showRemarkModal.value = false
  accountToEdit.value = null
}

// 角色生涯：仿 origin，从顶栏账号菜单进入；数据走 /api/career（后端已移植）。
let careerRevision = 0
async function loadCareer() {
  const accountId = cleanText(currentAccount.value?.id)
  if (!accountId || isOffline.value)
    return
  const revision = ++careerRevision
  careerLoading.value = true
  careerError.value = ''
  try {
    const { data } = await api.get('/api/career', {
      headers: { 'x-account-id': accountId },
      skipErrorToast: true,
    } as any)
    if (revision !== careerRevision)
      return
    if (!data?.ok)
      throw new Error(getApiErrorMessage(data, '生涯记录读取失败'))
    careerProfile.value = data.data || {}
    careerItems.value = data.data?.items || []
  }
  catch (error) {
    if (revision === careerRevision)
      careerError.value = getApiErrorMessage(error, '生涯记录读取失败')
  }
  finally {
    if (revision === careerRevision)
      careerLoading.value = false
  }
}

watch(() => currentAccount.value?.id, () => {
  careerRevision++
  careerLoading.value = false
  careerError.value = ''
  careerItems.value = []
  careerProfile.value = {}
  if (showCareerModal.value)
    void loadCareer()
})
useReconnectRefresh(() => {
  if (showCareerModal.value)
    void loadCareer()
})

function openCareer() {
  if (!currentAccount.value)
    return
  closeDropdown()
  showCareerModal.value = true
  loadCareer()
}
</script>

<template>
  <div class="relative min-w-0">
    <button
      ref="triggerEl"
      type="button"
      :aria-expanded="showAccountDropdown"
      :aria-controls="dropdownId"
      aria-label="选择和管理账号"
      class="account-trigger max-w-[min(64vw,280px)] flex items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left transition-colors"
      @click="toggleDropdown"
      @keydown.escape="closeDropdown"
    >
      <div class="account-trigger__avatar">
        <img
          v-if="shouldShowAvatar(currentAccount)"
          :src="currentAvatarSrc"
          :alt="displayName"
          class="h-full w-full object-cover"
          @error="markAvatarFailed(currentAccount)"
        >
        <span v-else class="ui-text-tiny-12 text-[var(--ui-muted)] font-semibold">{{ avatarInitial(currentAccount) }}</span>
        <span class="account-trigger__presence" :class="`is-${presence}`" role="status" :aria-label="presenceLabel" :title="presenceLabel" />
      </div>
      <div class="min-w-0 flex flex-col gap-0.5">
        <span class="truncate ui-text-medium-14 text-[var(--ui-ink)] font-semibold">{{ displayName }}</span>
        <span class="flex items-center gap-1.5 ui-text-tiny-12 text-[var(--ui-muted)]">
          <span
            v-if="platform"
            class="rounded px-1 ui-text-tiny-12 leading-tight font-medium"
            :class="getPlatformClass(currentAccount?.platform)"
          >
            {{ platform }}
          </span>
          <span v-if="currentSubtitle" class="truncate">{{ currentSubtitle }}</span>
        </span>
      </div>
      <div
        class="i-carbon-chevron-down shrink-0 text-[var(--ui-muted)] transition-transform duration-200"
        :class="{ 'rotate-180': showAccountDropdown }"
      />
    </button>

    <Teleport to="body">
      <div
        v-if="showAccountDropdown"
        class="fixed inset-0 z-[9998] bg-transparent"
        @click="closeDropdown"
      />

      <div
        v-if="showAccountDropdown"
        :id="dropdownId"
        ref="menuSurface"
        role="region"
        aria-label="账号列表与管理"
        class="account-menu-surface fixed z-[9999] overflow-y-auto border rounded-xl py-1 shadow-xl backdrop-blur-sm"
        :style="{ top: `${dropdownPos.top}px`, left: `${dropdownPos.left}px`, width: `${dropdownPos.width}px`, maxHeight: `${dropdownPos.maxHeight}px` }"
        @keydown.escape.stop.prevent="closeDropdown"
        @focusout="onMenuFocusout"
      >
        <div class="max-h-72 overflow-y-auto">
          <template v-if="accounts.length > 0">
            <div
              v-for="acc in accounts"
              :key="acc.id || acc.uin"
              class="w-full flex items-center gap-3 px-3 py-2 transition-colors hover:bg-[var(--ui-surface-soft)]"
              :style="{ backgroundColor: currentAccount?.id === acc.id ? 'color-mix(in srgb, var(--ui-primary) 10%, transparent)' : undefined }"
            >
              <button
                type="button"
                class="min-w-0 flex flex-1 items-center gap-3 text-left"
                :aria-label="`选择账号 ${accountDisplayName(acc)}`"
                :aria-pressed="currentAccount?.id === acc.id"
                @click="selectAccount(acc)"
              >
                <div class="h-7 w-7 flex shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[var(--ui-surface-soft)]">
                  <img
                    v-if="shouldShowAvatar(acc)"
                    :src="avatarSource(acc)"
                    :alt="accountDisplayName(acc)"
                    class="h-full w-full object-cover"
                    @error="markAvatarFailed(acc)"
                  >
                  <span v-else class="ui-text-tiny-12 text-[var(--ui-muted)] font-semibold">{{ avatarInitial(acc) }}</span>
                </div>
                <div class="min-w-0 flex flex-1 flex-col items-start">
                  <span class="w-full truncate text-left ui-text-medium-14 font-medium">{{ accountDisplayName(acc) }}</span>
                  <div class="flex items-center gap-1.5">
                    <span
                      v-if="getPlatformLabel(acc.platform)"
                      class="rounded px-1 ui-text-tiny-12 leading-tight font-medium"
                      :class="getPlatformClass(acc.platform)"
                    >
                      {{ getPlatformLabel(acc.platform) }}
                    </span>
                    <span v-if="accountSubtitle(acc)" class="ui-text-tiny-12 text-[var(--ui-muted)]">{{ accountSubtitle(acc) }}</span>
                  </div>
                </div>
              </button>
              <button
                type="button"
                :aria-label="`修改 ${accountDisplayName(acc)} 的备注`"
                class="rounded-full p-1 text-[var(--ui-muted)] transition-colors hover:bg-[var(--ui-surface-soft)] hover:text-blue-500"
                title="修改备注"
                @click.stop="openRemarkModal(acc)"
              >
                <div class="i-carbon-edit" />
              </button>
              <div
                v-if="currentAccount?.id === acc.id"
                class="i-carbon-checkmark shrink-0"
                :style="{ color: 'var(--ui-primary)' }"
              />
            </div>
          </template>
          <div v-else class="px-3 py-3 text-center ui-text-medium-14 text-[var(--ui-muted)]">
            暂无账号
          </div>
        </div>
        <button
          v-if="currentAccount"
          type="button"
          class="w-full flex items-center gap-2 px-3 py-2 ui-text-medium-14 transition-colors hover:bg-[var(--ui-surface-soft)]"
          @click="openCareer"
        >
          <span class="i-carbon-user-profile" aria-hidden="true" />
          <span>查看角色生涯</span>
        </button>
        <div class="grid grid-rows-[4px_1px_4px_auto_auto]">
          <hr class="divider-top row-start-2">
          <button
            class="row-start-4 w-full flex items-center gap-2 px-3 py-2 ui-text-medium-14 transition-colors hover:bg-[var(--ui-surface-soft)]"
            :style="{ color: 'var(--ui-primary)' }"
            @click="openAddAccount"
          >
            <div class="i-carbon-add" />
            <span>添加账号</span>
          </button>
          <router-link
            :to="settingsLocation('Settings', routeSpace(route))"
            class="row-start-5 w-full flex items-center gap-2 px-3 py-2 ui-text-medium-14 transition-colors hover:bg-[var(--ui-surface-soft)]"
            :style="{ color: 'var(--ui-primary)' }"
            @click="closeDropdown"
          >
            <div class="i-carbon-settings" />
            <span>管理账号</span>
          </router-link>
        </div>
      </div>
    </Teleport>

    <Teleport to="body">
      <AccountModal
        :show="showAccountModal"
        :edit-data="accountToEdit"
        @close="showAccountModal = false; accountToEdit = null"
        @saved="handleAccountSaved"
      />

      <RemarkModal
        :show="showRemarkModal"
        :account="accountToEdit"
        @close="showRemarkModal = false"
        @saved="handleAccountSaved"
      />

      <AccountCareerModal
        :show="showCareerModal"
        :account="currentAccount"
        :initial-space="routeSpace(route)"
        :profile="careerProfile"
        :items="careerItems"
        :loading="careerLoading"
        :error="careerError"
        :is-offline="isOffline"
        @close="showCareerModal = false"
        @refresh="loadCareer"
      />
    </Teleport>
  </div>
</template>

<style scoped>
.account-trigger:hover {
  background: color-mix(in srgb, var(--ui-primary) 6%, transparent);
}

.account-trigger__avatar {
  display: grid;
  height: 36px;
  width: 36px;
  flex: none;
  place-items: center;
  position: relative;
  border-radius: 10px;
  border: 1px solid var(--ui-border);
  background: var(--ui-surface-soft);
}

.account-trigger__avatar img {
  border-radius: inherit;
}

.account-trigger__presence {
  position: absolute;
  right: -2px;
  bottom: -2px;
  width: 11px;
  height: 11px;
  border: 2px solid var(--ui-surface-strong, #fff);
  border-radius: 50%;
  background: var(--ui-subtle);
}

.account-trigger__presence.is-online { background: var(--ui-primary); }
.account-trigger__presence.is-offline { background: var(--ui-danger); }

.account-menu-surface {
  font-family: var(--ui-font-sans, inherit);
  color: var(--ui-ink);
  border-color: var(--ui-border);
  background: var(--ui-surface-strong);
}
</style>
