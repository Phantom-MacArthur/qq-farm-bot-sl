import type { RouteRecordRaw } from 'vue-router'
import NProgress from 'nprogress'
import { createRouter, createWebHistory } from 'vue-router'
import { allMenuRoutes, menuRoutes, settingsMenuRoutes } from './menu'
import 'nprogress/nprogress.css'

NProgress.configure({ showSpinner: false })

const pageTabs: Record<string, string> = {
  farm: 'farm|bag|decor|task',
  pets: 'details|travel|protect-logs|shop',
  illustrated: 'seeds|crop|mutant|collection|catalog|items',
  'activity-center': 'active|past',
  friends: 'friends|closefriends|blacklist|visitors',
  'solar-calendar': '[1-9][0-9]*',
  'game-mall': 'limited|mall|props|rare|mystery|svip',
  Settings: 'account|account-config|notification',
  SystemSettings: 'login|environment|resources|update',
  ranch: 'animals|facilities|lab|decor|bag|tasks',
  'ranch-illustrated': 'normal|giant|shiny',
  'ranch-game-mall': 'shop|market|cans',
  'ranch-activity-center': 'active|past',
}

function pagePath(path: string, name: string) {
  const tabs = pageTabs[name]
  return tabs ? path + '/:tab(' + tabs + ')?' : path
}

// 面板已改为免认证访问：没有登录页，也没有鉴权守卫，打开即进入功能页。
const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    {
      path: '/',
      component: () => import('@/layouts/DefaultLayout.vue'),
      children: allMenuRoutes.map(route => ({
        path: pagePath(route.meta?.settingsPage ? `:settingsSpace(restaurant)?/${route.path}` : route.path, route.name),
        name: route.name,
        component: route.component,
        meta: route.meta,
      })),
    },
    ...menuRoutes.filter(route => route.path.startsWith('farm/')).map(route => ({
      path: route.path.slice('farm'.length),
      redirect: { name: route.name },
    })),
    ...settingsMenuRoutes.flatMap<RouteRecordRaw>(route => ['farm', 'ranch'].map(space => ({
      path: `/${space}/${route.path}`,
      redirect: to => ({
        name: route.name,
        query: { ...to.query, space: space === 'farm' ? undefined : space },
        hash: to.hash,
      }),
    }))),
    {
      path: '/:pathMatch(.*)*',
      name: 'not-found',
      redirect: { name: 'dashboard' },
    },
  ],
})

router.beforeEach((to, from) => {
  if (to.meta.settingsPage && to.query.space === 'restaurant') {
    const { space: _space, ...query } = to.query
    return { name: to.name, params: { ...to.params, settingsSpace: 'restaurant' }, query, hash: to.hash, replace: true }
  }
  // 同一页面的页签共用已加载的路由组件，内容区各自处理加载状态。
  if (to.name !== from.name)
    NProgress.start()
})

router.afterEach(() => NProgress.done())
router.onError(() => NProgress.done())

export default router
