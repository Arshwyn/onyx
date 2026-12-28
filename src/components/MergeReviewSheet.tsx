import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  getExercises,
  getMerges,
  getMergeRows,
  mergeCustomExercise,
  unmergeCustomExercise,
  invalidateExerciseCaches,
  type ExerciseMerge,
  type MergeRows,
} from '../dataManager';
import { emitError, emitInfo } from '../lib/toastBus';
import {
  previewMerge,
  proposeMerges,
  searchExercises,
  type MergePreview,
  type MergeProposal,
} from '../lib/exerciseLibrary';
import { isCustomExerciseId, isGlobalExerciseId } from '../lib/exerciseIds';
import type { Exercise } from '../types';
import BottomSheet from './ui/BottomSheet';
import MicroLabel from './ui/MicroLabel';

interface Pair extends MergeProposal {
  manual: boolean;
}

const pairKey = (p: { custom: Exercise; target: Exercise }) => `${p.custom.id}->${p.target.id}`;

const describe = (p: MergePreview): string => {
  const parts = [`${p.logs} log${p.logs === 1 ? '' : 's'}`, `${p.routines} routine${p.routines === 1 ? '' : 's'}`];
  const left = p.skippedRoutines;
  return left > 0
    ? `${parts.join(', ')} move; ${left} routine${left === 1 ? '' : 's'} stay${left === 1 ? 's' : ''} (already contain the library exercise)`
    : `${parts.join(', ')} move`;
};

// Dry-run review of custom exercises that can be folded into the master list:
// the proposals are exact name or alias matches to exactly one library
// exercise, nothing is applied without the user's tap, and the JSON backup of
// the affected rows has to be downloaded first. Only ever mounted while its
// sheet is open (loads on mount).
export default function MergeReviewSheet({ onClose, onChanged }: { onClose: () => void; onChanged?: () => void }) {
  const [loading, setLoading] = useState(true);
  const [exercises, setExercises] = useState<Exercise[]>([]);
  const [merges, setMerges] = useState<ExerciseMerge[]>([]);
  const [rows, setRows] = useState<MergeRows | null>(null);
  const [manual, setManual] = useState<Pair[]>([]);
  const [unchecked, setUnchecked] = useState<Set<string>>(new Set());
  const [backedUpKey, setBackedUpKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  const [manualCustomId, setManualCustomId] = useState('');
  const [manualQuery, setManualQuery] = useState('');

  const applyLoaded = useCallback(([list, ledger]: [Exercise[], ExerciseMerge[]]) => {
    setExercises(list);
    setMerges(ledger.filter((m) => !m.undone_at));
    setLoading(false);
  }, []);
  const load = useCallback(async () => applyLoaded(await Promise.all([getExercises(), getMerges()])), [applyLoaded]);

  useEffect(() => {
    // Initial load (`loading` starts true); later reloads come from the handlers below.
    Promise.all([getExercises(), getMerges()]).then(applyLoaded);
  }, [applyLoaded]);

  const proposed: Pair[] = useMemo(() => proposeMerges(exercises).map((p) => ({ ...p, manual: false })), [exercises]);
  const pairs: Pair[] = useMemo(() => {
    const keys = new Set(proposed.map(pairKey));
    const stillValid = manual.filter((m) => !keys.has(pairKey(m)) && exercises.some((e) => String(e.id) === String(m.custom.id)));
    return [...proposed, ...stillValid];
  }, [proposed, manual, exercises]);

  // Rows the pairs can touch: fetched once per set of exercise ids (the dry-run
  // counts and the backup both read them).
  const idsKey = useMemo(
    () => [...new Set(pairs.flatMap((p) => [String(p.custom.id), String(p.target.id)]))].sort().join(','),
    [pairs],
  );
  useEffect(() => {
    if (loading) return;
    let cancelled = false;
    getMergeRows(idsKey ? idsKey.split(',') : []).then((r) => {
      if (!cancelled) setRows(r);
    });
    return () => { cancelled = true; };
  }, [idsKey, loading]);

  const selected = pairs.filter((p) => !unchecked.has(pairKey(p)));
  const selectionKey = selected.map(pairKey).sort().join('|');
  const backedUp = backedUpKey !== null && backedUpKey === selectionKey && selected.length > 0;

  const previewFor = (p: Pair): MergePreview | null =>
    rows ? previewMerge(p.custom.id, p.target.id, rows.logs, rows.routines) : null;

  const downloadBackup = () => {
    if (!rows) return;
    const ids = new Set(selected.flatMap((p) => [String(p.custom.id), String(p.target.id)]));
    const payload = {
      exportedAt: new Date().toISOString(),
      note: 'Rows that the listed merges can change. Keep this file until you are happy with the result.',
      merges: selected.map((p) => ({ custom: p.custom, into: p.target })),
      workout_logs: rows.logs.filter((l) => ids.has(String(l.exercise_id))),
      routines: rows.routines.filter((r) => r.exercises.some((e) => ids.has(String(typeof e === 'object' && e !== null ? e.id : e)))),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `onyx_merge_backup_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setBackedUpKey(selectionKey);
    setResult('');
  };

  const apply = async () => {
    if (!backedUp || busy) return;
    setBusy(true);
    let moved = 0;
    let movedRoutines = 0;
    let left = 0;
    let done = 0;
    for (const p of selected) {
      const report = await mergeCustomExercise(p.custom.id, p.target.id);
      if (!report) break; // the error toast is already shown; stop at the first failure
      done++;
      moved += report.repointed_logs;
      movedRoutines += report.repointed_routines;
      left += report.skipped_routines.length;
    }
    invalidateExerciseCaches();
    setBusy(false);
    setBackedUpKey(null);
    setManual([]);
    setResult(
      `Merged ${done} of ${selected.length}: ${moved} log${moved === 1 ? '' : 's'} and ${movedRoutines} routine${movedRoutines === 1 ? '' : 's'} moved` +
        (left > 0 ? `, ${left} routine${left === 1 ? '' : 's'} left in place` : '') + '.',
    );
    await load();
    onChanged?.();
  };

  const undo = async (m: ExerciseMerge) => {
    if (busy) return;
    setBusy(true);
    const report = await unmergeCustomExercise(m.id);
    invalidateExerciseCaches();
    setBusy(false);
    if (report) {
      emitInfo(`Restored "${m.custom_exercise_name}": ${report.restored_logs} of ${report.recorded_logs} logs, ${report.restored_routines} routines.`);
      setResult('');
      await load();
      onChanged?.();
    }
  };

  const customs = exercises.filter((e) => isCustomExerciseId(e.id) && !pairs.some((p) => String(p.custom.id) === String(e.id)));
  const manualTargets = manualQuery
    ? searchExercises(exercises.filter((e) => isGlobalExerciseId(e.id) && e.library_id), manualQuery, 5)
    : [];

  const addManual = (target: Exercise) => {
    const custom = exercises.find((e) => String(e.id) === manualCustomId);
    if (!custom) { emitError('Pick the custom exercise first.'); return; }
    setManual((m) => [...m, { custom, target, via: 'name', manual: true }]);
    setManualCustomId('');
    setManualQuery('');
  };

  return (
    <BottomSheet isOpen onClose={onClose} title="Review Matches" scrollable>
      <p className="text-sm text-text-tertiary mb-3">
        Custom exercises that match a library exercise by name can be merged into it. Their logs and routine entries move to the library
        exercise, and every merge can be undone below. Nothing changes until you tap Apply.
      </p>

      {loading ? (
        <div className="text-center text-text-muted text-sm py-4">Loading...</div>
      ) : (
        <>
          <MicroLabel>Proposed merges</MicroLabel>
          {pairs.length === 0 ? (
            <div className="text-center text-text-muted text-sm italic py-4">No custom exercise matches a library exercise.</div>
          ) : (
            <ul className="space-y-1.5 mt-1.5 mb-3 list-none p-0">
              {pairs.map((p) => {
                const key = pairKey(p);
                const preview = previewFor(p);
                return (
                  <li key={key} className="bg-black/30 border border-border rounded-lg px-3 py-2.5">
                    <label className="flex items-start gap-2.5 min-h-[44px] cursor-pointer">
                      <input
                        type="checkbox"
                        className="mt-1 w-5 h-5 accent-[#3b82f6] shrink-0"
                        checked={!unchecked.has(key)}
                        aria-label={`Merge ${p.custom.name} into ${p.target.name}`}
                        onChange={() => {
                          setUnchecked((u) => {
                            const next = new Set(u);
                            if (next.has(key)) next.delete(key); else next.add(key);
                            return next;
                          });
                        }}
                      />
                      <span className="min-w-0">
                        <span className="block text-sm font-bold text-text-secondary break-words">
                          {p.custom.name} <span className="text-text-muted font-normal">into</span> {p.target.name}
                        </span>
                        <span className="block text-[11px] text-text-muted">
                          {p.manual ? 'Chosen by you' : p.via === 'alias' ? 'Alias match' : 'Exact name match'}
                          {preview ? ` · ${describe(preview)}` : ' · counting...'}
                        </span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}

          {pairs.length > 0 && (
            <div className="space-y-2 mb-4">
              <button
                onClick={downloadBackup}
                disabled={!rows || selected.length === 0}
                className="w-full min-h-[44px] bg-[#141416] border border-border-input text-text-secondary font-bold text-xs uppercase tracking-wide rounded-lg hover:bg-black/40 transition disabled:opacity-40"
              >
                {backedUp ? 'Backup downloaded' : '1. Download backup (JSON)'}
              </button>
              <button
                onClick={apply}
                disabled={!backedUp || busy}
                className="w-full min-h-[44px] bg-accent text-white font-extrabold text-xs uppercase tracking-wide rounded-lg hover:bg-accent-light transition disabled:opacity-40"
              >
                {busy ? 'Working...' : `2. Apply ${selected.length} merge${selected.length === 1 ? '' : 's'}`}
              </button>
            </div>
          )}
          {result && <p role="status" className="text-success text-xs font-bold mb-4">{result}</p>}

          {customs.length > 0 && (
            <div className="mb-4">
              <MicroLabel>Merge another exercise</MicroLabel>
              <select
                aria-label="Custom exercise to merge"
                value={manualCustomId}
                onChange={(e) => setManualCustomId(e.target.value)}
                className="w-full mt-1.5 bg-black border border-border-pill rounded-lg px-2.5 py-2.5 text-white text-[13px] outline-none focus:border-accent"
              >
                <option value="">Choose a custom exercise</option>
                {customs.map((c) => <option key={c.id} value={String(c.id)}>{c.name}</option>)}
              </select>
              <input
                type="text"
                aria-label="Search library exercises"
                value={manualQuery}
                onChange={(e) => setManualQuery(e.target.value)}
                placeholder="Search the library"
                className="w-full mt-2 bg-black border border-border-pill rounded-lg px-2.5 py-2.5 text-white text-[13px] outline-none focus:border-accent"
              />
              {manualTargets.length > 0 && (
                <ul className="mt-1.5 space-y-1 list-none p-0">
                  {manualTargets.map((t) => (
                    <li key={t.id}>
                      <button
                        onClick={() => addManual(t)}
                        className="w-full min-h-[44px] text-left px-3 bg-black/30 border border-border rounded-lg text-sm text-text-secondary hover:bg-black/50"
                      >
                        {t.name}
                        {t.equipment ? <span className="text-[11px] text-text-muted"> · {t.equipment}</span> : null}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {merges.length > 0 && (
            <div>
              <MicroLabel>Merged</MicroLabel>
              <ul className="space-y-1.5 mt-1.5 list-none p-0">
                {merges.map((m) => (
                  <li key={m.id} className="flex items-center justify-between gap-2 bg-black/30 border border-border rounded-lg px-3 py-2">
                    <span className="min-w-0 text-sm text-text-secondary break-words">
                      {m.custom_exercise_name}
                      <span className="block text-[11px] text-text-muted">
                        {m.workout_log_ids.length} log{m.workout_log_ids.length === 1 ? '' : 's'}, {m.routine_changes.length} routine{m.routine_changes.length === 1 ? '' : 's'} moved
                      </span>
                    </span>
                    <button
                      onClick={() => undo(m)}
                      disabled={busy}
                      aria-label={`Undo merge of ${m.custom_exercise_name}`}
                      className="min-h-[44px] px-3 text-[11px] font-bold uppercase tracking-wide text-accent-light disabled:opacity-40"
                    >
                      Undo
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </BottomSheet>
  );
}
