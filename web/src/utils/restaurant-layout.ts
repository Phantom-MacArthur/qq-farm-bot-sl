interface Position {
  zoneId: number
  x: number
  y: number
  direction: number
}
interface Placed {
  itemId: number
  instanceId: number
  skinId: number
  furnitureType: string
  pos: Position
}
interface Option {
  label: string
  value: number
  pos?: Position
  targetId?: number
}

// RSTRestaurantFurniture.grid_size，未列出的是 1 × 1。方向 2、4 交换占地宽高。
function rect(id: number, pos: Position) {
  let width = 1
  let height = 1
  if ([18010001, 18090013].includes(id)) {
    height = 2
  }
  else if ([18060001, 18080010, 18080011, 18080012, 18080013, 18080014, 18080015, 18080016, 18080017, 18080018, 18080001, 18080002, 18080027, 18090004, 18090006, 18090007, 18090008, 18100014, 18100015, 18100026, 18110001].includes(id)) {
    width = 2
  }
  else if ([18080008, 18080023].includes(id)) {
    width = 3
    height = 2
  }
  else if ([18080009, 18080022, 18080026].includes(id)) {
    width = height = 3
  }
  else if ([18080019, 18080020, 18080021, 18090012].includes(id)) {
    width = height = 2
  }
  else if ([18080024, 18080025].includes(id)) {
    width = height = 4
  }
  const rotate = pos.direction % 2 === 0
  return { x: pos.x, y: pos.y, right: pos.x + (rotate ? height : width) - 1, bottom: pos.y + (rotate ? width : height) - 1 }
}

export function placementOptions(item: { furnitureCfgId: number, furnitureType: string, isSkin: boolean }, baseId: number, placed: Placed[], expansion: { x: number, y: number }): Option[] {
  const type = item.furnitureType
  if (item.isSkin) {
    if (type === '地板')
      return [{ label: '更换当前全部地板', value: 0 }]
    return placed.filter(p => p.itemId === baseId && p.skinId !== item.furnitureCfgId)
      .map((p, value) => ({ label: `${type} · (${p.pos.x}, ${p.pos.y})`, value, targetId: p.instanceId }))
  }

  // RSTRestaurantMap 1002、Zone、FurnitureOverlap。扩建坐标是包含边界的最大格。
  const maxX = Math.min(23, expansion.x || 14)
  const maxY = Math.min(23, expansion.y || 14)
  const options: Option[] = []
  const occupied = placed.filter((p) => {
    if (type === '墙饰')
      return p.furnitureType !== '墙纸'
    if (type === '地毯')
      return !['桌椅', '灶台', '学艺台', '摆件'].includes(p.furnitureType)
    return p.furnitureType !== '地毯'
  }).map(p => rect(p.itemId, p.pos))
  function zone(zoneId: number, name: string, left: number, top: number, right: number, bottom: number, direction: number) {
    for (let y = bottom; y >= top; y--) {
      for (let x = right; x >= left; x--) {
        const pos = { zoneId, x, y, direction }
        const area = rect(baseId, pos)
        if (area.right > right || area.bottom > bottom || occupied.some(o => x <= o.right && area.right >= o.x && y <= o.bottom && area.bottom >= o.y))
          continue
        options.push({ label: `${name} · (${x}, ${y})`, value: options.length, pos })
      }
    }
  }
  if (type === '墙饰') {
    zone(105, '横墙', 3, 2, maxX, 2, 1)
    zone(106, '纵墙', 2, 3, 2, maxY, 2)
  }
  else if (type === '桌椅') {
    zone(102, '餐区横向', 7, 3, maxX, maxY, 2)
    zone(102, '餐区纵向', 7, 3, maxX, maxY, 1)
  }
  else if (type === '灶台') {
    zone(101, '厨房', 3, 5, 5, maxY, 1)
  }
  else if (type === '摆件' || type === '地毯') {
    for (const direction of [1, 4]) {
      const label = direction === 1 ? '横向' : '纵向'
      zone(102, `餐区${label}`, 7, 3, maxX, maxY, direction)
      zone(101, `厨房${label}`, 3, 5, 5, maxY, direction)
      if (type === '地毯')
        zone(107, `学艺区${label}`, 3, 3, 5, 4, direction)
    }
  }
  return options
}

interface RestaurantLayout {
  placements: Placed[]
  covers: { itemId: number, cellCount: number }[]
}

export function furnitureUsage(layout: RestaurantLayout, id: number, skin: boolean) {
  const count = layout.placements.filter(p => (skin ? p.skinId : p.itemId) === id).length
  return count + (skin ? layout.covers.filter(c => c.itemId === id && c.cellCount > 0).length : 0)
}

export function placementApplied(layout: RestaurantLayout, id: number, option: Option, instanceId?: number) {
  if (option.targetId)
    return layout.placements.some(p => p.instanceId === option.targetId && p.skinId === id)
  const pos = option.pos
  if (!pos)
    return layout.covers.length > 0 && layout.covers.every(c => c.itemId === id && c.cellCount > 0)
  return layout.placements.some(p => p.itemId === id && (!instanceId || p.instanceId === instanceId)
    && p.pos.zoneId === pos.zoneId && p.pos.x === pos.x && p.pos.y === pos.y && p.pos.direction === pos.direction)
}

export function planFurniture(item: Parameters<typeof placementOptions>[0], baseId: number, layout: RestaurantLayout, expansion: { x: number, y: number }, inventory: number[]) {
  const placed = [...layout.placements]
  if (item.isSkin) {
    if (item.furnitureType === '地板' && placementApplied(layout, item.furnitureCfgId, { value: 0, label: '' }))
      return []
    return placementOptions(item, baseId, placed, expansion).map(option => ({ option, instanceId: undefined }))
  }

  const plan = []
  // 每放一件就更新占地，避免同一批次的多格家具互相重叠。
  for (const instanceId of inventory.length ? inventory : [undefined]) {
    const option = placementOptions(item, baseId, placed, expansion)[0]
    if (!option?.pos)
      break
    plan.push({ option, instanceId })
    placed.push({ itemId: baseId, instanceId: instanceId ?? 0, skinId: 0, furnitureType: item.furnitureType, pos: option.pos })
  }
  return plan
}
