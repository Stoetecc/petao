import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { DEFAULT_TAG_BY_SLUG, type DailyTagColor } from '../../shared/checkins.js';
import type { AppLocale } from '../../shared/i18n.js';
import type { DailyTagDefinitionDTO } from '../../shared/types.js';
import { getLocale } from '../i18n/index.js';
import { getBuiltinDailyTagLabel } from '../i18n/domain-labels.js';
import { apiFetch } from './api.js';

export function useDailyTagMap(): {
  tags: DailyTagDefinitionDTO[];
  tagBySlug: Map<string, DailyTagDefinitionDTO>;
} {
  const { data } = useQuery<{ items: DailyTagDefinitionDTO[] }>({
    queryKey: ['daily-checkin-tags'],
    queryFn: () => apiFetch<{ items: DailyTagDefinitionDTO[] }>('/api/checkins/tags?archived=1'),
    staleTime: 5 * 60 * 1000,
  });

  return useMemo(() => {
    const items = data?.items ?? [];
    const map = new Map<string, DailyTagDefinitionDTO>();
    for (const item of items) {
      map.set(item.slug, item);
    }
    return { tags: items, tagBySlug: map };
  }, [data]);
}

export function resolveDailyTagMeta(
  slug: string,
  tagBySlug: ReadonlyMap<string, DailyTagDefinitionDTO>,
  locale: AppLocale = getLocale()
): { label: string; color: DailyTagColor } {
  const custom = tagBySlug.get(slug);
  if (custom) {
    return {
      label: getBuiltinDailyTagLabel(slug, custom.label, custom.isBuiltin, locale),
      color: custom.color,
    };
  }
  const builtin = DEFAULT_TAG_BY_SLUG[slug];
  if (builtin) {
    return {
      label: getBuiltinDailyTagLabel(slug, builtin.label, true, locale),
      color: builtin.color,
    };
  }
  return { label: slug, color: 'zinc' };
}
