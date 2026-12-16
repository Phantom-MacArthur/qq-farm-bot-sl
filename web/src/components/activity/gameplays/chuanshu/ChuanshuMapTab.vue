<script setup lang="ts">
import type { TravelActivityDto, TravelCityDto, TravelCollectionDto } from '@/stores/travel'
import { computed, ref, watch } from 'vue'
import CommerceItemImage from '@/components/commerce/CommerceItemImage.vue'
import { travelAsset } from './assets'

const props = defineProps<{ activity: TravelActivityDto | null }>()

const cities = computed<TravelCityDto[]>(() => props.activity?.cities ?? [])
function showPostcardsIfClipped(event: MouseEvent) {
  const label = event.currentTarget as HTMLElement
  label.title = label.scrollWidth > label.clientWidth ? label.textContent?.trim() || '' : ''
}

/** 未解锁统一用地图图集里的锁定图（彩色图只给已发现的城）。 */
const LOCK_ICON = travelAsset('img_petTravelMap_locking1')
const MAP_BG = travelAsset('img_petTravelMap_map0')

const failedImages = ref(new Set<string>())
function markFailed(key: string) {
  failedImages.value = new Set(failedImages.value).add(key)
}

function displayName(city: TravelCityDto) {
  return city.hidden && !city.discovered ? '？？？' : city.name
}

function initial(city: TravelCityDto) {
  return city.hidden && !city.discovered ? '?' : city.name.slice(0, 1)
}

/** 城市图标：已发现用彩色实景图，未发现用灰色锁定图。 */
function cityIcon(city: TravelCityDto) {
  if (!city.discovered || !city.image)
    return LOCK_ICON
  return travelAsset(city.image)
}

/**
 * 服务端只给城市相对坐标（成都 0,0 / 攀枝花 400,400 / 广元 -200,-200），
 * 这里按当前城市的 min/max 归一化到地图面板内，留出边距避免贴边裁切。
 */
const bounds = computed(() => {
  const xs = cities.value.map(city => Number(city.position?.x) || 0)
  const ys = cities.value.map(city => Number(city.position?.y) || 0)
  return {
    minX: Math.min(0, ...xs),
    maxX: Math.max(0, ...xs),
    minY: Math.min(0, ...ys),
    maxY: Math.max(0, ...ys),
  }
})

function pinStyle(city: TravelCityDto) {
  const { minX, maxX, minY, maxY } = bounds.value
  const spanX = Math.max(1, maxX - minX)
  const spanY = Math.max(1, maxY - minY)
  const x = Number(city.position?.x) || 0
  const y = Number(city.position?.y) || 0
  // 协议里的 y 向上为正，屏幕向下为正，所以取反。
  return {
    left: `${9 + ((x - minX) / spanX) * 82}%`,
    top: `${13 + ((maxY - y) / spanY) * 74}%`,
  }
}

const selectedId = ref('')
watch(cities, (list) => {
  if (!list.length)
    return
  if (list.some(city => city.id === selectedId.value))
    return
  selectedId.value = (list.find(city => city.discovered) || list[0])!.id
}, { immediate: true })

const selected = computed<TravelCityDto | null>(() => (
  cities.value.find(city => city.id === selectedId.value) || null
))

const selectedCollections = computed<TravelCollectionDto[]>(() => {
  const name = selected.value?.name
  return name ? (props.activity?.collections ?? []).filter(item => item.city === name) : []
})

function select(city: TravelCityDto) {
  selectedId.value = city.id
}
</script>

<template>
  <div class="map">
    <div class="board">
      <div class="board__stage">
        <div class="board__inner">
          <img class="board__bg" :src="MAP_BG" alt="" loading="lazy">
          <button
            v-for="city in cities"
            :key="city.id"
            type="button"
            class="pin"
            :class="{
              'pin--found': city.discovered,
              'pin--lock': !city.discovered,
              'pin--on': selectedId === city.id,
            }"
            :style="pinStyle(city)"
            @click="select(city)"
          >
            <img
              v-if="!failedImages.has(cityIcon(city))"
              :src="cityIcon(city)"
              alt=""
              loading="lazy"
              @error="markFailed(cityIcon(city))"
            >
            <span v-else class="pin__fallback">{{ initial(city) }}</span>
            <!-- 未发现的城不显示名字（隐藏地点更不能剧透），点亮后才挂牌 -->
            <span v-if="city.discovered" class="pin__label">{{ city.name }}</span>
          </button>
        </div>
      </div>

      <aside class="board__side">
        <template v-if="selected">
          <div class="detail">
            <div class="detail__art">
              <CommerceItemImage :src="cityIcon(selected)" :alt="displayName(selected)" size="sm" />
            </div>
            <div class="detail__head">
              <b>{{ displayName(selected) }}</b>
              <span class="detail__state" :class="{ 'detail__state--found': selected.discovered }">
                {{ selected.discovered ? '已发现' : '未发现' }}
              </span>
            </div>
            <p class="detail__desc">
              {{ selected.hidden && !selected.discovered ? '隐藏地点，首次到访后揭晓。' : selected.desc }}
            </p>
            <div v-if="selected.cards.length" class="detail__cards">
              <span class="detail__cards-title">明信片 {{ selected.cards.filter(card => card.owned).length }}/{{ selected.cards.length }}</span>
              <ul>
                <li v-for="card in selected.cards" :key="card.id" :class="{ 'is-owned': card.owned }">
                  <img
                    v-if="card.image && !failedImages.has(`card-${card.id}`)"
                    :src="travelAsset(card.image)"
                    alt=""
                    loading="lazy"
                    @error="markFailed(`card-${card.id}`)"
                  >
                  <span v-else class="detail__card-fallback">{{ card.name.slice(0, 1) }}</span>
                  <small>{{ card.name }}</small>
                </li>
              </ul>
            </div>
            <div v-if="selectedCollections.length" class="detail__cards">
              <span class="detail__cards-title">文创藏品 {{ selectedCollections.filter(item => item.activated).length }}/{{ selectedCollections.length }}</span>
              <ul>
                <li v-for="item in selectedCollections" :key="item.id" :class="{ 'is-owned': item.activated }">
                  <img
                    v-if="item.image && !failedImages.has(`collect-${item.id}`)"
                    :src="travelAsset(item.image)"
                    alt=""
                    loading="lazy"
                    @error="markFailed(`collect-${item.id}`)"
                  >
                  <span v-else class="detail__card-fallback">{{ item.name.slice(0, 1) }}</span>
                  <small>{{ item.name }}</small>
                </li>
              </ul>
            </div>
          </div>
        </template>
        <p v-else class="empty-line">
          还没有地图数据
        </p>
      </aside>
    </div>

    <div class="cities">
      <button
        v-for="city in cities"
        :key="city.id"
        type="button"
        class="city"
        :class="{
          'city--found': city.discovered,
          'city--hidden': city.hidden && !city.discovered,
          'city--on': selectedId === city.id,
        }"
        @click="select(city)"
      >
        <CommerceItemImage
          class="city__thumb" :src="cityIcon(city)" alt="" size="sm"
        />
        <span class="city__body">
          <span class="city__head">
            <b>{{ displayName(city) }}</b>
            <span class="city__state">{{ city.discovered ? '已发现' : '未发现' }}</span>
          </span>
          <span class="city__desc">
            {{ city.hidden && !city.discovered ? '隐藏地点，首次到访后揭晓。' : city.desc }}
          </span>
        </span>
        <span v-if="city.cards.length" class="city__cards" @mouseenter="showPostcardsIfClipped">
          明信片：{{ city.cards.map(card => card.name).join('、') }}
        </span>
      </button>
    </div>

  </div>
</template>

<style scoped>
.map {
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.board {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 268px;
  gap: 12px;
  padding: 12px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background:
    radial-gradient(circle at 12% 8%, color-mix(in srgb, #7fb069 14%, transparent), transparent 58%),
    var(--ui-surface-solid);
  box-shadow: var(--ui-shadow-sm);
}
.board__stage {
  position: relative;
  min-width: 0;
  min-height: 283px;
  border-radius: 12px;
  background: #dfe6cf;
  overflow: hidden;
}
.board__inner,
.board__bg {
  position: absolute;
  inset: 0;
}
.board__bg {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center;
}
.pin {
  position: absolute;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  width: 84px;
  padding: 0;
  border: none;
  background: transparent;
  transform: translate(-50%, -50%);
  cursor: pointer;
}
.pin img,
.pin__fallback {
  width: 62px;
  height: 62px;
  object-fit: contain;
  transition: transform 0.16s ease;
}
.pin__fallback {
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: #fdf8ec;
  border: 2px solid #fffdf6;
  box-shadow:
    0 0 0 1px rgb(150 116 66 / 26%),
    0 5px 14px rgb(60 42 18 / 26%);
  font-size: var(--ui-font-size-large-20);
  font-weight: 400;
  color: #b39a76;
}
/* 未点亮：只留锁徽章，尺寸小一圈，不加名字 */
.pin--lock img,
.pin--lock .pin__fallback {
  width: 46px;
  height: 46px;
  border-radius: 50%;
  background: transparent;
  border: none;
  box-shadow: 0 3px 9px rgb(60 42 18 / 18%);
  opacity: 0.9;
}
.pin:hover img,
.pin:hover .pin__fallback {
  transform: scale(1.07);
}
.pin--on.pin--lock img,
.pin--on .pin__fallback {
  box-shadow:
    0 0 0 3px color-mix(in srgb, #d2691e 72%, transparent),
    0 6px 16px rgb(60 42 18 / 28%);
}
.pin__label {
  max-width: 84px;
  padding: 1px 9px 2px;
  border-radius: 999px;
  border: 1px solid rgb(150 116 66 / 30%);
  font-size: var(--ui-font-size-tiny-11);
  font-weight: 400;
  letter-spacing: 0.5px;
  color: #6b4a26;
  background: linear-gradient(180deg, #fffdf6, #f6e8cd);
  box-shadow: 0 2px 5px rgb(60 42 18 / 14%);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.pin--on .pin__label {
  border-color: #d2691e;
}
.board__side {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.detail {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface-solid);
}
.detail__art {
  display: grid;
  place-items: center;
}
.detail__art :deep(.item-image) {
  width: 49px;
  height: 49px;
  border: 0;
}
.detail__art :deep(img),
.city__thumb :deep(img) {
  width: 100%;
  height: 100%;
  transform: scale(1.25);
}
.detail__head {
  display: flex;
  align-items: baseline;
  gap: 8px;
}
.detail__head b {
  font-size: var(--ui-font-size-medium-14);
  color: var(--ui-ink);
}
.detail__state {
  font-size: var(--ui-font-size-tiny-11);
  color: var(--ui-subtle);
}
.detail__state--found {
  color: var(--ui-primary);
}
.detail__desc {
  margin: 0;
  font-size: var(--ui-font-size-tiny-12);
  line-height: 1.6;
  color: var(--ui-muted);
}
.detail__cards {
  padding-top: 8px;
  border-top: 1px dashed var(--ui-border);
}
.detail__cards-title {
  font-size: var(--ui-font-size-tiny-11);
  color: var(--ui-subtle);
}
.detail__cards ul {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
  padding-block-start: 6px;
  list-style: none;
}
.detail__cards li {
  display: flex;
  flex-direction: column;
  gap: 2px;
  align-items: center;
  min-width: 0;
}
.detail__cards img,
.detail__card-fallback {
  width: 100%;
  aspect-ratio: 1;
  border-radius: 7px;
  object-fit: cover;
  background: var(--ui-surface-soft);
  filter: grayscale(1) saturate(0.2) opacity(0.66);
}
.detail__cards .is-owned img,
.detail__cards .is-owned .detail__card-fallback {
  filter: none;
}
.detail__card-fallback {
  display: grid;
  place-items: center;
  font-size: var(--ui-font-size-small-13);
  font-weight: 400;
  color: var(--ui-subtle);
}
.detail__cards small {
  max-width: 100%;
  font-size: var(--ui-font-size-tiny-10);
  color: var(--ui-subtle);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cities {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(258px, 100%), 1fr));
  gap: 10px;
}
.city {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-content: start;
  gap: 8px 12px;
  padding: 12px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface-solid);
  box-shadow: var(--ui-shadow-sm);
  text-align: left;
  cursor: pointer;
  transition: transform 0.16s ease, box-shadow 0.16s ease, border-color 0.16s ease;
}
.city:hover {
  transform: translateY(-2px);
  box-shadow: var(--ui-shadow-md);
}
.city--on {
  border-color: color-mix(in srgb, #c96a35 52%, var(--ui-border));
}
.city--hidden {
  background: color-mix(in srgb, var(--ui-surface-soft) 62%, var(--ui-surface-solid));
  border-style: dashed;
}
.city .city__thumb {
  align-self: center;
  width: 46px;
  height: 46px;
  border: 0;
  background: transparent;
}
.city--hidden .city__thumb :deep(img) {
  filter: grayscale(1) saturate(0.3) opacity(0.72);
}
.city__body {
  display: flex;
  justify-content: center;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.city__head {
  display: flex;
  align-items: baseline;
  gap: 8px;
}
.city__head b {
  font-size: var(--ui-font-size-small-13);
  font-weight: 400;
  color: var(--ui-ink);
}
.city__state {
  font-size: var(--ui-font-size-tiny-11);
  color: var(--ui-subtle);
}
.city--found .city__state {
  color: var(--ui-primary);
}
.city__desc {
  margin: 0;
  font-size: var(--ui-font-size-tiny-12);
  line-height: 1.5;
  color: var(--ui-muted);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.city__cards {
  grid-column: 1 / -1;
  min-width: 0;
  overflow: hidden;
  color: var(--ui-subtle);
  font-size: var(--ui-font-size-tiny-11);
  line-height: 1.5;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.empty-line {
  margin: 0;
  padding: 24px 12px;
  border: 1px dashed var(--ui-border);
  border-radius: 10px;
  font-size: var(--ui-font-size-tiny-12);
  color: var(--ui-subtle);
  text-align: center;
}
@container (max-width: 640px) {
  .board {
    grid-template-columns: minmax(0, 1fr);
  }
}
b, strong, h2, h3, h4, h5, dt, button { font-weight: 400; }
</style>
