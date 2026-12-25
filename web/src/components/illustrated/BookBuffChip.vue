<template>
  <span class="book-buff-chip"><slot /></span>
</template>

<style scoped>
.book-buff-chip {
  display: inline-flex;
  align-items: center;
  padding: 0 8px;
  border: 1px solid color-mix(in srgb, var(--ui-primary) 45%, var(--ui-border));
  border-radius: 999px;
  color: var(--ui-primary);
  background: var(--ui-surface);
  font-size: var(--ui-font-size-tiny-12);
  line-height: 18px;
  cursor: default;
}
</style>
