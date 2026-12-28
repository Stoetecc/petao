import type { TrazaMusicWindowItemDTO } from '../../shared/types.js';

export const MIN_TOP_TRACK_OVERLAP_SEC = 30;
export const RECENT_OBSESSION_WINDOW_SEC = 7 * 86_400;

export interface WorkoutTopTrack {
  title: string;
  artistName: string;
  sessionPlays: number;
  stars: number;
  playCount: number;
  listeningSec: number;
  score: number;
}

export interface RecentObsessionTrack extends WorkoutTopTrack {
  trackKey: string;
}

function normalizeObsessionPart(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Construye una clave canónica normalizada (`t:artista|titulo`) para evitar repetir canciones entre posts.
 */
export function buildObsessionTrackKey(artistName: string, title: string): string {
  return `t:${normalizeObsessionPart(artistName)}|${normalizeObsessionPart(title)}`;
}

function normalizeStars(rawRating: number): number {
  if (!Number.isFinite(rawRating)) return 0;
  return Math.min(5, Math.max(0, Math.round(rawRating)));
}

function normalizePlayCount(rawPlayCount: number | null | undefined): number {
  if (rawPlayCount == null || !Number.isFinite(rawPlayCount)) return 0;
  return Math.max(0, rawPlayCount);
}

function buildTrackGroupKey(track: TrazaMusicWindowItemDTO['track']): string {
  if (track.trackId != null) {
    return `id:${track.trackId}`;
  }
  const artist = track.artistName.trim().toLowerCase();
  const title = track.title.trim().toLowerCase();
  return `t:${artist}|${title}`;
}

/**
 * Selecciona la canción más representativa del entreno combinando:
 * 1) escuchas en la sesión (peso dominante: 5 puntos por reproducción),
 * 2) valoración en Plex (0–5 estrellas, hasta 3 puntos),
 * 3) escuchas históricas en Last.fm (escala logarítmica normalizada, hasta 3 puntos).
 */
export function pickWorkoutTopTrack(
  items: ReadonlyArray<TrazaMusicWindowItemDTO>
): WorkoutTopTrack | null {
  const groups = new Map<
    string,
    {
      title: string;
      artistName: string;
      sessionPlays: number;
      stars: number;
      playCount: number;
      listeningSec: number;
    }
  >();

  for (const item of items) {
    if (!Number.isFinite(item.overlapSec) || item.overlapSec < MIN_TOP_TRACK_OVERLAP_SEC) {
      continue;
    }

    const key = buildTrackGroupKey(item.track);
    const stars = normalizeStars(item.track.rating);
    const playCount = normalizePlayCount(item.track.playCount);
    const existing = groups.get(key);

    if (!existing) {
      groups.set(key, {
        title: item.track.title,
        artistName: item.track.artistName,
        sessionPlays: 1,
        stars,
        playCount,
        listeningSec: item.overlapSec,
      });
    } else {
      existing.sessionPlays += 1;
      existing.listeningSec += item.overlapSec;
      if (stars > existing.stars) existing.stars = stars;
      if (playCount > existing.playCount) existing.playCount = playCount;
    }
  }

  if (groups.size === 0) return null;

  let pMax = 0;
  for (const g of groups.values()) {
    if (g.playCount > pMax) pMax = g.playCount;
  }
  const logMax = pMax > 0 ? Math.log10(1 + pMax) : 0;

  const ranked: WorkoutTopTrack[] = [];
  for (const g of groups.values()) {
    const playScore = logMax > 0 ? Math.log10(1 + g.playCount) / logMax : 0;
    const score = 5 * g.sessionPlays + 3 * (g.stars / 5) + 3 * playScore;
    ranked.push({
      title: g.title,
      artistName: g.artistName,
      sessionPlays: g.sessionPlays,
      stars: g.stars,
      playCount: g.playCount,
      listeningSec: g.listeningSec,
      score,
    });
  }

  ranked.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.listeningSec !== a.listeningSec) return b.listeningSec - a.listeningSec;
    return a.title.localeCompare(b.title);
  });

  return ranked[0] ?? null;
}

/**
 * Formatea la nota de Hevy con una única línea de banda sonora, o `null` si no hubo música.
 */
export function formatHevyTopTrackDescription(top: WorkoutTopTrack | null): string | null {
  if (!top) return null;
  return `Canción más escuchada: ${top.artistName} - ${top.title}`;
}

/**
 * Selecciona la "obsesión reciente" en una ventana (7 días por defecto) combinando:
 * 1) reproducciones en la ventana (5 puntos por escucha),
 * 2) valoración en Plex (0–5 estrellas, hasta 3 puntos),
 * 3) escuchas históricas en Last.fm (escala logarítmica normalizada, hasta 1,5 puntos),
 * excluyendo canciones ya publicadas previamente en otros posts de Hevy.
 */
export function pickRecentObsessionTrack(
  items: ReadonlyArray<TrazaMusicWindowItemDTO>,
  excludedTrackKeys?: ReadonlySet<string>
): RecentObsessionTrack | null {
  const groups = new Map<
    string,
    {
      trackKey: string;
      title: string;
      artistName: string;
      sessionPlays: number;
      stars: number;
      playCount: number;
      listeningSec: number;
      lastStartedAt: number;
    }
  >();

  for (const item of items) {
    if (!Number.isFinite(item.overlapSec) || item.overlapSec < MIN_TOP_TRACK_OVERLAP_SEC) {
      continue;
    }

    const artistTrim = item.track.artistName.trim();
    const titleTrim = item.track.title.trim();
    if (!artistTrim && !titleTrim) continue;

    const trackKey = buildObsessionTrackKey(artistTrim, titleTrim);
    if (excludedTrackKeys?.has(trackKey)) continue;

    const stars = normalizeStars(item.track.rating);
    const playCount = normalizePlayCount(item.track.playCount);
    const existing = groups.get(trackKey);

    if (!existing) {
      groups.set(trackKey, {
        trackKey,
        title: titleTrim || item.track.title,
        artistName: artistTrim || item.track.artistName,
        sessionPlays: 1,
        stars,
        playCount,
        listeningSec: item.overlapSec,
        lastStartedAt: item.startedAt,
      });
    } else {
      existing.sessionPlays += 1;
      existing.listeningSec += item.overlapSec;
      if (stars > existing.stars) existing.stars = stars;
      if (playCount > existing.playCount) existing.playCount = playCount;
      if (item.startedAt > existing.lastStartedAt) existing.lastStartedAt = item.startedAt;
    }
  }

  if (groups.size === 0) return null;

  let pMax = 0;
  for (const g of groups.values()) {
    if (g.playCount > pMax) pMax = g.playCount;
  }
  const logMax = pMax > 0 ? Math.log10(1 + pMax) : 0;

  const ranked: Array<RecentObsessionTrack & { lastStartedAt: number }> = [];
  for (const g of groups.values()) {
    const playScore = logMax > 0 ? Math.log10(1 + g.playCount) / logMax : 0;
    const score = 5 * g.sessionPlays + 3 * (g.stars / 5) + 1.5 * playScore;
    ranked.push({
      trackKey: g.trackKey,
      title: g.title,
      artistName: g.artistName,
      sessionPlays: g.sessionPlays,
      stars: g.stars,
      playCount: g.playCount,
      listeningSec: g.listeningSec,
      score,
      lastStartedAt: g.lastStartedAt,
    });
  }

  ranked.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.listeningSec !== a.listeningSec) return b.listeningSec - a.listeningSec;
    if (b.lastStartedAt !== a.lastStartedAt) return b.lastStartedAt - a.lastStartedAt;
    return a.title.localeCompare(b.title);
  });

  const best = ranked[0];
  if (!best) return null;
  const { lastStartedAt: _ignored, ...obsession } = best;
  return obsession;
}

/**
 * Formatea la descripción de Hevy con la obsesión musical reciente, o `null` si no hay candidata.
 */
export function formatHevyObsessionDescription(
  track: Pick<WorkoutTopTrack, 'artistName' | 'title'> | null
): string | null {
  if (!track) return null;
  return `Obsesión reciente: ${track.artistName} - ${track.title}`;
}
