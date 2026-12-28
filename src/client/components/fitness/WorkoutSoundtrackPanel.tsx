import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Disc3, Music, RefreshCw, Sparkles } from 'lucide-react';
import type { WorkoutSoundtrackDTO } from '../../../shared/types.js';
import { apiFetch } from '../../lib/api.js';

function formatOffsetMmSs(seconds: number | null): string | null {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return null;
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatListeningMinutes(sec: number): string {
  const mins = Math.round(sec / 60);
  return mins > 0 ? `${mins} min` : `${sec} s`;
}

export function WorkoutSoundtrackPanel({ workoutId }: { workoutId: number }) {
  const qc = useQueryClient();
  const [enabled, setEnabled] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [showAllTracks, setShowAllTracks] = useState(false);

  const soundtrackQ = useQuery({
    queryKey: ['workout-soundtrack', workoutId],
    queryFn: () => apiFetch<WorkoutSoundtrackDTO>(`/api/fitness/workouts/${workoutId}/soundtrack`),
    enabled,
    staleTime: 5 * 60_000,
  });

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      const fresh = await apiFetch<WorkoutSoundtrackDTO>(
        `/api/fitness/workouts/${workoutId}/soundtrack?refresh=1`,
        { headers: { 'X-Petao-Bypass-Sw': '1' } }
      );
      qc.setQueryData(['workout-soundtrack', workoutId], fresh);
    } finally {
      setRefreshing(false);
    }
  };

  if (!enabled) {
    return (
      <div className="pt-1">
        <button
          type="button"
          onClick={() => setEnabled(true)}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-zinc-900/90 hover:bg-zinc-800 border border-zinc-800 text-[11px] font-medium text-zinc-300 cursor-pointer"
        >
          <Music className="w-3.5 h-3.5 text-amber-400" />
          <span>Ver banda sonora de la sesión</span>
        </button>
      </div>
    );
  }

  if (soundtrackQ.isLoading) {
    return (
      <div className="rounded-xl bg-zinc-900/60 border border-zinc-800/80 p-3 text-xs text-zinc-400 flex items-center gap-2">
        <Disc3 className="w-4 h-4 text-amber-400 animate-spin" />
        <span>Consultando banda sonora en Traza…</span>
      </div>
    );
  }

  const data = soundtrackQ.data;
  if (!data) {
    return (
      <div className="rounded-xl bg-zinc-900/60 border border-zinc-800/80 p-3 text-xs text-zinc-400 flex items-center justify-between gap-2">
        <span>No se pudo cargar la banda sonora.</span>
        <button
          type="button"
          onClick={() => void soundtrackQ.refetch()}
          className="px-2 py-1 rounded-md border border-zinc-700 hover:bg-zinc-800 text-[11px] text-zinc-200 cursor-pointer"
        >
          Reintentar
        </button>
      </div>
    );
  }

  if (!data.configured && !data.available) {
    return (
      <div className="rounded-xl bg-zinc-900/50 border border-zinc-800/70 p-3 text-[11px] text-zinc-400">
        Configura <strong className="text-zinc-200">Traza Music</strong> en Ajustes para cruzar tus entrenos con tu historial de Last.fm y features acústicas.
      </div>
    );
  }

  const summary = data.summary;
  const hasMusic = Boolean(summary && summary.scrobbleCount > 0);
  const acoustics = summary?.weightedAcoustics;
  const visibleItems = showAllTracks ? data.items : data.items.slice(0, 6);

  return (
    <div className="rounded-xl bg-zinc-900/65 border border-zinc-800/80 p-3 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Music className="w-3.5 h-3.5 text-amber-400" />
          <span className="text-xs font-semibold text-zinc-200">Banda sonora</span>
          {data.fromCache && (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400">
              caché
            </span>
          )}
        </div>
        <button
          type="button"
          disabled={refreshing}
          onClick={() => void handleRefresh()}
          title="Actualizar desde Traza"
          className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-zinc-800 hover:bg-zinc-800 disabled:opacity-40 text-[11px] text-zinc-300 cursor-pointer"
        >
          <RefreshCw className={`w-3 h-3 ${refreshing ? 'animate-spin' : ''}`} />
          <span>Refrescar</span>
        </button>
      </div>

      {data.sourceError && (
        <p className="text-[11px] text-amber-300/90">
          Aviso de Traza: {data.sourceError}
        </p>
      )}

      {!hasMusic ? (
        <p className="text-xs text-zinc-400">
          Sesión en silencio (sin scrobbles registrados en esta ventana horaria).
        </p>
      ) : (
        <>
          <div className="flex flex-wrap gap-1.5 text-[11px] tabular-nums">
            <span className="px-2 py-0.5 rounded-md bg-zinc-950 border border-zinc-800 text-zinc-200">
              {summary!.scrobbleCount} {summary!.scrobbleCount === 1 ? 'tema' : 'temas'} ·{' '}
              {formatListeningMinutes(summary!.listeningSec)} (
              {Math.round(summary!.listeningCoverageRatio * 100)}%)
            </span>
            {acoustics?.avgBpm != null && (
              <span className="px-2 py-0.5 rounded-md bg-amber-500/10 border border-amber-500/30 text-amber-200">
                {Math.round(acoustics.avgBpm)} BPM medio
              </span>
            )}
            {acoustics?.avgEnergy != null && (
              <span className="px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/30 text-emerald-200">
                Energía {Math.round(acoustics.avgEnergy * 100)}%
              </span>
            )}
            {summary!.dominantMood && (
              <span className="px-2 py-0.5 rounded-md bg-violet-500/10 border border-violet-500/30 text-violet-200 capitalize">
                {summary!.dominantMood}
              </span>
            )}
            {summary!.dominantMacroGenre && (
              <span className="px-2 py-0.5 rounded-md bg-sky-500/10 border border-sky-500/30 text-sky-200">
                {summary!.dominantMacroGenre}
              </span>
            )}
          </div>

          {data.moments.length > 0 && (
            <div className="space-y-1">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-amber-300/90 flex items-center gap-1">
                <Sparkles className="w-3 h-3" />
                Momentos clave con timestamp exacto
              </p>
              <div className="space-y-1">
                {data.moments.map((m) => {
                  const mmss = formatOffsetMmSs(m.offsetIntoTrackSec);
                  return (
                    <div
                      key={`${m.kind}-${m.targetId}`}
                      className={`flex flex-wrap items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] ${
                        m.isPr
                          ? 'bg-amber-500/10 border-amber-500/35 text-amber-100'
                          : 'bg-zinc-950/80 border-zinc-800 text-zinc-200'
                      }`}
                    >
                      <span className="font-medium">
                        {m.isPr ? '★ ' : ''}
                        {m.label}
                      </span>
                      <span className="text-zinc-300 truncate max-w-full">
                        🎵 {m.artistName} — <span className="font-medium">{m.trackTitle}</span>
                        {mmss ? <span className="text-zinc-400 tabular-nums"> · {mmss}</span> : null}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {summary!.topArtists.length > 0 && (
            <p className="text-[11px] text-zinc-400">
              Artistas:{' '}
              <span className="text-zinc-200">
                {summary!.topArtists
                  .slice(0, 4)
                  .map((a) => a.artistName)
                  .join(', ')}
              </span>
            </p>
          )}

          {visibleItems.length > 0 && (
            <div className="space-y-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
                {visibleItems.map((item) => (
                  <div
                    key={item.scrobbleId}
                    className="flex items-center justify-between gap-2 px-2 py-1 rounded-md bg-zinc-950/70 border border-zinc-800/70 text-[11px]"
                  >
                    <span className="truncate text-zinc-200">
                      <span className="text-zinc-400">{item.track.artistName} — </span>
                      {item.track.title}
                    </span>
                    <span className="text-[10px] text-zinc-500 tabular-nums shrink-0">
                      {item.track.features?.bpm ? `${Math.round(item.track.features.bpm)} bpm` : `${Math.round(item.overlapSec / 60)}m`}
                    </span>
                  </div>
                ))}
              </div>
              {data.items.length > 6 && (
                <button
                  type="button"
                  onClick={() => setShowAllTracks((v) => !v)}
                  className="text-[11px] text-amber-300 hover:text-amber-200 cursor-pointer"
                >
                  {showAllTracks
                    ? 'Ver menos temas'
                    : `Ver los ${data.items.length} temas escuchados`}
                </button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
