import React, { Suspense, lazy } from 'react';
import type { ExercisePickerProps } from './ExercisePicker';

// The picker, its search code and the sheet it opens are one lazy chunk, fetched
// the first time a picker opens (or when its field is hovered or focused), so
// none of it weighs on the main bundle.
const loadPicker = () => import('./ExercisePicker');
const ExercisePicker = lazy(loadPicker);

export default function LazyExercisePicker(props: ExercisePickerProps) {
  if (!props.isOpen) return null;
  return (
    <Suspense fallback={null}>
      <ExercisePicker {...props} />
    </Suspense>
  );
}

interface PickerFieldProps {
  onOpen: () => void;
  label?: string;
  className?: string;
}

// Search-box lookalike that opens the picker. A button, not an input: typing
// happens inside the picker, which keeps the keyboard from covering the list.
export function PickerField({ onOpen, label = 'Search exercises…', className = '' }: PickerFieldProps) {
  return (
    <button
      type="button"
      onClick={onOpen}
      onPointerEnter={() => void loadPicker()}
      onFocus={() => void loadPicker()}
      aria-haspopup="dialog"
      className={`w-full min-h-[44px] bg-black border border-border-pill rounded-lg px-3 text-left text-text-muted text-[13px] hover:border-accent transition ${className}`}
    >
      {label}
    </button>
  );
}
