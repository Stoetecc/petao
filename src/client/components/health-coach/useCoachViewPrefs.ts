import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type {
  CoachAutonomicMetric,
  CoachEnergyBarMetric,
  CoachLoadMetric,
  CoachPeriod,
  CoachPresetId,
  CoachTrendWindow,
  SettingsDTO,
} from '../../../shared/types.js';
import { apiFetch } from '../../lib/api.js';
import {
  type CoachViewPrefs,
  loadCoachViewPrefs,
  saveCoachViewPrefs,
} from '../../lib/coach-view-prefs.js';

export function useCoachViewPrefs(settingsData: SettingsDTO | undefined) {
  const qc = useQueryClient();
  const [viewPrefs, setViewPrefs] = useState<CoachViewPrefs>(loadCoachViewPrefs);
  const {
    period,
    activePreset,
    trendWindow,
    autonomicMetric,
    loadMetric,
    energyBar,
    monthCalendarOpen,
  } = viewPrefs;

  const hasHydratedPrefsRef = useRef(false);
  const dirtyPrefsRef = useRef<Record<keyof CoachViewPrefs, boolean>>({
    period: false,
    activePreset: false,
    trendWindow: false,
    autonomicMetric: false,
    loadMetric: false,
    energyBar: false,
    monthCalendarOpen: false,
  });

  const saveCoachViewPrefsMut = useMutation({
    mutationFn: (patch: {
      coachViewPeriod?: CoachPeriod;
      coachViewPreset?: CoachPresetId;
      coachViewTrendWindow?: CoachTrendWindow;
      coachViewAutonomicMetric?: CoachAutonomicMetric;
      coachViewLoadMetric?: CoachLoadMetric;
      coachViewEnergyBar?: CoachEnergyBarMetric;
      coachViewMonthCalendarOpen?: boolean;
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
    if (!settingsData || hasHydratedPrefsRef.current) return;
    hasHydratedPrefsRef.current = true;
    const dirty = dirtyPrefsRef.current;
    const server = settingsData;
    setViewPrefs((prev) => {
      const hydratedPreset =
        dirty.activePreset ? prev.activePreset : server.coachViewPreset;
      const next: CoachViewPrefs = {
        period: dirty.period ? prev.period : server.coachViewPeriod,
        activePreset:
          !server.healthModuleEnabled && hydratedPreset === 'sleep_autonomic'
            ? 'assimilation'
            : hydratedPreset,
        trendWindow: dirty.trendWindow ? prev.trendWindow : server.coachViewTrendWindow,
        autonomicMetric: dirty.autonomicMetric
          ? prev.autonomicMetric
          : server.coachViewAutonomicMetric,
        loadMetric: dirty.loadMetric ? prev.loadMetric : server.coachViewLoadMetric,
        energyBar: dirty.energyBar ? prev.energyBar : server.coachViewEnergyBar,
        monthCalendarOpen: dirty.monthCalendarOpen
          ? prev.monthCalendarOpen
          : server.coachViewMonthCalendarOpen,
      };
      saveCoachViewPrefs(next);
      return next;
    });
  }, [settingsData]);

  const healthModuleEnabled = settingsData?.healthModuleEnabled ?? true;
  useEffect(() => {
    if (!healthModuleEnabled && activePreset === 'sleep_autonomic') {
      setViewPrefs((prev) => {
        if (prev.activePreset === 'assimilation') return prev;
        const next: CoachViewPrefs = { ...prev, activePreset: 'assimilation' };
        saveCoachViewPrefs(next);
        return next;
      });
    }
  }, [healthModuleEnabled, activePreset]);

  const handlePeriodChange = (next: CoachPeriod) => {
    dirtyPrefsRef.current.period = true;
    const nextPrefs: CoachViewPrefs = { ...viewPrefs, period: next };
    setViewPrefs(nextPrefs);
    saveCoachViewPrefs(nextPrefs);
    saveCoachViewPrefsMut.mutate({ coachViewPeriod: next });
  };

  const handleSelectPreset = (next: CoachPresetId) => {
    dirtyPrefsRef.current.activePreset = true;
    const nextPrefs: CoachViewPrefs = { ...viewPrefs, activePreset: next };
    setViewPrefs(nextPrefs);
    saveCoachViewPrefs(nextPrefs);
    saveCoachViewPrefsMut.mutate({ coachViewPreset: next });
  };

  const handleChangeTrendWindow = (next: CoachTrendWindow) => {
    dirtyPrefsRef.current.trendWindow = true;
    const nextPrefs: CoachViewPrefs = { ...viewPrefs, trendWindow: next };
    setViewPrefs(nextPrefs);
    saveCoachViewPrefs(nextPrefs);
    saveCoachViewPrefsMut.mutate({ coachViewTrendWindow: next });
  };

  const handleChangeAutonomicMetric = (next: CoachAutonomicMetric) => {
    dirtyPrefsRef.current.autonomicMetric = true;
    const nextPrefs: CoachViewPrefs = { ...viewPrefs, autonomicMetric: next };
    setViewPrefs(nextPrefs);
    saveCoachViewPrefs(nextPrefs);
    saveCoachViewPrefsMut.mutate({ coachViewAutonomicMetric: next });
  };

  const handleChangeLoadMetric = (next: CoachLoadMetric) => {
    dirtyPrefsRef.current.loadMetric = true;
    const nextPrefs: CoachViewPrefs = { ...viewPrefs, loadMetric: next };
    setViewPrefs(nextPrefs);
    saveCoachViewPrefs(nextPrefs);
    saveCoachViewPrefsMut.mutate({ coachViewLoadMetric: next });
  };

  const handleChangeEnergyBar = (next: CoachEnergyBarMetric) => {
    dirtyPrefsRef.current.energyBar = true;
    const nextPrefs: CoachViewPrefs = { ...viewPrefs, energyBar: next };
    setViewPrefs(nextPrefs);
    saveCoachViewPrefs(nextPrefs);
    saveCoachViewPrefsMut.mutate({ coachViewEnergyBar: next });
  };

  const handleToggleMonthCalendar = () => {
    dirtyPrefsRef.current.monthCalendarOpen = true;
    const nextOpen = !monthCalendarOpen;
    const nextPrefs: CoachViewPrefs = { ...viewPrefs, monthCalendarOpen: nextOpen };
    setViewPrefs(nextPrefs);
    saveCoachViewPrefs(nextPrefs);
    saveCoachViewPrefsMut.mutate({ coachViewMonthCalendarOpen: nextOpen });
  };

  return {
    viewPrefs,
    period,
    activePreset,
    trendWindow,
    autonomicMetric,
    loadMetric,
    energyBar,
    monthCalendarOpen,
    healthModuleEnabled,
    handlePeriodChange,
    handleSelectPreset,
    handleChangeTrendWindow,
    handleChangeAutonomicMetric,
    handleChangeLoadMetric,
    handleChangeEnergyBar,
    handleToggleMonthCalendar,
  };
}
