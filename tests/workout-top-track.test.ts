import { describe, expect, it } from 'vitest';
import type { TrazaMusicWindowItemDTO } from '../src/shared/types.js';
import {
  buildObsessionTrackKey,
  formatHevyObsessionDescription,
  formatHevyTopTrackDescription,
  pickRecentObsessionTrack,
  pickWorkoutTopTrack,
} from '../src/server/services/workout-top-track.js';

let nextScrobbleId = 1;

function makeItem(params: {
  trackId: number | null;
  title: string;
  artistName: string;
  rating?: number;
  playCount?: number | null;
  overlapSec?: number;
}): TrazaMusicWindowItemDTO {
  const scrobbleId = nextScrobbleId++;
  return {
    scrobbleId,
    startedAt: 1_760_000_000 + scrobbleId * 240,
    endedAt: 1_760_000_000 + scrobbleId * 240 + 200,
    rawEndedAt: 1_760_000_000 + scrobbleId * 240 + 200,
    durationMs: 200_000,
    isEstimatedDuration: false,
    overlapSec: params.overlapSec ?? 180,
    overlapRatio: 1,
    offsetIntoTrackSec: null,
    track: {
      trackId: params.trackId,
      title: params.title,
      artistName: params.artistName,
      albumTitle: null,
      rating: params.rating ?? 0,
      ...(params.playCount !== undefined ? { playCount: params.playCount } : {}),
      durationMs: 200_000,
      genres: [],
      features: null,
    },
  };
}

describe('pickWorkoutTopTrack y formatHevyTopTrackDescription', () => {
  it('hace ganar siempre a un tema con 2+ escuchas extra en el entreno aunque tenga 0 estrellas', () => {
    const items = [
      makeItem({ trackId: 1, title: 'Tema Repetido', artistName: 'Banda A', rating: 0, playCount: 3 }),
      makeItem({ trackId: 1, title: 'Tema Repetido', artistName: 'Banda A', rating: 0, playCount: 3 }),
      makeItem({ trackId: 1, title: 'Tema Repetido', artistName: 'Banda A', rating: 0, playCount: 3 }),
      makeItem({ trackId: 2, title: 'Favorito Historico', artistName: 'Banda B', rating: 5, playCount: 999 }),
    ];

    const top = pickWorkoutTopTrack(items);
    expect(top).not.toBeNull();
    expect(top!.title).toBe('Tema Repetido');
    expect(top!.sessionPlays).toBe(3);
  });

  it('con 1 escucha de diferencia, un tema 5★ muy escuchado adelanta a uno 0★ sin historial', () => {
    const items = [
      makeItem({ trackId: 10, title: 'Dos Veces Normal', artistName: 'Artista A', rating: 0, playCount: 0 }),
      makeItem({ trackId: 10, title: 'Dos Veces Normal', artistName: 'Artista A', rating: 0, playCount: 0 }),
      makeItem({ trackId: 20, title: 'Moth And Bone', artistName: 'Mastodon', rating: 5, playCount: 500 }),
    ];

    const top = pickWorkoutTopTrack(items);
    expect(top).not.toBeNull();
    expect(top!.title).toBe('Moth And Bone');
    expect(top!.score).toBeCloseTo(11, 5);
  });

  it('no falla si ningún item trae playCount (p. ej. caché previa) y decide por escuchas + estrellas', () => {
    const items = [
      makeItem({ trackId: 1, title: 'Sin Estrellas', artistName: 'A', rating: 0 }),
      makeItem({ trackId: 2, title: 'Cinco Estrellas', artistName: 'B', rating: 5 }),
    ];

    const top = pickWorkoutTopTrack(items);
    expect(top).not.toBeNull();
    expect(top!.title).toBe('Cinco Estrellas');
    expect(top!.playCount).toBe(0);
  });

  it('ignora skips (< 30 s) y agrupa por trackId o por artista|título si trackId es null', () => {
    const items = [
      // Skips de un mismo tema: no deben contar
      makeItem({ trackId: 99, title: 'Skipped', artistName: 'Skippers', overlapSec: 12 }),
      makeItem({ trackId: 99, title: 'Skipped', artistName: 'Skippers', overlapSec: 29 }),
      // Sin trackId pero mismo artista/título con distintas mayúsculas/espacios
      makeItem({ trackId: null, title: 'Du Hast', artistName: 'Rammstein', rating: 4, overlapSec: 120 }),
      makeItem({ trackId: null, title: ' du hast ', artistName: 'rammstein ', rating: 4, overlapSec: 150 }),
    ];

    const top = pickWorkoutTopTrack(items);
    expect(top).not.toBeNull();
    expect(top!.artistName).toBe('Rammstein');
    expect(top!.title).toBe('Du Hast');
    expect(top!.sessionPlays).toBe(2);
    expect(top!.listeningSec).toBe(270);
  });

  it('desempata por mayor tiempo total escuchado cuando la puntuación es idéntica', () => {
    const items = [
      makeItem({ trackId: 1, title: 'Corta', artistName: 'A', rating: 4, playCount: 10, overlapSec: 90 }),
      makeItem({ trackId: 2, title: 'Larga', artistName: 'B', rating: 4, playCount: 10, overlapSec: 240 }),
    ];

    const top = pickWorkoutTopTrack(items);
    expect(top).not.toBeNull();
    expect(top!.title).toBe('Larga');
  });

  it('devuelve null con lista vacía o solo skips y formatea la línea exacta para Hevy', () => {
    expect(pickWorkoutTopTrack([])).toBeNull();
    expect(
      pickWorkoutTopTrack([makeItem({ trackId: 1, title: 'Intro', artistName: 'X', overlapSec: 15 })])
    ).toBeNull();
    expect(formatHevyTopTrackDescription(null)).toBeNull();

    const top = pickWorkoutTopTrack([
      makeItem({
        trackId: 15217,
        title: 'Moth And Bone',
        artistName: 'Mastodon',
        rating: 5,
        playCount: 11,
      }),
    ]);
    expect(formatHevyTopTrackDescription(top)).toBe(
      'Canción más escuchada: Mastodon - Moth And Bone'
    );
  });
});

describe('pickRecentObsessionTrack y formatHevyObsessionDescription', () => {
  it('prioriza escuchas repetidas en la ventana de 7 días y desempata por estrellas y duración', () => {
    const items = [
      makeItem({ trackId: 1, title: 'Tema A', artistName: 'Banda 1', rating: 2, playCount: 5, overlapSec: 120 }),
      makeItem({ trackId: 1, title: 'Tema A', artistName: 'Banda 1', rating: 2, playCount: 5, overlapSec: 140 }),
      makeItem({ trackId: 2, title: 'Tema B', artistName: 'Banda 2', rating: 5, playCount: 500, overlapSec: 200 }),
    ];

    const obsession = pickRecentObsessionTrack(items);
    expect(obsession).not.toBeNull();
    expect(obsession!.title).toBe('Tema A');
    expect(obsession!.sessionPlays).toBe(2);
    expect(formatHevyObsessionDescription(obsession)).toBe(
      'Obsesión reciente: Banda 1 - Tema A'
    );
  });

  it('excluye canciones ya usadas normalizando tildes/mayúsculas/espacios y devuelve null si no quedan', () => {
    const items = [
      makeItem({ trackId: 1, title: 'Canción Uno', artistName: 'Artísta   Uno', rating: 5 }),
      makeItem({ trackId: 1, title: 'Cancion Uno', artistName: 'Artista Uno', rating: 5 }),
      makeItem({ trackId: 2, title: 'Segunda Opción', artistName: 'Otro', rating: 3 }),
    ];

    const key1 = buildObsessionTrackKey('artísta uno', 'canción   uno');
    expect(key1).toBe('t:artista uno|cancion uno');

    const second = pickRecentObsessionTrack(items, new Set([key1]));
    expect(second).not.toBeNull();
    expect(second!.title).toBe('Segunda Opción');
    expect(formatHevyObsessionDescription(second)).toBe(
      'Obsesión reciente: Otro - Segunda Opción'
    );

    const key2 = buildObsessionTrackKey('Otro', 'Segunda Opción');
    expect(pickRecentObsessionTrack(items, new Set([key1, key2]))).toBeNull();
    expect(formatHevyObsessionDescription(null)).toBeNull();
  });
});
