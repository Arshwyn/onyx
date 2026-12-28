import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Exercise } from '../types';

vi.mock('../lib/pickerData', () => ({ loadPickerExtras: vi.fn() }));
vi.mock('../lib/exercise3d/catalogMap', () => ({
  canShowForm: vi.fn((name: string) => name === 'Barbell Bench Press'),
  ensureExerciseData: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('./ExerciseFormSheet', () => ({
  default: ({ exerciseName, onClose }: { exerciseName: string; onClose: () => void }) => (
    <div role="dialog" aria-label={`${exerciseName} exercise guide`}>
      <button onClick={onClose}>close form</button>
    </div>
  ),
}));

import { loadPickerExtras } from '../lib/pickerData';
import ExercisePicker from './ExercisePicker';

const extrasMock = vi.mocked(loadPickerExtras);

const ex = (id: string, name: string, extra: Partial<Exercise> = {}): Exercise => ({ id, name, ...extra });

const SMALL: Exercise[] = [
  ex('lib_bench', 'Barbell Bench Press', { library_id: 'bench', muscle_group: 'Chest', equipment: 'Barbell', aliases: ['bench', 'flat bench'] }),
  ex('lib_row', 'Seated Cable Row', { library_id: 'row', muscle_group: 'Back', equipment: 'Cable' }),
  ex('lib_curl', 'Dumbbell Curl', { library_id: 'curl', muscle_group: 'Biceps', equipment: 'Dumbbell' }),
  ex('lib_rdl', 'Romanian Deadlift', { library_id: 'rdl', muscle_group: 'Hamstrings', equipment: 'Barbell', aliases: ['rdl'] }),
  ex('41', 'Landmine Press'),
];

const renderPicker = (props: Partial<React.ComponentProps<typeof ExercisePicker>> = {}) => {
  const onSelect = vi.fn();
  const onClose = vi.fn();
  const utils = render(
    <ExercisePicker isOpen onClose={onClose} onSelect={onSelect} exercises={SMALL} {...props} />,
  );
  return { onSelect, onClose, ...utils };
};

const rowNames = () => screen.getAllByRole('listitem').map((li) => within(li).getAllByRole('button')[0].textContent);

beforeEach(() => {
  vi.resetAllMocks();
  extrasMock.mockResolvedValue({ recents: [], mergedFrom: new Map() });
});

describe('ExercisePicker', () => {
  it('opens as a dialog with the search box focused and lists everything A to Z', async () => {
    renderPicker();
    expect(screen.getByRole('dialog', { name: 'Choose exercise' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('searchbox')).toHaveFocus());
    const names = rowNames().map((t) => ['Barbell Bench Press', 'Dumbbell Curl', 'Landmine Press', 'Romanian Deadlift', 'Seated Cable Row'].find((n) => t?.startsWith(n)));
    expect(names).toEqual(['Barbell Bench Press', 'Dumbbell Curl', 'Landmine Press', 'Romanian Deadlift', 'Seated Cable Row']);
    expect(screen.getByText('All exercises · A to Z')).toBeInTheDocument();
  });

  it('highlights the normalised match, so "t bar" marks "T-Bar"', async () => {
    renderPicker({ exercises: [ex('lib_t', 'T-Bar Row', { muscle_group: 'Back' }), ...SMALL] });
    await userEvent.type(screen.getByRole('searchbox'), 't bar');
    const marked = screen.getByText('T-Bar', { selector: 'mark' });
    expect(marked).toBeInTheDocument();
    expect(marked.parentElement).toHaveTextContent('T-Bar Row');
  });

  it('searches by alias and says which alias matched', async () => {
    renderPicker();
    await userEvent.type(screen.getByRole('searchbox'), 'rdl');
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(screen.getByText(/Romanian Deadlift/)).toBeInTheDocument();
    expect(screen.getByText('also known as "rdl"')).toBeInTheDocument();
  });

  it('calls onSelect with the exercise when a row is tapped', async () => {
    const { onSelect } = renderPicker();
    await userEvent.click(screen.getByRole('button', { name: /Dumbbell Curl/ }));
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'lib_curl' }));
  });

  it('closes on Escape and from the close button', async () => {
    const { onClose } = renderPicker();
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('clears the search with the clear button and refocuses it', async () => {
    renderPicker();
    await userEvent.type(screen.getByRole('searchbox'), 'curl');
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(screen.getByRole('searchbox')).toHaveValue('');
    expect(screen.getByRole('searchbox')).toHaveFocus();
    expect(screen.getAllByRole('listitem')).toHaveLength(5);
  });

  describe('filters', () => {
    it('muscle chips are single select with aria-pressed', async () => {
      renderPicker();
      const chest = screen.getByRole('button', { name: 'Chest' });
      const back = screen.getByRole('button', { name: 'Back' });
      expect(chest).toHaveAttribute('aria-pressed', 'false');
      await userEvent.click(chest);
      expect(chest).toHaveAttribute('aria-pressed', 'true');
      expect(rowNames()).toHaveLength(1);
      await userEvent.click(back);
      expect(chest).toHaveAttribute('aria-pressed', 'false');
      expect(back).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByText(/Seated Cable Row/)).toBeInTheDocument();
      await userEvent.click(back);
      expect(screen.getAllByRole('listitem')).toHaveLength(5);
    });

    it('equipment chips are multi select', async () => {
      renderPicker();
      await userEvent.click(screen.getByRole('button', { name: 'Cable' }));
      await userEvent.click(screen.getByRole('button', { name: 'Dumbbell' }));
      expect(screen.getAllByRole('listitem')).toHaveLength(2);
      expect(screen.getByRole('button', { name: 'Cable' })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByRole('button', { name: 'Dumbbell' })).toHaveAttribute('aria-pressed', 'true');
    });

    it('combines a filter with the query', async () => {
      renderPicker();
      await userEvent.click(screen.getByRole('button', { name: 'Barbell' }));
      await userEvent.type(screen.getByRole('searchbox'), 'dead');
      expect(screen.getAllByRole('listitem')).toHaveLength(1);
      expect(screen.getByText('Results')).toBeInTheDocument();
    });

    it('"My exercises" shows only custom exercises, with a Custom tag', async () => {
      renderPicker();
      const mine = screen.getByRole('switch', { name: 'My exercises' });
      expect(mine).toHaveAttribute('aria-checked', 'false');
      await userEvent.click(mine);
      expect(mine).toHaveAttribute('aria-checked', 'true');
      expect(screen.getAllByRole('listitem')).toHaveLength(1);
      expect(screen.getByText('Custom')).toBeInTheDocument();
    });

    it('exposes one switch for "My exercises" and none nested inside it', () => {
      renderPicker();
      expect(screen.getAllByRole('switch')).toHaveLength(1);
      const mine = screen.getByRole('switch', { name: 'My exercises' });
      expect(mine.tagName).toBe('BUTTON');
      expect(within(mine).queryByRole('switch')).not.toBeInTheDocument();
      expect(mine).not.toHaveAttribute('aria-pressed');
    });

    it('has no chips or toggle when the list has no master-list data (before the migration)', () => {
      renderPicker({ exercises: [ex('ex_1', 'Bench Press'), ex('ex_2', 'Squat')] });
      expect(screen.queryByRole('group', { name: 'Muscle group' })).not.toBeInTheDocument();
      expect(screen.queryByRole('group', { name: 'Equipment' })).not.toBeInTheDocument();
      expect(screen.queryByRole('switch', { name: 'My exercises' })).not.toBeInTheDocument();
      expect(screen.getAllByRole('listitem')).toHaveLength(2);
    });
  });

  describe('recents', () => {
    it('shows the recent list above A to Z when the query is empty and no filter is on', async () => {
      extrasMock.mockResolvedValue({ recents: [SMALL[3], SMALL[1]], mergedFrom: new Map() });
      renderPicker();
      const section = await screen.findByRole('region', { name: 'Recent exercises' });
      expect(within(section).getAllByRole('listitem').map((li) => li.textContent?.slice(0, 12))).toEqual(['Romanian Dea', 'Seated Cable']);
    });

    it('hides the recent list when typing or filtering', async () => {
      extrasMock.mockResolvedValue({ recents: [SMALL[3]], mergedFrom: new Map() });
      renderPicker();
      await screen.findByRole('region', { name: 'Recent exercises' });
      await userEvent.type(screen.getByRole('searchbox'), 'c');
      expect(screen.queryByRole('region', { name: 'Recent exercises' })).not.toBeInTheDocument();
      await userEvent.clear(screen.getByRole('searchbox'));
      expect(screen.getByRole('region', { name: 'Recent exercises' })).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Chest' }));
      expect(screen.queryByRole('region', { name: 'Recent exercises' })).not.toBeInTheDocument();
    });

    it('shows four recents, topping up from further candidates when some are excluded', async () => {
      const many = Array.from({ length: 8 }, (_, i) => ex(`lib_m${i}`, `Move ${i}`, { muscle_group: 'Chest' }));
      extrasMock.mockResolvedValue({ recents: many, mergedFrom: new Map() });
      const { unmount } = renderPicker({ exercises: many });
      let section = await screen.findByRole('region', { name: 'Recent exercises' });
      expect(within(section).getAllByRole('listitem').map((li) => li.textContent?.slice(0, 6))).toEqual(['Move 0', 'Move 1', 'Move 2', 'Move 3']);
      unmount();
      renderPicker({ exercises: many, excludeIds: ['lib_m1', 'lib_m3'] });
      section = await screen.findByRole('region', { name: 'Recent exercises' });
      expect(within(section).getAllByRole('listitem').map((li) => li.textContent?.slice(0, 6))).toEqual(['Move 0', 'Move 2', 'Move 4', 'Move 5']);
    });

    it('omits the section when there are none, and leaves out excluded exercises', async () => {
      extrasMock.mockResolvedValue({ recents: [SMALL[3]], mergedFrom: new Map() });
      renderPicker({ excludeIds: ['lib_rdl'] });
      await act(async () => {});
      expect(screen.queryByRole('region', { name: 'Recent exercises' })).not.toBeInTheDocument();
      expect(screen.queryByText(/Romanian Deadlift/)).not.toBeInTheDocument();
    });
  });

  it('tags a library exercise that absorbed a custom one', async () => {
    extrasMock.mockResolvedValue({ recents: [], mergedFrom: new Map([['bench', ['My Bench']]]) });
    renderPicker();
    expect(await screen.findByText('merged from "My Bench"')).toBeInTheDocument();
    expect(screen.getByText('Library')).toBeInTheDocument();
  });

  describe('result cap', () => {
    const many: Exercise[] = Array.from({ length: 150 }, (_, i) =>
      ex(`lib_${String(i).padStart(3, '0')}`, `Exercise ${String(i).padStart(3, '0')}`, { muscle_group: 'Chest', equipment: 'Barbell' }));

    it('draws 60 rows and adds 60 more per "Show more"', async () => {
      renderPicker({ exercises: many });
      expect(screen.getAllByRole('listitem')).toHaveLength(60);
      await userEvent.click(screen.getByRole('button', { name: 'Show more (90 left)' }));
      expect(screen.getAllByRole('listitem')).toHaveLength(120);
      await userEvent.click(screen.getByRole('button', { name: 'Show more (30 left)' }));
      expect(screen.getAllByRole('listitem')).toHaveLength(150);
      expect(screen.queryByRole('button', { name: /Show more/ })).not.toBeInTheDocument();
    });

    it('goes back to 60 when the query changes', async () => {
      renderPicker({ exercises: many });
      await userEvent.click(screen.getByRole('button', { name: /Show more/ }));
      await userEvent.type(screen.getByRole('searchbox'), 'exercise');
      expect(screen.getAllByRole('listitem')).toHaveLength(60);
    });

    it('shows no "Show more" at or under the cap', () => {
      renderPicker({ exercises: many.slice(0, 60) });
      expect(screen.queryByRole('button', { name: /Show more/ })).not.toBeInTheDocument();
    });
  });

  describe('Exercise Guide', () => {
    it('is offered only on rows with a clip and opens the form without selecting', async () => {
      const { onSelect, onClose } = renderPicker();
      expect(screen.getAllByRole('button', { name: /^Exercise Guide for / })).toHaveLength(1);
      await userEvent.click(screen.getByRole('button', { name: 'Exercise Guide for Barbell Bench Press' }));
      expect(screen.getByRole('dialog', { name: 'Barbell Bench Press exercise guide' })).toBeInTheDocument();
      expect(onSelect).not.toHaveBeenCalled();
      // Escape closes only the Exercise Guide, not the picker under it.
      await userEvent.keyboard('{Escape}');
      expect(onClose).not.toHaveBeenCalled();
    });
  });

  describe('create custom exercise', () => {
    it('offers it from the empty state with the typed name and the chosen type', async () => {
      const onCreate = vi.fn().mockResolvedValue(undefined);
      renderPicker({ onCreate });
      await userEvent.type(screen.getByRole('searchbox'), 'zzz sled');
      expect(screen.getByText(/Try fewer filters/)).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Isolation' }));
      await userEvent.click(screen.getByRole('button', { name: 'Create custom exercise: zzz sled' }));
      expect(onCreate).toHaveBeenCalledWith('zzz sled', 'isolation');
    });

    it('is also offered under results unless the exact name exists', async () => {
      renderPicker({ onCreate: vi.fn() });
      await userEvent.type(screen.getByRole('searchbox'), 'curl');
      expect(screen.getByRole('button', { name: 'Create custom exercise: curl' })).toBeInTheDocument();
      await userEvent.clear(screen.getByRole('searchbox'));
      await userEvent.type(screen.getByRole('searchbox'), 'dumbbell curl');
      expect(screen.queryByRole('button', { name: /Create custom exercise/ })).not.toBeInTheDocument();
    });

    it('is hidden for a punctuation or case variant of a name, an alias or a merged custom name', async () => {
      extrasMock.mockResolvedValue({ recents: [], mergedFrom: new Map([['bench', ['My Bench']]]) });
      renderPicker({ onCreate: vi.fn() });
      const box = screen.getByRole('searchbox');
      for (const typed of ['dumbbell-curl!', 'FLAT BENCH', 'my  bench']) {
        await userEvent.clear(box);
        await userEvent.type(box, typed);
        expect(screen.queryByRole('button', { name: /Create custom exercise/ })).not.toBeInTheDocument();
      }
      await userEvent.clear(box);
      await userEvent.type(box, 'zercher squat');
      expect(screen.getByRole('button', { name: 'Create custom exercise: zercher squat' })).toBeInTheDocument();
    });

    it('is not offered when the host gives no onCreate', async () => {
      renderPicker();
      await userEvent.type(screen.getByRole('searchbox'), 'zzz');
      expect(screen.getByText(/Try fewer filters/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Create custom exercise/ })).not.toBeInTheDocument();
    });

    it('asks for a name when nothing is typed and the filters match nothing', async () => {
      renderPicker({ onCreate: vi.fn() });
      await userEvent.click(screen.getByRole('button', { name: 'Chest' }));
      await userEvent.click(screen.getByRole('button', { name: 'Cable' }));
      expect(screen.getByText('Type a name to create a custom exercise.')).toBeInTheDocument();
    });
  });

  it('does not render when closed', () => {
    renderPicker({ isOpen: false });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('puts focus back where it was when it closes', async () => {
    const trigger = document.createElement('button');
    document.body.appendChild(trigger);
    trigger.focus();
    const { rerender } = renderPicker();
    await waitFor(() => expect(screen.getByRole('searchbox')).toHaveFocus());
    rerender(<ExercisePicker isOpen={false} onClose={() => {}} onSelect={() => {}} exercises={SMALL} />);
    expect(trigger).toHaveFocus();
    trigger.remove();
  });
});
