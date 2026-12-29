import catalog from '@/data/restaurantCatalog.json'

const itemIds = new Set([1001, 1034, 1035, 1036, 1104, 2171, 6020, 6021, 6022, 80041, 80042, 80043, 101673, 390001, 390002, 390003, 401013])
const furniture: Record<string, { icon?: string }> = catalog.furniture

export function itemIcon(id: number): string {
  if (id === 1002)
    return '/game-config/resource-icons/coupon.png'
  return itemIds.has(id) ? `/restaurant-assets/items/${id}.png` : furniture[id]?.icon || ''
}
