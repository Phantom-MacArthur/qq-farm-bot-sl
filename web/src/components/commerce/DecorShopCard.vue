<script setup lang="ts">
import CommerceItemImage from '@/components/commerce/CommerceItemImage.vue'

defineProps<{ name: string, image: string, series?: string, source?: string, rarity?: number, rarityColor?: string, equipped?: boolean, locked?: boolean }>()
</script>

<template>
  <article class="decor-shop-item" :class="{ 'decor-shop-item--equipped': equipped }" :title="series || undefined">
    <div class="decor-shop-item__heading">
      <span class="decor-shop-item__name" :style="{ color: rarityColor || undefined }" :title="series ? `${name} · ${series}` : name">{{ name }}</span>
      <span v-if="rarity && rarity > 0" class="decor-shop-item__rarity" :style="{ color: rarityColor || undefined }" :aria-label="`品质 ${rarity} 星`" :title="`品质 ${rarity} 星`">
        {{ '★'.repeat(Math.min(5, rarity)) }}
      </span>
      <small v-if="source" class="decor-shop-item__source">{{ source }}</small>
    </div>
    <CommerceItemImage class="decor-shop-item__image" :class="{ 'decor-shop-item__image--locked': locked }" :src="image" :alt="name" size="sm" />
    <slot />
  </article>
</template>

<style scoped>
.decor-shop-item {
  display: grid;
  min-width: 0;
  grid-template-columns: 12px minmax(0, 1fr) 12px;
  grid-template-rows: auto minmax(72px, 1fr) auto;
  gap: 6px;
  column-gap: 0;
  padding-block: 12px;
  background: var(--ui-surface-strong);
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  text-align: center;
}
.decor-shop-item--equipped {
  outline: 2px solid #2a9d4b;
  outline-offset: -2px;
}
.decor-shop-item > *,
.decor-shop-item > :slotted(.goods-card__purchase) {
  grid-column: 2;
  min-width: 0;
}
.decor-shop-item__image {
  justify-self: center;
  align-self: start;
  inline-size: min(72px, 100%);
  block-size: 72px;
  border: 0;
  background: transparent;
}
.decor-shop-item__image--locked :deep(img) {
  filter: grayscale(1);
}
.decor-shop-item__name {
  overflow-wrap: anywhere;
  font-size: var(--ui-font-size-small-13);
  font-weight: 400;
}
.decor-shop-item__heading {
  display: grid;
  justify-items: center;
  gap: 4px;
}
.decor-shop-item__rarity,
.decor-shop-item__source {
  font-size: var(--ui-font-size-tiny-12);
}
.decor-shop-item__rarity {
  color: var(--ui-warning);
  line-height: 1;
}
.decor-shop-item__source {
  color: var(--ui-muted);
  overflow-wrap: anywhere;
}
</style>
