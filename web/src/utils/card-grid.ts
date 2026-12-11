const GRID_GAP = 12
const CARD_MIN = 180
const CARD_MAX = 250

/** 优先使用能排满每一行且卡片宽度合适的列数。 */
export function fitCardGridColumns(width: number, count: number): number {
  if (!width || !count)
    return 2

  const maxColumns = Math.max(1, Math.floor((width + GRID_GAP) / (CARD_MIN + GRID_GAP)))
  for (let columns = Math.min(maxColumns, count); columns >= 2; columns--) {
    const cardWidth = (width - GRID_GAP * (columns - 1)) / columns
    if (count % columns === 0 && cardWidth <= CARD_MAX)
      return columns
  }
  return maxColumns
}
