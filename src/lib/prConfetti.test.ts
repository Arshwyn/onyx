import { describe, it, expect, vi, beforeEach } from 'vitest';
import confetti from 'canvas-confetti';
import { fireMaxConfetti } from './prConfetti';

vi.mock('canvas-confetti', () => ({ default: vi.fn() }));

const config = {
  particleCount: 150,
  spread: 70,
  origin: { y: 0.6 },
  colors: ['#22c55e', '#ffffff', '#fbbf24'],
};

describe('fireMaxConfetti', () => {
  beforeEach(() => {
    vi.mocked(confetti).mockClear();
    localStorage.clear();
  });

  it('fires with the shared config when the flag is unset', () => {
    fireMaxConfetti();
    expect(confetti).toHaveBeenCalledWith(config);
  });

  it('fires when the flag is true', () => {
    localStorage.setItem('onyx_show_confetti', 'true');
    fireMaxConfetti();
    expect(confetti).toHaveBeenCalledTimes(1);
  });

  it('does not fire when the flag is false', () => {
    localStorage.setItem('onyx_show_confetti', 'false');
    fireMaxConfetti();
    expect(confetti).not.toHaveBeenCalled();
  });
});
