import { StrictMode } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import ExerciseFormSheet from './ExerciseFormSheet';

// WebGL is not available in jsdom, so the player module is replaced by a fake.
const h = vi.hoisted(() => ({
  instances: [] as any[],
  load: vi.fn(),
  throwOnCreate: false,
  loadedBy: [] as any[],
}));

vi.mock('../lib/exercise3d/player', () => ({
  ExercisePlayer: class {
    speed = 1;
    frame = 0;
    frames = 100;
    playing = true;
    play = vi.fn(() => { this.playing = true; });
    pause = vi.fn(() => { this.playing = false; });
    seek = vi.fn((f: number) => { this.frame = f; });
    compare = vi.fn();
    dispose = vi.fn();
    load = (...args: unknown[]) => {
      h.loadedBy.push(this);
      return h.load(...args);
    };
    constructor() {
      if (h.throwOnCreate) throw new Error('no webgl');
      h.instances.push(this);
    }
  },
}));

function open(name = 'Bench Press') {
  const onClose = vi.fn();
  const view = render(<ExerciseFormSheet isOpen onClose={onClose} exerciseName={name} />);
  return { onClose, ...view };
}

beforeEach(() => {
  h.instances.length = 0;
  h.loadedBy.length = 0;
  h.throwOnCreate = false;
  h.load.mockReset();
  h.load.mockResolvedValue(true);
  localStorage.clear();
  // The sheet releases the WebGL context on close; jsdom has no canvas.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});

describe('ExerciseFormSheet', () => {
  it('loads the male clip by default and enables controls', async () => {
    open();
    await waitFor(() => expect(h.load).toHaveBeenCalledWith('barbell-bench-press', 'male'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Pause' })).toBeEnabled());
  });

  it('persists the sex choice, reloads the clip and restores it on reopen', async () => {
    const first = open();
    await waitFor(() => expect(h.load).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: 'Female' }));
    await waitFor(() => expect(h.load).toHaveBeenLastCalledWith('barbell-bench-press', 'female'));
    expect(localStorage.getItem('onyx_form_sex')).toBe('female');
    first.unmount();

    open();
    await waitFor(() => expect(h.load).toHaveBeenLastCalledWith('barbell-bench-press', 'female'));
  });

  it('shows the label of the player state after a reload', async () => {
    open();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Pause' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument();
    // The reloaded clip starts playing, so the label must follow the player.
    h.load.mockImplementation(async () => {
      h.instances[0].playing = true;
      return true;
    });
    fireEvent.click(screen.getByRole('button', { name: 'Female' }));
    await waitFor(() => expect(h.load).toHaveBeenLastCalledWith('barbell-bench-press', 'female'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Pause' })).toBeEnabled());
  });

  it('sets the player speed', async () => {
    open();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Pause' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: '0.25x' }));
    expect(h.instances[0].speed).toBe(0.25);
  });

  it('steps frames while paused', async () => {
    open();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Pause' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Next frame' }));
    expect(h.instances[0].pause).toHaveBeenCalled();
    expect(h.instances[0].seek).toHaveBeenCalledWith(1);
  });

  it('compares a mistake with the correct form', async () => {
    open();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Pause' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Common mistake' }));
    expect(h.instances[0].compare).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'flare' }), true);
    fireEvent.click(screen.getByRole('button', { name: 'Hips come off the bench' }));
    expect(h.instances[0].compare).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'hips' }), true);
    fireEvent.click(screen.getByRole('button', { name: 'Correct form' }));
    expect(h.instances[0].compare).toHaveBeenLastCalledWith(null);
  });

  it('shows an error with retry when the load fails', async () => {
    h.load.mockRejectedValueOnce(new Error('offline'));
    open();
    expect(await screen.findByText('Could not load the exercise guide')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Pause' })).toBeEnabled());
    expect(h.load).toHaveBeenCalledTimes(2);
  });

  it('shows a message when WebGL is unavailable', async () => {
    h.throwOnCreate = true;
    open();
    expect(await screen.findByText(/WebGL is off/)).toBeInTheDocument();
  });

  it('keeps a live player after a StrictMode double mount', async () => {
    const lose = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      getExtension: () => ({ loseContext: lose }),
    } as never);
    render(
      <StrictMode>
        <ExerciseFormSheet isOpen onClose={vi.fn()} exerciseName="Bench Press" />
      </StrictMode>,
    );
    await waitFor(() => expect(screen.getByRole('button', { name: 'Pause' })).toBeEnabled());
    expect(h.instances).toHaveLength(2);
    expect(h.instances[0].dispose).toHaveBeenCalled();
    expect(h.instances[1].dispose).not.toHaveBeenCalled();
    expect(h.loadedBy.at(-1)).toBe(h.instances[1]);
    // The reused canvas keeps its WebGL context.
    expect(lose).not.toHaveBeenCalled();
  });

  it('disposes the player when the sheet closes', async () => {
    const { rerender, onClose } = open();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Pause' })).toBeEnabled());
    const player = h.instances[0];
    rerender(<ExerciseFormSheet isOpen={false} onClose={onClose} exerciseName="Bench Press" />);
    expect(player.dispose).toHaveBeenCalled();
  });
});
