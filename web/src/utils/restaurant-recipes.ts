export interface DishSlot {
  slotId: number
  kind: number
  kindName: string
  unlocked: boolean
  unlockLevel: number
  active: boolean
  dishId: number
  dishName: string
  dishIcon: string
  stock: number
  maxStock: number
}

interface Dish {
  recipeId: number
  type: string
  level: number
}

export function recipeState(dish: Dish, status: number, level: number, locked = false) {
  const isSide = dish.type === 'side'
  const levelLocked = locked || status === 3 || dish.level > level
  const mastered = !levelLocked && (isSide || status === 2)
  const canResearch = !levelLocked && !isSide && status === 1
  const researching = !levelLocked && !isSide && status === 4
  const rank = levelLocked ? 3 : researching ? 0 : canResearch ? 1 : 2
  return { isSide, levelLocked, mastered, canResearch, researching, rank }
}

export function slotAction(dish: Dish, slots: DishSlot[], catalog: Record<number, { level: number }>) {
  const kind = dish.type === 'side' ? 2 : 1
  const available = slots.filter(slot => slot.kind === kind && slot.unlocked)
  const current = available.find(slot => slot.dishId === dish.recipeId)
  if (current) {
    if (current.active && current.stock < current.maxStock)
      return { kind: 'restock', label: '补货', slot: current } as const
    return { kind: 'full', label: '库存已满', slot: current } as const
  }
  const empty = available.find(slot => !slot.dishId)
  if (empty)
    return { kind: 'place', label: '上架', slot: empty } as const

  // 不替换更高等级或目录未知的菜品。同等级优先选择编号较小的槽位。
  const level = (slot: DishSlot) => catalog[slot.dishId]?.level ?? Infinity
  const target = available.filter(slot => level(slot) <= dish.level)
    .sort((a, b) => level(a) - level(b) || a.slotId - b.slotId)[0]
  if (target)
    return { kind: 'replace', label: '替换', slot: target } as const
  return { kind: 'unavailable', label: available.length ? '槽位已满' : '槽位未开放', slot: null } as const
}
