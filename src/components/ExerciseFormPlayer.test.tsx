import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import ExerciseFormPlayer from './ExerciseFormPlayer';

// WebGL is not available in jsdom, so the player module is replaced by a fake
// that fails to construct for one data base only.
const h = vi.hoisted(() => ({ failBase: '', hold: false }));

vi.mock('../lib/exercise3d/player', () => ({
  ExercisePlayer: class {
    speed = 1;
    frame = 0;
    frames = 100;
    playing = true;
    play = vi.fn();
    pause = vi.fn();
    seek = vi.fn();
    compare = vi.fn();
    dispose = vi.fn();
    load = vi.fn(() => (h.hold ? new Promise<boolean>(() => {}) : Promise.resolve(true)));
    constructor(_canvas: unknown, opts: { data: string }) {
      if (opts.data === h.failBase) throw new Error('no webgl');
    }
  },
}));

beforeEach(() => {
  h.failBase = '';
  h.hold = false;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});

describe('ExerciseFormPlayer', () => {
  it('recovers from a failed creation when the data base changes', async () => {
    h.failBase = '/data-a';
    const { rerender } = render(<ExerciseFormPlayer libraryId="barbell-bench-press" dataBase="/data-a" />);
    expect(await screen.findByText(/WebGL is off/)).toBeInTheDocument();

    h.hold = true;
    rerender(<ExerciseFormPlayer libraryId="barbell-bench-press" dataBase="/data-b" />);
    expect(screen.queryByText(/WebGL is off/)).not.toBeInTheDocument();
    expect(screen.getByText('Loading exercise guide...')).toBeInTheDocument();
  });

  it('shows the ready state once the new data base loads', async () => {
    h.failBase = '/data-a';
    const { rerender } = render(<ExerciseFormPlayer libraryId="barbell-bench-press" dataBase="/data-a" />);
    expect(await screen.findByText(/WebGL is off/)).toBeInTheDocument();

    rerender(<ExerciseFormPlayer libraryId="barbell-bench-press" dataBase="/data-b" />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Pause' })).toBeEnabled());
  });

  it('reports the failure again when the new data base also fails', async () => {
    h.failBase = '/data-b';
    const { rerender } = render(<ExerciseFormPlayer libraryId="barbell-bench-press" dataBase="/data-a" />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Pause' })).toBeEnabled());

    rerender(<ExerciseFormPlayer libraryId="barbell-bench-press" dataBase="/data-b" />);
    expect(await screen.findByText(/WebGL is off/)).toBeInTheDocument();
  });
});
