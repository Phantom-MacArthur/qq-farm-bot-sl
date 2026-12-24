<script setup lang="ts">
import { ref, watch } from 'vue'

const props = defineProps<{ src: string, alt: string }>()
const croppedSrc = ref('')
let cropFailed = false
watch(() => props.src, () => {
  croppedSrc.value = ''
  cropFailed = false
})

function restoreOriginal() {
  if (!croppedSrc.value)
    return
  cropFailed = true
  croppedSrc.value = ''
}

function trimWhiteEdge(event: Event) {
  const image = event.currentTarget as HTMLImageElement
  const { naturalWidth: width, naturalHeight: height } = image
  if (croppedSrc.value || cropFailed || width !== height || width < 21)
    return

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context)
    return

  try {
    context.drawImage(image, 0, 0)
    const { data } = context.getImageData(0, 0, width, height)
    function isDark(x: number, y: number) {
      const offset = (y * width + x) * 4
      return data[offset + 3]! > 127 && Math.min(data[offset]!, data[offset + 1]!, data[offset + 2]!) < 128
    }
    let left = width
    let top = height
    let right = 0
    let bottom = 0
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (isDark(x, y)) {
          left = Math.min(left, x)
          top = Math.min(top, y)
          right = Math.max(right, x)
          bottom = Math.max(bottom, y)
        }
      }
    }
    if (right <= left || bottom <= top || Math.abs(right - left - (bottom - top)) > 1)
      return

    // The first dark run belongs to the upper-left finder pattern, seven modules wide.
    let finderEdge = left
    while (finderEdge <= right && isDark(finderEdge, top))
      finderEdge++
    const moduleSize = (finderEdge - left) / 7
    const moduleCount = (right - left + 1) / moduleSize
    const version = Math.round((moduleCount - 21) / 4)
    if (moduleSize < 1 || version < 0 || version > 39 || Math.abs(moduleCount - (21 + version * 4)) > 1)
      return
    const quietZone = Math.ceil(moduleSize * 4)
    if (Math.min(left, top, width - 1 - right, height - 1 - bottom) < quietZone)
      return
    const cropSize = Math.max(right - left, bottom - top) + 1 + quietZone * 2
    if (left === quietZone && top === quietZone && cropSize === width)
      return
    canvas.width = cropSize
    canvas.height = cropSize
    context.drawImage(image, -(left - quietZone), -(top - quietZone))
    croppedSrc.value = canvas.toDataURL()
  }
  catch {
    // If the browser disallows pixel reads, keep the original QR image.
  }
}
</script>

<template>
  <img :src="croppedSrc || src" :alt="alt" class="login-qr-image" @load="trimWhiteEdge" @error="restoreOriginal">
</template>

<style scoped>
.login-qr-image {
  inline-size: min(144px, 100%);
  block-size: auto;
}
</style>
