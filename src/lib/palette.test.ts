import { describe, it, expect } from 'vitest';
import tailwindConfig from '../../tailwind.config.js';
import { palette, confettiColors, withAlpha } from './palette';

type Colors = Record<string, string | Record<string, string>>;
const colors = tailwindConfig.theme.extend.colors as Colors;

function token(path: string): string {
  const [group, key = 'DEFAULT'] = path.split('.');
  const entry = colors[group];
  return typeof entry === 'string' ? entry : entry[key];
}

// Palette entry -> Tailwind token it must equal.
const MIRRORS: Record<keyof typeof palette, string> = {
  accent: 'accent',
  accentLight: 'accent.light',
  accentLighter: 'accent.lighter',
  surface: 'surface',
  borderPill: 'border.pill',
  borderSubtle: 'border.subtle',
  navInactive: 'nav-inactive',
  textPrimary: 'text.primary',
  textFaint: 'text.faint',
  success: 'success',
  warning: 'warning',
  danger: 'danger',
  dangerStrong: 'danger.strong',
};

describe('palette', () => {
  it('maps every entry to a token', () => {
    expect(Object.keys(MIRRORS).sort()).toEqual(Object.keys(palette).sort());
  });

  it.each(Object.entries(MIRRORS))('%s equals the %s token', (key, path) => {
    expect(palette[key as keyof typeof palette]).toBe(token(path));
  });

  it('keeps the confetti colours', () => {
    expect(confettiColors).toEqual(['#4ade80', '#ffffff', '#fbbf24']);
  });

  it('converts hex to rgba', () => {
    expect(withAlpha('#4ade80', 0.15)).toBe('rgba(74,222,128,0.15)');
  });
});
