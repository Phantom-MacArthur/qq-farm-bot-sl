<script setup lang="ts">
import { ref, watch } from 'vue'

const props = withDefaults(defineProps<{
  src?: string
  alt?: string
  size?: 'sm' | 'md' | 'lg'
  fitVisiblePixels?: boolean
  visibleAreaRatio?: number
}>(), {
  src: '',
  alt: '',
  size: 'md',
})

const failed = ref(false)
const fittedImage = ref('')
const skipCrop = ref(false)
watch([() => props.src, () => props.fitVisiblePixels, () => props.visibleAreaRatio], () => {
  failed.value = false
  fittedImage.value = ''
  skipCrop.value = false
})

function fitImage(event: Event) {
  const img = event.currentTarget as HTMLImageElement
  if (!props.fitVisiblePixels || fittedImage.value || skipCrop.value || !img.naturalWidth || !img.naturalHeight)
    return

  const canvas = document.createElement('canvas')
  const reduction = Math.min(1, 256 / Math.max(img.naturalWidth, img.naturalHeight))
  const width = canvas.width = Math.max(1, Math.round(img.naturalWidth * reduction))
  const height = canvas.height = Math.max(1, Math.round(img.naturalHeight * reduction))
  const context = canvas.getContext('2d')
  if (!context)
    return

  try {
    context.drawImage(img, 0, 0, width, height)
    const { data } = context.getImageData(0, 0, width, height)
    let left = width
    let top = height
    let right = 0
    let bottom = 0
    let visiblePixels = 0
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        // Ignore faint antialiasing and translucent pixels outside the visible artwork.
        if ((data[(y * width + x) * 4 + 3] ?? 0) >= 32) {
          visiblePixels++
          left = Math.min(left, x)
          top = Math.min(top, y)
          right = Math.max(right, x + 1)
          bottom = Math.max(bottom, y + 1)
        }
      }
    }
    if (right <= left || bottom <= top)
      return

    const artworkWidth = right - left
    const artworkHeight = bottom - top
    const areaRatio = props.visibleAreaRatio
    // Give wider or sparser artwork more room while keeping its original proportions.
    const frameSize = areaRatio && areaRatio > 0 && areaRatio <= 1
      ? Math.ceil(Math.max(artworkWidth, artworkHeight, Math.sqrt(visiblePixels / areaRatio)))
      : 0
    if (!frameSize && left === 0 && top === 0 && right === width && bottom === height)
      return

    const cropped = document.createElement('canvas')
    cropped.width = frameSize || artworkWidth
    cropped.height = frameSize || artworkHeight
    const croppedContext = cropped.getContext('2d')
    if (!croppedContext)
      return
    const x = Math.floor((cropped.width - artworkWidth) / 2)
    const y = Math.floor((cropped.height - artworkHeight) / 2)
    croppedContext.drawImage(canvas, left, top, artworkWidth, artworkHeight, x, y, artworkWidth, artworkHeight)
    fittedImage.value = cropped.toDataURL()
  }
  catch {
    // Cross-origin images keep their standard object-fit layout.
  }
}

function onImageError() {
  if (fittedImage.value) {
    // If data images are blocked, keep displaying the original image.
    fittedImage.value = ''
    skipCrop.value = true
    return
  }
  failed.value = true
}
</script>

<template>
  <div class="item-image" :class="[`item-image--${size}`, { 'item-image--fit-visible': fitVisiblePixels }]">
    <img v-if="src && !failed" :src="fittedImage || src" :alt="alt" @load="fitImage" @error="onImageError">
    <div v-else class="i-carbon-image text-gray-400" aria-hidden="true" />
  </div>
</template>

<style scoped>
.item-image {
  display: grid;
  place-items: center;
  flex: none;
  overflow: hidden;
  border: 1px solid rgba(125, 101, 68, 0.14);
  border-radius: 8px;
}
.item-image img {
  width: 88%;
  height: 88%;
  object-fit: contain;
  image-rendering: auto;
}
.item-image--fit-visible {
  border-radius: 0;
}
.item-image--fit-visible img {
  width: 100%;
  height: 100%;
}
.item-image--sm {
  width: 36px;
  height: 36px;
}
.item-image--md {
  width: 64px;
  height: 64px;
}
.item-image--lg {
  width: clamp(112px, 18vw, 164px);
  height: clamp(112px, 18vw, 164px);
}
</style>
