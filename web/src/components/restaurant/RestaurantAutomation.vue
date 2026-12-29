<script setup lang="ts">
import type { RestaurantFriend } from '@/stores/restaurant'
import type { AutomationConfig } from '@/stores/setting'
import { computed, onMounted, ref, watch } from 'vue'
import ActionConfirmDialog from '@/components/ActionConfirmDialog.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { useAccountStore } from '@/stores/account'
import { useRestaurantStore } from '@/stores/restaurant'
import { useSettingStore } from '@/stores/setting'
import { useToastStore } from '@/stores/toast'

const props = defineProps<{ accountId: string, friends: RestaurantFriend[] }>()
const emit = defineEmits<{ close: [], saved: [] }>()
const settings = useSettingStore()
const account = useAccountStore()
const toast = useToastStore()
const hints: Record<string, string> = {
  restaurant_upgrade: '发现已掌握的更高级同类菜品就更换，原有库存会损失。同等级仅售罄后更换为利润更高的菜品。',
  restaurant_restock: '每次巡检补齐主菜和配餐，余额不足时优先补库存比例最低的菜品。',
  restaurant_research: '有可研发主菜且没有在研菜品时，先试配再研发。保留美食金币，不使用钻石。',
  restaurant_friend_hire: '优先保证一名厨师和一名服务员，缺岗时可调岗。按厨师、服务员、安保轮转，厨师不超过灶台数。',
  restaurant_wages: '兼职结束后自动领取工资，并领取雇佣记录中可领取的结算物品。不会主动接单或雇佣员工。',
  restaurant_buy_barley: '仅购买限时商店的大麦，每份 10 张厨神券，每天最多 2 份。',
  restaurant_study: '只用可支配的美食金币派遣。托管期间到期自动召回并结算熟练度。',
}
const groups = [
  {
    title: '日常经营',
    options: [
      ['restaurant_clean', '清理自家垃圾'],
      ['restaurant_checkout', '到期订单结账'],
      ['restaurant_restock', '自动补货'],
      ['restaurant_place', '空槽自动上架'],
      ['restaurant_research', '自动研发主菜'],
      ['restaurant_upgrade', '优先上架高等级菜品'],
    ],
  },
  {
    title: '好友互动',
    options: [
      ['restaurant_mooch', '自动蹭饭'],
      ['restaurant_friend_hire', '自动雇佣好友'],
      ['restaurant_friend_clean', '清理好友垃圾'],
      ['restaurant_study', '自动偷师'],
    ],
  },
  {
    title: '奖励领取',
    options: [
      ['restaurant_tasks', '成长和每日任务'],
      ['restaurant_wages', '自动兼职'],
      ['restaurant_free_gifts', '商城免费礼包'],
      ['restaurant_buy_barley', '自动购买限时礼包'],
      ['restaurant_opening', '开业大吉'],
      ['restaurant_pass', '爆单计划'],
    ],
  },
] as const
const restaurant = useRestaurantStore()
const studyHosts = ref<RestaurantFriend[]>([])
const hosts = computed(() => {
  const options = new Map<string, RestaurantFriend>()
  for (const friend of [...props.friends, ...studyHosts.value]) {
    const gid = String(friend.gid)
    if (!/^[1-9]\d*$/.test(gid))
      continue
    options.set(gid, friend)
  }
  const sorted = Array.from(options.values()).sort((a, b) => (b.level || 0) - (a.level || 0))
  return [
    { value: 'auto', label: '自动选择好友' },
    ...sorted.map(({ gid, name, level }) => ({
      value: String(gid),
      label: [name || gid, level > 0 ? `Lv.${level}` : '等级未知'].join(' · '),
    })),
  ]
})
const shifts = [6, 12, 24].map(value => ({ label: `${value} 小时`, value }))
const config = ref<AutomationConfig>({})
const selectedHost = computed({
  get: () => config.value.restaurant_host || 'auto',
  set: (value: string) => { config.value.restaurant_host = value === 'auto' ? '' : value },
})
const ready = ref(false)
const saving = ref(false)
const hasAction = computed(() => config.value.restaurant_hire || groups.some(g => g.options.some(([key]) => config.value[key])))
const current = () => String(account.currentAccountId || '') === props.accountId

watch(() => config.value.restaurant_study, async (enabled, _, onCleanup) => {
  if (!enabled || studyHosts.value.length)
    return
  let active = true
  onCleanup(() => {
    active = false
  })
  try {
    const friends = await restaurant.loadStudyHosts(props.accountId)
    if (active && current())
      studyHosts.value = friends
  }
  catch {
    if (active && current())
      toast.warning('好友餐厅等级读取失败，已保留缓存好友')
  }
})

onMounted(async () => {
  try {
    if (!await settings.fetchSettings(props.accountId) || !current())
      throw new Error('读取托管设置失败')
    const auto = settings.settings.automation
    if (typeof auto.restaurant_enabled !== 'boolean')
      throw new Error('当前后端尚未支持餐厅托管，请重启更新后的助手')
    config.value = Object.fromEntries(Object.entries(auto).filter(([key]) => key.startsWith('restaurant_')))
    config.value.restaurant_interval_seconds ??= 20
    config.value.restaurant_hours ??= 6
    config.value.restaurant_wages ??= true
    config.value.restaurant_buy_barley ??= true
    ready.value = true
  }
  catch (error) {
    if (current()) {
      toast.error(error instanceof Error ? error.message : '读取托管设置失败')
      emit('close')
    }
  }
})

async function save() {
  if (!ready.value || saving.value || !current())
    return
  const c = config.value
  if (c.restaurant_enabled && !hasAction.value) {
    toast.warning('请至少选择一项托管操作')
    return
  }
  if (c.restaurant_enabled && c.restaurant_study && !hosts.value.some(host => host.value === selectedHost.value)) {
    toast.warning('请选择偷师好友')
    return
  }
  const valid = (v: unknown, min: number, max = Number.MAX_SAFE_INTEGER) =>
    Number.isSafeInteger(v) && Number(v) >= min && Number(v) <= max
  if (!valid(c.restaurant_interval_seconds, 20, 7200) || !valid(c.restaurant_reserve, 0)) {
    toast.warning('请检查巡检间隔和保留美食金币')
    return
  }
  saving.value = true
  try {
    const result = await settings.saveSettings(props.accountId, { automation: { ...c } })
    if (!current())
      return
    if (!result.ok) {
      toast.error(result.error || '保存托管设置失败')
      return
    }
    toast.success(c.restaurant_enabled ? '已开启餐厅托管' : '设置已保存，餐厅托管已关闭')
    emit('saved')
  }
  finally {
    saving.value = false
  }
}
</script>

<template>
  <ActionConfirmDialog
    show flush-body disable-focus-trap title="餐厅设置" :width="500" :loading="saving" :disabled="!ready" confirm-text="保存设置"
    @cancel="emit('close')" @confirm="save"
  >
    <div v-if="!ready" class="ui-loading-ring" aria-label="读取托管设置" />
    <div v-else class="automation">
      <div class="heading">
        <b>{{ account.currentAccount?.nick || account.currentAccount?.name || '当前账号' }}</b>
        <BaseSwitch v-model="config.restaurant_enabled" label="开启托管" :disabled="saving" />
      </div>
      <div class="fields">
        <BaseInput v-model="config.restaurant_interval_seconds" inline-label type="number" label="巡检间隔（秒）" :min="20" :max="7200" :disabled="saving" />
        <BaseInput v-model="config.restaurant_reserve" inline-label type="number" label="保留美食金币" :min="0" :disabled="saving" />
      </div>
      <section v-for="group in groups" :key="group.title">
        <div class="heading">
          <b>{{ group.title }}</b>
        </div>
        <div class="fields">
          <div v-for="[key, label] in group.options" :key="key" :title="hints[key]">
            <BaseSwitch v-model="config[key]" :label="label" :disabled="saving" />
          </div>
        </div>
        <BaseSelect
          v-if="group === groups[1] && config.restaurant_study"
          v-model="selectedHost" inline-label label="偷师好友" filterable
          :virtual-scroll="false" :options="hosts" :disabled="saving"
        />
      </section>
      <section>
        <div class="heading">
          <b>员工管理</b>
          <BaseSwitch v-model="config.restaurant_hire" :title="hints.restaurant_friend_hire" label="雇佣其他员工" :disabled="saving" />
        </div>
        <template v-if="config.restaurant_hire || config.restaurant_friend_hire">
          <div class="fields">
            <BaseSelect v-model="config.restaurant_hours" inline-label label="班次" :options="shifts" :disabled="saving" />
          </div>
        </template>
      </section>
    </div>
  </ActionConfirmDialog>
</template>

<style scoped>
.automation,
section {
  display: grid;
  gap: var(--ui-card-grid-gap);
  grid-template-columns: minmax(0, 1fr);
  font-size: var(--ui-font-size-small-13);
  color: var(--ui-ink);
}
.automation {
  max-height: min(68vh, 100dvh - 174px);
  overflow-y: auto;
  scrollbar-width: thin;
  padding-inline: var(--ui-main-card-inset);
}
section {
  border-top: 1px solid var(--ui-border);
  padding-top: var(--ui-card-grid-gap);
}
.heading {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.fields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(160px, 100%), 1fr));
  gap: var(--ui-card-grid-gap);
}
.fields :deep(.base-field__number--inset) {
  flex: 1 1 0;
  min-width: 0;
  --number-field-width: 100%;
}
</style>
