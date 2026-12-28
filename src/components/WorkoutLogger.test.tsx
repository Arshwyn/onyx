import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import WorkoutLogger from './WorkoutLogger';
import {
  getExercises as _getExercises, getLogs as _getLogs, addExercise as _addExercise,
  addLog as _addLog, addCardioLog as _addCardioLog,
  getRecentLogs as _getRecentLogs, getMergedCustoms as _getMergedCustoms,
} from '../dataManager';

// WorkoutLogger drives everything off dataManager, so the component is
// exercised against a fully mocked data layer rather than a real Supabase
// client (same convention as DailyView.test.tsx/TrendsView.test.tsx).
const getExercises = vi.mocked(_getExercises);
const getLogs = vi.mocked(_getLogs);
const addLog = vi.mocked(_addLog);
const addCardioLog = vi.mocked(_addCardioLog);
const addExercise = vi.mocked(_addExercise);

vi.mock('../dataManager', () => ({
  getExercises: vi.fn(),
  getLogs: vi.fn(),
  addLog: vi.fn(),
  addCardioLog: vi.fn(),
  addExercise: vi.fn(),
  // used by the picker's recent list
  getRecentLogs: vi.fn(),
  getMergedCustoms: vi.fn(),
}));

// PlateCalculator/ConfirmModal are rendered unconditionally (isOpen=false by
// default) but pull in canvas-confetti-adjacent DOM measurement APIs jsdom
// doesn't implement fully -- not mocked, matching how DailyView.test.tsx
// leaves them real, since they no-op while closed.

const EXERCISES = [
  { id: '1', name: 'Barbell Bench Press', category: 'Chest' },
  { id: '2', name: 'Barbell Row', category: 'Back' },
  { id: '3', name: 'Back Squat', category: 'Legs' },
  { id: '4', name: 'Plank', category: 'Core' },
  { id: '5', name: 'Lat Pull Down', category: 'Back' },
];

// Opens the picker from the Log screen's search field and types a query.
async function openPicker(query?: string) {
  await userEvent.click(screen.getByRole('button', { name: 'Search exercise…' }));
  const box = await screen.findByRole('searchbox');
  if (query) await userEvent.type(box, query);
}
// Taps the row whose name starts with `name` (rows also carry a caption).
const row = (name: string) => screen.findByRole('button', { name: new RegExp(`^${name}`) });
async function pickExercise(name: string) {
  await openPicker(name);
  await userEvent.click(await row(name));
}

beforeEach(() => {
  vi.resetAllMocks();
  getExercises.mockResolvedValue(EXERCISES);
  getLogs.mockResolvedValue([]);
  addLog.mockResolvedValue(undefined);
  addCardioLog.mockResolvedValue([]);
  vi.mocked(_getRecentLogs).mockResolvedValue([]);
  vi.mocked(_getMergedCustoms).mockResolvedValue([]);
  localStorage.clear();
});

describe('WorkoutLogger exercise search', () => {
  it('moves focus to the Change button after an exercise is picked', async () => {
    render(<WorkoutLogger />);
    await waitFor(() => expect(getExercises).toHaveBeenCalled());
    await pickExercise('Plank');
    expect(screen.queryByRole('dialog', { name: 'Choose exercise' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Change' })).toHaveFocus();
    expect(document.body).not.toHaveFocus();
  });

  it('shows a search field that opens the picker, which lists matches for a query', async () => {
    render(<WorkoutLogger />);
    await waitFor(() => expect(getExercises).toHaveBeenCalled());

    expect(screen.queryByRole('dialog', { name: 'Choose exercise' })).not.toBeInTheDocument();
    await openPicker('bar');

    expect(await row('Barbell Bench Press')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Barbell Row/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Back Squat/ })).not.toBeInTheDocument();
  });

  it('selecting a result closes the picker and shows the exercise name and a Change link', async () => {
    render(<WorkoutLogger />);
    await waitFor(() => expect(getExercises).toHaveBeenCalled());

    await pickExercise('Back Squat');

    expect(screen.queryByRole('dialog', { name: 'Choose exercise' })).not.toBeInTheDocument();
    expect(screen.getAllByText('Back Squat')).toHaveLength(1);
    expect(screen.getByText('Change')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Search exercise…' })).not.toBeInTheDocument();
  });

  it('Change reverts back to the search field', async () => {
    render(<WorkoutLogger />);
    await waitFor(() => expect(getExercises).toHaveBeenCalled());

    await pickExercise('Back Squat');
    fireEvent.click(screen.getByText('Change'));

    expect(screen.getByRole('button', { name: 'Search exercise…' })).toBeInTheDocument();
    expect(screen.queryByText('Change')).not.toBeInTheDocument();
  });

  it('creates a custom exercise from the picker and selects it', async () => {
    addExercise.mockResolvedValue(undefined);
    getExercises
      .mockResolvedValueOnce(EXERCISES)
      .mockResolvedValueOnce([...EXERCISES, { id: '9', name: 'Sled Push' }]);
    render(<WorkoutLogger />);
    await waitFor(() => expect(getExercises).toHaveBeenCalled());

    await openPicker('Sled Push');
    await userEvent.click(await screen.findByRole('button', { name: 'Create custom exercise: Sled Push' }));

    await waitFor(() => expect(addExercise).toHaveBeenCalledWith('Sled Push', null));
    expect(await screen.findByText('Change')).toBeInTheDocument();
    expect(screen.getByText('Sled Push')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Choose exercise' })).not.toBeInTheDocument();
  });
});

describe('WorkoutLogger lift logging', () => {
  it('requires an exercise and at least one filled set before saving', async () => {
    render(<WorkoutLogger />);
    await waitFor(() => expect(getExercises).toHaveBeenCalled());

    await pickExercise('Back Squat');
    fireEvent.click(screen.getByRole('button', { name: 'Log Workout' }));

    expect(screen.getByText('Missing Data')).toBeInTheDocument();
    expect(addLog).not.toHaveBeenCalled();
  });

  it('saves the lift, flashes a confirmation, and resets the exercise selection', async () => {
    render(<WorkoutLogger />);
    await waitFor(() => expect(getExercises).toHaveBeenCalled());

    await pickExercise('Back Squat');

    fireEvent.change(screen.getByPlaceholderText('lbs'), { target: { value: '225' } });
    fireEvent.change(screen.getByPlaceholderText('reps'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Log Workout' }));

    await waitFor(() => expect(addLog).toHaveBeenCalledWith(
      expect.any(String), '3', [{ weight: '225', reps: '5' }]
    ));

    expect(await screen.findByText('Workout logged ✓')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Search exercise…' })).toBeInTheDocument();
  });

  it('adding a set copies the previous set\'s values', async () => {
    render(<WorkoutLogger />);
    await waitFor(() => expect(getExercises).toHaveBeenCalled());

    await pickExercise('Back Squat');
    fireEvent.change(screen.getByPlaceholderText('lbs'), { target: { value: '225' } });
    fireEvent.change(screen.getByPlaceholderText('reps'), { target: { value: '5' } });

    fireEvent.click(screen.getByText('+ Set'));

    expect(screen.getAllByPlaceholderText('lbs').map(el => (el as HTMLInputElement).value)).toEqual(['225', '225']);
    expect(screen.getAllByPlaceholderText('reps').map(el => (el as HTMLInputElement).value)).toEqual(['5', '5']);
  });
});

describe('WorkoutLogger cardio logging', () => {
  it('requires a duration before saving', async () => {
    render(<WorkoutLogger />);
    await waitFor(() => expect(getExercises).toHaveBeenCalled());

    fireEvent.click(screen.getByText('Cardio'));
    fireEvent.click(screen.getByText('Log Cardio'));

    expect(screen.getByText('Missing Data')).toBeInTheDocument();
    expect(addCardioLog).not.toHaveBeenCalled();
  });

  it('saves the selected cardio type/duration/distance and flashes a confirmation', async () => {
    render(<WorkoutLogger />);
    await waitFor(() => expect(getExercises).toHaveBeenCalled());

    fireEvent.click(screen.getByText('Cardio'));
    fireEvent.click(screen.getByText('Cycle'));
    fireEvent.change(screen.getByPlaceholderText('minutes'), { target: { value: '30' } });
    fireEvent.change(screen.getByPlaceholderText('mi (opt)'), { target: { value: '8.4' } });
    fireEvent.click(screen.getByText('Log Cardio'));

    await waitFor(() => expect(addCardioLog).toHaveBeenCalledWith(expect.any(String), 'Cycle', '30', '8.4'));
    expect(await screen.findByText('Cardio logged ✓')).toBeInTheDocument();
  });
});

describe('WorkoutLogger Exercise Guide button', () => {
  async function select(name: string) {
    render(<WorkoutLogger />);
    await waitFor(() => expect(getExercises).toHaveBeenCalled());
    await pickExercise(name);
  }

  it('is shown for a mapped exercise and opens the sheet', async () => {
    await select('Lat Pull Down');
    fireEvent.click(screen.getByRole('button', { name: 'Exercise Guide for Lat Pull Down' }));
    expect(await screen.findByRole('dialog', { name: 'Lat Pull Down exercise guide' })).toBeInTheDocument();
  });

  it('is shown for Barbell Bench Press', async () => {
    await select('Barbell Bench Press');
    expect(screen.getByRole('button', { name: 'Exercise Guide for Barbell Bench Press' })).toBeInTheDocument();
  });

  it('is absent for an unmapped exercise', async () => {
    await select('Plank');
    expect(screen.queryByRole('button', { name: /Exercise Guide/ })).not.toBeInTheDocument();
  });
});
