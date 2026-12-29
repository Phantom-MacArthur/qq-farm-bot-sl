import type { Component } from 'vue'
import type { RouteLocationNormalized } from 'vue-router'
import type { GameSpace } from '@/components/space-transition'
import Illustrated from '@/views/Illustrated.vue'

export interface MenuItem {
  path: string
  name: string
  label: string
  icon: string
  component: Component | (() => Promise<Component>)
  meta?: {
    fullBleed?: boolean
    gameSpace?: GameSpace
    restaurantSection?: 'overview' | 'personal' | 'recipes' | 'warehouse' | 'work' | 'friends' | 'mall'
    ranchSection?: 'ranch' | 'illustrated' | 'mall' | 'friends' | 'activity'
    settingsPage?: 'account' | 'system'
  }
}

const overviewMenuItem: MenuItem = {
  path: '',
  name: 'dashboard',
  label: '概览',
  icon: 'i-carbon-dashboard',
  component: () => import('@/views/Dashboard.vue'),
}

const accountSettingsMenuItem: MenuItem = {
  path: 'settings',
  name: 'Settings',
  label: '账号设置',
  icon: 'i-carbon-settings',
  component: () => import('@/views/Settings.vue'),
  meta: { settingsPage: 'account' },
}

const systemSettingsMenuItem: MenuItem = {
  path: 'system-settings',
  name: 'SystemSettings',
  label: '系统设置',
  icon: 'i-carbon-settings-services',
  component: () => import('@/views/SystemSettings.vue'),
  meta: { settingsPage: 'system' },
}

export const settingsMenuRoutes = [accountSettingsMenuItem, systemSettingsMenuItem]

export const menuRoutes: MenuItem[] = [
  overviewMenuItem,
  {
    path: 'farm',
    name: 'farm',
    label: '农场',
    icon: 'i-carbon-sprout',
    component: () => import('@/views/Farm.vue'),
  },
  {
    path: 'farm/pets',
    name: 'pets',
    label: '宠物',
    icon: 'i-carbon-dog-walker',
    component: () => import('@/views/Pets.vue'),
  },
  {
    path: 'farm/illustrated',
    name: 'illustrated',
    label: '图鉴',
    icon: 'i-carbon-book',
    component: Illustrated,
  },
  {
    path: 'farm/activity',
    name: 'activity-center',
    label: '活动',
    icon: 'i-carbon-events',
    component: () => import('@/views/ActivityCenter.vue'),
  },
  {
    path: 'farm/friends',
    name: 'friends',
    label: '好友',
    icon: 'i-carbon-user-multiple',
    component: () => import('@/views/Friends.vue'),
  },
  {
    path: 'farm/solar-calendar',
    name: 'solar-calendar',
    label: '节令',
    icon: 'i-carbon-calendar',
    component: () => import('@/views/SolarCalendar.vue'),
  },
  {
    path: 'farm/game-mall',
    name: 'game-mall',
    // 页内已经按页签分成特惠/礼包/道具/神秘商人/SVIP 五个子商城，导航项只是入口，不再叫“游戏商城”。
    label: '商城',
    icon: 'i-carbon-shopping-cart',
    component: () => import('@/views/GameMall.vue'),
  },
  ...settingsMenuRoutes,
]

export const ranchMenuRoutes: MenuItem[] = [
  { path: 'ranch', name: 'ranch', label: '牧场', icon: 'i-carbon-pet-image-o', component: () => import('@/views/Ranch.vue'), meta: { gameSpace: 'ranch', ranchSection: 'ranch' } },
  { path: 'ranch/illustrated', name: 'ranch-illustrated', label: '图鉴', icon: 'i-carbon-book', component: () => import('@/views/Ranch.vue'), meta: { gameSpace: 'ranch', ranchSection: 'illustrated' } },
  { path: 'ranch/activity', name: 'ranch-activity-center', label: '活动', icon: 'i-carbon-gift', component: () => import('@/views/Ranch.vue'), meta: { gameSpace: 'ranch', ranchSection: 'activity' } },
  { path: 'ranch/friends', name: 'ranch-friends', label: '好友', icon: 'i-carbon-user-multiple', component: () => import('@/views/Ranch.vue'), meta: { gameSpace: 'ranch', ranchSection: 'friends' } },
  { path: 'ranch/game-mall', name: 'ranch-game-mall', label: '游戏商城', icon: 'i-carbon-shopping-cart', component: () => import('@/views/Ranch.vue'), meta: { gameSpace: 'ranch', ranchSection: 'mall' } },
]

export const restaurantMenuRoutes: MenuItem[] = [
  { path: 'restaurant', name: 'restaurant-overview', label: '概览', icon: 'i-carbon-dashboard', component: () => import('@/views/Restaurant.vue'), meta: { gameSpace: 'restaurant', restaurantSection: 'overview' } },
  { path: 'restaurant/personal', name: 'restaurant-personal', label: '装扮', icon: 'i-carbon-paint-brush', component: () => import('@/views/Restaurant.vue'), meta: { gameSpace: 'restaurant', restaurantSection: 'personal' } },
  { path: 'restaurant/recipes', name: 'restaurant-recipes', label: '菜谱', icon: 'i-carbon-book', component: () => import('@/views/Restaurant.vue'), meta: { gameSpace: 'restaurant', restaurantSection: 'recipes' } },
  { path: 'restaurant/warehouse', name: 'restaurant-warehouse', label: '仓库', icon: 'i-carbon-cube', component: () => import('@/views/Restaurant.vue'), meta: { gameSpace: 'restaurant', restaurantSection: 'warehouse' } },
  { path: 'restaurant/mall', name: 'restaurant-mall', label: '商城', icon: 'i-carbon-shopping-cart', component: () => import('@/views/Restaurant.vue'), meta: { gameSpace: 'restaurant', restaurantSection: 'mall' } },
  { path: 'restaurant/work', name: 'restaurant-work', label: '工作', icon: 'i-carbon-user-multiple', component: () => import('@/views/Restaurant.vue'), meta: { gameSpace: 'restaurant', restaurantSection: 'work' } },
  { path: 'restaurant/friends', name: 'restaurant-friends', label: '好友', icon: 'i-carbon-user-avatar', component: () => import('@/views/Restaurant.vue'), meta: { gameSpace: 'restaurant', restaurantSection: 'friends' } },
]

export const allMenuRoutes = [...menuRoutes, ...ranchMenuRoutes, ...restaurantMenuRoutes]

export function settingsLocation(name: string, space: GameSpace) {
  return {
    name,
    params: { settingsSpace: space === 'restaurant' ? space : '' },
    query: { space: space === 'ranch' ? space : undefined },
  }
}

export function routeSpace(route: Pick<RouteLocationNormalized, 'meta' | 'query' | 'params'>): GameSpace {
  if (route.meta.settingsPage && route.params.settingsSpace === 'restaurant')
    return 'restaurant'
  const space = route.meta.settingsPage ? route.query.space : route.meta.gameSpace
  return space === 'ranch' || space === 'restaurant' ? space : 'farm'
}

export function getSpaceMenu(space: GameSpace) {
  if (space === 'restaurant')
    return [...restaurantMenuRoutes, ...settingsMenuRoutes]
  return space === 'ranch' ? [overviewMenuItem, ...ranchMenuRoutes, ...settingsMenuRoutes] : menuRoutes
}
