<script setup lang="ts">
import { useMessage } from 'naive-ui/es/message'
import { storeToRefs } from 'pinia'
import { nextTick, onBeforeUnmount, onMounted, watch } from 'vue'
import type { Toast } from '@/stores/toast'
import { useToastStore } from '@/stores/toast'

const toastStore = useToastStore()
const { toasts } = storeToRefs(toastStore)
const message = useMessage()
const queue: Toast[] = []
const visibleWidths = new Map<number, number>()
let measuring = false

function displayNext() {
  const toast = queue[0]
  if (!toast || measuring) return

  const lane = document.querySelector<HTMLElement>('.app-toast-lane')
  const anchor = document.querySelector<HTMLElement>('.page-header__toast-anchor')
  const anchored = window.innerWidth >= 800 && CSS.supports('left', 'anchor(left)')
  const width = lane?.clientWidth || (anchored && anchor ? anchor.clientWidth : window.innerWidth)
  const context = document.createElement('canvas').getContext('2d')
  const sample = lane?.querySelector<HTMLElement>('.n-message__content')
  const style = getComputedStyle(sample || document.body)
  if (context) context.font = `${style.fontWeight} ${sample ? style.fontSize : '14px'} ${style.fontFamily}`
  const sampleWrapper = sample?.closest<HTMLElement>('.n-message-wrapper')
  const chromeWidth = sample && sampleWrapper
    ? sampleWrapper.offsetWidth - sample.offsetWidth
    : 84
  const needed = Math.ceil((context?.measureText(toast.message).width ?? toast.message.length * 14) + chromeWidth)
  const used = [...visibleWidths.values()].reduce((sum, value) => sum + value + 6, 0)
  if (visibleWidths.size && used + needed > width) return

  queue.shift()
  visibleWidths.set(toast.id, Math.min(needed, width))
  measuring = true
  message[toast.type](toast.message, {
    duration: toast.duration ?? 3000,
    closable: true,
    keepAliveOnHover: true,
    onAfterLeave: () => {
      visibleWidths.delete(toast.id)
      displayNext()
    },
  })
  void nextTick(() => {
    const wrappers = document.querySelectorAll<HTMLElement>('.app-toast-lane .n-message-wrapper')
    const wrapper = wrappers[wrappers.length - 1]
    if (wrapper && visibleWidths.has(toast.id))
      visibleWidths.set(toast.id, wrapper.offsetWidth)
    measuring = false
    displayNext()
  })
}

watch(toasts, (items) => {
  for (const toast of [...items]) {
    queue.push(toast)
    toastStore.remove(toast.id)
  }
  displayNext()
}, { deep: true, immediate: true })

onMounted(() => window.addEventListener('resize', displayNext))
onBeforeUnmount(() => window.removeEventListener('resize', displayNext))
</script>

<template>
  <span class="hidden" aria-hidden="true" />
</template>
