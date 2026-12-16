import { onBeforeUnmount, ref } from 'vue'

/** 复制成功后的对勾反馈在 2.5 秒后自动熄灭；连续复制会重新计时。 */
export const COPY_FEEDBACK_MS = 2500

export function useCopyFeedback(duration = COPY_FEEDBACK_MS) {
  const copied = ref(false)
  let timer: ReturnType<typeof setTimeout> | undefined

  function reset() {
    clearTimeout(timer)
    timer = undefined
    copied.value = false
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text)
    }
    catch {
      const previousFocus = document.activeElement
      const field = document.createElement('textarea')
      field.value = text
      field.readOnly = true
      field.style.cssText = 'position:fixed;inset:0 auto auto 0;opacity:0;pointer-events:none'
      document.body.append(field)
      try {
        field.select()
        if (!document.execCommand('copy'))
          throw new Error('复制失败')
      }
      finally {
        field.remove()
        if (previousFocus instanceof HTMLElement)
          previousFocus.focus({ preventScroll: true })
      }
    }
    clearTimeout(timer)
    copied.value = true
    timer = setTimeout(() => {
      copied.value = false
      timer = undefined
    }, duration)
  }

  onBeforeUnmount(() => clearTimeout(timer))
  return { copied, copy, reset }
}
