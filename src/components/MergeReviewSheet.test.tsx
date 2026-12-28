import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import MergeReviewSheet from './MergeReviewSheet';
import * as dm from '../dataManager';

vi.mock('../dataManager', () => ({
  getExercises: vi.fn(),
  getMerges: vi.fn(),
  getMergeRows: vi.fn(),
  mergeCustomExercise: vi.fn(),
  unmergeCustomExercise: vi.fn(),
  invalidateExerciseCaches: vi.fn(),
}));

// Fixtures only.
const EXERCISES = [
  { id: 'ex_1', name: 'Bench Press', library_id: 'barbell-bench-press', aliases: ['barbell bench press'] },
  { id: 'lib_push-up', name: 'Push-Up', library_id: 'push-up', aliases: ['pushup'] },
  { id: 'lib_ez-curl', name: 'EZ Bar Curl', library_id: 'ez-bar-curl', aliases: ['curl'] },
  { id: 'lib_hammer-curl', name: 'Hammer Curl', library_id: 'hammer-curl', aliases: ['curl'] },
  { id: '10', name: 'Barbell Bench Press' },
  { id: '11', name: 'Push Up' },
  { id: '12', name: 'Curl' },
  { id: '13', name: 'Odd Machine Thing' },
];
const ROWS = {
  logs: [
    { id: 1, date: '2026-01-01', exercise_id: '10', sets: [] },
    { id: 2, date: '2026-01-03', exercise_id: '10', sets: [] },
    { id: 3, date: '2026-01-03', exercise_id: 'ex_1', sets: [] },
  ],
  routines: [
    { id: 'r1', days: [], name: 'Push', exercises: [{ id: 10 }] },
    { id: 'r2', days: [], name: 'Pull', exercises: [{ id: 10 }, { id: 'ex_1' }] },
  ],
};
const REPORT = { merge_id: 1, repointed_logs: 1, repointed_routines: 1, skipped_routines: ['r2'], hidden: false };

const getExercises = vi.mocked(dm.getExercises);
const getMerges = vi.mocked(dm.getMerges);
const getMergeRows = vi.mocked(dm.getMergeRows);
const mergeCustomExercise = vi.mocked(dm.mergeCustomExercise);
const unmergeCustomExercise = vi.mocked(dm.unmergeCustomExercise);

let downloads: string[] = [];

beforeEach(() => {
  vi.resetAllMocks();
  downloads = [];
  getExercises.mockResolvedValue(EXERCISES as never);
  getMerges.mockResolvedValue([]);
  getMergeRows.mockResolvedValue(ROWS as never);
  mergeCustomExercise.mockResolvedValue(REPORT as never);
  URL.createObjectURL = vi.fn(() => 'blob:fixture');
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push(this.download);
  });
});

describe('MergeReviewSheet', () => {
  it('lists only exact name or alias matches to a single library exercise, with a dry-run count', async () => {
    render(<MergeReviewSheet onClose={() => {}} />);

    const bench = await screen.findByLabelText('Merge Barbell Bench Press into Bench Press');
    expect(bench).toBeChecked();
    expect(screen.getByLabelText('Merge Push Up into Push-Up')).toBeInTheDocument();
    // "Curl" matches two library exercises and "Odd Machine Thing" none: both stay separate.
    expect(screen.queryByLabelText(/Merge Curl into/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Merge Odd Machine Thing/)).not.toBeInTheDocument();
    expect(await screen.findByText(/2 logs, 1 routine move; 1 routine stays \(already contain the library exercise\)/)).toBeInTheDocument();
  });

  it('applies nothing until the backup is downloaded and Apply is tapped', async () => {
    const user = userEvent.setup();
    render(<MergeReviewSheet onClose={() => {}} />);
    await screen.findByLabelText('Merge Barbell Bench Press into Bench Press');
    await screen.findByText(/2 logs, 1 routine/);

    const apply = screen.getByRole('button', { name: /Apply 2 merges/ });
    expect(apply).toBeDisabled();
    expect(mergeCustomExercise).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: /Download backup/ }));
    expect(downloads).toHaveLength(1);
    expect(downloads[0]).toMatch(/^onyx_merge_backup_\d{4}-\d{2}-\d{2}\.json$/);
    expect(apply).toBeEnabled();

    await user.click(apply);

    await waitFor(() => expect(mergeCustomExercise).toHaveBeenCalledTimes(2));
    expect(mergeCustomExercise).toHaveBeenCalledWith('10', 'ex_1');
    expect(mergeCustomExercise).toHaveBeenCalledWith('11', 'lib_push-up');
    expect(await screen.findByRole('status')).toHaveTextContent(/Merged 2 of 2/);
    expect(dm.invalidateExerciseCaches).toHaveBeenCalled();
  });

  it('writes the affected rows into the backup file', async () => {
    const user = userEvent.setup();
    let blob: Blob | undefined;
    URL.createObjectURL = vi.fn((b: Blob | MediaSource) => { blob = b as Blob; return 'blob:fixture'; });
    render(<MergeReviewSheet onClose={() => {}} />);
    await screen.findByText(/2 logs, 1 routine/);

    await user.click(screen.getByRole('button', { name: /Download backup/ }));

    const payload = JSON.parse(await blob!.text());
    expect(payload.workout_logs.map((l: { id: number }) => l.id)).toEqual([1, 2, 3]);
    expect(payload.routines.map((r: { id: string }) => r.id)).toEqual(['r1', 'r2']);
    expect(payload.merges.map((m: { custom: { id: string } }) => m.custom.id)).toEqual(['10', '11']);
  });

  it('leaves out an unchecked proposal and needs a fresh backup when the selection changes', async () => {
    const user = userEvent.setup();
    render(<MergeReviewSheet onClose={() => {}} />);
    await screen.findByText(/2 logs, 1 routine/);
    await user.click(screen.getByRole('button', { name: /Download backup/ }));
    expect(screen.getByRole('button', { name: /Apply 2 merges/ })).toBeEnabled();

    await user.click(screen.getByLabelText('Merge Push Up into Push-Up'));

    const apply = screen.getByRole('button', { name: /Apply 1 merge$/ });
    expect(apply).toBeDisabled();
    await user.click(screen.getByRole('button', { name: /Download backup/ }));
    await user.click(apply);
    await waitFor(() => expect(mergeCustomExercise).toHaveBeenCalledTimes(1));
    expect(mergeCustomExercise).toHaveBeenCalledWith('10', 'ex_1');
  });

  it('stops at the first failed merge and says how many went through', async () => {
    const user = userEvent.setup();
    mergeCustomExercise.mockResolvedValueOnce(REPORT as never).mockResolvedValueOnce(null);
    render(<MergeReviewSheet onClose={() => {}} />);
    await screen.findByText(/2 logs, 1 routine/);
    await user.click(screen.getByRole('button', { name: /Download backup/ }));
    await user.click(screen.getByRole('button', { name: /Apply 2 merges/ }));

    expect(await screen.findByRole('status')).toHaveTextContent(/Merged 1 of 2/);
  });

  it('adds a manual pair to the list through the library search', async () => {
    const user = userEvent.setup();
    render(<MergeReviewSheet onClose={() => {}} />);
    await screen.findByLabelText('Merge Barbell Bench Press into Bench Press');

    await user.selectOptions(screen.getByLabelText('Custom exercise to merge'), '12');
    await user.type(screen.getByLabelText('Search library exercises'), 'hammer');
    await user.click(await screen.findByRole('button', { name: /Hammer Curl/ }));

    const row = screen.getByLabelText('Merge Curl into Hammer Curl');
    expect(row).toBeChecked();
    expect(screen.getByText(/Chosen by you/)).toBeInTheDocument();
  });

  it('lists active merges and undoes one', async () => {
    const user = userEvent.setup();
    getExercises.mockResolvedValue([EXERCISES[0]] as never);
    getMerges.mockResolvedValue([
      { id: 7, custom_exercise_id: '10', custom_exercise_name: 'Barbell Bench Press', library_exercise_id: 'ex_1', library_id: 'barbell-bench-press', workout_log_ids: [1, 2], routine_changes: [{ routine_id: 'r1', originals: [10] }], skipped: {}, created_at: '2026-01-05T00:00:00Z', undone_at: null },
      { id: 6, custom_exercise_id: '9', custom_exercise_name: 'Old Undone', library_exercise_id: 'ex_1', library_id: 'barbell-bench-press', workout_log_ids: [], routine_changes: [], skipped: {}, created_at: '2026-01-01T00:00:00Z', undone_at: '2026-01-02T00:00:00Z' },
    ] as never);
    unmergeCustomExercise.mockResolvedValue({ merge_id: 7, restored_logs: 2, recorded_logs: 2, restored_routines: 1, unrestored_routines: 0 });
    render(<MergeReviewSheet onClose={() => {}} />);

    const merged = await screen.findByText('Barbell Bench Press');
    expect(screen.queryByText('Old Undone')).not.toBeInTheDocument();
    expect(within(merged.closest('li')!).getByText(/2 logs, 1 routine moved/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Undo merge of Barbell Bench Press' }));

    expect(unmergeCustomExercise).toHaveBeenCalledWith(7);
    expect(dm.invalidateExerciseCaches).toHaveBeenCalled();
  });

  it('shows an empty state when nothing matches', async () => {
    getExercises.mockResolvedValue([EXERCISES[0], { id: '13', name: 'Odd Machine Thing' }] as never);
    render(<MergeReviewSheet onClose={() => {}} />);
    expect(await screen.findByText('No custom exercise matches a library exercise.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Apply/ })).not.toBeInTheDocument();
  });
});
