import { useQuery } from '@tanstack/react-query';
import type { SettingsDTO } from '../../shared/types.js';
import { apiFetch } from './api.js';

export const SETTINGS_QUERY_KEY = ['settings'] as const;
export const SETTINGS_STALE_TIME_MS = 60_000;

export function useSettings() {
  return useQuery({
    queryKey: SETTINGS_QUERY_KEY,
    queryFn: () => apiFetch<SettingsDTO>('/api/settings'),
    staleTime: SETTINGS_STALE_TIME_MS,
  });
}

export function resolveHealthModuleEnabled(settings: SettingsDTO | undefined): boolean {
  return settings?.healthModuleEnabled ?? false;
}
