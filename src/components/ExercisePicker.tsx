import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import BottomSheet from './ui/BottomSheet';
import MicroLabel from './ui/MicroLabel';
import Pill from './ui/Pill';
import ToggleSwitch from './ui/ToggleSwitch';
import ShowFormButton from './ShowFormButton';
import ExerciseFormSheet from './ExerciseFormSheet';
import { canShowForm } from '../lib/exercise3d/catalogMap';
import { useExerciseData } from '../lib/exercise3d/useExerciseData';
import { normalizeExerciseName } from '../lib/exercise3d/catalogIndex';
import { isCustomExerciseId } from '../lib/exerciseIds';
import {
  PICKER_PAGE_SIZE,
  RECENT_COUNT,
  buildIndex,
  facetOptions,
  filterExercises,
  muscleOf,
  nameTaken,
  type PickerResult,
} from '../lib/exercisePicker';
import { loadPickerExtras, type PickerExtras } from '../lib/pickerData';
import type { Exercise } from '../types';

export interface ExercisePickerProps {
  isOpen: boolean;
  onClose: () => void;
  /** Called with the chosen exercise; the caller decides whether to close. */
  onSelect: (exercise: Exercise) => void;
  exercises: Exercise[];
  /** Exercises to leave out (e.g. already in the routine being edited). */
  excludeIds?: (string | number)[];
  /** When given, the picker offers "Create custom exercise" for the typed name. */
  onCreate?: (name: string, mechanic: Exercise['mechanic']) => void | Promise<void>;
  title?: string;
}

const NO_EXTRAS: PickerExtras = { recents: [], mergedFrom: new Map() };

// A single shared picker for the Log screen, the routine editor and Trends.
// Lazy-loaded (see LazyExercisePicker) so none of this is in the main chunk.
export default function ExercisePicker({ isOpen, onClose, onSelect, exercises, excludeIds, onCreate, title = 'Choose exercise' }: ExercisePickerProps) {
  // The Exercise Guide is a second sheet on top. While it is open, Escape and Back
  // must only close it, not the picker underneath.
  const [formName, setFormName] = useState<string | null>(null);
  const formOpenRef = useRef(false);
  useEffect(() => {
    formOpenRef.current = formName !== null;
  }, [formName]);
  const handleClose = useCallback(() => {
    if (formOpenRef.current) return;
    onClose();
  }, [onClose]);

  return (
    <>
      <BottomSheet isOpen={isOpen} onClose={handleClose} title={title} fullHeight>
        {isOpen && (
          <PickerBody
            exercises={exercises}
            excludeIds={excludeIds}
            onSelect={onSelect}
            onCreate={onCreate}
            onShowForm={setFormName}
          />
        )}
      </BottomSheet>
      {formName !== null && (
        <ExerciseFormSheet isOpen onClose={() => setFormName(null)} exerciseName={formName} />
      )}
    </>
  );
}

interface PickerBodyProps {
  exercises: Exercise[];
  excludeIds?: (string | number)[];
  onSelect: (exercise: Exercise) => void;
  onCreate?: ExercisePickerProps['onCreate'];
  onShowForm: (name: string) => void;
}

function PickerBody({ exercises, excludeIds, onSelect, onCreate, onShowForm }: PickerBodyProps) {
  useExerciseData();
  const [query, setQuery] = useState('');
  const [muscle, setMuscle] = useState<string | null>(null);
  const [equipment, setEquipment] = useState<string[]>([]);
  const [mine, setMine] = useState(false);
  const [limit, setLimit] = useState(PICKER_PAGE_SIZE);
  const [mechanic, setMechanic] = useState<Exercise['mechanic']>(null);
  const [creating, setCreating] = useState(false);
  const [extras, setExtras] = useState<PickerExtras>(NO_EXTRAS);
  const inputRef = useRef<HTMLInputElement>(null);

  // Focus: into the search box on open, back to where it was on close.
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    inputRef.current?.focus();
    return () => {
      if (previous?.isConnected) previous.focus();
    };
  }, []);

  const pool = useMemo(() => {
    if (!excludeIds || excludeIds.length === 0) return exercises;
    const skip = new Set(excludeIds.map(String));
    return exercises.filter((e) => !skip.has(String(e.id)));
  }, [exercises, excludeIds]);
  const index = useMemo(() => buildIndex(pool), [pool]);
  const facets = useMemo(() => facetOptions(index), [index]);
  const hasCustom = useMemo(() => pool.some((e) => isCustomExerciseId(e.id)), [pool]);

  useEffect(() => {
    let cancelled = false;
    loadPickerExtras(exercises)
      .then((x) => { if (!cancelled) setExtras(x); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [exercises]);

  const deferredQuery = useDeferredValue(query);
  const results = useMemo(
    () => filterExercises(index, { query: deferredQuery, muscle, equipment, mine }),
    [index, deferredQuery, muscle, equipment, mine],
  );

  const trimmed = query.trim();
  const filterCount = (muscle ? 1 : 0) + equipment.length + (mine ? 1 : 0);
  const idle = !normalizeExerciseName(deferredQuery) && filterCount === 0;
  const poolIds = useMemo(() => new Set(pool.map((e) => String(e.id))), [pool]);
  const recents = idle ? extras.recents.filter((e) => poolIds.has(String(e.id))).slice(0, RECENT_COUNT) : [];
  const shown = results.slice(0, limit);
  const taken = useMemo(
    () => nameTaken(trimmed, exercises, [...extras.mergedFrom.values()].flat()),
    [trimmed, exercises, extras.mergedFrom],
  );

  const changeQuery = (value: string) => {
    setQuery(value);
    setLimit(PICKER_PAGE_SIZE);
    setMechanic(null);
  };
  const toggleMuscle = (value: string) => {
    setMuscle((m) => (m?.toLowerCase() === value.toLowerCase() ? null : value));
    setLimit(PICKER_PAGE_SIZE);
  };
  const toggleEquipment = (value: string) => {
    setEquipment((list) => (list.some((v) => v.toLowerCase() === value.toLowerCase())
      ? list.filter((v) => v.toLowerCase() !== value.toLowerCase())
      : [...list, value]));
    setLimit(PICKER_PAGE_SIZE);
  };
  const toggleMine = () => {
    setMine((m) => !m);
    setLimit(PICKER_PAGE_SIZE);
  };

  const create = async () => {
    if (!onCreate || !trimmed || creating) return;
    setCreating(true);
    try {
      await onCreate(trimmed, mechanic);
    } finally {
      setCreating(false);
    }
  };

  const row = (r: PickerResult) => (
    <PickerRow
      key={r.exercise.id}
      result={r}
      query={deferredQuery}
      mergedNames={r.exercise.library_id ? extras.mergedFrom.get(r.exercise.library_id) : undefined}
      onSelect={onSelect}
      onShowForm={onShowForm}
    />
  );

  const createBlock = onCreate && trimmed && !taken ? (
    <div className="mt-2.5">
      <div className="flex items-center gap-1.5 mb-1.5">
        <MicroLabel muted>Type</MicroLabel>
        <Pill mono pressed={mechanic === 'compound'} active={mechanic === 'compound'} onClick={() => setMechanic((m) => (m === 'compound' ? null : 'compound'))} className="min-h-[44px] px-3.5">Compound</Pill>
        <Pill mono pressed={mechanic === 'isolation'} active={mechanic === 'isolation'} onClick={() => setMechanic((m) => (m === 'isolation' ? null : 'isolation'))} className="min-h-[44px] px-3.5">Isolation</Pill>
      </div>
      <button
        type="button"
        onClick={create}
        disabled={creating}
        className="w-full min-h-[44px] border border-dashed border-accent/40 text-accent-light text-xs font-bold rounded-lg hover:bg-accent/10 transition disabled:opacity-60"
      >
        Create custom exercise: {trimmed}
      </button>
    </div>
  ) : null;

  return (
    <>
      <div className="px-4 pt-1 pb-2 border-b border-border bg-surface shrink-0">
        <div className="relative">
          <input
            ref={inputRef}
            type="text"
            role="searchbox"
            value={query}
            onChange={(e) => changeQuery(e.target.value)}
            aria-label="Search exercises by name or alias"
            placeholder="Search name or alias (rdl, ohp…)"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            className="w-full h-11 bg-field border border-border-input rounded-lg pl-3 pr-11 text-white text-base outline-none focus:border-accent transition"
          />
          {query && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => { changeQuery(''); inputRef.current?.focus(); }}
              className="absolute right-0 top-0 w-11 h-11 text-text-muted text-lg"
            >
              &#10005;
            </button>
          )}
        </div>

        {(facets.muscles.length > 0 || hasCustom) && (
          <div className="flex items-center justify-between mt-1.5">
            <MicroLabel muted>{facets.muscles.length > 0 ? 'Muscle group' : 'Filter'}</MicroLabel>
            {hasCustom && (
              <button
                type="button"
                role="switch"
                aria-checked={mine}
                onClick={toggleMine}
                className="flex items-center gap-2.5 min-h-[44px]"
              >
                <ToggleSwitch on={mine} decorative />
                <span className="font-display font-semibold text-xs text-text-secondary">My exercises</span>
              </button>
            )}
          </div>
        )}
        {facets.muscles.length > 0 && (
          <ChipRow label="Muscle group">
            {facets.muscles.map((m) => (
              <Pill
                key={m.value}
                active={muscle?.toLowerCase() === m.value.toLowerCase()}
                pressed={muscle?.toLowerCase() === m.value.toLowerCase()}
                onClick={() => toggleMuscle(m.value)}
                className="flex-none whitespace-nowrap min-h-[44px] px-3.5"
              >
                {m.value}
              </Pill>
            ))}
          </ChipRow>
        )}
        {facets.equipment.length > 0 && (
          <>
            <MicroLabel muted className="block mt-1.5">Equipment</MicroLabel>
            <ChipRow label="Equipment">
              {facets.equipment.map((q) => {
                const on = equipment.some((v) => v.toLowerCase() === q.value.toLowerCase());
                return (
                  <Pill key={q.value} active={on} pressed={on} onClick={() => toggleEquipment(q.value)} className="flex-none whitespace-nowrap min-h-[44px] px-3.5">
                    {q.value}
                  </Pill>
                );
              })}
            </ChipRow>
          </>
        )}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-4 pt-1 pb-[max(24px,env(safe-area-inset-bottom))]">
        <p role="status" className="sr-only">
          {results.length === 0 ? 'No exercises match' : `${results.length} ${results.length === 1 ? 'exercise' : 'exercises'}`}
        </p>

        {recents.length > 0 && (
          <section aria-label="Recent exercises">
            <MicroLabel muted className="block mt-3 mb-0.5">Recent</MicroLabel>
            <ul className="list-none m-0 p-0">
              {recents.map((e) => row({ exercise: e, rank: null, via: null }))}
            </ul>
          </section>
        )}

        {results.length > 0 && (
          <div className="flex items-center justify-between mt-3 mb-0.5">
            <MicroLabel muted>{idle ? 'All exercises · A to Z' : 'Results'}</MicroLabel>
            <span className="font-mono text-[11px] text-text-muted">{results.length} of {pool.length}</span>
          </div>
        )}

        {results.length === 0 ? (
          <div className="border border-dashed border-border-subtle rounded-card px-3.5 py-5 text-center text-text-faint italic mt-3">
            <p className="m-0 text-sm">
              No exercises match{trimmed ? ` "${trimmed}"` : ''}.
              <br />
              Try fewer filters or a different spelling.
            </p>
            {onCreate ? (
              trimmed ? <div className="not-italic text-left">{createBlock}</div> : <p className="m-0 mt-2 text-xs not-italic">Type a name to create a custom exercise.</p>
            ) : null}
          </div>
        ) : (
          <>
            <ul className="list-none m-0 p-0">{shown.map(row)}</ul>
            {results.length > shown.length && (
              <button
                type="button"
                onClick={() => setLimit((n) => n + PICKER_PAGE_SIZE)}
                className="w-full min-h-[44px] mt-2.5 border border-border-input bg-field rounded-lg text-accent-light text-xs font-bold font-display"
              >
                Show more ({results.length - shown.length} left)
              </button>
            )}
            {createBlock}
          </>
        )}
      </div>
    </>
  );
}

function ChipRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={label} className="flex gap-1.5 overflow-x-auto pt-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {children}
    </div>
  );
}

function Highlighted({ name, query }: { name: string; query: string }) {
  const q = query.trim().toLowerCase();
  const at = q ? name.toLowerCase().indexOf(q) : -1;
  if (at < 0) return <>{name}</>;
  return (
    <>
      {name.slice(0, at)}
      <mark className="bg-transparent text-accent-light">{name.slice(at, at + q.length)}</mark>
      {name.slice(at + q.length)}
    </>
  );
}

interface PickerRowProps {
  result: PickerResult;
  query: string;
  mergedNames?: string[];
  onSelect: (exercise: Exercise) => void;
  onShowForm: (name: string) => void;
}

function PickerRow({ result, query, mergedNames, onSelect, onShowForm }: PickerRowProps) {
  const e = result.exercise;
  const custom = isCustomExerciseId(e.id);
  const detail = [muscleOf(e), e.equipment].filter(Boolean).join(' · ');
  return (
    <li className="flex items-center gap-1 min-h-[56px] border-b border-border">
      <button
        type="button"
        onClick={() => onSelect(e)}
        className="flex-1 min-w-0 text-left min-h-[56px] py-1.5 bg-transparent border-none cursor-pointer"
      >
        <span className="block font-semibold text-sm text-white truncate"><Highlighted name={e.name} query={query} /></span>
        <span className="flex items-center gap-1.5 flex-wrap text-[11px] text-text-muted mt-0.5">
          {detail && <span>{detail}</span>}
          {custom && <span className="font-mono font-bold text-[9px] uppercase tracking-[0.04em] leading-[1.3] border rounded px-1.5 text-warning border-warning/40 bg-warning/10">Custom</span>}
          {mergedNames && mergedNames.length > 0 && (
            <>
              <span className="font-mono font-bold text-[9px] uppercase tracking-[0.04em] leading-[1.3] border rounded px-1.5 text-accent-lighter border-accent-light/40 bg-accent/10">Library</span>
              <span className="text-text-faint">merged from &quot;{mergedNames.join('", "')}&quot;</span>
            </>
          )}
          {result.via && <span className="text-text-faint">also known as &quot;{result.via}&quot;</span>}
        </span>
      </button>
      {canShowForm(e.name) && <ShowFormButton exerciseName={e.name} onOpen={() => onShowForm(e.name)} />}
    </li>
  );
}
