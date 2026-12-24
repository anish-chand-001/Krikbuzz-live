import { type Config } from 'tailwindcss';

export default {
  content: [
    './src/**/*.{js,ts,jsx,tsx}',
    './pages/**/*.{js,ts,jsx,tsx}',
    './components/**/*.{js,ts,jsx,tsx}',
    './app/**/*.{js,ts,jsx,tsx}',
  ],
  extensions: [],
  plugins: [
    require('@tailwindcss/forms'),
    require('@tailwindcss/typography'),
  ],
  theme: {
    extend: {
      colors: {
        // Krikbuzz Live design-system semantic tokens (Light + Dark theme aware)
        kb: {
          primary: 'var(--color-primary)',
          'primary-hover': 'var(--color-primary-hover)',
          secondary: 'var(--color-secondary)',
          bg: 'var(--color-background)',
          surface: 'var(--color-surface)',
          elevated: 'var(--color-surface-elevated)',
          fg: 'var(--color-text)',
          'fg-secondary': 'var(--color-text-secondary)',
          'fg-muted': 'var(--color-text-muted)',
          muted: 'var(--color-surface-elevated)',
          'muted-fg': 'var(--color-text-muted)',
          border: 'var(--color-border)',
          'border-strong': 'var(--color-border-strong)',
          'border-subtle': 'var(--color-border)',
          'border-accent': 'var(--color-border-accent)',
          input: 'var(--color-input-bg)',
        },
        // Cricket team colors - Krikbuzz theme
        brand: {
          50: '#f0f9ff',
          100: '#e0f2fe',
          200: '#bae6fd',
          300: '#7de9fa',
          400: '#38bdf8',
          500: '#0ea5e9',
          600: '#0284c7',
          700: '#0369a1',
          800: '#075985',
          900: '#0c4a6e',
        },
        // Status colors
        success: {
          50: '#f0fdf4',
          100: '#dcfce7',
          200: '#bbf7d0',
          300: '#86efac',
          400: '#22c55e',
          500: '#16a34a',
          600: '#15803d',
          700: '#166534',
          800: '#14532d',
          900: '#166534',
        },
        danger: {
          50: '#fef2f2',
          100: '#fce4e4',
          200: '#fdbdcb',
          300: '#fda5a5',
          400: '#f87171',
          500: '#ef4444',
          600: '#dc2626',
          700: '#b91c1c',
          800: '#991b1b',
          900: '#7f1d1d',
        },
        warning: {
          50: '#fffbeb',
          100: '#fef3c7',
          200: '#fde68a',
          300: '#fcd34d',
          400: '#fbbf24',
          500: '#f59e0b',
          600: '#d97706',
          700: '#b45309',
          800: '#92400e',
          900: '#78350f',
        },
        // Cricket ball colors
        white: '#ffffff',
        red: '#dc2626',
        blue: '#2563eb',

        // Animation variables
        'border-rust': '#b45309',
      },
      animation: {
        'bounce-in': 'bounceIn 0.5s ease-out',
        'fade-in': 'fadeIn 0.3s ease-out',
        spin: 'spin 1s linear infinite',
      },
      keyframes: {
        bounceIn: {
          '0%': { transform: 'scale(0.3)', opacity: '0' },
          '50%': { transform: 'scale(1.05)', opacity: '1' },
          '70%': { transform: 'scale(0.9)', opacity: '1' },
          '100%': { transform: 'scale(1)', opacity: '1' },
        },
        fadeIn: {
          '0%': { opacity: '0', transform: 'translateY(10px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
      },
      fontFamily: {
        heading: ['var(--font-bebas)', 'Impact', 'Arial Narrow', 'sans-serif'],
        sans: ['var(--font-source-sans)', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      fontSize: {
        xs: ['0.75rem', { lineHeight: '1rem' }],
        sm: ['0.875rem', { lineHeight: '1.25rem' }],
        base: ['1rem', { lineHeight: '1.5rem' }],
        lg: ['1.125rem', { lineHeight: '1.75rem' }],
        xl: ['1.25rem', { lineHeight: '1.75rem' }],
        '2xl': ['1.5rem', { lineHeight: '2rem' }],
        '3xl': ['1.875rem', { lineHeight: '2.25rem' }],
        '4xl': ['2.25rem', { lineHeight: '2.5rem' }],
        '5xl': ['3rem', { lineHeight: '1' }],
        '6xl': ['3.75rem', { lineHeight: '1' }],
        '7xl': ['4.5rem', { lineHeight: '1' }],
        '8xl': ['6rem', { lineHeight: '1' }],
        '9xl': ['8rem', { lineHeight: '1' }],
      },
    },
  },
  darkMode: ['class', '[data-theme="dark"]'],
  safelist: [
    { pattern: /font-(weight|size)/ },
    {
      pattern:
        /bg-(red|blue|green|yellow|purple|pink|indigo|orange|teal|cyan|gray|slate|stone|emerald|crimson|sky|amber|violet|fuchsia|rose|zinc|neutral)/,
    },
    {
      pattern:
        /text-(red|blue|green|yellow|purple|pink|indigo|orange|teal|cyan|gray|slate|stone|emerald|crimson|sky|amber|violet|fuchsia|rose|zinc|neutral)/,
    },
    {
      pattern:
        /border-(red|blue|green|yellow|purple|pink|indigo|orange|teal|cyan|gray|slate|stone|emerald|crimson|sky|amber|violet|fuchsia|rose|zinc|neutral)/,
    },
    {
      pattern:
        /ring-(red|blue|green|yellow|purple|pink|indigo|orange|teal|cyan|gray|slate|stone|emerald|crimson|sky|amber|violet|fuchsia|rose|zinc|neutral)/,
    },
  ],
} satisfies Config;
