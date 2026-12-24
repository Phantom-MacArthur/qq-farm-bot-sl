<script setup lang="ts">
import { useIntervalFn } from '@vueuse/core'
import { NCard } from 'naive-ui/es/card'
import { NModal } from 'naive-ui/es/modal'
import { NCheckbox } from 'naive-ui/es/checkbox'
import { NTab, NTabs } from 'naive-ui/es/tabs'
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import ActionConfirmDialog from '@/components/ActionConfirmDialog.vue'
import LoginQrImage from '@/components/LoginQrImage.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import { runWxLoginStatusPoll } from '@/utils/wx-login-poll'
import TradeDialogActions from '@/components/commerce/TradeDialogActions.vue'

const props = defineProps<{
  show: boolean
  editData?: any
}>()

const emit = defineEmits(['close', 'saved'])

const loading = ref(false)
const errorMessage = ref('')
const activeLoginTab = ref<'code' | 'wx_qr' | 'qq_qr' | 'capture'>('code')
const loginSettingsLoaded = ref(false)
const loginSettings = ref({
  wechatQrLogin: true,
  qqQrLogin: false,
  napCatEndpoint: '',
  napCatSignature: '',
})
let loginSettingsRequestVersion = 0
const wxTaskId = ref('')
const wxStatus = ref('')
const wxError = ref('')
const wxLoading = ref(false)
const wxQrUrl = ref('')

interface WxScanChannel {
  id: string
  label: string
  description: string
  can_refresh: boolean
  available: boolean
}

// 渠道列表与顺序全部由后端注册表下发；这里只保留一份兜底，避免旧服务端接口缺失时无法扫码。
const wxChannels = ref<WxScanChannel[]>([])
const wxChannel = ref('appstore')
const wxChannelOptions = computed(() => wxChannels.value.map(item => ({
  label: (item.id === 'ldplayer' ? '雷电模拟器(掉线需重扫)' : item.label) + (item.available ? '' : '(已失效)'),
  value: item.id,
  disabled: !item.available,
})))
const wxChannelDescription = computed(() => {
  const active = wxChannels.value.find(item => item.id === wxChannel.value)
  if (!active)
    return ''
  const description = ['appstore', 'gameassist', 'ldplayer'].includes(active.id) ? '' : active.description
  return active.available ? description : [description, '该渠道已停用'].filter(Boolean).join(' · ')
})

async function loadWxChannels() {
  try {
    const { data } = await api.get('/api/wx-login/channels', { timeout: 15000, skipErrorToast: true } as any)
    const list = data?.data?.channels
    if (!data?.ok || !Array.isArray(list))
      return
    wxChannels.value = list as WxScanChannel[]
    // 编辑态优先沿用账号原来的可用渠道，其次用服务端默认（PC 应用宝）。
    const preferred = String(props.editData?.wxLoginProvider || '')
    const usable = (id: string) => list.some((item: any) => item.id === id && item.available)
    if (preferred && usable(preferred))
      wxChannel.value = preferred
    else if (!usable(wxChannel.value))
      wxChannel.value = String(data.data.default_channel || list.find((item: any) => item.available)?.id || 'appstore')
  }
  catch {
    if (!wxChannels.value.length) {
      wxChannels.value = [
        { id: 'appstore', label: '应用宝', description: '', can_refresh: true, available: true },
        { id: 'gameassist', label: '腾讯手游助手', description: '', can_refresh: true, available: true },
        { id: 'ldplayer', label: '雷电模拟器', description: '', can_refresh: false, available: true },
      ]
    }
  }
}

// 渠道一换，旧二维码就属于上一个渠道，必须重新取码。
function onWxChannelChange() {
  if (props.show && activeLoginTab.value === 'wx_qr')
    void startWxLogin()
}
let wxPollTimer: ReturnType<typeof setTimeout> | undefined
let wxQrObjectUrl = ''
let wxFlowVersion = 0
let wxPollController: AbortController | undefined
let wxPollInFlight: Promise<void> | undefined
let wxPollKey = ''
let wxPendingCode = ''
// 扫码确认后服务端登记的待绑定凭证会话，仅用于告知后端“这个账号可以拿这份登录凭据”
let wxPendingSessionId = ''
let wxPendingWxid = ''
const qqTaskId = ref('')
const qqStatus = ref('')
const qqError = ref('')
const qqLoading = ref(false)
const qqQrUrl = ref('')
let qqPollTimer: ReturnType<typeof setTimeout> | undefined
let qqFlowVersion = 0
let qqPollController: AbortController | undefined
let qqPollInFlight: Promise<void> | undefined
let qqPollKey = ''
let qqPendingCode = ''
let qqPendingUin = ''
let qrNameSubmitTimer: ReturnType<typeof setTimeout> | undefined

// ===== 抓包 Code 登录（移植自 B 项目，对接 SL 后端 /api/capture/*） =====
interface CaptureFlowState {
  id: string
  platform: 'qq' | 'wx'
  codeCaptured: boolean
  accountGid: string
  friendCount: number
  friendListComplete: boolean
  captureStatus: string
  proxy: { running: boolean, status: string, error: string }
  publicInfo: {
    host: string
    addresses: { address: string, kind: string }[]
    mitmPort: number
    remainingSec: number
    certificateUrl: string
  }
}

const CAPTURE_SUCCESS_STORAGE_KEY = 'capture_login_succeeded'
const captureEnabled = ref(false)
const captureLoading = ref(false)
const captureChecking = ref(false)
const captureCompleting = ref(false)
const captureError = ref('')
const captureCopiedField = ref<'host' | 'port' | ''>('')
const captureAccountName = ref('')
const capturePlatform = ref<'qq' | 'wx'>('wx')
const showCaptureHelp = ref(false)
const captureHelpMode = ref<'first' | 'daily'>('first')
const captureHelpDevice = ref<'ios' | 'android'>('ios')
const captureFlow = ref<CaptureFlowState | null>(null)

const captureHelpSteps = computed(() => captureHelpMode.value === 'first'
  ? [
      '点击开始抓取，获取本次代理地址和端口',
      '打开 CA 证书，并在手机系统中安装和信任',
      '连续添加时，先切换到目标 QQ 并彻底关闭上一个农场',
      '将手机 Wi-Fi 代理设置为页面显示的地址和端口',
      '彻底关闭后重新打开对应的 QQ 或微信农场',
      'Code 获取后账号会立即添加；QQ 好友 GID 将在后台继续同步',
      'QQ 农场保持打开，完整好友列表同步后会立即释放代理，最迟约 15 秒',
    ]
  : [
      '点击开始抓取，确认本次代理地址和端口',
      '连续添加时，先切换到目标 QQ 并彻底关闭上一个农场',
      '将手机 Wi-Fi 代理更新为本次显示的地址和端口',
      '重新打开对应农场，并保持页面打开',
      '账号添加后，QQ 农场继续保持打开，最迟约 15 秒完成后台同步',
      '后台同步结束后，将手机 Wi-Fi 代理改回关闭',
    ])

const captureDeviceSteps = computed(() => captureHelpDevice.value === 'ios'
  ? [
      '在 Safari 中点击“打开证书”并允许下载描述文件',
      '进入“设置 → 通用 → VPN 与设备管理”安装描述文件',
      '进入“设置 → 通用 → 关于本机 → 证书信任设置”启用完全信任',
    ]
  : [
      '点击“打开证书”下载 CA 文件',
      '进入系统安全设置中的“安装证书”或“凭据存储”',
      '选择 CA 证书并确认安装；不同品牌的菜单名称可能不同',
    ])

const captureCurrentStep = computed(() => {
  if (!captureFlow.value)
    return '开始新的抓取任务'
  if (!captureFlow.value.codeCaptured)
    return `设置 Wi-Fi 代理并打开${captureFlow.value.platform === 'qq' ? ' QQ' : '微信'}农场`
  return '已获取 Code，正在立即完成账号操作'
})

const captureNextStep = computed(() => {
  if (!captureFlow.value)
    return '开始后按本次显示的代理信息设置手机 Wi-Fi'
  if (!captureFlow.value.codeCaptured)
    return '重新打开小程序，并保持农场页面打开'
  if (captureFlow.value.platform === 'qq')
    return `即将自动${props.editData ? '更新' : '添加'}账号，好友 GID 将在后台同步`
  return `即将自动${props.editData ? '更新' : '添加'}账号`
})

const { pause: stopCaptureCheck, resume: startCaptureCheck } = useIntervalFn(async () => {
  if (activeLoginTab.value !== 'capture' || !captureFlow.value || captureCompleting.value || captureChecking.value)
    return
  captureChecking.value = true
  try {
    const { data } = await api.get(`/api/capture/sessions/${captureFlow.value.id}`, { timeout: 20000, skipErrorToast: true } as any)
    if (!data?.ok || !data.data)
      return
    captureFlow.value = data.data
    captureError.value = data.data.proxy?.error || ''
    if (data.data.codeCaptured)
      await completeCaptureAccount()
  }
  catch (e: any) {
    captureError.value = getApiErrorMessage(e, '查询抓取状态失败')
  }
  finally {
    captureChecking.value = false
  }
}, 1500, { immediate: false })

async function loadCaptureConfig() {
  try {
    const { data } = await api.get('/api/capture/config', { skipErrorToast: true } as any)
    captureEnabled.value = data?.ok && data.data?.enabled === true
  }
  catch {
    captureEnabled.value = false
  }
  if (!captureEnabled.value && activeLoginTab.value === 'capture')
    activeLoginTab.value = 'code'
}

async function cancelCaptureSession() {
  stopCaptureCheck()
  const flowId = captureFlow.value?.id
  captureFlow.value = null
  if (flowId) {
    try {
      await api.delete(`/api/capture/sessions/${flowId}`, { skipErrorToast: true } as any)
    }
    catch {}
  }
}

async function startCaptureSession() {
  captureLoading.value = true
  captureError.value = ''
  await cancelCaptureSession()
  try {
    const { data } = await api.post('/api/capture/sessions', {
      platform: capturePlatform.value,
      accountId: props.editData?.id || '',
    }, { timeout: 35000 })
    if (!data?.ok || !data.data)
      throw new Error(getApiErrorMessage(data, '启动抓取失败'))
    captureFlow.value = data.data
    startCaptureCheck()
  }
  catch (e: any) {
    captureError.value = getApiErrorMessage(e, '启动抓取失败')
  }
  finally {
    captureLoading.value = false
  }
}

async function completeCaptureAccount() {
  if (!captureFlow.value || captureCompleting.value)
    return
  captureCompleting.value = true
  captureError.value = ''
  try {
    const { data } = await api.post(`/api/capture/sessions/${captureFlow.value.id}/complete`, {
      name: captureAccountName.value.trim(),
    }, { timeout: 35000 })
    if (!data?.ok)
      throw new Error(getApiErrorMessage(data, props.editData ? '更新账号失败' : '添加账号失败'))
    localStorage.setItem(CAPTURE_SUCCESS_STORAGE_KEY, '1')
    stopCaptureCheck()
    captureFlow.value = null
    emit('saved')
    close()
  }
  catch (e: any) {
    if (e.response?.data?.code === 'DUPLICATE_CAPTURE_ACCOUNT') {
      stopCaptureCheck()
      captureFlow.value = null
    }
    captureError.value = getApiErrorMessage(e, props.editData ? '更新账号失败' : '添加账号失败')
  }
  finally {
    captureCompleting.value = false
  }
}

function openCaptureHelp() {
  captureHelpMode.value = localStorage.getItem(CAPTURE_SUCCESS_STORAGE_KEY) === '1' ? 'daily' : 'first'
  showCaptureHelp.value = true
}

async function copyCaptureValue(field: 'host' | 'port') {
  const host = captureFlow.value?.publicInfo.host || ''
  const port = captureFlow.value?.publicInfo.mitmPort || 0
  if (!host || !port)
    return
  const value = field === 'host' ? host : String(port)
  try {
    let copied = false
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(value)
        copied = true
      }
      catch {}
    }
    if (!copied) {
      const textarea = document.createElement('textarea')
      textarea.value = value
      textarea.style.position = 'fixed'
      textarea.style.opacity = '0'
      document.body.appendChild(textarea)
      textarea.select()
      copied = document.execCommand('copy')
      textarea.remove()
    }
    if (!copied)
      throw new Error('copy failed')
    captureCopiedField.value = field
    setTimeout(() => {
      if (captureCopiedField.value === field)
        captureCopiedField.value = ''
    }, 1800)
  }
  catch {
    captureError.value = '复制失败，请手动填写代理地址和端口'
  }
}

const wechatQrLoginEnabled = computed(() => loginSettingsLoaded.value && loginSettings.value.wechatQrLogin)
const qqQrLoginEnabled = computed(() => loginSettingsLoaded.value && loginSettings.value.qqQrLogin)
const qrLoginPlatform = ref<'wx_qr' | 'qq_qr'>('wx_qr')
const qrLoginActive = computed(() => activeLoginTab.value === 'wx_qr' || activeLoginTab.value === 'qq_qr')

function selectQrLogin(platform = qrLoginPlatform.value) {
  if (!wechatQrLoginEnabled.value && !qqQrLoginEnabled.value)
    return
  const preferredAvailable = platform === 'qq_qr' ? qqQrLoginEnabled.value : wechatQrLoginEnabled.value
  qrLoginPlatform.value = preferredAvailable ? platform : qqQrLoginEnabled.value ? 'qq_qr' : 'wx_qr'
  activeLoginTab.value = qrLoginPlatform.value
}

// 表单数据
const form = reactive({
  name: '',
  code: '',
  platform: 'qq' as 'qq' | 'wx',
})

// 添加账号
async function addAccount(data: any, isRelogin = false) {
  const name = String(data?.name || '').trim()
  if (!isRelogin && !name && data?.loginType !== 'manual') {
    errorMessage.value = '请输入账号备注'
    return false
  }

  loading.value = true
  errorMessage.value = ''
  try {
    const res = await api.post('/api/accounts', { ...data, name })
    if (res.data.ok) {
      emit('saved')
      close()
      return true
    }
    else {
      errorMessage.value = `保存失败: ${getApiErrorMessage(res.data, '请求失败')}`
    }
  }
  catch (e: any) {
    errorMessage.value = `保存失败: ${getApiErrorMessage(e, '请求失败')}`
  }
  finally {
    loading.value = false
  }

  return false
}

function clearQrNameSubmitTimer() {
  if (qrNameSubmitTimer) {
    clearTimeout(qrNameSubmitTimer)
    qrNameSubmitTimer = undefined
  }
}

async function addQrAccount(platform: 'wx' | 'qq', code: string, nickname: string, uin = '') {
  const name = form.name.trim() || nickname
  if (platform === 'wx') {
    wxPendingCode = code
  }
  else {
    qqPendingCode = code
    qqPendingUin = uin
  }

  if (!name) {
    if (platform === 'wx') {
      wxStatus.value = '登录授权已完成，等待填写账号备注'
      wxError.value = '未获取到微信昵称，请填写账号备注'
    }
    else {
      qqStatus.value = '登录授权已完成，等待填写账号备注'
      qqError.value = '未获取到 QQ 昵称，请填写账号备注'
    }
    return
  }

  form.name = name
  await submitPendingQrAccount(platform)
}

async function submitPendingQrAccount(platform: 'wx' | 'qq') {
  const name = form.name.trim() || props.editData?.name || ''
  const code = platform === 'wx' ? wxPendingCode : qqPendingCode
  if (!name || !code || !props.show || activeLoginTab.value !== `${platform}_qr`)
    return

  if (platform === 'wx') {
    wxPendingCode = ''
    wxError.value = ''
    wxStatus.value = props.editData ? '正在重新登录...' : '正在添加账号...'
  }
  else {
    qqPendingCode = ''
    qqError.value = ''
    qqStatus.value = props.editData ? '正在重新登录...' : '正在添加账号...'
  }

  const payload: any = { name, code, platform, loginType: 'manual' }
  if (platform === 'qq' && qqPendingUin)
    payload.uin = qqPendingUin
  if (platform === 'wx') {
    if (props.editData?.id)
      payload.id = String(props.editData.id)
    if (wxPendingSessionId && wxPendingWxid) {
      payload.wxSessionId = wxPendingSessionId
      payload.wxid = wxPendingWxid
    }
  }
  const saved = await addAccount(payload, !!props.editData)
  if (!saved && props.show && activeLoginTab.value === `${platform}_qr`) {
    if (platform === 'wx')
      wxPendingCode = code
    else
      qqPendingCode = code
  }
  else if (saved && platform === 'wx') {
    wxPendingSessionId = ''
    wxPendingWxid = ''
  }
}

async function loadLoginSettings() {
  const requestVersion = ++loginSettingsRequestVersion
  loginSettingsLoaded.value = false
  try {
    const response = await api.get('/api/settings/login-config', { skipErrorToast: true } as any)
    if (requestVersion !== loginSettingsRequestVersion)
      return
    const data = response.data?.data
    loginSettings.value = {
      wechatQrLogin: typeof data?.wechatQrLogin === 'boolean' ? data.wechatQrLogin : true,
      qqQrLogin: typeof data?.qqQrLogin === 'boolean' ? data.qqQrLogin : false,
      napCatEndpoint: typeof data?.napCatEndpoint === 'string' ? data.napCatEndpoint : '',
      napCatSignature: typeof data?.napCatSignature === 'string' ? data.napCatSignature : '',
    }
  }
  catch {
    if (requestVersion !== loginSettingsRequestVersion)
      return
    // Keep the existing login entries available when an older server has no endpoint yet.
    loginSettings.value = {
      wechatQrLogin: true,
      qqQrLogin: false,
      napCatEndpoint: '',
      napCatSignature: '',
    }
  }
  finally {
    if (requestVersion === loginSettingsRequestVersion) {
      loginSettingsLoaded.value = true
      if (activeLoginTab.value === 'wx_qr' && !loginSettings.value.wechatQrLogin)
        activeLoginTab.value = 'code'
      if (activeLoginTab.value === 'qq_qr' && !loginSettings.value.qqQrLogin)
        activeLoginTab.value = 'code'
      if (activeLoginTab.value === 'qq_qr' && loginSettings.value.qqQrLogin && !qqTaskId.value)
        void startQqLogin()
    }
  }
}

// 手动提交
async function submitManual() {
  errorMessage.value = ''
  if (!form.code.trim()) {
    errorMessage.value = '请输入Code'
    return
  }
  form.name = form.name.trim()

  let code = form.code.trim()
  const match = code.match(/[?&]code=([^&]+)/i)
  if (match && match[1]) {
    code = decodeURIComponent(match[1])
    form.code = code
  }

  const payload: any = {
    ...(props.editData?.id ? { id: props.editData.id } : {}),
    name: form.name,
    code,
    platform: props.editData ? (props.editData.platform || 'qq') : form.platform,
    loginType: 'manual',
  }

  await addAccount(payload, !!props.editData)
}

function stopWxPolling() {
  if (wxPollTimer) {
    clearTimeout(wxPollTimer)
    wxPollTimer = undefined
  }
  wxPollController?.abort()
  wxPollController = undefined
}

function resetWxLogin() {
  const oldTaskId = wxTaskId.value
  wxFlowVersion += 1
  stopWxPolling()
  if (oldTaskId) {
    void api.delete(`/api/wx-login/tasks/${oldTaskId}`, { skipErrorToast: true } as any).catch(() => undefined)
  }
  if (wxQrObjectUrl) {
    URL.revokeObjectURL(wxQrObjectUrl)
    wxQrObjectUrl = ''
  }
  wxTaskId.value = ''
  wxStatus.value = ''
  wxError.value = ''
  wxQrUrl.value = ''
  wxLoading.value = false
  wxPendingCode = ''
  wxPendingSessionId = ''
  wxPendingWxid = ''
  clearQrNameSubmitTimer()
}

function isWxFlowActive(taskId: string, flowVersion: number) {
  return flowVersion === wxFlowVersion && taskId === wxTaskId.value
}

async function getWxCodeAndAdd(taskId: string, flowVersion: number) {
  if (!isWxFlowActive(taskId, flowVersion))
    return
  const codeResult = await api.post(`/api/wx-login/tasks/${taskId}/code`)
  if (!isWxFlowActive(taskId, flowVersion))
    return
  const code = String(codeResult.data?.data?.code || '').trim()
  const nickname = String(codeResult.data?.data?.nickname || '').trim()
  if (!code)
    throw new Error('未获取到登录 Code')

  wxPendingSessionId = String(codeResult.data?.data?.session_id || taskId).trim()
  wxPendingWxid = String(codeResult.data?.data?.openid || '').trim()

  await addQrAccount('wx', code, nickname)
}

async function confirmWxLogin(taskId: string, flowVersion: number) {
  if (!isWxFlowActive(taskId, flowVersion))
    return
  wxStatus.value = '正在建立登录会话...'
  await api.post(`/api/wx-login/tasks/${taskId}/confirm`)
  if (!isWxFlowActive(taskId, flowVersion))
    return
  await getWxCodeAndAdd(taskId, flowVersion)
}

async function pollWxLoginRequest(taskId: string, flowVersion: number) {
  if (!isWxFlowActive(taskId, flowVersion))
    return

  const controller = new AbortController()
  wxPollController = controller
  try {
    const response = await runWxLoginStatusPoll(() => api.get(`/api/wx-login/tasks/${taskId}/status`, {
      timeout: 40000,
      signal: controller.signal,
      skipErrorToast: true,
    } as any))
    if (!isWxFlowActive(taskId, flowVersion))
      return
    const status = response.data?.data?.status
    if (status === 'waiting') {
      wxStatus.value = '等待微信扫码'
    }
    else if (status === 'scanned') {
      wxStatus.value = '已扫码，请在手机上确认'
    }
    else if (status === 'authorized') {
      stopWxPolling()
      await confirmWxLogin(taskId, flowVersion)
      return
    }
    else if (['cancelled', 'expired', 'failed'].includes(status)) {
      wxError.value = '二维码已失效，请重新获取'
      return
    }
    wxPollTimer = setTimeout(() => void pollWxLogin(taskId, flowVersion), 1200)
  }
  catch (error: any) {
    if (!isWxFlowActive(taskId, flowVersion) || error?.name === 'CanceledError' || error?.code === 'ERR_CANCELED')
      return
    wxError.value = getApiErrorMessage(error, '登录状态检查失败')
  }
  finally {
    if (wxPollController === controller)
      wxPollController = undefined
  }
}

async function pollWxLogin(taskId: string, flowVersion: number) {
  if (!isWxFlowActive(taskId, flowVersion))
    return

  const previous = wxPollInFlight
  const previousKey = wxPollKey
  if (previous) {
    await previous.catch(() => undefined)
    if (!isWxFlowActive(taskId, flowVersion))
      return
    if (previousKey === `${taskId}:${flowVersion}`)
      return
  }

  const current = pollWxLoginRequest(taskId, flowVersion)
  wxPollInFlight = current
  wxPollKey = `${taskId}:${flowVersion}`
  try {
    await current
  }
  finally {
    if (wxPollInFlight === current) {
      wxPollInFlight = undefined
      wxPollKey = ''
    }
  }
}

async function startWxLogin() {
  if (!wechatQrLoginEnabled.value) {
    activeLoginTab.value = 'code'
    return
  }
  resetWxLogin()
  const flowVersion = wxFlowVersion
  const channel = wxChannel.value
  wxLoading.value = true
  try {
    const accountId = String(props.editData?.id ?? '')
    const response = await api.post('/api/wx-login/tasks', {
      app_id: 'wx5306c5978fdb76e4',
      channel,
      ...(accountId ? { account_id: accountId } : {}),
    })
    const task = response.data?.data
    const taskId = String(task?.task_id || '')
    if (!taskId)
      throw new Error('未创建登录任务')
    if (flowVersion !== wxFlowVersion) {
      void api.delete(`/api/wx-login/tasks/${taskId}`, { skipErrorToast: true } as any).catch(() => undefined)
      return
    }
    wxTaskId.value = taskId
    if (task.channel && task.channel !== channel) {
      resetWxLogin()
      wxError.value = '扫码渠道与当前选择不一致，请重新获取二维码'
      return
    }
    const qrResponse = await api.get(task.qr_url, { responseType: 'blob' })
    if (!isWxFlowActive(taskId, flowVersion))
      return
    wxQrObjectUrl = URL.createObjectURL(qrResponse.data)
    wxQrUrl.value = wxQrObjectUrl
    wxStatus.value = '等待微信扫码'
    void pollWxLogin(taskId, flowVersion)
  }
  catch (error: any) {
    if (flowVersion !== wxFlowVersion)
      return
    wxError.value = getApiErrorMessage(error, '二维码获取失败')
  }
  finally {
    if (flowVersion === wxFlowVersion)
      wxLoading.value = false
  }
}

function stopQqPolling() {
  if (qqPollTimer) {
    clearTimeout(qqPollTimer)
    qqPollTimer = undefined
  }
  qqPollController?.abort()
  qqPollController = undefined
}

function resetQqLogin() {
  const taskId = qqTaskId.value
  qqFlowVersion += 1
  stopQqPolling()
  if (taskId)
    void cancelQqLoginTask(taskId)
  qqTaskId.value = ''
  qqStatus.value = ''
  qqError.value = ''
  qqQrUrl.value = ''
  qqLoading.value = false
  qqPendingCode = ''
  qqPendingUin = ''
  clearQrNameSubmitTimer()
}

function isQqFlowActive(taskId: string, flowVersion: number) {
  return flowVersion === qqFlowVersion && taskId === qqTaskId.value
}

function ensureQqApiOk(response: any, fallback: string) {
  const payload = response?.data
  if (payload?.ok === false)
    throw new Error(getApiErrorMessage(payload, fallback))
  return payload
}

async function getQqCodeAndAdd(taskId: string, flowVersion: number) {
  if (!isQqFlowActive(taskId, flowVersion))
    return
  qqLoading.value = true
  qqStatus.value = '正在获取小程序授权 Code...'
  try {
    const response = await api.post(`/api/qq-login/tasks/${taskId}/code`, undefined, { timeout: 120000 } as any)
    if (!isQqFlowActive(taskId, flowVersion))
      return
    const payload = ensureQqApiOk(response, '获取小程序授权 Code 失败')
    const code = String(payload?.data?.code || '').trim()
    const nickname = String(payload?.data?.nickname || '').trim()
    if (!code)
      throw new Error('未获取到登录 Code')
    await addQrAccount('qq', code, nickname, String(payload?.data?.uin || '').trim())
  }
  catch (error: any) {
    if (isQqFlowActive(taskId, flowVersion))
      qqError.value = getApiErrorMessage(error, '获取小程序授权 Code 失败')
  }
  finally {
    if (isQqFlowActive(taskId, flowVersion))
      qqLoading.value = false
  }
}

async function cancelQqLoginTask(taskId: string) {
  if (!taskId)
    return
  try {
    const response = await api.post(`/api/qq-login/tasks/${taskId}/cancel`, undefined, {
      timeout: 120000,
      skipErrorToast: true,
    } as any)
    ensureQqApiOk(response, 'QQ 登录任务取消失败')
  }
  catch {}
}

async function pollQqLoginRequest(taskId: string, flowVersion: number) {
  if (!isQqFlowActive(taskId, flowVersion))
    return

  const controller = new AbortController()
  qqPollController = controller
  try {
    const response = await api.post(`/api/qq-login/tasks/${taskId}/status`, undefined, {
      timeout: 120000,
      signal: controller.signal,
      skipErrorToast: true,
    } as any)
    if (!isQqFlowActive(taskId, flowVersion))
      return

    const payload = ensureQqApiOk(response, 'QQ 登录状态检查失败')
    const task = payload?.data
    if (!task)
      throw new Error('QQ 登录状态返回无效')
    const status = String(task?.status || '').trim()
    const qrImage = String(task?.qr_image || '').trim()
    if (qrImage)
      qqQrUrl.value = qrImage

    if (status === 'waiting_scan') {
      qqStatus.value = '等待 QQ 扫码'
    }
    else if (status === 'scanned') {
      qqStatus.value = '已扫码，请在手机上确认'
    }
    else if (status === 'confirmed') {
      stopQqPolling()
      await getQqCodeAndAdd(taskId, flowVersion)
      return
    }
    else if (['cancelled', 'expired', 'failed'].includes(status)) {
      qqError.value = '二维码已失效，请重新获取'
      return
    }
    if (!status) {
      qqError.value = 'QQ 登录状态异常，请重新获取二维码'
      return
    }
    qqPollTimer = setTimeout(() => void pollQqLogin(taskId, flowVersion), 1200)
  }
  catch (error: any) {
    if (!isQqFlowActive(taskId, flowVersion) || error?.name === 'CanceledError' || error?.code === 'ERR_CANCELED')
      return
    qqError.value = getApiErrorMessage(error, 'QQ 登录状态检查失败')
  }
  finally {
    if (qqPollController === controller)
      qqPollController = undefined
  }
}

async function pollQqLogin(taskId: string, flowVersion: number) {
  if (!isQqFlowActive(taskId, flowVersion))
    return

  const previous = qqPollInFlight
  const previousKey = qqPollKey
  if (previous) {
    await previous.catch(() => undefined)
    if (!isQqFlowActive(taskId, flowVersion))
      return
    if (previousKey === `${taskId}:${flowVersion}`)
      return
  }

  const current = pollQqLoginRequest(taskId, flowVersion)
  qqPollInFlight = current
  qqPollKey = `${taskId}:${flowVersion}`
  try {
    await current
  }
  finally {
    if (qqPollInFlight === current) {
      qqPollInFlight = undefined
      qqPollKey = ''
    }
  }
}

async function startQqLogin() {
  if (!qqQrLoginEnabled.value) {
    activeLoginTab.value = 'code'
    return
  }
  resetQqLogin()
  const flowVersion = qqFlowVersion
  qqLoading.value = true
  try {
    const response = await api.post('/api/qq-login/tasks')
    const payload = ensureQqApiOk(response, 'QQ 登录二维码获取失败')
    const task = payload?.data
    const taskId = String(task?.task_id || '')
    const qrImage = String(task?.qr_image || '')
    if (!taskId || !qrImage)
      throw new Error('未创建 QQ 登录任务')
    if (flowVersion !== qqFlowVersion)
      return
    qqTaskId.value = taskId
    qqQrUrl.value = qrImage
    qqStatus.value = '等待 QQ 扫码'
    void pollQqLogin(taskId, flowVersion)
  }
  catch (error: any) {
    if (flowVersion === qqFlowVersion)
      qqError.value = getApiErrorMessage(error, 'QQ 登录二维码获取失败')
  }
  finally {
    if (flowVersion === qqFlowVersion)
      qqLoading.value = false
  }
}

function close() {
  resetWxLogin()
  resetQqLogin()
  stopCaptureCheck()
  void cancelCaptureSession()
  showCaptureHelp.value = false
  emit('close')
}

watch(() => props.show, (newVal) => {
  if (newVal) {
    errorMessage.value = ''
    activeLoginTab.value = 'code'
    resetWxLogin()
    void loadWxChannels()
    void loadLoginSettings()
    // 抓包登录：重置会话并按后端开关决定 tab 可用性
    stopCaptureCheck()
    captureError.value = ''
    captureCopiedField.value = ''
    captureFlow.value = null
    captureAccountName.value = props.editData?.name || ''
    capturePlatform.value = props.editData?.platform === 'qq' ? 'qq' : 'wx'
    captureHelpMode.value = localStorage.getItem(CAPTURE_SUCCESS_STORAGE_KEY) === '1' ? 'daily' : 'first'
    void loadCaptureConfig()
    if (props.editData) {
      form.name = props.editData.name || ''
      form.code = props.editData.code || ''
      form.platform = props.editData.platform || 'qq'
    }
    else {
      form.name = ''
      form.code = ''
      form.platform = 'qq'
    }
  }
  else {
    stopCaptureCheck()
    void cancelCaptureSession()
  }
})

watch(activeLoginTab, (tab) => {
  if (tab === 'wx_qr' && wechatQrLoginEnabled.value && !wxTaskId.value)
    void startWxLogin()
  else if (tab === 'wx_qr' && !wechatQrLoginEnabled.value)
    activeLoginTab.value = 'code'
  else if (tab === 'qq_qr' && qqQrLoginEnabled.value && !qqTaskId.value)
    void startQqLogin()
  else if (tab === 'qq_qr' && !qqQrLoginEnabled.value)
    activeLoginTab.value = 'code'
  else if (tab === 'capture' && !captureEnabled.value)
    activeLoginTab.value = 'code'
  if (tab !== 'wx_qr')
    resetWxLogin()
  if (tab !== 'qq_qr')
    resetQqLogin()
  if (tab !== 'capture')
    void cancelCaptureSession()
})

watch(() => form.name, (name) => {
  clearQrNameSubmitTimer()
  if (!name.trim())
    return
  const platform = activeLoginTab.value === 'wx_qr'
    ? 'wx'
    : activeLoginTab.value === 'qq_qr' ? 'qq' : undefined
  if (!platform || !(platform === 'wx' ? wxPendingCode : qqPendingCode))
    return
  qrNameSubmitTimer = setTimeout(() => void submitPendingQrAccount(platform), 800)
})

onBeforeUnmount(() => {
  resetWxLogin()
  resetQqLogin()
  stopCaptureCheck()
})
</script>

<template>
  <NModal
    :show="show"
    :mask-closable="!loading && !wxLoading && !qqLoading && !captureCompleting"
    :close-on-esc="!loading && !wxLoading && !qqLoading && !captureCompleting"
    @update:show="value => !value && close()"
  >
    <NCard
      class="account-modal-card"
      :aria-label="editData ? '账号凭据' : '添加账号'"
      :content-style="{ padding: 0 }"
      :bordered="false"
    >
      <div class="account-modal-content overflow-y-auto" :class="{ 'account-modal-content--qr': qrLoginActive }">
        <NTabs
          v-if="loginSettingsLoaded"
          class="page-tabs account-login-tabs"
          type="line"
          justify-content="space-between"
          :value="qrLoginActive ? 'qr' : activeLoginTab"
          aria-label="登录方式"
          @update:value="value => value === 'qr' ? selectQrLogin() : (value === 'code' || value === 'capture') && (activeLoginTab = value)"
        >
          <NTab name="code">
            code登录
          </NTab>
          <NTab v-if="wechatQrLoginEnabled || qqQrLoginEnabled" name="qr">
            扫码登录
          </NTab>
          <NTab v-if="captureEnabled" name="capture">
            抓包登录
          </NTab>
        </NTabs>

        <div v-if="errorMessage" class="rounded-xl p-3 ui-text-medium-14" style="background: rgba(239, 68, 68, 0.1); color: #ef4444">
          {{ errorMessage }}
        </div>

        <div v-if="qrLoginActive && wechatQrLoginEnabled && qqQrLoginEnabled" class="account-login-methods" role="group" aria-label="扫码平台">
          <BaseButton :variant="activeLoginTab === 'wx_qr' ? 'primary' : 'outline'" :aria-pressed="activeLoginTab === 'wx_qr'" @click="selectQrLogin('wx_qr')">
            微信
          </BaseButton>
          <BaseButton :variant="activeLoginTab === 'qq_qr' ? 'primary' : 'outline'" :aria-pressed="activeLoginTab === 'qq_qr'" @click="selectQrLogin('qq_qr')">
            QQ
          </BaseButton>
        </div>

        <div v-if="activeLoginTab === 'code'" class="account-modal-stack">
          <label v-if="!editData" class="account-text-field">
            <span class="base-field__label">账号备注</span>
            <input
              v-model="form.name"
              placeholder="留空则显示游戏昵称"
              class="account-text-input"
              type="text"
            >
          </label>

          <label class="account-text-field">
            <span class="base-field__label">Code</span>
            <input
              v-model="form.code"
              placeholder="请输入登录 Code"
              class="account-text-input"
              type="text"
            >
          </label>

          <div v-if="!editData" class="account-platform-options" role="group" aria-label="登录平台">
            <NCheckbox size="small" :checked="form.platform === 'qq'" @update:checked="form.platform = 'qq'">
              QQ 小程序
            </NCheckbox>
            <NCheckbox size="small" :checked="form.platform === 'wx'" @update:checked="form.platform = 'wx'">
              微信小程序
            </NCheckbox>
          </div>

          <TradeDialogActions flush :loading="loading" @confirm="submitManual" @cancel="close" />
        </div>
        <div v-else-if="activeLoginTab === 'wx_qr'" class="account-modal-stack" role="tabpanel" aria-label="微信扫码登录">
          <label class="account-text-field">
            <span class="base-field__label">账号备注</span>
            <input
              v-model="form.name"
              placeholder="留空时使用微信昵称"
              class="account-text-input"
              type="text"
            >
          </label>
          <div class="account-modal-stack">
            <BaseSelect
              v-model="wxChannel"
              class="account-qr-channel"
              label="扫码渠道"
              placeholder="请选择扫码渠道"
              :options="wxChannelOptions"
              :disabled="wxLoading"
              @change="onWxChannelChange"
            />
            <p v-if="wxChannelDescription" class="ui-text-tiny-12" :style="{ color: 'var(--theme-text)', opacity: 0.65 }">
              {{ wxChannelDescription }}
            </p>
          </div>
          <div class="flex flex-col items-center justify-center gap-3">
            <LoginQrImage v-if="wxQrUrl" :src="wxQrUrl" alt="微信登录二维码" />
            <div v-else class="account-qr-square flex items-center justify-center ui-text-tiny-12 opacity-60">
              {{ wxLoading ? '正在获取二维码...' : '二维码不可用' }}
            </div>
            <p class="ui-text-tiny-12" :style="{ color: 'var(--theme-text)' }">
              {{ wxStatus }}
            </p>
            <p v-if="wxError" class="ui-text-tiny-12 text-red-500">
              {{ wxError }}
            </p>
          </div>
          <div class="flex flex-wrap justify-end gap-3">
            <BaseButton variant="outline" @click="startWxLogin">
              刷新二维码
            </BaseButton>
            <BaseButton variant="outline" @click="close">
              取消
            </BaseButton>
          </div>
        </div>
        <div v-else-if="activeLoginTab === 'qq_qr'" class="account-modal-stack" role="tabpanel" aria-label="QQ扫码登录">
          <label class="account-text-field">
            <span class="base-field__label">账号备注</span>
            <input
              v-model="form.name"
              placeholder="留空时使用 QQ 昵称"
              class="account-text-input"
              type="text"
            >
          </label>
          <div class="flex flex-col items-center justify-center gap-3">
            <LoginQrImage v-if="qqQrUrl" :src="qqQrUrl" alt="QQ登录二维码" />
            <div v-else class="account-qr-square flex items-center justify-center ui-text-tiny-12 opacity-60">
              {{ qqLoading ? '正在获取二维码...' : '二维码不可用' }}
            </div>
            <p class="ui-text-tiny-12" :style="{ color: 'var(--theme-text)' }">
              {{ qqStatus }}
            </p>
            <p v-if="qqError" class="ui-text-tiny-12 text-red-500">
              {{ qqError }}
            </p>
          </div>
          <div class="flex flex-wrap justify-end gap-3">
            <BaseButton variant="outline" :loading="qqLoading" @click="startQqLogin">
              刷新二维码
            </BaseButton>
            <BaseButton variant="outline" @click="close">
              取消
            </BaseButton>
          </div>
        </div>
        <div v-else-if="activeLoginTab === 'capture'" class="account-modal-stack" role="tabpanel" aria-label="抓包登录">
          <label class="account-text-field">
            <span class="base-field__label">账号备注</span>
            <input
              v-model="captureAccountName"
              :placeholder="editData ? '账号名保持不变' : '留空则使用抓包到的昵称'"
              :disabled="!!captureFlow"
              class="account-text-input"
              type="text"
            >
          </label>

          <div v-if="!editData" class="account-platform-options" role="group" aria-label="登录平台">
            <NCheckbox size="small" :checked="capturePlatform === 'qq'" :disabled="!!captureFlow" @update:checked="capturePlatform = 'qq'">
              QQ 小程序
            </NCheckbox>
            <NCheckbox size="small" :checked="capturePlatform === 'wx'" :disabled="!!captureFlow" @update:checked="capturePlatform = 'wx'">
              微信小程序
            </NCheckbox>
          </div>

          <div class="flex items-center justify-between gap-3 border border-gray-200 rounded-lg px-3 ui-text-small-13 dark:border-gray-700">
            <span class="opacity-70" :style="{ color: 'var(--theme-text)' }">需设置手机 Wi-Fi 代理并信任证书</span>
            <BaseButton class="shrink-0" variant="text" size="sm" @click="openCaptureHelp">
              使用说明
            </BaseButton>
          </div>

          <div v-if="captureError" class="rounded-xl p-3 ui-text-medium-14" style="background: rgba(239, 68, 68, 0.1); color: #ef4444">
            {{ captureError }}
          </div>

          <div v-if="!captureFlow" class="flex flex-col items-center gap-3">
            <div class="h-16 w-16 flex items-center justify-center rounded-full bg-gray-100 dark:bg-gray-800">
              <span class="i-carbon-data-connected ui-text-large-30" :style="{ color: 'var(--theme-primary)' }" />
            </div>
            <BaseButton variant="primary" :loading="captureLoading" @click="startCaptureSession">
              开始抓取
            </BaseButton>
          </div>

          <template v-else>
            <div class="rounded-lg p-3 ui-text-medium-14 account-modal-stack" style="background-color: color-mix(in srgb, var(--theme-primary) 10%, transparent); color: var(--theme-text);">
              <div class="ui-text-tiny-12 opacity-60">
                当前步骤
              </div>
              <div class="break-words font-semibold">
                {{ captureCurrentStep }}
              </div>
              <div class="break-words ui-text-tiny-12 opacity-70">
                下一步：{{ captureNextStep }}
              </div>
            </div>

            <div class="grid grid-cols-2 gap-3 ui-text-medium-14">
              <div class="min-w-0 flex items-center justify-between gap-1 border border-gray-200 rounded-lg px-3 py-3 dark:border-gray-700">
                <div class="min-w-0 account-modal-stack">
                  <div class="ui-text-tiny-12 opacity-60">
                    代理服务器
                  </div>
                  <div class="break-all font-semibold" :style="{ color: 'var(--theme-text)' }">
                    {{ captureFlow.publicInfo.host || '-' }}
                  </div>
                </div>
                <BaseButton variant="text" size="sm" :title="captureCopiedField === 'host' ? '已复制' : '复制代理服务器'" class="flex-none !px-2" @click="copyCaptureValue('host')">
                  <span :class="captureCopiedField === 'host' ? 'i-carbon-checkmark text-green-600' : 'i-carbon-copy'" />
                </BaseButton>
              </div>
              <div class="min-w-0 flex items-center justify-between gap-1 border border-gray-200 rounded-lg px-3 py-3 dark:border-gray-700">
                <div class="min-w-0 account-modal-stack">
                  <div class="ui-text-tiny-12 opacity-60">
                    代理端口
                  </div>
                  <div class="font-semibold" :style="{ color: 'var(--theme-text)' }">
                    {{ captureFlow.publicInfo.mitmPort || '-' }}
                  </div>
                </div>
                <BaseButton variant="text" size="sm" :title="captureCopiedField === 'port' ? '已复制' : '复制代理端口'" class="flex-none !px-2" @click="copyCaptureValue('port')">
                  <span :class="captureCopiedField === 'port' ? 'i-carbon-checkmark text-green-600' : 'i-carbon-copy'" />
                </BaseButton>
              </div>
            </div>

            <div v-if="captureFlow.publicInfo.addresses?.length > 1" class="border border-gray-200 rounded-lg p-3 ui-text-medium-14 dark:border-gray-700 account-modal-stack">
              <div class="ui-text-tiny-12 opacity-60">
                全部可用地址（按当前网络环境选择，代理端口相同）
              </div>
              <div class="account-modal-stack">
                <div v-for="item in captureFlow.publicInfo.addresses" :key="item.address" class="flex items-center justify-between gap-2">
                  <span class="min-w-0 break-all ui-text-tiny-12 font-mono" :style="{ color: 'var(--theme-text)' }">{{ item.address }}:{{ captureFlow.publicInfo.mitmPort }}</span>
                  <span class="flex-none rounded px-1.5 py-0.5 ui-text-tiny-10 font-medium" :style="{ color: item.kind === 'tailscale' ? '#0ea5e9' : item.kind === 'lan' ? '#10b981' : 'var(--theme-text)', background: 'color-mix(in srgb, currentColor 10%, transparent)' }">
                    {{ item.kind === 'tailscale' ? 'Tailscale' : item.kind === 'lan' ? '局域网' : '其他' }}
                  </span>
                </div>
              </div>
            </div>

            <div class="rounded-lg bg-gray-50 p-3 ui-text-medium-14 dark:bg-gray-800 account-modal-stack">
              <div class="flex items-center justify-between gap-3">
                <span>Code</span>
                <span :class="captureFlow.codeCaptured ? 'text-green-600 dark:text-green-400' : 'text-amber-600 dark:text-amber-400'">{{ captureFlow.codeCaptured ? '已获取' : '等待中' }}</span>
              </div>
              <div v-if="captureFlow.platform === 'qq'" class="flex items-center justify-between gap-3">
                <span>好友 GID</span>
                <span :style="{ color: 'var(--theme-primary)' }">{{ captureFlow.friendCount }} 个</span>
              </div>
              <div class="flex items-center justify-between gap-3">
                <span>剩余时间</span>
                <span>{{ captureFlow.publicInfo.remainingSec }} 秒</span>
              </div>
            </div>

            <div class="flex flex-wrap justify-end gap-3">
              <BaseButton variant="secondary" size="sm" :href="captureFlow.publicInfo.certificateUrl">
                <span class="i-carbon-certificate" /> 打开证书
              </BaseButton>
              <BaseButton variant="outline" size="sm" @click="cancelCaptureSession">
                取消抓取
              </BaseButton>
              <BaseButton v-if="captureFlow.codeCaptured" variant="primary" size="sm" :loading="captureCompleting" @click="completeCaptureAccount">
                {{ editData ? '立即更新' : '立即添加' }}
              </BaseButton>
            </div>
          </template>
        </div>
      </div>
    </NCard>
  </NModal>
  <ActionConfirmDialog
    :show="showCaptureHelp"
    title="抓包登录使用说明"
    :width="460"
    @confirm="showCaptureHelp = false"
    @cancel="showCaptureHelp = false"
  >
    <div class="grid grid-cols-2 gap-3">
      <BaseButton :variant="captureHelpMode === 'first' ? 'primary' : 'outline'" size="sm" @click="captureHelpMode = 'first'">
        首次使用
      </BaseButton>
      <BaseButton :variant="captureHelpMode === 'daily' ? 'primary' : 'outline'" size="sm" @click="captureHelpMode = 'daily'">
        已装证书
      </BaseButton>
    </div>

    <div class="gap-y-2 flex flex-col">
      <div v-for="(step, index) in captureHelpSteps" :key="step" class="flex items-start gap-3 ui-text-tiny-12 leading-5" :style="{ color: 'var(--theme-text)' }">
        <span class="flex-none opacity-60">{{ index + 1 }}.</span>
        <span class="min-w-0 break-words">{{ step }}</span>
      </div>
    </div>

    <template v-if="captureHelpMode === 'first'">
      <div class="capture-device-help grid gap-3 pt-3">
        <div class="text-center ui-text-small-13 font-semibold" :style="{ color: 'var(--theme-text)' }">
          证书安装帮助
        </div>
        <div class="grid grid-cols-2 gap-3">
          <BaseButton :variant="captureHelpDevice === 'ios' ? 'primary' : 'outline'" size="sm" @click="captureHelpDevice = 'ios'">
            iPhone / iPad
          </BaseButton>
          <BaseButton :variant="captureHelpDevice === 'android' ? 'primary' : 'outline'" size="sm" @click="captureHelpDevice = 'android'">
            Android
          </BaseButton>
        </div>
        <div class="gap-y-2 flex flex-col">
          <div v-for="(step, index) in captureDeviceSteps" :key="step" class="flex items-start gap-3 ui-text-tiny-12 leading-5" :style="{ color: 'var(--theme-text)' }">
            <span class="flex-none opacity-60">{{ index + 1 }}.</span>
            <span class="break-words">{{ step }}</span>
          </div>
        </div>
      </div>
    </template>

    <div class="grid gap-y-2 rounded-lg bg-amber-50 px-3 py-3 ui-text-tiny-12 text-amber-800 leading-5 dark:bg-amber-900/20 dark:text-amber-200">
      <div>每次任务的代理端口可能变化，请以当前页面显示为准。</div>
      <div>
        服务端会自动释放代理，但账号完成后仍需在手机上手动关闭 Wi-Fi 代理。
      </div>
      <div v-if="capturePlatform === 'wx'">
        微信抓取成功后无法继续进入农场属于正常现象。
      </div>
    </div>
  </ActionConfirmDialog>
</template>

<style scoped>
.capture-device-help {
  position: relative;
}

.capture-device-help::before {
  position: absolute;
  inset-block-start: 0;
  inset-inline: -12px;
  border-block-start: 1px solid var(--ui-border);
  content: '';
}

.account-modal-card {
  width: min(340px, calc(100vw - 24px));
}

.account-login-tabs {
  padding-block-start: 0;
}

.account-login-tabs.n-tabs--line-type :deep(.n-tabs-wrapper) {
  flex: 1;
  gap: 12px;
}

.account-login-tabs.n-tabs--line-type :deep(.n-tabs-tab-wrapper),
.account-login-tabs.n-tabs--line-type :deep(.n-tabs-tab) {
  width: auto;
  min-width: 0;
  flex: 1 1 0;
  justify-content: center;
}

.account-login-tabs.n-tabs--line-type :deep(.n-tabs-tab) {
  padding-block-start: 0;
}

.account-login-methods {
  display: grid;
  grid-auto-columns: minmax(0, 1fr);
  grid-auto-flow: column;
  gap: 12px;
}

.account-platform-options {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
}

.account-platform-options :deep(.n-checkbox__label) {
  font-size: var(--ui-font-size-small-13);
}

.account-modal-content {
  --account-field-text-inset: 12px;
  max-height: calc(100dvh - 24px);
  padding: 12px;
}

.account-modal-content,
.account-modal-stack {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
}

.account-modal-content--qr {
  block-size: min(420px, calc(100dvh - 26px));
  align-content: start;
}

.account-text-field {
  display: grid;
  min-width: 0;
  gap: 4px;
}

.account-qr-square {
  inline-size: min(144px, 100%);
  aspect-ratio: 1;
}

.account-text-input {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  block-size: var(--ui-content-item-control-height-30);
  padding: 0 4px;
  border: 1px solid var(--glass-border);
  /* The select draws its border as an overlay, while the native input includes it in the box. */
  padding-inline-start: calc(var(--account-field-text-inset) - 1px);
  border-radius: 6px;
  background: var(--glass-input);
  color: var(--ui-ink);
  font-size: var(--ui-font-size-small-13);
  line-height: normal;
}

.account-text-input::placeholder {
  color: var(--ui-subtle);
}

.account-text-input:focus {
  border-color: var(--ui-primary);
  outline: none;
}

.account-text-input:disabled {
  opacity: 0.55;
}

.account-modal-content :deep(.account-qr-channel .n-base-selection) {
  --n-height: var(--ui-content-item-control-height-30) !important;
  --n-padding-single: 0 26px 0 var(--account-field-text-inset) !important;
  block-size: var(--ui-content-item-control-height-30);
}
</style>
