import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../dataManager', () => ({
  getRecentLogs: vi.fn(),
  getMergedCustoms: vi.fn(),
}));

import { getMergedCustoms, getRecentLogs } from '../dataManager';
import { loadPickerExtras } from './pickerData';
import type { Exercise } from '../types';

const logsMock = vi.mocked(getRecentLogs);
const mergedMock = vi.mocked(getMergedCustoms);

const ex = (id: string, name: string, library_id?: string): Exercise => ({ id, name, ...(library_id ? { library_id } : {}) });
const LIST = [ex('ex_1', 'Squat', 'squat'), ex('lib_pull-up', 'Pull-Up', 'pull-up'), ex('7', 'Sled Push'), ex('lib_row', 'Row', 'row')];
const log = (id: number, date: string, exercise_id: string) => ({ id, date, exercise_id, sets: [] });

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  mergedMock.mockResolvedValue([]);
});

describe('loadPickerExtras', () => {
  it('returns the last distinct exercises, newest first', async () => {
    logsMock.mockResolvedValue([log(1, '2026-12-01', 'ex_1'), log(2, '2026-12-03', '7'), log(3, '2026-12-02', 'ex_1')]);
    const { recents } = await loadPickerExtras(LIST);
    expect(recents.map((e) => e.name)).toEqual(['Sled Push', 'Squat']);
  });

  it('returns every candidate beyond four so the picker can trim after excluding', async () => {
    const many = Array.from({ length: 8 }, (_, i) => ex(`e${i}`, `Move ${i}`));
    logsMock.mockResolvedValue(many.map((m, i) => log(i + 1, `2026-12-${String(20 - i).padStart(2, '0')}`, String(m.id))));
    const { recents } = await loadPickerExtras(many);
    expect(recents.map((e) => e.id)).toEqual(many.map((m) => m.id));
  });

  it('skips exercises that no longer exist', async () => {
    logsMock.mockResolvedValue([
      log(1, '2026-12-06', 'gone'), log(2, '2026-12-05', 'ex_1'), log(3, '2026-12-04', '7'),
      log(4, '2026-12-03', 'lib_row'), log(5, '2026-12-02', 'lib_pull-up'), log(6, '2026-12-01', 'ex_1'),
    ]);
    const { recents } = await loadPickerExtras(LIST);
    expect(recents.map((e) => e.id)).toEqual(['ex_1', '7', 'lib_row', 'lib_pull-up']);
  });

  it('shows a merged exercise once, resolving the old custom id to the library exercise', async () => {
    mergedMock.mockResolvedValue([{ id: '41', name: 'Pullups', library_id: 'pull-up' }]);
    logsMock.mockResolvedValue([log(1, '2026-12-03', '41'), log(2, '2026-12-02', 'lib_pull-up'), log(3, '2026-12-01', 'ex_1')]);
    const { recents, mergedFrom } = await loadPickerExtras(LIST);
    expect(recents.map((e) => e.id)).toEqual(['lib_pull-up', 'ex_1']);
    expect(mergedFrom.get('pull-up')).toEqual(['Pullups']);
  });

  it('reuses the last result when the request fails (offline)', async () => {
    logsMock.mockResolvedValueOnce([log(1, '2026-12-03', '7'), log(2, '2026-12-02', 'ex_1')]);
    await loadPickerExtras(LIST);
    logsMock.mockRejectedValueOnce(new Error('offline'));
    const { recents } = await loadPickerExtras(LIST);
    expect(recents.map((e) => e.name)).toEqual(['Sled Push', 'Squat']);
  });

  it('omits recents when offline with nothing cached', async () => {
    logsMock.mockRejectedValue(new Error('offline'));
    const { recents, mergedFrom } = await loadPickerExtras(LIST);
    expect(recents).toEqual([]);
    expect(mergedFrom.size).toBe(0);
  });

  it('is empty for an account with no logs', async () => {
    logsMock.mockResolvedValue([]);
    expect((await loadPickerExtras(LIST)).recents).toEqual([]);
  });
});
