/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        // Onyx design tokens
        bg: '#000000',
        surface: '#111114',
        'surface-alt': '#0d0d0f',
        'surface-raised': '#18181b',
        field: '#141416',
        control: '#1a1a1e',
        avatar: '#1e3a5f',
        nav: 'rgba(0,0,0,0.92)',
        'nav-inactive': '#8e8e93',
        'timer-panel': 'rgba(17,17,20,0.96)',
        // Stock values with no design role of their own; named only so the
        // components that used the stock classes render unchanged.
        button: '#ffffff',
        'button-text': '#d4d4d8',
        'button-hover': '#e5e7eb',
        'banner-bg': '#78350f',
        'banner-text': '#fde68a',
        border: {
          DEFAULT: '#1f1f23',
          input: '#232327',
          pill: '#27272a',
          subtle: '#3f3f46',
        },
        text: {
          primary: '#ffffff',
          secondary: '#e4e4e7',
          tertiary: '#a1a1aa',
          muted: '#71717a',
          faint: '#52525b',
        },
        accent: {
          DEFAULT: '#3b82f6',
          light: '#60a5fa',
          lighter: '#93c5fd',
          deep: '#1e3a8a',
        },
        success: {
          DEFAULT: '#4ade80',
          bg: '#0e1f14',
          border: '#14532d',
        },
        warning: '#fb923c',
        danger: {
          DEFAULT: '#f87171',
          strong: '#ef4444',
          deep: '#7f1d1d',
          'toast-bg': '#450a0a',
          'toast-border': '#991b1b',
          'toast-text': '#fecaca',
          bg: 'rgba(239,68,68,0.12)',
          border: 'rgba(239,68,68,0.35)',
        },
      },
      fontFamily: {
        display: ['"Space Grotesk"', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'monospace'],
      },
      borderRadius: {
        card: '12px',
        pill: '999px',
      },
      keyframes: {
        'fade-in': {
          from: { opacity: '0' },
          to: { opacity: '1' },
        },
      },
      animation: {
        'fade-in': 'fade-in 150ms ease-out',
      },
      boxShadow: {
        menu: '0 12px 30px rgba(0,0,0,0.5)',
        fab: '0 8px 20px rgba(0,0,0,0.4)',
        timer: '0 12px 30px rgba(0,0,0,0.45)',
        glow: '0 8px 22px rgba(59,130,246,0.55)',
      },
    },
  },
  plugins: [
    // Reduced-motion guard for the fade-in only; utilities emit after the animation.
    function ({ addUtilities }) {
      addUtilities({
        '@media (prefers-reduced-motion: reduce)': {
          '.animate-fade-in': { animation: 'none' },
        },
      })
    },
  ],
}