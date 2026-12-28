import React, { useEffect, useRef, useState } from 'react';
import SegmentedToggle from './ui/SegmentedToggle';
import { getGeneratedEntry } from '../lib/exercise3d/catalogMap';
import { CATALOG_SUBSET, type CatalogEntry } from '../lib/exercise3d/catalogSubset';
import { ExercisePlayer, type Sex } from '../lib/exercise3d/player';
import { palette } from '../lib/palette';

const SEX_KEY = 'onyx_form_sex';
const SPEEDS = [0.25, 0.5, 1];

function readSex(): Sex {
  try {
    return localStorage.getItem(SEX_KEY) === 'female' ? 'female' : 'male';
  } catch {
    return 'male';
  }
}

type Status = 'loading' | 'ready' | 'error' | 'nowebgl';

// Mistakes and muscles: the bundled table first, else the generated catalog
// (loaded before the sheet can show a hosted-only exercise).
function entryFor(libraryId: string): CatalogEntry | undefined {
  const bundled = CATALOG_SUBSET[libraryId];
  if (bundled) return bundled;
  const generated = getGeneratedEntry(libraryId);
  if (!generated) return undefined;
  return {
    id: generated.id,
    name: generated.name,
    mistakes: generated.mistakes,
    muscles: generated.muscles.map(([name, share]) => ({ name, share })),
  };
}

export default function ExerciseFormPlayer({ libraryId, dataBase }: { libraryId: string; dataBase: string }) {
  const entry = entryFor(libraryId);
  const mistakes = entry?.mistakes ?? [];
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const playerRef = useRef<ExercisePlayer | null>(null);
  const [sex, setSex] = useState<Sex>(readSex);
  const [status, setStatus] = useState<Status>('loading');
  const [attempt, setAttempt] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [frame, setFrame] = useState(0);
  const [frames, setFrames] = useState(0);
  const [view, setView] = useState<'good' | 'wrong'>('good');
  const [mistakeId, setMistakeId] = useState<string>(mistakes[0]?.id ?? '');
  // Latest view/speed, so a freshly loaded clip keeps the current choices.
  const choices = useRef({ view, mistakeId, speed });
  useEffect(() => {
    choices.current = { view, mistakeId, speed };
  });

  // Create the player and dispose it in the same effect, so a StrictMode
  // double mount (mount, cleanup, mount) leaves the second mount with a live
  // player. The vendored player does not release its renderer on dispose, so
  // the WebGL context is released here too. The release is deferred one
  // microtask: on a StrictMode remount the same canvas gets a new player
  // synchronously and must keep its context, on a real unmount nothing does.
  useEffect(() => {
    const canvas = canvasRef.current!;
    // A new data base starts over: clear an earlier 'nowebgl' or 'error' so
    // the new player's load is shown as loading.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStatus('loading');
    try {
      playerRef.current = new ExercisePlayer(canvas, {
        data: dataBase,
        accent: 0x3b82f6,
        background: null,
        onFrame: (f) => setFrame(f),
      });
    } catch {
      // Player creation is an external-system call, so the failure is reported from the effect.
      setStatus('nowebgl');
    }
    return () => {
      playerRef.current?.dispose();
      playerRef.current = null;
      queueMicrotask(() => {
        if (playerRef.current) return;
        try {
          const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
          gl?.getExtension('WEBGL_lose_context')?.loseContext();
        } catch {
          // Context already gone.
        }
      });
    };
  }, [dataBase]);

  // Load (or reload on sex change / retry / exercise change).
  useEffect(() => {
    const player = playerRef.current;
    if (!player) return;
    let cancelled = false;
    void (async () => {
      try {
        const done = await player.load(libraryId, sex);
        if (cancelled || !done) return;
        const c = choices.current;
        player.speed = c.speed;
        const mistake = mistakes.find((m) => m.id === c.mistakeId);
        if (c.view === 'wrong' && mistake) player.compare(mistake, true);
        setPlaying(player.playing);
        setFrames(player.frames);
        setStatus('ready');
      } catch {
        if (!cancelled) setStatus('error');
      }
    })();
    return () => {
      cancelled = true;
    };
    // mistakes comes from a constant table keyed by libraryId.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [libraryId, sex, attempt, dataBase]);

  const handleSex = (next: Sex) => {
    if (next === sex) return;
    try {
      localStorage.setItem(SEX_KEY, next);
    } catch {
      // Private mode: the choice just will not persist.
    }
    setStatus('loading');
    setSex(next);
  };

  const handleRetry = () => {
    setStatus('loading');
    setAttempt((n) => n + 1);
  };

  const handleView = (next: 'good' | 'wrong') => {
    setView(next);
    const mistake = mistakes.find((m) => m.id === mistakeId) ?? mistakes[0];
    if (next === 'wrong' && mistake) {
      setMistakeId(mistake.id);
      playerRef.current?.compare(mistake, true);
    } else {
      playerRef.current?.compare(null);
    }
  };

  const handleMistake = (id: string) => {
    setMistakeId(id);
    const mistake = mistakes.find((m) => m.id === id);
    if (mistake) playerRef.current?.compare(mistake, true);
  };

  const handleSpeed = (value: string) => {
    const next = Number(value);
    setSpeed(next);
    if (playerRef.current) playerRef.current.speed = next;
  };

  const handleToggle = () => {
    const player = playerRef.current;
    if (!player) return;
    if (playing) player.pause();
    else player.play();
    setPlaying(!playing);
  };

  const step = (delta: number) => {
    const player = playerRef.current;
    if (!player) return;
    player.pause();
    setPlaying(false);
    player.seek(player.frame + delta);
    setFrame(player.frame);
  };

  const handleScrub = (value: number) => {
    const player = playerRef.current;
    if (!player) return;
    player.pause();
    setPlaying(false);
    player.seek(value);
    setFrame(player.frame);
  };

  const ready = status === 'ready';
  const ctl = 'min-h-[44px] min-w-[44px] bg-surface-raised border border-border-input rounded-lg text-white text-sm font-bold cursor-pointer disabled:opacity-40 disabled:cursor-default';

  return (
    <div>
      <div className="relative mb-3 aspect-[4/3] w-full overflow-hidden rounded-card border border-border-input bg-black">
        <canvas ref={canvasRef} className="block h-full w-full touch-none" aria-label="3D exercise guide" />
        {status === 'loading' && (
          <p className="absolute inset-0 m-0 flex items-center justify-center text-xs text-text-muted">Loading exercise guide...</p>
        )}
        {status === 'error' && (
          <div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center">
            <p className="m-0 text-xs text-text-tertiary">Could not load the exercise guide</p>
            <button type="button" onClick={handleRetry} className="min-h-[44px] rounded-lg border border-border-input bg-surface-raised px-4 text-xs font-bold text-accent-light cursor-pointer">Retry</button>
          </div>
        )}
        {status === 'nowebgl' && (
          <p role="alert" className="absolute inset-0 m-0 flex items-center justify-center px-6 text-center text-xs text-text-tertiary">
            3D is not available on this device (WebGL is off).
          </p>
        )}
      </div>

      {status !== 'nowebgl' && (
        <>
          <SegmentedToggle
            className="mb-3"
            options={[
              { value: 'male', label: 'Male' },
              { value: 'female', label: 'Female' },
            ]}
            value={sex}
            onChange={handleSex}
          />

          {mistakes.length > 0 && (
            <div className="mb-3">
              <SegmentedToggle
                options={[
                  { value: 'good', label: 'Correct form', activeColor: palette.success },
                  { value: 'wrong', label: 'Common mistake', activeColor: palette.danger },
                ]}
                value={view}
                onChange={handleView}
              />
              {view === 'wrong' && (
                <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Mistake">
                  {mistakes.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      aria-pressed={m.id === mistakeId}
                      onClick={() => handleMistake(m.id)}
                      className={`min-h-[44px] rounded-pill border px-3 text-[11px] font-bold cursor-pointer ${m.id === mistakeId ? 'border-danger-border bg-danger-bg text-danger' : 'border-border-pill bg-transparent text-text-tertiary'}`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="mb-3 flex items-center gap-2">
            <button type="button" className={ctl} disabled={!ready} onClick={() => step(-1)} aria-label="Previous frame">&#9664;&#9664;</button>
            <button type="button" className={`${ctl} flex-1`} disabled={!ready} onClick={handleToggle}>{playing ? 'Pause' : 'Play'}</button>
            <button type="button" className={ctl} disabled={!ready} onClick={() => step(1)} aria-label="Next frame">&#9654;&#9654;</button>
          </div>

          <input
            type="range"
            min={0}
            max={Math.max(frames - 1, 0)}
            value={Math.min(frame, Math.max(frames - 1, 0))}
            disabled={!ready}
            aria-label="Scrub"
            onChange={(e) => handleScrub(Number(e.target.value))}
            className="mb-3 h-[44px] w-full accent-accent"
          />

          <SegmentedToggle
            options={SPEEDS.map((s) => ({ value: String(s), label: `${s}x` }))}
            value={String(speed)}
            onChange={handleSpeed}
          />

          {entry && (
            <p className="m-0 mt-3 text-[11px] text-text-muted">
              Works: {entry.muscles.map((m) => m.name).join(', ')}
            </p>
          )}
        </>
      )}
    </div>
  );
}
