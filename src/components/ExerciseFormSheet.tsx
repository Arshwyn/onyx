import React, { Suspense, lazy } from 'react';
import BottomSheet from './ui/BottomSheet';
import { getDataBaseUrl, getLibraryExerciseId } from '../lib/exercise3d/catalogMap';

// The player (and three.js) only loads the first time a sheet is opened.
const ExerciseFormPlayer = lazy(() => import('./ExerciseFormPlayer'));

interface ExerciseFormSheetProps {
  isOpen: boolean;
  onClose: () => void;
  exerciseName: string;
}

export default function ExerciseFormSheet({ isOpen, onClose, exerciseName }: ExerciseFormSheetProps) {
  const libraryId = getLibraryExerciseId(exerciseName);
  const dataBase = libraryId ? getDataBaseUrl(libraryId) : null;
  return (
    <BottomSheet isOpen={isOpen} onClose={onClose} title={`${exerciseName} exercise guide`} scrollable>
      {isOpen && libraryId && dataBase && (
        <Suspense fallback={<p className="m-0 py-10 text-center text-text-muted text-xs">Loading exercise guide...</p>}>
          <ExerciseFormPlayer libraryId={libraryId} dataBase={dataBase} />
        </Suspense>
      )}
    </BottomSheet>
  );
}
