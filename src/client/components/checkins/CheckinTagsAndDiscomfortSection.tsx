import { Activity, Archive, Plus, RotateCcw, Tag } from 'lucide-react';
import { DAILY_TAG_CATEGORIES, DISCOMFORT_ZONES } from '../../../shared/checkins.js';
import type {
  DailyDiscomfortMap,
  DailyTagCategory,
  DailyTagColor,
  DailyTagDefinitionDTO,
  DiscomfortSeverity,
  DiscomfortZoneId,
} from '../../../shared/types.js';
import { resolveDailyTagMeta } from '../../lib/checkins.js';
import { useI18n } from '../../i18n/index.js';
import {
  getBuiltinDailyTagLabel,
  getDiscomfortSeverityLabel,
  getDiscomfortZoneLabel,
  getTagCategoryLabel,
} from '../../i18n/domain-labels.js';

export const TAG_COLOR_CLASSES: Record<DailyTagColor, { active: string; dot: string }> = {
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

export const DISCOMFORT_CHIP_CLASSES: Record<DiscomfortSeverity, string> = {
  1: 'bg-amber-500/15 border-amber-500/45 text-amber-200',
  2: 'bg-orange-500/20 border-orange-500/55 text-orange-200',
  3: 'bg-rose-500/25 border-rose-500/60 text-rose-100',
};

export interface CheckinTagsAndDiscomfortSectionProps {
  selectedTags: string[];
  discomforts: DailyDiscomfortMap;
  tagsByCategory: Array<{ category: DailyTagCategory; label: string; items: DailyTagDefinitionDTO[] }>;
  archivedSelectedTags: string[];
  archivedCustomTags: DailyTagDefinitionDTO[];
  tagBySlug: Map<string, DailyTagDefinitionDTO>;
  manageTags: boolean;
  onToggleManageTags: () => void;
  showNewTagForm: boolean;
  onToggleNewTagForm: () => void;
  newTagLabel: string;
  onNewTagLabelChange: (v: string) => void;
  newTagCategory: DailyTagCategory;
  onNewTagCategoryChange: (v: DailyTagCategory) => void;
  isCreatingTag: boolean;
  onCreateTag: (label: string, category: DailyTagCategory) => void;
  onToggleTag: (slug: string) => void;
  onToggleArchiveTag: (slug: string, archived: boolean) => void;
  onCycleDiscomfort: (zoneId: DiscomfortZoneId) => void;
}

export function CheckinTagsAndDiscomfortSection({
  selectedTags,
  discomforts,
  tagsByCategory,
  archivedSelectedTags,
  archivedCustomTags,
  tagBySlug,
  manageTags,
  onToggleManageTags,
  showNewTagForm,
  onToggleNewTagForm,
  newTagLabel,
  onNewTagLabelChange,
  newTagCategory,
  onNewTagCategoryChange,
  isCreatingTag,
  onCreateTag,
  onToggleTag,
  onToggleArchiveTag,
  onCycleDiscomfort,
}: CheckinTagsAndDiscomfortSectionProps) {
  const { t, locale } = useI18n();

  return (
    <>
      <div className="rounded-xl bg-zinc-950/70 border border-zinc-800/80 p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-200">
            <Tag className="w-3.5 h-3.5 text-amber-400" />
            <span>{t('checkin.tagsTitle')}</span>
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onToggleManageTags}
              className="text-[11px] text-zinc-400 hover:text-zinc-200 cursor-pointer"
            >
              {manageTags ? t('checkin.done') : t('checkin.manage')}
            </button>
            <button
              type="button"
              onClick={onToggleNewTagForm}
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
              onCreateTag(newTagLabel.trim(), newTagCategory);
            }}
            className="flex flex-wrap items-center gap-2 p-2.5 rounded-lg bg-zinc-900/90 border border-zinc-800"
          >
            <input
              type="text"
              value={newTagLabel}
              onChange={(e) => onNewTagLabelChange(e.target.value)}
              placeholder={t('checkin.newTagPlaceholder')}
              maxLength={32}
              className="flex-1 min-w-[150px] h-8 rounded-lg bg-zinc-950 border border-zinc-800 px-2.5 text-xs text-zinc-100 focus:outline-none focus:border-emerald-500/60"
            />
            <select
              aria-label={t('checkin.newTagCatAria')}
              value={newTagCategory}
              onChange={(e) => onNewTagCategoryChange(e.target.value as DailyTagCategory)}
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
              disabled={isCreatingTag || newTagLabel.trim().length < 2}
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
                  const active = selectedTags.includes(tag.slug);
                  const colors = TAG_COLOR_CLASSES[tag.color] ?? TAG_COLOR_CLASSES.zinc;
                  return (
                    <div key={tag.slug} className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        aria-pressed={active}
                        onClick={() => onToggleTag(tag.slug)}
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
                          onClick={() => onToggleArchiveTag(tag.slug, true)}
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
                      onClick={() => onToggleTag(slug)}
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
                    onClick={() => onToggleArchiveTag(tag.slug, false)}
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
            const sev = discomforts[z.id];
            return (
              <button
                key={z.id}
                type="button"
                aria-pressed={Boolean(sev)}
                onClick={() => onCycleDiscomfort(z.id)}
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
    </>
  );
}
