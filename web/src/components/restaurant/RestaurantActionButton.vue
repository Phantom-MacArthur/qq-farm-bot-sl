<script setup lang="ts">
import { ref } from 'vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useRestaurantStore } from '@/stores/restaurant'

const props = defineProps<{
  run: () => Promise<unknown> | void
  disabled?: boolean
}>()
const restaurant = useRestaurantStore()
const pending = ref(false)

// 共享请求锁只负责禁用。列表里即使两个按钮操作同一菜品，也只有发起请求的按钮转圈。
async function submit() {
  if (props.disabled || pending.value || restaurant.busy || restaurant.loading)
    return
  const request = props.run()
  if (!request)
    return
  pending.value = true
  try {
    await request
  }
  finally {
    pending.value = false
  }
}
</script>

<template>
  <BaseButton
    :disabled="disabled || restaurant.busy || restaurant.loading"
    :loading="pending" @click="submit"
  >
    <slot />
  </BaseButton>
</template>
