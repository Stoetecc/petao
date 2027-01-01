import { round1 } from '../../../shared/math.js';
import type {
  FitnessWorkoutDTO,
  WorkoutTelemetryResponseDTO,
} from '../../../shared/types.js';
import {
  haversineMeters,
  MAX_SAFE_EPOCH_MS,
  MAX_TCX_DISTANCE_METERS,
  MIN_SAFE_EPOCH_MS,
  round6,
  safeIsoFromUnixSec,
  type RawTcxTrackpoint,
} from './types.js';

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function extractXmlTagText(block: string, localTagName: string): string | null {
  const re = new RegExp(`<(?:[\\w-]+:)?${localTagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[\\w-]+:)?${localTagName}>`, 'i');
  const match = block.match(re);
  if (!match) return null;
  const raw = match[1]?.trim();
  return raw ? raw : null;
}

function extractXmlNumber(block: string, localTagName: string): number | null {
  const text = extractXmlTagText(block, localTagName);
  if (!text) return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

function isValidCoordinatePair(lat: number | null, lon: number | null): boolean {
  if (lat === null || lon === null) return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return false;
  if (Math.abs(lat) < 0.0001 && Math.abs(lon) < 0.0001) return false;
  return true;
}

function unwrapTcxXml(rawText: string): string {
  const trimmed = rawText.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as { tcxData?: unknown };
      if (typeof parsed.tcxData === 'string') {
        const inner = parsed.tcxData.trim();
        if (inner.startsWith('<')) return inner;
        try {
          const decoded = Buffer.from(inner, 'base64').toString('utf-8').trim();
          if (decoded.startsWith('<')) return decoded;
        } catch {
          return '';
        }
      }
      return '';
    } catch {
      return '';
    }
  }
  return trimmed;
}

/**
 * Parsea un payload TCX (XML directo o envuelto en JSON `{ tcxData }`) y devuelve
 * trackpoints cronológicos con coordenadas validadas y distancia acumulada coherente.
 */

export function parseTcxPayload(rawText: string): RawTcxTrackpoint[] {
  const xml = unwrapTcxXml(rawText);
  if (!xml) return [];

  const trackpointRegex = /<(?:[\w-]+:)?Trackpoint(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w-]+:)?Trackpoint>/gi;
  const points: RawTcxTrackpoint[] = [];
  let match: RegExpExecArray | null;

  while ((match = trackpointRegex.exec(xml)) !== null) {
    const block = match[1] ?? '';
    const timeStr = extractXmlTagText(block, 'Time');
    if (!timeStr) continue;
    const timeMs = Date.parse(timeStr);
    if (!Number.isFinite(timeMs) || timeMs < MIN_SAFE_EPOCH_MS || timeMs > MAX_SAFE_EPOCH_MS) {
      continue;
    }

    const rawLat = extractXmlNumber(block, 'LatitudeDegrees');
    const rawLon = extractXmlNumber(block, 'LongitudeDegrees');
    const validCoord = isValidCoordinatePair(rawLat, rawLon);
    const lat = validCoord ? round6(rawLat!) : null;
    const lon = validCoord ? round6(rawLon!) : null;

    const rawAlt = extractXmlNumber(block, 'AltitudeMeters');
    const altMeters = rawAlt !== null && rawAlt >= -500 && rawAlt <= 9000 ? round1(rawAlt) : null;

    const rawDist = extractXmlNumber(block, 'DistanceMeters');
    const distMeters =
      rawDist !== null && Number.isFinite(rawDist) && rawDist >= 0 && rawDist <= MAX_TCX_DISTANCE_METERS
        ? rawDist
        : null;

    const hrBlock = extractXmlTagText(block, 'HeartRateBpm');
    const rawHr = hrBlock ? extractXmlNumber(hrBlock, 'Value') : null;
    const hrBpm = rawHr !== null && rawHr >= 30 && rawHr <= 240 ? Math.round(rawHr) : null;

    const rawRunCadence = extractXmlNumber(block, 'RunCadence');
    const rawCadence = rawRunCadence ?? extractXmlNumber(block, 'Cadence');
    let cadenceSpm: number | null = null;
    if (rawCadence !== null && rawCadence > 0 && rawCadence <= 260) {
      cadenceSpm = Math.round(rawCadence);
    }

    points.push({ timeMs, lat, lon, altMeters, distMeters, hrBpm, cadenceSpm });
  }

  points.sort((a, b) => a.timeMs - b.timeMs);

  // Deduplicar puntos con mismo timestamp conservando el más completo
  const deduped: RawTcxTrackpoint[] = [];
  for (const pt of points) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.timeMs === pt.timeMs) {
      prev.lat = prev.lat ?? pt.lat;
      prev.lon = prev.lon ?? pt.lon;
      prev.altMeters = prev.altMeters ?? pt.altMeters;
      prev.distMeters =
        prev.distMeters !== null && pt.distMeters !== null
          ? Math.max(prev.distMeters, pt.distMeters)
          : (prev.distMeters ?? pt.distMeters);
      prev.hrBpm = prev.hrBpm ?? pt.hrBpm;
      prev.cadenceSpm = prev.cadenceSpm ?? pt.cadenceSpm;
      continue;
    }
    deduped.push(pt);
  }

  // Verificar si <DistanceMeters> existe y es creciente
  let maxDist = 0;
  let distIncreases = 0;
  for (let i = 0; i < deduped.length; i += 1) {
    const d = deduped[i]!.distMeters;
    if (d !== null && d > maxDist + 0.1) {
      distIncreases += 1;
      maxDist = d;
    }
  }
  const hasGoodDistance = maxDist >= 20 && distIncreases >= 2;

  if (!hasGoodDistance) {
    let accDist = 0;
    let lastGps: RawTcxTrackpoint | null = null;
    for (const pt of deduped) {
      if (pt.lat !== null && pt.lon !== null) {
        if (lastGps && lastGps.lat !== null && lastGps.lon !== null) {
          const stepMeters = haversineMeters(lastGps.lat, lastGps.lon, pt.lat, pt.lon);
          const dtSec = Math.max(0.5, (pt.timeMs - lastGps.timeMs) / 1000);
          const speedMps = stepMeters / dtSec;
          if (speedMps > 25) {
            // Outlier GPS spike: discard coordinates and do not advance anchor
            pt.lat = null;
            pt.lon = null;
          } else if (stepMeters >= 0.5) {
            accDist += stepMeters;
            lastGps = pt;
          }
        } else {
          lastGps = pt;
        }
      }
      pt.distMeters = round1(accDist);
    }
  } else {
    // Asegurar monotonía no decreciente en DistanceMeters
    let lastDist = 0;
    for (const pt of deduped) {
      if (pt.distMeters === null || pt.distMeters < lastDist) {
        pt.distMeters = lastDist;
      } else {
        lastDist = pt.distMeters;
      }
    }
  }

  return deduped;
}

export interface ParsedGpxPayload {
  name: string | null;
  activityType: string | null;
  trackpoints: RawTcxTrackpoint[];
}

function parseXmlAttrNumber(attrs: string, name: string): number | null {
  const re = new RegExp(`\\b${name}\\s*=\\s*["']([^"']+)["']`, 'i');
  const match = attrs.match(re);
  if (!match || !match[1]) return null;
  const n = Number(match[1].trim());
  return Number.isFinite(n) ? n : null;
}

/**
 * Parsea un archivo GPX 1.1 (con soporte para extensiones Garmin `gpxtpx:hr` / `gpxtpx:cad`
 * con o sin prefijo de namespace) devolviendo nombre, tipo de actividad y trackpoints
 * cronológicos con distancia acumulada coherente.
 */
export function parseGpxPayload(rawXml: string): ParsedGpxPayload {
  const xml = rawXml.trim();
  if (!xml) return { name: null, activityType: null, trackpoints: [] };

  const trkBlock = extractXmlTagText(xml, 'trk') ?? '';
  const metaBlock = extractXmlTagText(xml, 'metadata') ?? '';
  const name =
    extractXmlTagText(trkBlock, 'name') ??
    extractXmlTagText(metaBlock, 'name') ??
    null;
  const activityType = extractXmlTagText(trkBlock, 'type') ?? null;

  const trkptRe = /<(?:[\w-]+:)?trkpt\b([^>]*)(?:\/>|>([\s\S]*?)<\/(?:[\w-]+:)?trkpt>)/gi;
  const points: RawTcxTrackpoint[] = [];
  let match: RegExpExecArray | null;

  while ((match = trkptRe.exec(xml)) !== null) {
    const attrs = match[1] ?? '';
    const block = match[2] ?? '';

    const timeStr = extractXmlTagText(block, 'time');
    if (!timeStr) continue;
    const timeMs = Date.parse(timeStr);
    if (!Number.isFinite(timeMs) || timeMs < MIN_SAFE_EPOCH_MS || timeMs > MAX_SAFE_EPOCH_MS) {
      continue;
    }

    const rawLat = parseXmlAttrNumber(attrs, 'lat');
    const rawLon = parseXmlAttrNumber(attrs, 'lon');
    const validCoord = isValidCoordinatePair(rawLat, rawLon);
    const lat = validCoord ? round6(rawLat!) : null;
    const lon = validCoord ? round6(rawLon!) : null;

    const rawAlt = extractXmlNumber(block, 'ele');
    const altMeters = rawAlt !== null && rawAlt >= -500 && rawAlt <= 9000 ? round1(rawAlt) : null;

    const rawHr = extractXmlNumber(block, 'hr');
    const hrBpm = rawHr !== null && rawHr >= 30 && rawHr <= 240 ? Math.round(rawHr) : null;

    const rawCad = extractXmlNumber(block, 'cad');
    const cadenceSpm = rawCad !== null && rawCad > 0 && rawCad <= 260 ? Math.round(rawCad) : null;

    points.push({
      timeMs,
      lat,
      lon,
      altMeters,
      distMeters: null,
      hrBpm,
      cadenceSpm,
    });
  }

  points.sort((a, b) => a.timeMs - b.timeMs);

  const deduped: RawTcxTrackpoint[] = [];
  for (const pt of points) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.timeMs === pt.timeMs) {
      prev.lat = prev.lat ?? pt.lat;
      prev.lon = prev.lon ?? pt.lon;
      prev.altMeters = prev.altMeters ?? pt.altMeters;
      prev.hrBpm = prev.hrBpm ?? pt.hrBpm;
      prev.cadenceSpm = prev.cadenceSpm ?? pt.cadenceSpm;
      continue;
    }
    deduped.push(pt);
  }

  let accDist = 0;
  let lastGps: RawTcxTrackpoint | null = null;
  for (const pt of deduped) {
    if (pt.lat !== null && pt.lon !== null) {
      if (lastGps && lastGps.lat !== null && lastGps.lon !== null) {
        const stepMeters = haversineMeters(lastGps.lat, lastGps.lon, pt.lat, pt.lon);
        const dtSec = Math.max(0.5, (pt.timeMs - lastGps.timeMs) / 1000);
        const speedMps = stepMeters / dtSec;
        if (speedMps > 25) {
          pt.lat = null;
          pt.lon = null;
        } else if (stepMeters >= 0.5) {
          accDist += stepMeters;
          lastGps = pt;
        }
      } else {
        lastGps = pt;
      }
    }
    pt.distMeters = round1(accDist);
  }

  return { name, activityType, trackpoints: deduped };
}


export function buildWorkoutGpxXml(
  workout: Pick<FitnessWorkoutDTO, 'name' | 'dateIso' | 'startedAt' | 'activityKind'>,
  telemetry: Pick<WorkoutTelemetryResponseDTO, 'series' | 'placeLabel'>
): string {
  const gpsPoints = telemetry.series.filter(
    (p) =>
      p.lat !== null &&
      p.lon !== null &&
      Number.isFinite(p.lat) &&
      Number.isFinite(p.lon)
  );
  const trackName = telemetry.placeLabel
    ? `${workout.name} · ${telemetry.placeLabel}`
    : workout.name;
  const startIso = safeIsoFromUnixSec(workout.startedAt);

  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="Petao" xmlns="http://www.topografix.com/GPX/1/1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1">',
    '  <metadata>',
    `    <name>${escapeXml(trackName)}</name>`,
    `    <time>${startIso}</time>`,
    '  </metadata>',
    '  <trk>',
    `    <name>${escapeXml(trackName)}</name>`,
    `    <type>${escapeXml(workout.activityKind)}</type>`,
    '    <trkseg>',
  ];

  for (const p of gpsPoints) {
    const safeTSec = Number.isFinite(p.tSec) ? p.tSec : 0;
    const ptTime = safeIsoFromUnixSec(workout.startedAt + safeTSec);
    lines.push(`      <trkpt lat="${p.lat!.toFixed(6)}" lon="${p.lon!.toFixed(6)}">`);
    if (p.altMeters !== null && Number.isFinite(p.altMeters)) {
      lines.push(`        <ele>${p.altMeters.toFixed(1)}</ele>`);
    }
    lines.push(`        <time>${ptTime}</time>`);
    if (
      (p.hrBpm !== null && Number.isFinite(p.hrBpm)) ||
      (p.cadenceSpm !== null && Number.isFinite(p.cadenceSpm))
    ) {
      lines.push('        <extensions>');
      lines.push('          <gpxtpx:TrackPointExtension>');
      if (p.hrBpm !== null && Number.isFinite(p.hrBpm)) {
        lines.push(`            <gpxtpx:hr>${Math.round(p.hrBpm)}</gpxtpx:hr>`);
      }
      if (p.cadenceSpm !== null && Number.isFinite(p.cadenceSpm)) {
        lines.push(`            <gpxtpx:cad>${Math.min(254, Math.max(0, Math.round(p.cadenceSpm)))}</gpxtpx:cad>`);
      }
      lines.push('          </gpxtpx:TrackPointExtension>');
      lines.push('        </extensions>');
    }
    lines.push('      </trkpt>');
  }

  lines.push('    </trkseg>', '  </trk>', '</gpx>');
  return lines.join('\n');
}

/**
 * Genera un archivo TCX v2 descargable compatible con Garmin, Strava y otras herramientas de ruta.
 */
export function buildWorkoutTcxXml(
  workout: Pick<
    FitnessWorkoutDTO,
    'name' | 'startedAt' | 'durationMinutes' | 'distanceMeters' | 'caloriesKcal' | 'activityKind'
  >,
  telemetry: Pick<WorkoutTelemetryResponseDTO, 'series' | 'summary'>
): string {
  const sport =
    workout.activityKind === 'walking'
      ? 'Other'
      : /corr|carrera|run/i.test(workout.name)
        ? 'Running'
        : /bici|cicli|bike|mtb/i.test(workout.name)
          ? 'Biking'
          : 'Other';
  const startIso = safeIsoFromUnixSec(workout.startedAt);
  const lastTSec = telemetry.series.length > 0 ? telemetry.series[telemetry.series.length - 1]!.tSec : 0;
  const totalTimeSec =
    telemetry.series.length > 0 && Number.isFinite(lastTSec)
      ? Math.max(60, lastTSec)
      : Math.max(60, (Number.isFinite(workout.durationMinutes) ? workout.durationMinutes : 1) * 60);
  const rawTotalDist =
    workout.distanceMeters ??
    telemetry.series[telemetry.series.length - 1]?.distMeters ??
    0;
  const totalDistMeters = Number.isFinite(rawTotalDist) && rawTotalDist >= 0 ? rawTotalDist : 0;

  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2">',
    '  <Activities>',
    `    <Activity Sport="${sport}">`,
    `      <Id>${startIso}</Id>`,
    `      <Lap StartTime="${startIso}">`,
    `        <TotalTimeSeconds>${totalTimeSec}</TotalTimeSeconds>`,
    `        <DistanceMeters>${totalDistMeters.toFixed(1)}</DistanceMeters>`,
    `        <Calories>${Math.max(0, Math.round(workout.caloriesKcal ?? 0))}</Calories>`,
    '        <Intensity>Active</Intensity>',
    '        <TriggerMethod>Manual</TriggerMethod>',
    '        <Track>',
  ];

  for (const p of telemetry.series) {
    const safeTSec = Number.isFinite(p.tSec) ? p.tSec : 0;
    const ptTime = safeIsoFromUnixSec(workout.startedAt + safeTSec);
    lines.push('          <Trackpoint>');
    lines.push(`            <Time>${ptTime}</Time>`);
    if (
      p.lat !== null &&
      p.lon !== null &&
      Number.isFinite(p.lat) &&
      Number.isFinite(p.lon)
    ) {
      lines.push('            <Position>');
      lines.push(`              <LatitudeDegrees>${p.lat.toFixed(6)}</LatitudeDegrees>`);
      lines.push(`              <LongitudeDegrees>${p.lon.toFixed(6)}</LongitudeDegrees>`);
      lines.push('            </Position>');
    }
    if (p.altMeters !== null && Number.isFinite(p.altMeters)) {
      lines.push(`            <AltitudeMeters>${p.altMeters.toFixed(1)}</AltitudeMeters>`);
    }
    if (p.distMeters !== null && Number.isFinite(p.distMeters) && p.distMeters >= 0) {
      lines.push(`            <DistanceMeters>${p.distMeters.toFixed(1)}</DistanceMeters>`);
    }
    if (p.hrBpm !== null && Number.isFinite(p.hrBpm)) {
      lines.push('            <HeartRateBpm>');
      lines.push(`              <Value>${Math.round(p.hrBpm)}</Value>`);
      lines.push('            </HeartRateBpm>');
    }
    if (p.cadenceSpm !== null && Number.isFinite(p.cadenceSpm)) {
      lines.push(`            <Cadence>${Math.min(254, Math.max(0, Math.round(p.cadenceSpm)))}</Cadence>`);
    }
    lines.push('          </Trackpoint>');
  }

  lines.push(
    '        </Track>',
    '      </Lap>',
    `      <Notes>${escapeXml(workout.name)}</Notes>`,
    '    </Activity>',
    '  </Activities>',
    '</TrainingCenterDatabase>'
  );
  return lines.join('\n');
}

