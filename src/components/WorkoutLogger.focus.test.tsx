import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import WorkoutLogger from './WorkoutLogger';
import { getExercises as _getExercises, getLogs as _getLogs, addExercise as _addExercise } from '../dataManager';
import type { Exercise } from '../types';

// The real picker can only hand back an exercise that is in the list, so it is
// replaced here to reach the case where the picked id has no row to render.
const ghost: Exercise = { id: '9', name: 'Ghost Press' };

vi.mock('../dataManager', () => ({
  getExercises: vi.fn(),
  getLogs: vi.fn(),
  addLog: vi.fn(),
  addCardioLog: vi.fn(),
  addExercise: vi.fn(),
}));
vi.mock('./LazyExercisePicker', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./LazyExercisePicker')>()),
  default: ({ isOpen, onSelect, onCreate }: {
    isOpen: boolean;
    onSelect: (e: Exercise) => void;
    onCreate: (name: string, mechanic: null) => void;
  }) => (isOpen ? (
    <>
      <button onClick={() => onSelect(ghost)}>Pick ghost</button>
      <button onClick={() => onCreate('Something else', null)}>Refresh list</button>
    </>
  ) : null),
}));

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(_getLogs).mockResolvedValue([]);
  vi.mocked(_addExercise).mockResolvedValue(undefined);
  localStorage.clear();
});

describe('WorkoutLogger pending focus', () => {
  it('does not move focus later when a pick never rendered the Change button', async () => {
    const getExercises = vi.mocked(_getExercises);
    getExercises.mockResolvedValueOnce([]).mockResolvedValue([ghost]);
    render(<WorkoutLogger />);
    await waitFor(() => expect(getExercises).toHaveBeenCalled());

    await userEvent.click(screen.getByRole('button', { name: 'Search exercise…' }));
    await userEvent.click(screen.getByRole('button', { name: 'Pick ghost' }));
    expect(screen.queryByRole('button', { name: 'Change' })).not.toBeInTheDocument();

    // A later refresh brings the exercise in, so its row renders now.
    await userEvent.click(screen.getByRole('button', { name: 'Search exercise…' }));
    await userEvent.click(screen.getByRole('button', { name: 'Refresh list' }));

    expect(await screen.findByRole('button', { name: 'Change' })).not.toHaveFocus();
  });
});
