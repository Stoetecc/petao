import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  Archive,
  BatteryCharging,
  Brain,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Edit3,
  Plus,
  RotateCcw,
  Sparkles,
  Tag,
} from 'lucide-react';
import {
  DAILY_TAG_CATEGORIES,
  DISCOMFORT_SEVERITY_LABELS,
  DISCOMFORT_ZONE_BY_ID,
  DISCOMFORT_ZONE_IDS,
  DISCOMFORT_ZONES,
  TAG_CATEGORIES,
} from '../../../shared/checkins.js';
import type {
  DailyCheckinDTO,
  DailyCheckinListResponseDTO,
  DailyDiscomfortMap,
  DailyTagCategory,
  DailyTagColor,
  DailyTagDefinitionDTO,
  DiscomfortSeverity,
  DiscomfortZoneId,
} from '../../../shared/types.js';
import { apiFetch } from '../../lib/api.js';
import { resolveDailyTagMeta, useDailyTagMap } from '../../lib/checkins.js';
import { todayLocalIso } from '../../lib/fitness-constants.js';
import { formatDateIso } from '../../lib/format.js';
import { DateInput } from '../DateInput.js';
import { useToast } from '../Toast.js';
import { useI18n } from '../../i18n/index.js';
import {
  getBuiltinDailyTagLabel,
  getDiscomfortSeverityLabel,
  getDiscomfortZoneLabel,
  getDiscomfortZoneShortLabel,
  getTagCategoryLabel,
} from '../../i18n/domain-labels.js';

function shiftDateIsoClient(dateIso: string, deltaDays: number): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d! + deltaDays, 12, 0, 0));
  return dt.toISOString().slice(0, 10);
}

const TAG_COLOR_CLASSES: Record<DailyTagColor, { active: string; dot: string }> = {
  amber: {
    active: 'bg-amber-500/20 border-amber-500/50 text-amber-200',
    dot: 'bg-amber-400',
  },
  rose: {
    active: 'bg-rose-500/20 border-rose-500/50 text-rose-200',
    dot: 'bg-rose-400',
  },
  orange: {
    active: 'bg-orange-500/20 border-orange-500/50 text-orange-200',
    dot: 'bg-orange-400',
  },
  indigo: {
    active: 'bg-indigo-500/20 border-indigo-500/50 text-indigo-200',
    dot: 'bg-indigo-400',
  },
  sky: {
    active: 'bg-sky-500/20 border-sky-500/50 text-sky-200',
    dot: 'bg-sky-400',
  },
  violet: {
    active: 'bg-violet-500/20 border-violet-500/50 text-violet-200',
    dot: 'bg-violet-400',
  },
  zinc: {
    active: 'bg-zinc-700/60 border-zinc-500/60 text-zinc-100',
    dot: 'bg-zinc-400',
  },
  emerald: {
    active: 'bg-emerald-500/20 border-emerald-500/50 text-emerald-200',
    dot: 'bg-emerald-400',
  },
  teal: {
    active: 'bg-teal-500/20 border-teal-500/50 text-teal-200',
    dot: 'bg-teal-400',
  },
  cyan: {
    active: 'bg-cyan-500/20 border-cyan-500/50 text-cyan-200',
    dot: 'bg-cyan-400',
  },
};

const DISCOMFORT_CHIP_CLASSES: Record<DiscomfortSeverity, string> = {
  1: 'bg-amber-500/15 border-amber-500/45 text-amber-200',
  2: 'bg-orange-500/20 border-orange-500/55 text-orange-200',
  3: 'bg-rose-500/25 border-rose-500/60 text-rose-100',
};

interface LocalCheckinDraft {
  energyScore: number | null;
  stressScore: number | null;
  tags: string[];
  discomforts: DailyDiscomfortMap;
  notes: string;
}

function toDraft(checkin: DailyCheckinDTO | null | undefined): LocalCheckinDraft {
  return {
    energyScore: checkin?.energyScore ?? null,
    stressScore: checkin?.stressScore ?? null,
    tags: checkin?.tags ? [...checkin.tags] : [],
    discomforts: checkin?.discomforts ? { ...checkin.discomforts } : {},
    notes: checkin?.notes ?? '',
  };
}

function hasCheckinData(checkin: DailyCheckinDTO | null | undefined): boolean {
  if (!checkin) return false;
  return (
    checkin.energyScore !== null ||
    checkin.stressScore !== null ||
    checkin.tags.length > 0 ||
    Object.keys(checkin.discomforts).length > 0 ||
    Boolean(checkin.notes && checkin.notes.trim().length > 0)
  );
}

export interface DailyCheckinCardProps {
  accent?: 'emerald' | 'sky';
  selectedDateIso?: string;
  onChangeDateIso?: (iso: string) => void;
  defaultCollapsedWhenFilled?: boolean;
}

export function DailyCheckinCard({
  accent = 'emerald',
  selectedDateIso,
  onChangeDateIso,
  defaultCollapsedWhenFilled = false,
}: DailyCheckinCardProps) {
  const qc = useQueryClient();
  const toast = useToast();
  const { t, locale } = useI18n();

  const [internalDateIso, setInternalDateIso] = useState<string>(todayLocalIso);
  const activeDateIso = selectedDateIso ?? internalDateIso;
  const setActiveDateIso = (nextIso: string) => {
    if (onChangeDateIso) onChangeDateIso(nextIso);
    else setInternalDateIso(nextIso);
  };

  const [manageTags, setManageTags] = useState(false);
  const [showNewTagForm, setShowNewTagForm] = useState(false);
  const [newTagLabel, setNewTagLabel] = useState('');
  const [newTagCategory, setNewTagCategory] = useState<DailyTagCategory>('custom');
  const [showNotes, setShowNotes] = useState(false);
  const [savedFeedbackAt, setSavedFeedbackAt] = useState<number | null>(null);

  const { tagBySlug: globalTagBySlug } = useDailyTagMap();
  const listQ = useQuery({
    queryKey: ['daily-checkins', manageTags ? 'with-archived' : 'active'],
    queryFn: () =>
      apiFetch<DailyCheckinListResponseDTO>(
        `/api/checkins?days=90${manageTags ? '&archived=1' : ''}`
      ),
  });

  const todayIso = listQ.data?.todayIso ?? todayLocalIso();
  const yesterdayIso = shiftDateIsoClient(todayIso, -1);

  const inList = useMemo(
    () => listQ.data?.items?.find((i) => i.dateIso === activeDateIso) ?? null,
    [listQ.data?.items, activeDateIso]
  );

  const needsSingleDayFetch =
    Boolean(listQ.data) &&
    !inList &&
    activeDateIso < shiftDateIsoClient(todayIso, -89);

  const singleDayQ = useQuery({
    queryKey: ['daily-checkin-day', activeDateIso],
    queryFn: () =>
      apiFetch<{ dateIso: string; checkin: DailyCheckinDTO | null }>(
        `/api/checkins/${activeDateIso}`
      ),
    enabled: needsSingleDayFetch,
  });

  const serverCheckin = inList ?? singleDayQ.data?.checkin ?? null;
  const isDateDataReady = Boolean(listQ.data) && (!needsSingleDayFetch || singleDayQ.isFetched);
  const [draft, setDraft] = useState<LocalCheckinDraft>(() => toDraft(serverCheckin));
  const [collapsed, setCollapsed] = useState<boolean>(
    () => defaultCollapsedWhenFilled && isDateDataReady && hasCheckinData(serverCheckin)
  );
  const syncedKeyRef = useRef<string>('');
  const collapseResolvedForDateRef = useRef<string | null>(
    isDateDataReady ? activeDateIso : null
  );
  const notesTimerRef = useRef<number | null>(null);
  const localEditSeqRef = useRef(0);
  const lastSavedSeqRef = useRef(0);
  const pendingSaveRef = useRef<{ dateIso: string; payload: LocalCheckinDraft; seq: number } | null>(null);

  useEffect(() => {
    const syncKey = `${activeDateIso}::${serverCheckin?.updatedAt ?? 'empty'}`;
    if (syncedKeyRef.current !== syncKey) {
      // No sobrescribir ediciones locales todavía pendientes de confirmar en servidor para el mismo día
      if (
        syncedKeyRef.current.startsWith(`${activeDateIso}::`) &&
        localEditSeqRef.current > lastSavedSeqRef.current
      ) {
        return;
      }
      syncedKeyRef.current = syncKey;
      setDraft(toDraft(serverCheckin));
      setShowNotes(Boolean(serverCheckin?.notes));
    }
  }, [activeDateIso, serverCheckin]);

  useEffect(() => {
    if (collapseResolvedForDateRef.current === activeDateIso) return;
    if (!isDateDataReady) {
      setCollapsed(false);
      return;
    }
    collapseResolvedForDateRef.current = activeDateIso;
    setCollapsed(defaultCollapsedWhenFilled && hasCheckinData(serverCheckin));
  }, [activeDateIso, defaultCollapsedWhenFilled, isDateDataReady, serverCheckin]);

  useEffect(() => {
    return () => {
      if (notesTimerRef.current !== null) {
        window.clearTimeout(notesTimerRef.current);
      }
    };
  }, []);

  const invalidateRelatedQueries = (dateIso: string) => {
    void qc.invalidateQueries({ queryKey: ['daily-checkins'] });
    void qc.invalidateQueries({ queryKey: ['daily-checkin-day', dateIso] });
    void qc.invalidateQueries({ queryKey: ['health-telemetry'] });
    void qc.invalidateQueries({ queryKey: ['coach-pre-workout'] });
    void qc.invalidateQueries({ queryKey: ['health-coach-analytics'] });
    void qc.invalidateQueries({ queryKey: ['fitness-routine-audit'] });
    void qc.invalidateQueries({ queryKey: ['fitness-overview'] });
    void qc.invalidateQueries({ queryKey: ['fitness-banner'] });
  };

  const saveMut = useMutation({
    mutationFn: (vars: { dateIso: string; payload: LocalCheckinDraft; seq?: number }) =>
      apiFetch<DailyCheckinDTO>(`/api/checkins/${vars.dateIso}`, {
        method: 'PUT',
        body: JSON.stringify({
          energyScore: vars.payload.energyScore,
          stressScore: vars.payload.stressScore,
          tags: vars.payload.tags,
          discomforts: vars.payload.discomforts,
          notes: vars.payload.notes.trim() ? vars.payload.notes.trim() : null,
        }),
      }),
    onSuccess: (saved, vars) => {
      const seq = vars.seq ?? localEditSeqRef.current;
      if (seq >= lastSavedSeqRef.current) {
        lastSavedSeqRef.current = seq;
      }
      syncedKeyRef.current = `${saved.dateIso}::${saved.updatedAt ?? 'empty'}`;
      if (seq === localEditSeqRef.current) {
        setSavedFeedbackAt(Date.now());
        invalidateRelatedQueries(saved.dateIso);
      }
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('checkin.saveError'));
    },
  });

  const createTagMut = useMutation({
    mutationFn: (vars: { label: string; category: DailyTagCategory }) =>
      apiFetch<DailyTagDefinitionDTO>('/api/checkins/tags', {
        method: 'POST',
        body: JSON.stringify({
          label: vars.label,
          category: vars.category,
          color: vars.category === 'nutrition_recovery' ? 'emerald' : vars.category === 'health_context' ? 'rose' : 'violet',
        }),
      }),
    onSuccess: (created) => {
      setNewTagLabel('');
      setShowNewTagForm(false);
      collapseResolvedForDateRef.current = activeDateIso;
      setCollapsed(false);
      const nextTags = draft.tags.includes(created.slug)
        ? draft.tags
        : [...draft.tags, created.slug];
      const nextDraft = { ...draft, tags: nextTags };
      setDraft(nextDraft);
      void qc.invalidateQueries({ queryKey: ['daily-checkin-tags'] });
      saveMut.mutate({ dateIso: activeDateIso, payload: nextDraft });
      toast.success(t('checkin.tagCreated', { label: created.label }));
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('checkin.tagCreateError'));
    },
  });

  const toggleArchiveTagMut = useMutation({
    mutationFn: (vars: { slug: string; archived: boolean }) =>
      apiFetch<DailyTagDefinitionDTO>(`/api/checkins/tags/${vars.slug}`, {
        method: 'PATCH',
        body: JSON.stringify({ archived: vars.archived }),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['daily-checkins'] });
      void qc.invalidateQueries({ queryKey: ['daily-checkin-tags'] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('checkin.tagUpdateError'));
    },
  });

  const scheduleDebouncedSave = (dateIso: string, next: LocalCheckinDraft, delayMs = 450) => {
    localEditSeqRef.current += 1;
    const seq = localEditSeqRef.current;
    pendingSaveRef.current = { dateIso, payload: next, seq };
    if (notesTimerRef.current !== null) {
      window.clearTimeout(notesTimerRef.current);
    }
    notesTimerRef.current = window.setTimeout(() => {
      notesTimerRef.current = null;
      const pending = pendingSaveRef.current;
      pendingSaveRef.current = null;
      if (pending) {
        saveMut.mutate(pending);
      }
    }, delayMs);
  };

  const commitDraft = (next: LocalCheckinDraft) => {
    collapseResolvedForDateRef.current = activeDateIso;
    setCollapsed(false);
    setDraft(next);
    scheduleDebouncedSave(activeDateIso, next, 450);
  };

  const handleNotesChange = (val: string) => {
    collapseResolvedForDateRef.current = activeDateIso;
    setCollapsed(false);
    const next = { ...draft, notes: val };
    setDraft(next);
    scheduleDebouncedSave(activeDateIso, next, 650);
  };

  const toggleTag = (slug: string) => {
    const exists = draft.tags.includes(slug);
    const nextTags = exists ? draft.tags.filter((t) => t !== slug) : [...draft.tags, slug];
    commitDraft({ ...draft, tags: nextTags });
  };

  const cycleDiscomfort = (zoneId: DiscomfortZoneId) => {
    const cur = draft.discomforts[zoneId] ?? 0;
    const nextSev = ((cur + 1) % 4) as 0 | 1 | 2 | 3;
    const nextDiscomforts: DailyDiscomfortMap = { ...draft.discomforts };
    if (nextSev === 0) {
      delete nextDiscomforts[zoneId];
    } else {
      nextDiscomforts[zoneId] = nextSev;
    }
    commitDraft({ ...draft, discomforts: nextDiscomforts });
  };

  const handleNavigateDate = (nextIso: string) => {
    if (!nextIso) return;
    const clamped = nextIso > todayIso ? todayIso : nextIso;
    setActiveDateIso(clamped);
  };

  const allTags = listQ.data?.tags ?? [];
  const activeTags = allTags.filter((t) => !t.archived);
  const activeTagSet = useMemo(() => new Set(activeTags.map((t) => t.slug)), [activeTags]);
  const archivedCustomTags = allTags.filter((t) => t.archived && !t.isBuiltin);
  const archivedSelectedTags = useMemo(
    () => draft.tags.filter((slug) => !activeTagSet.has(slug)),
    [draft.tags, activeTagSet]
  );
  const tagBySlug = useMemo(() => {
    const m = new Map<string, DailyTagDefinitionDTO>(globalTagBySlug);
    for (const t of allTags) m.set(t.slug, t);
    return m;
  }, [allTags, globalTagBySlug]);

  const tagsByCategory = useMemo(() => {
    const groups: Array<{ category: DailyTagCategory; label: string; items: DailyTagDefinitionDTO[] }> = [];
    for (const cat of DAILY_TAG_CATEGORIES) {
      const items = activeTags.filter((t) => t.category === cat);
      if (items.length > 0) {
        groups.push({ category: cat, label: getTagCategoryLabel(cat, locale), items });
      }
    }
    return groups;
  }, [activeTags, locale]);

  const hasDraftData =
    draft.energyScore !== null ||
    draft.stressScore !== null ||
    draft.tags.length > 0 ||
    Object.keys(draft.discomforts).length > 0 ||
    draft.notes.trim().length > 0;

  const isCollapsed = defaultCollapsedWhenFilled && hasDraftData && collapsed;
  const accentBorder = accent === 'sky' ? 'border-sky-500/25' : 'border-emerald-500/25';
  const accentBadge =
    accent === 'sky'
      ? 'bg-sky-500/15 border-sky-500/35 text-sky-300'
      : 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300';

  const dateLabel =
    activeDateIso === todayIso
      ? t('checkin.today')
      : activeDateIso === yesterdayIso
        ? t('checkin.yesterday')
        : formatDateIso(activeDateIso);

  const activeDiscomfortList = DISCOMFORT_ZONE_IDS.filter((z) => draft.discomforts[z] != null).map(
    (z) => ({
      zone: z,
      label: getDiscomfortZoneShortLabel(z, locale),
      severity: draft.discomforts[z]!,
    })
  );

  return (
    <section className={`rounded-2xl bg-zinc-900/70 border ${accentBorder} p-4 sm:p-5 space-y-3.5`}>
      {/* Header + Date navigation */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-semibold ${accentBadge}`}
          >
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span>{t('checkin.title')}</span>
          </span>
          <span className="text-[11px] text-zinc-400 font-medium">{dateLabel}</span>
          {saveMut.isPending ? (
            <span className="text-[10px] text-zinc-500">{t('checkin.saving')}</span>
          ) : savedFeedbackAt ? (
            <span className="inline-flex items-center gap-0.5 text-[10px] text-emerald-400">
              <Check className="w-3 h-3" />
              {t('checkin.saved')}
            </span>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {activeDateIso !== yesterdayIso && (
            <button
              type="button"
              onClick={() => handleNavigateDate(yesterdayIso)}
              className="h-8 px-2.5 rounded-lg bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-[11px] text-zinc-300 cursor-pointer"
            >
              {t('checkin.yesterday')}
            </button>
          )}
          {activeDateIso !== todayIso && (
            <button
              type="button"
              onClick={() => handleNavigateDate(todayIso)}
              className="h-8 px-2.5 rounded-lg bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-[11px] text-zinc-200 font-medium cursor-pointer"
            >
              {t('checkin.today')}
            </button>
          )}
          <button
            type="button"
            onClick={() => handleNavigateDate(shiftDateIsoClient(activeDateIso, -1))}
            aria-label={t('checkin.prevDayAria')}
            className="h-8 w-8 inline-flex items-center justify-center rounded-lg bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <DateInput
            value={activeDateIso}
            allowClear={false}
            required
            ariaLabel={t('checkin.dateAria')}
            wrapperClassName="w-36"
            className="h-10 w-full rounded-lg bg-zinc-950 border border-zinc-800 px-2.5 text-base sm:text-xs text-zinc-200 tabular-nums focus:outline-none focus:border-emerald-500/60"
            onChange={handleNavigateDate}
          />
          <button
            type="button"
            disabled={activeDateIso >= todayIso}
            onClick={() => handleNavigateDate(shiftDateIsoClient(activeDateIso, 1))}
            aria-label={t('checkin.nextDayAria')}
            className="h-8 w-8 inline-flex items-center justify-center rounded-lg bg-zinc-950 hover:bg-zinc-800 disabled:opacity-35 border border-zinc-800 text-zinc-300 cursor-pointer disabled:cursor-not-allowed"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          {defaultCollapsedWhenFilled && hasDraftData && (
            <button
              type="button"
              onClick={() => setCollapsed((v) => !v)}
              className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-[11px] text-zinc-200 cursor-pointer"
            >
              {!isCollapsed ? (
                <>
                  <ChevronUp className="w-3.5 h-3.5" />
                  <span>{t('checkin.hide')}</span>
                </>
              ) : (
                <>
                  <Edit3 className="w-3 h-3" />
                  <span>{t('checkin.edit')}</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Collapsed 1-line summary */}
      {isCollapsed ? (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {draft.energyScore !== null && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-emerald-200 tabular-nums">
              <BatteryCharging className="w-3 h-3" />
              {t('checkin.energyShort', { n: draft.energyScore })}
            </span>
          )}
          {draft.stressScore !== null && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-violet-500/15 border border-violet-500/30 text-violet-200 tabular-nums">
              <Brain className="w-3 h-3" />
              {t('checkin.stressShort', { n: draft.stressScore })}
            </span>
          )}
          {draft.tags.map((slug) => {
            const { label, color } = resolveDailyTagMeta(slug, tagBySlug);
            return (
              <span
                key={slug}
                className={`px-2 py-0.5 rounded-md border text-[11px] ${TAG_COLOR_CLASSES[color].active}`}
              >
                {label}
              </span>
            );
          })}
          {activeDiscomfortList.map((d) => (
            <span
              key={d.zone}
              className={`px-2 py-0.5 rounded-md border text-[11px] font-medium ${DISCOMFORT_CHIP_CLASSES[d.severity]}`}
            >
              {d.label} {d.severity}/3
            </span>
          ))}
          {draft.notes.trim() && (
            <span className="text-[11px] text-zinc-400 italic truncate max-w-xs">
              “{draft.notes.trim()}”
            </span>
          )}
        </div>
      ) : (
        <div className="space-y-3.5">
          {/* Energy & Stress 1-5 */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-xl bg-zinc-950/70 border border-zinc-800/80 p-3 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium text-zinc-200">
                  <BatteryCharging className="w-3.5 h-3.5 text-emerald-400" />
                  <span>{t('checkin.energyTitle')}</span>
                </span>
                <span className="text-[11px] text-zinc-500 tabular-nums">
                  {draft.energyScore != null ? `${draft.energyScore}/5` : t('checkin.unmarked')}
                </span>
              </div>
              <div className="grid grid-cols-5 gap-1.5">
                {[1, 2, 3, 4, 5].map((n) => {
                  const active = draft.energyScore === n;
                  return (
                    <button
                      key={n}
                      type="button"
                      aria-pressed={active}
                      onClick={() =>
                        commitDraft({ ...draft, energyScore: active ? null : n })
                      }
                      className={`h-9 rounded-lg border text-xs font-semibold tabular-nums transition-colors touch-manipulation cursor-pointer ${
                        active
                          ? 'bg-emerald-500/20 border-emerald-500/60 text-emerald-200'
                          : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {n}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="rounded-xl bg-zinc-950/70 border border-zinc-800/80 p-3 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium text-zinc-200">
                  <Brain className="w-3.5 h-3.5 text-violet-400" />
                  <span>{t('checkin.stressTitle')}</span>
                </span>
                <span className="text-[11px] text-zinc-500 tabular-nums">
                  {draft.stressScore != null ? `${draft.stressScore}/5` : t('checkin.unmarked')}
                </span>
              </div>
              <div className="grid grid-cols-5 gap-1.5">
                {[1, 2, 3, 4, 5].map((n) => {
                  const active = draft.stressScore === n;
                  return (
                    <button
                      key={n}
                      type="button"
                      aria-pressed={active}
                      onClick={() =>
                        commitDraft({ ...draft, stressScore: active ? null : n })
                      }
                      className={`h-9 rounded-lg border text-xs font-semibold tabular-nums transition-colors touch-manipulation cursor-pointer ${
                        active
                          ? n >= 4
                            ? 'bg-rose-500/20 border-rose-500/60 text-rose-200'
                            : 'bg-violet-500/20 border-violet-500/60 text-violet-200'
                          : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {n}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Quick Context Tags */}
          <div className="rounded-xl bg-zinc-950/70 border border-zinc-800/80 p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-200">
                <Tag className="w-3.5 h-3.5 text-amber-400" />
                <span>{t('checkin.tagsTitle')}</span>
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setManageTags((v) => !v)}
                  className="text-[11px] text-zinc-400 hover:text-zinc-200 cursor-pointer"
                >
                  {manageTags ? t('checkin.done') : t('checkin.manage')}
                </button>
                <button
                  type="button"
                  onClick={() => setShowNewTagForm((v) => !v)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-[11px] text-zinc-200 cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  <span>{t('checkin.newTag')}</span>
                </button>
              </div>
            </div>

            {showNewTagForm && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (newTagLabel.trim().length < 2) return;
                  createTagMut.mutate({ label: newTagLabel.trim(), category: newTagCategory });
                }}
                className="flex flex-wrap items-center gap-2 p-2.5 rounded-lg bg-zinc-900/90 border border-zinc-800"
              >
                <input
                  type="text"
                  value={newTagLabel}
                  onChange={(e) => setNewTagLabel(e.target.value)}
                  placeholder={t('checkin.newTagPlaceholder')}
                  maxLength={32}
                  className="flex-1 min-w-[150px] h-8 rounded-lg bg-zinc-950 border border-zinc-800 px-2.5 text-xs text-zinc-100 focus:outline-none focus:border-emerald-500/60"
                />
                <select
                  aria-label={t('checkin.newTagCatAria')}
                  value={newTagCategory}
                  onChange={(e) => setNewTagCategory(e.target.value as DailyTagCategory)}
                  className="h-8 rounded-lg bg-zinc-950 border border-zinc-800 px-2 text-xs text-zinc-300"
                >
                  {DAILY_TAG_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {getTagCategoryLabel(cat, locale)}
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  disabled={createTagMut.isPending || newTagLabel.trim().length < 2}
                  className="h-8 px-3 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-zinc-950 text-xs font-semibold cursor-pointer"
                >
                  {t('checkin.create')}
                </button>
              </form>
            )}

            <div className="space-y-2">
              {tagsByCategory.map((group) => (
                <div key={group.category} className="space-y-1">
                  <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                    {group.label}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {group.items.map((tag) => {
                      const active = draft.tags.includes(tag.slug);
                      const colors = TAG_COLOR_CLASSES[tag.color] ?? TAG_COLOR_CLASSES.zinc;
                      return (
                        <div key={tag.slug} className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            aria-pressed={active}
                            onClick={() => toggleTag(tag.slug)}
                            className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border text-xs transition-colors touch-manipulation select-none cursor-pointer ${
                              active
                                ? `${colors.active} font-medium`
                                : 'bg-zinc-900/90 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                            }`}
                          >
                            <span className={`w-1.5 h-1.5 rounded-full ${colors.dot}`} />
                            <span>{getBuiltinDailyTagLabel(tag.slug, tag.label, tag.isBuiltin, locale)}</span>
                          </button>
                          {manageTags && !tag.isBuiltin && (
                            <button
                              type="button"
                              title={t('checkin.archiveTagTitle')}
                              aria-label={`${t('checkin.archiveTagTitle')}: ${getBuiltinDailyTagLabel(tag.slug, tag.label, tag.isBuiltin, locale)}`}
                              onClick={() =>
                                toggleArchiveTagMut.mutate({ slug: tag.slug, archived: true })
                              }
                              className="h-9 w-9 inline-flex items-center justify-center rounded-lg bg-zinc-900 border border-zinc-800 text-zinc-400 hover:text-rose-300 cursor-pointer"
                            >
                              <Archive className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}

              {archivedSelectedTags.length > 0 && (
                <div className="space-y-1">
                  <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                    {t('checkin.archivedSelected')}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {archivedSelectedTags.map((slug) => {
                      const { label, color } = resolveDailyTagMeta(slug, tagBySlug);
                      const colors = TAG_COLOR_CLASSES[color] ?? TAG_COLOR_CLASSES.zinc;
                      return (
                        <button
                          key={slug}
                          type="button"
                          aria-pressed={true}
                          onClick={() => toggleTag(slug)}
                          title={t('checkin.archivedSelectedTitle')}
                          className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border text-xs font-medium transition-colors touch-manipulation select-none cursor-pointer ${colors.active}`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${colors.dot}`} />
                          <span>{label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {manageTags && archivedCustomTags.length > 0 && (
                <div className="pt-1.5 border-t border-zinc-800/80 space-y-1">
                  <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                    {t('checkin.archivedCustom')}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {archivedCustomTags.map((tag) => (
                      <button
                        key={tag.slug}
                        type="button"
                        onClick={() =>
                          toggleArchiveTagMut.mutate({ slug: tag.slug, archived: false })
                        }
                        className="inline-flex items-center gap-1 h-7 px-2 rounded-lg bg-zinc-900 border border-zinc-800 text-[11px] text-zinc-400 hover:text-emerald-300 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>{tag.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Discomfort Map (0 -> 1 -> 2 -> 3 -> 0) */}
          <div className="rounded-xl bg-zinc-950/70 border border-zinc-800/80 p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-200">
                <Activity className="w-3.5 h-3.5 text-rose-400" />
                <span>{t('checkin.discomfortTitle')}</span>
              </span>
              <span className="text-[10px] text-zinc-500">
                {t('checkin.discomfortHint')}
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {DISCOMFORT_ZONES.map((z) => {
                const sev = draft.discomforts[z.id];
                return (
                  <button
                    key={z.id}
                    type="button"
                    aria-pressed={Boolean(sev)}
                    onClick={() => cycleDiscomfort(z.id)}
                    className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border text-xs transition-colors touch-manipulation select-none cursor-pointer ${
                      sev
                        ? `${DISCOMFORT_CHIP_CLASSES[sev]} font-medium`
                        : 'bg-zinc-900/90 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <span>{getDiscomfortZoneLabel(z.id, locale)}</span>
                    {sev && (
                      <span className="px-1 py-0.2 rounded bg-black/30 text-[10px] font-semibold tabular-nums">
                        {sev}/3 · {getDiscomfortSeverityLabel(sev, locale)}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Collapsible 1-line note */}
          <div>
            {!showNotes ? (
              <button
                type="button"
                onClick={() => setShowNotes(true)}
                className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-zinc-200 cursor-pointer"
              >
                <ChevronDown className="w-3.5 h-3.5" />
                <span>{t('checkin.addNote')}</span>
              </button>
            ) : (
              <input
                type="text"
                value={draft.notes}
                onChange={(e) => handleNotesChange(e.target.value)}
                onBlur={() => {
                  if (notesTimerRef.current !== null) {
                    window.clearTimeout(notesTimerRef.current);
                    notesTimerRef.current = null;
                    saveMut.mutate({ dateIso: activeDateIso, payload: draft });
                  }
                }}
                placeholder={t('checkin.notePlaceholder')}
                maxLength={500}
                className="w-full h-10 rounded-xl bg-zinc-950 border border-zinc-800 px-3 text-base sm:text-xs text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-emerald-500/60"
              />
            )}
          </div>
        </div>
      )}
    </section>
  );
}
