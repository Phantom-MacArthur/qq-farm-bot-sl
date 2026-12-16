import { defineConfig, presetAttributify, presetIcons, presetUno } from 'unocss'

const FONT_WEIGHTS = { light: 300, normal: 400, medium: 500, semibold: 600, bold: 700, extrabold: 800, black: 900 }

export default defineConfig({
  theme: {
    fontFamily: {
      sans: 'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      serif: 'Georgia, "Times New Roman", serif',
      mono: '"Cascadia Mono", "SFMono-Regular", Consolas, monospace',
      display: '"Microsoft YaHei", "PingFang SC", ui-sans-serif, system-ui, sans-serif',
    },
  },
  // 字重类沿用 style.css 的 --fw-* 令牌。
  rules: [
    [/^font-(light|normal|medium|semibold|bold|extrabold|black)$/, ([, name]) => ({
      'font-weight': `var(--fw-${FONT_WEIGHTS[name as keyof typeof FONT_WEIGHTS]})`,
    })],
  ],
  safelist: ['native-loading:ui-loading-ring'],
  variants: [
    (matcher) => {
      const prefix = 'native-loading:'
      if (!matcher.startsWith(prefix))
        return matcher
      return {
        matcher: matcher.slice(prefix.length),
        selector: () => '.n-base-loading .n-base-loading__container',
      }
    },
  ],
  shortcuts: {
    'ui-loading-ring': 'i-svg-spinners-90-ring-with-bg',
    'cartoon-card': 'rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] transition-colors',
    'farm-gradient': 'bg-[var(--ui-primary)]',
    'farm-gradient-warm': 'bg-[var(--ui-warning)]',
    'soil-bg': 'bg-gradient-to-b from-[#8b6914] to-[#6b4f0e]',
    'grass-bg': 'bg-gradient-to-b from-[#6dbf5b] to-[#4a8c3f]',
    'sky-bg': 'bg-gradient-to-b from-[#b8e4f7] to-[#87ceeb]',
    'page-card-surface': 'cartoon-card shadow-sm',
    'farm-input': 'rounded-md border px-3 py-2 outline-none transition-colors focus:border-[var(--theme-primary)] focus:ring-2 focus:ring-[var(--theme-primary)]/20',
    'farm-text': 'font-body text-gray-700 dark:text-gray-300',
    'wood-frame': 'rounded-lg border-2 border-[#8b6914] shadow-sm',
    'grass-land': 'rounded-lg border-2 border-[#3a6b2e] bg-[#4a8c3f]',
    'soil-land': 'rounded-lg border-2 border-[#6b4f0e] bg-[#8b6914]',
  },
  content: {
    pipeline: {
      include: [
        /\.(vue|svelte|[jt]sx|mdx?|astro|elm|php|phtml|html)($|\?)/,
        'src/**/*.{js,ts}',
      ],
    },
  },
  presets: [
    presetUno(),
    // Attribute utilities use un-* so Vue expressions are not parsed as icon names.
    presetAttributify({ prefixedOnly: true }),
    presetIcons({
      scale: 1.2,
      warn: true,
      // 行内图标与文字视觉中心对齐；在 flex 容器里该属性不生效，不影响已有布局。
      extraProperties: { 'vertical-align': '-0.125em' },
      collections: {
        'carbon': () => import('@iconify-json/carbon/icons.json').then(i => i.default),
        'fas': () => import('@iconify-json/fa-solid/icons.json').then(i => i.default),
        'svg-spinners': () => import('@iconify-json/svg-spinners/icons.json').then(i => i.default),
      },
    }),
  ],
})
