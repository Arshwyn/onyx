import React from 'react';

interface ShowFormButtonProps {
  exerciseName: string;
  onOpen: () => void;
}

// Opens the Exercise Guide for an exercise. Callers decide visibility with
// canShowForm(). The click never bubbles, so it is safe inside tappable cards.
export default function ShowFormButton({ exerciseName, onOpen }: ShowFormButtonProps) {
  return (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); onOpen(); }}
      aria-label={`Exercise Guide for ${exerciseName}`}
      className="bg-none border-none text-accent-light text-[11px] font-bold cursor-pointer min-h-[44px] px-2"
    >
      Exercise Guide
    </button>
  );
}
