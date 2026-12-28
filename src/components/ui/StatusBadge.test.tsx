import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import StatusBadge from './StatusBadge';

describe('StatusBadge', () => {
  it('renders done with the success green text, tint and border', () => {
    render(<StatusBadge status="done" />);
    const el = screen.getByText('DONE');
    expect(el).toHaveStyle({
      color: '#4ade80',
      background: 'rgba(74,222,128,0.15)',
      borderColor: 'rgba(74,222,128,0.4)',
    });
  });

  it.each([
    ['pr', 'PR', '#facc15', 'rgba(250,204,21,0.15)', 'rgba(250,204,21,0.4)'],
    ['skipped', 'SKIPPED', '#f87171', 'rgba(239,68,68,0.12)', 'rgba(239,68,68,0.35)'],
    ['swapped', 'SWAPPED', '#fb923c', 'rgba(251,146,60,0.12)', 'rgba(251,146,60,0.35)'],
  ] as const)('keeps the %s colours', (status, label, color, bg, border) => {
    render(<StatusBadge status={status} />);
    expect(screen.getByText(label)).toHaveStyle({ color, background: bg, borderColor: border });
  });

  it('overrides the label text', () => {
    render(<StatusBadge status="done" label="Logged" />);
    expect(screen.getByText('Logged')).toBeInTheDocument();
  });
});
