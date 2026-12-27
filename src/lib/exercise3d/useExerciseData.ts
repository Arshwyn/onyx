import { useEffect, useSyncExternalStore } from 'react'
import { ensureExerciseData } from './catalogMap'
import { getDataRevision, subscribeDataChange } from './dataSource'

/**
 * Call in any component that renders canShowForm(): it starts the hosted-data
 * probe once and re-renders the component when the answer changes.
 */
export function useExerciseData(): void {
  useSyncExternalStore(subscribeDataChange, getDataRevision)
  useEffect(() => {
    void ensureExerciseData()
  }, [])
}
