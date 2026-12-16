<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import CatalogPanel from '@/components/catalog/CatalogPanel.vue'
import bundledItems from '@/components/catalog/default-items.json'
import {
  cleanDescription,
  ITEM_TYPE_FILTER_OPTIONS,
  ITEM_TYPE_LABELS,
  RARITY_FILTER_OPTIONS,
  RARITY_LABELS,
  useCatalogPaging,
  useImageErrors,
} from '@/components/catalog/catalogShared'
import CatalogSortButton from '@/components/catalog/CatalogSortButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import { usePublicCatalog } from '@/composables/usePublicCatalog'
import { useSortToggle } from '@/composables/useSortToggle'
import { vLazySrc } from '@/directives/lazy-src'

/* 道具列表：类型/稀有度筛选 + 名称/类型/稀有度排序（可切换正序倒序）。
   本组件独占自己的数据与状态，不再需要按页签做条件渲染。 */

interface CatalogItem {
  id: number
  type: number
  name: string
  canUse: number
  rarity: number
  image?: string
  desc?: string
  effectDesc?: string
}

const { catalog: list, load, unavailable } = usePublicCatalog<CatalogItem[]>(
  '/api/config/items',
  bundledItems,
  (value): value is CatalogItem[] => Array.isArray(value) && value.length > 0,
)
const searchKeyword = ref('')
const typeFilter = ref('')
const rarityFilter = ref('')
const { imageErrors, mark } = useImageErrors()
watch(unavailable, (offline) => {
  if (!offline)
    imageErrors.value = {}
})
const { currentPage, pageCount, slice } = useCatalogPaging()

const SORT_OPTIONS = [
  { value: 'name', label: '名称' },
  { value: 'type', label: '类型' },
  { value: 'rarity', label: '稀有度' },
  { value: 'canUse', label: '可使用' },
]
// 默认按名称排序
const { sort, dir, direction, select } = useSortToggle('name')
const sortLabel = computed(() => SORT_OPTIONS.find(o => o.value === sort.value)?.label || '排序')

function sortValue(item: any, key: string) {
  if (key === 'canUse')
    return Number(item.canUse) || 0
  if (key === 'rarity')
    return Number(item.rarity) || 0
  if (key === 'type')
    return Number(item.type) || 0
  return String(item.name || '')
}

const filtered = computed(() => {
  let result = list.value
  if (searchKeyword.value) {
    const kw = searchKeyword.value.toLowerCase()
    result = result.filter((i: any) => i.name?.toLowerCase().includes(kw))
  }
  if (typeFilter.value) {
    const t = Number(typeFilter.value)
    result = result.filter((i: any) => i.type === t)
  }
  if (rarityFilter.value !== '') {
    const r = Number(rarityFilter.value)
    result = result.filter((i: any) => i.rarity === r)
  }
  const key = sort.value
  const d = direction.value
  return [...result].sort((a: any, b: any) => {
    const va = sortValue(a, key)
    const vb = sortValue(b, key)
    if (typeof va === 'number' && typeof vb === 'number')
      return (va - vb) * d
    return String(va).localeCompare(String(vb)) * d
  })
})

const paginated = computed(() => slice(filtered.value))
const totalPages = computed(() => pageCount(filtered.value.length))

const RARITY_COLORS: Record<number, string> = {
  0: 'var(--ui-ink)',
  1: 'var(--ui-primary)',
  2: 'var(--ui-blue)',
  3: 'var(--ui-violet)',
  4: 'var(--ui-danger)',
  5: 'var(--ui-warning)',
}

watch([searchKeyword, typeFilter, rarityFilter, sort, dir], () => {
  currentPage.value = 1
})
watch(totalPages, (pages) => {
  currentPage.value = Math.min(currentPage.value, pages)
})

/** 只有用户点击刷新才让图标转圈，挂载时的自动加载不碰按钮。 */
const manualRefreshing = ref(false)
async function refreshItems() {
  if (manualRefreshing.value || unavailable.value)
    return
  manualRefreshing.value = true
  try {
    await load()
  }
  finally {
    manualRefreshing.value = false
  }
}

</script>

<template>
  <CatalogPanel v-model:page="currentPage" :page-count="totalPages">
    <template #toolbar>
      <BaseInput v-model="searchKeyword" type="search" clearable placeholder="输入名称搜索" />
      <div class="catalog-tools">
        <BaseSelect v-model="typeFilter" :options="ITEM_TYPE_FILTER_OPTIONS" fit-width />
        <BaseSelect v-model="rarityFilter" :options="RARITY_FILTER_OPTIONS" fit-width />
        <div class="layout-flex-spacer" aria-hidden="true" />
        <div class="catalog-tools__actions">
          <CatalogSortButton
            :options="SORT_OPTIONS"
            :current="sort"
            :dir="dir"
            :label="sortLabel"
            @select="select"
          />
          <RefreshButton
            title="刷新道具列表"
            :loading="manualRefreshing"
            :disabled="manualRefreshing || unavailable"
            @click="refreshItems"
          />
        </div>
      </div>
    </template>

    <div v-if="filtered.length === 0" class="catalog-empty">
      {{ searchKeyword || typeFilter ? '没有匹配的道具' : '暂无道具数据' }}
    </div>
    <div v-else class="catalog-table-scroll item-table-scroll panel-end-space">
      <table class="catalog-table item-table w-full table-auto whitespace-nowrap text-center ui-text-medium-14">
        <colgroup>
          <col class="item-table__name-column">
          <col class="item-table__type-column">
          <col>
        </colgroup>
        <thead class="border-b bg-gray-50 ui-text-tiny-12 text-gray-500 uppercase dark:border-gray-700 dark:bg-gray-700/50 dark:text-gray-400">
          <tr>
            <th class="sticky left-0 z-2 px-3 py-3 font-medium">
              道具
            </th>
            <th class="px-1 py-3 font-medium">
              类型
            </th>
            <th class="px-3 py-3 text-left font-medium">
              描述
            </th>
          </tr>
        </thead>
        <tbody class="divide-y divide-gray-100 dark:divide-gray-700">
          <tr v-for="item in paginated" :key="item.id">
            <td class="sticky left-0 z-1 px-3 py-3 text-left">
              <div class="flex items-center gap-2">
                <div class="h-8 w-8 flex shrink-0 items-center justify-center">
                  <img
                    v-if="item.image && !imageErrors[item.id]"
                    v-lazy-src="item.image"
                    class="h-8 w-8 object-contain"
                    loading="lazy"
                    decoding="async"
                    @error="mark(item.id)"
                  >
                  <div v-else class="i-carbon-box ui-text-large-20 text-gray-400" />
                </div>
                <span class="item-table__name" :style="{ color: RARITY_COLORS[item.rarity] || RARITY_COLORS[0] }" :title="`${item.name} · ${RARITY_LABELS[item.rarity] || RARITY_LABELS[0]}`">
                  {{ item.name }}
                </span>
              </div>
            </td>
            <td class="px-1 py-2">
              <span class="inline-block whitespace-nowrap rounded-full bg-blue-100 px-2 py-0.5 ui-text-tiny-12 text-blue-600 font-medium dark:bg-blue-900/30 dark:text-blue-400">
                {{ ITEM_TYPE_LABELS[item.type] || `类型${item.type}` }}
              </span>
            </td>
            <td class="px-3 py-2 text-left ui-text-tiny-12 text-gray-400">
              <div class="item-table__description">{{ cleanDescription(item) || '-' }}</div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </CatalogPanel>
</template>

<style scoped>
.item-table > tbody > tr:last-child > td {
  padding-block-end: 0;
}

.item-table {
  min-width: 0;
}

.catalog-table-scroll.item-table-scroll {
  overflow-x: hidden;
}

.item-table__name-column {
  width: 1px;
}

.item-table__type-column {
  width: 1px;
}

.item-table :is(th, td):nth-child(2) {
  padding-inline: 12px;
}

.item-table :is(th, td):nth-child(3) {
  padding-left: 20px;
}

.item-table__name {
  white-space: nowrap;
  font-family: "PingFang SC", "Microsoft YaHei", sans-serif;
  font-weight: var(--fw-400);
}

.item-table__description {
  width: 0;
  min-width: 100%;
  white-space: pre-line;
  overflow-wrap: anywhere;
}

.catalog-empty {
  padding: 64px var(--ui-main-card-inset);
  text-align: center;
  color: var(--ui-subtle);
}
</style>
