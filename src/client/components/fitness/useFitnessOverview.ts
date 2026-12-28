import { useEffect, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  FitnessOverviewDTO,
  RoutineSortDirection,
  SettingsDTO,
} from '../../../shared/types.js';
import { apiFetch } from '../../lib/api.js';
import { useSettings } from '../../lib/useSettings.js';
import {
  parseHeatmapYear,
  serializeHeatmapYear,
} from '../../lib/fitness-view-prefs.js';
import {
  DEFAULT_ROUTINE_SORT,
  parseRoutineSortPreference,
  type RoutineSortBy,
  type RoutineSortPreference,
} from '../../lib/routine-sort.js';

const HEATMAP_YEAR_KEY = 'petao:fitness-heatmap-year:v1';
const ROUTINE_SORT_KEY = 'petao:fitness-quick-launch-routine-sort:v1';

function loadHeatmapYear(): number | null {
  try {
    return parseHeatmapYear(window.localStorage.getItem(HEATMAP_YEAR_KEY));
  } catch {
    return null;
  }
}

function saveHeatmapYear(year: number | null): void {
  try {
    window.localStorage.setItem(HEATMAP_YEAR_KEY, serializeHeatmapYear(year));
  } catch {
    // Ignorar errores de almacenamiento
  }
}

function loadRoutineSortPreference(): RoutineSortPreference {
  try {
    return parseRoutineSortPreference(window.localStorage.getItem(ROUTINE_SORT_KEY));
  } catch {
    return DEFAULT_ROUTINE_SORT;
  }
}

function saveRoutineSortPreference(pref: RoutineSortPreference): void {
  try {
    window.localStorage.setItem(ROUTINE_SORT_KEY, JSON.stringify(pref));
  } catch {
    // Ignorar errores de almacenamiento
  }
}

// Estado compartido a nivel de módulo para que la navegación entre secciones
// no pierda preferencias recién editadas frente a una respuesta previa de settings.
let hasHydratedPrefs = false;
const dirtyPrefs = {
  sortBy: false,
  direction: false,
  heatmapYear: false,
};

export function resetFitnessViewPreferencesState(): void {
  hasHydratedPrefs = false;
  dirtyPrefs.sortBy = false;
  dirtyPrefs.direction = false;
  dirtyPrefs.heatmapYear = false;
}

export function useFitnessViewPreferences() {
  const qc = useQueryClient();
  const [selectedYear, setSelectedYear] = useState<number | null>(loadHeatmapYear);
  const [routineSort, setRoutineSort] = useState<RoutineSortPreference>(loadRoutineSortPreference);

  const { data: settingsData } = useSettings();

  const saveViewPrefsMut = useMutation({
    mutationFn: (patch: {
      fitnessRoutineSortBy?: RoutineSortBy;
      fitnessRoutineSortDirection?: RoutineSortDirection;
      fitnessHeatmapYear?: number | null;
    }) =>
      apiFetch<SettingsDTO>('/api/settings', {
        method: 'PUT',
        headers: { 'X-Petao-Mutation-Kind': 'view-prefs' },
        body: JSON.stringify(patch),
      }),
    onMutate: async (patch) => {
      await qc.cancelQueries({ queryKey: ['settings'] });
      qc.setQueryData<SettingsDTO>(['settings'], (prev) => (prev ? { ...prev, ...patch } : prev));
    },
    onSuccess: (serverSettings, patch) => {
      qc.setQueryData<SettingsDTO>(['settings'], (prev) =>
        prev ? { ...prev, ...patch } : serverSettings
      );
    },
  });

  useEffect(() => {
    if (!settingsData || hasHydratedPrefs) return;
    hasHydratedPrefs = true;

    if (!dirtyPrefs.sortBy || !dirtyPrefs.direction) {
      setRoutineSort((prev) => {
        const next: RoutineSortPreference = {
          sortBy: dirtyPrefs.sortBy ? prev.sortBy : settingsData.fitnessRoutineSortBy,
          direction: dirtyPrefs.direction ? prev.direction : settingsData.fitnessRoutineSortDirection,
        };
        saveRoutineSortPreference(next);
        return next;
      });
    }

    if (!dirtyPrefs.heatmapYear) {
      setSelectedYear(settingsData.fitnessHeatmapYear);
      saveHeatmapYear(settingsData.fitnessHeatmapYear);
    }
  }, [settingsData]);

  const handleChangeHeatmapYear = (year: number | null) => {
    dirtyPrefs.heatmapYear = true;
    setSelectedYear(year);
    saveHeatmapYear(year);
    saveViewPrefsMut.mutate({ fitnessHeatmapYear: year });
  };

  const handleChangeRoutineSortBy = (sortBy: RoutineSortBy) => {
    dirtyPrefs.sortBy = true;
    const next: RoutineSortPreference = { ...routineSort, sortBy };
    setRoutineSort(next);
    saveRoutineSortPreference(next);
    saveViewPrefsMut.mutate({ fitnessRoutineSortBy: sortBy });
  };

  const handleToggleRoutineSortDirection = () => {
    dirtyPrefs.direction = true;
    const nextDirection: RoutineSortDirection = routineSort.direction === 'desc' ? 'asc' : 'desc';
    const next: RoutineSortPreference = { ...routineSort, direction: nextDirection };
    setRoutineSort(next);
    saveRoutineSortPreference(next);
    saveViewPrefsMut.mutate({ fitnessRoutineSortDirection: nextDirection });
  };

  return {
    selectedYear,
    routineSort,
    handleChangeHeatmapYear,
    handleChangeRoutineSortBy,
    handleToggleRoutineSortDirection,
  };
}

export function useFitnessOverview(selectedYear: number | null) {
  return useQuery({
    queryKey: ['fitness-overview', selectedYear],
    queryFn: () => {
      const qs = selectedYear ? `?year=${selectedYear}` : '';
      return apiFetch<FitnessOverviewDTO>(`/api/fitness/overview${qs}`);
    },
    placeholderData: keepPreviousData,
  });
}

export function useInvalidateFitness() {
  const qc = useQueryClient();
  return (extraExerciseId?: number | null) => {
    void qc.invalidateQueries({ queryKey: ['fitness-overview'] });
    void qc.invalidateQueries({ queryKey: ['fitness-routines-archived'] });
    void qc.invalidateQueries({ queryKey: ['fitness-routine-audit'] });
    void qc.invalidateQueries({ queryKey: ['fitness-banner'] });
    void qc.invalidateQueries({ queryKey: ['health-telemetry'] });
    void qc.invalidateQueries({ queryKey: ['body-telemetry'] });
    void qc.invalidateQueries({ queryKey: ['cardio-overview'] });
    void qc.invalidateQueries({ queryKey: ['coach-pre-workout'] });
    void qc.invalidateQueries({ queryKey: ['health-coach-analytics'] });
    void qc.invalidateQueries({ queryKey: ['daily-checkins'] });
    void qc.invalidateQueries({ queryKey: ['daily-checkin-day'] });
    if (extraExerciseId) {
      void qc.invalidateQueries({ queryKey: ['fitness-exercise-history', extraExerciseId] });
    }
  };
}
