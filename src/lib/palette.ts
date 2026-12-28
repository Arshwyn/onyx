// Colours that JavaScript needs as values (SVG attributes, canvas-confetti, inline styles).
// Everything in `palette` mirrors a Tailwind token in tailwind.config.js and is kept equal
// to it by palette.test.ts; prefer token classes in markup and use these only where a class
// cannot reach.
export const palette = {
  accent: '#3b82f6',
  accentLight: '#60a5fa',
  surface: '#111114',
  borderPill: '#27272a',
  borderSubtle: '#3f3f46',
  navInactive: '#8e8e93',
  textPrimary: '#ffffff',
  textFaint: '#52525b',
  success: '#4ade80',
  warning: '#fb923c',
  danger: '#f87171',
  dangerStrong: '#ef4444',
} as const;

// Intentionally off the Tailwind palette: no token carries these.
export const offPalette = {
  confettiGreen: '#22c55e',
  confettiGold: '#fbbf24',
  prYellow: '#facc15',
} as const;

export const confettiColors = [offPalette.confettiGreen, palette.textPrimary, offPalette.confettiGold];

/** `#rrggbb` to `rgba(r,g,b,alpha)`. */
export function withAlpha(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}
