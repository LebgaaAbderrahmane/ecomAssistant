/** @type {import('tailwindcss').Config} */
import plugin from 'tailwindcss/plugin'

const v = (name) => `rgb(var(--${name}) / <alpha-value>)`

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        canvas: v('canvas'),
        surface: {
          DEFAULT: v('surface'),
          secondary: v('canvas'),
          tertiary: v('surface-sunken'),
          sunken: v('surface-sunken'),
        },
        ink: {
          DEFAULT: v('ink'),
          muted: v('ink-muted'),
          faint: v('ink-faint'),
        },
        on: {
          DEFAULT: v('ink'),
          secondary: v('text-secondary'),
          muted: v('ink-muted'),
          faint: v('ink-faint'),
        },
        line: {
          DEFAULT: v('line'),
          light: v('line-light'),
          strong: v('line-strong'),
        },
        outline: {
          DEFAULT: v('line'),
          light: v('line-light'),
        },
        primary: {
          DEFAULT: v('brand'),
          strong: v('brand-strong'),
          soft: v('brand-soft'),
          'soft-strong': v('brand-soft-strong'),
        },
        brand: {
          DEFAULT: v('brand'),
          soft: v('brand-soft'),
          'soft-strong': v('brand-soft-strong'),
          50: v('brand-50'),
          100: v('brand-100'),
          200: v('brand-200'),
          300: v('brand-300'),
          400: v('brand-400'),
          500: v('brand-500'),
          600: v('brand-600'),
          700: v('brand-700'),
          800: v('brand-800'),
          900: v('brand-900'),
        },
        danger: {
          DEFAULT: v('danger'),
          soft: v('danger-soft'),
        },
        success: {
          DEFAULT: v('success'),
          soft: v('success-soft'),
        },
        warning: {
          DEFAULT: v('signal'),
          soft: v('signal-soft'),
        },
        info: {
          DEFAULT: v('info'),
          soft: v('info-soft'),
        },
        signal: {
          DEFAULT: v('signal'),
          soft: v('signal-soft'),
        },
        sidebar: {
          DEFAULT: v('sidebar'),
          foreground: v('sidebar-foreground'),
          accent: v('sidebar-accent'),
        },
        'tabs-active': v('tabs-active'),
        chart: {
          received: v('chart-received'),
          confirmed: v('chart-confirmed'),
          pending: v('chart-pending'),
          shipped: v('chart-shipped'),
          delivered: v('chart-delivered'),
          cancelled: v('chart-cancelled'),
        },
      },
      fontFamily: {
        sans: ['IBM Plex Sans', 'IBM Plex Sans Arabic', 'system-ui', 'sans-serif'],
        arabic: ['IBM Plex Sans Arabic', 'IBM Plex Sans', 'system-ui', 'sans-serif'],
        mono: ['IBM Plex Mono', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      boxShadow: {
        pop: 'var(--shadow-pop)',
        drawer: 'var(--shadow-drawer)',
      },
      borderRadius: {
        input: 'var(--radius-input)',
        btn: 'var(--radius-button)',
        card: 'var(--radius-card)',
        panel: 'var(--radius-panel)',
        drawer: 'var(--radius-drawer)',
      },
      keyframes: {
        'slide-up': {
          '0%': { transform: 'translate(-50%, 100%)', opacity: '0' },
          '100%': { transform: 'translate(-50%, 0)', opacity: '1' },
        },
        'fade-in': {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' },
        },
      },
      animation: {
        'slide-up': 'slide-up 0.2s ease-out',
        'fade-in': 'fade-in 0.18s ease-out',
      },
    },
  },
  plugins: [
    plugin(function ({ addUtilities }) {
      addUtilities({
        '.bg-surface': { background: 'rgb(var(--surface))' },
        '.bg-surface-secondary': { background: 'rgb(var(--canvas))' },
        '.bg-surface-tertiary': { background: 'rgb(var(--surface-sunken))' },
        '.text-on': { color: 'rgb(var(--ink))' },
        '.text-on-secondary': { color: 'rgb(var(--text-secondary))' },
        '.text-on-muted': { color: 'rgb(var(--ink-muted))' },
        '.text-on-faint': { color: 'rgb(var(--ink-faint))' },
        '.border-on': { borderColor: 'rgb(var(--line))' },
        '.border-on-light': { borderColor: 'rgb(var(--line-light))' },
      })
    }),
  ],
}
