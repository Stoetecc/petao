import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Compass, LocateFixed, MapPin, Maximize2, Minimize2, Minus, Plus } from 'lucide-react';
import type { WorkoutRouteBboxDTO, WorkoutTelemetryPointDTO } from '../../../shared/types.js';
import { formatPace } from '../../lib/fitness-constants.js';
import { useI18n } from '../../i18n/index.js';
import {
  ALT_STOPS,
  DEFAULT_HEIGHT,
  HR_STOPS,
  MAX_ZOOM,
  MIN_ZOOM,
  PACE_STOPS,
  TALL_HEIGHT,
  TILE_SIZE,
  computeRouteMarkers,
  computeRouteMetricRanges,
  formatDurationMmSs,
  getTileUrl,
  latToWorldY,
  lerpColor,
  lonToWorldX,
  pickInitialZoom,
  pickScaleBar,
  type MapLayerMode,
  type RouteColorMode,
} from './workout-route-map-math.js';

interface WorkoutRouteMapProps {
  bbox: WorkoutRouteBboxDTO;
  series: WorkoutTelemetryPointDTO[];
  placeLabel: string | null;
  activeIndex: number | null;
  onActiveIndexChange?: (idx: number | null) => void;
  cartoApiKey?: string;
  defaultTall?: boolean;
  disableHoverScrub?: boolean;
}

export function WorkoutRouteMap({
  bbox,
  series,
  placeLabel,
  activeIndex,
  onActiveIndexChange,
  cartoApiKey,
  defaultTall = false,
  disableHoverScrub = false,
}: WorkoutRouteMapProps) {
  const { t } = useI18n();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [isTall, setIsTall] = useState(defaultTall);
  const targetHeight = isTall ? TALL_HEIGHT : DEFAULT_HEIGHT;
  const [size, setSize] = useState({ width: 640, height: targetHeight });
  const [layer, setLayer] = useState<MapLayerMode>('dark');
  const [colorMode, setColorMode] = useState<RouteColorMode>('hr');
  const [tileErrors, setTileErrors] = useState(0);

  const centerLatInit = (bbox.minLat + bbox.maxLat) / 2;
  const centerLonInit = (bbox.minLon + bbox.maxLon) / 2;

  const [zoom, setZoom] = useState(() => pickInitialZoom(bbox, 640, targetHeight));
  const [center, setCenter] = useState({ lat: centerLatInit, lon: centerLonInit });
  const userMovedRef = useRef(false);
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const pinchStartRef = useRef<{ dist: number; zoom: number } | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startWorldX: number;
    startWorldY: number;
  } | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      const w = Math.max(240, Math.round(rect.width));
      setSize((prev) => {
        if (Math.abs(prev.width - w) <= 4) return prev;
        if (!userMovedRef.current) {
          setZoom(pickInitialZoom(bbox, w, prev.height));
          setCenter({ lat: centerLatInit, lon: centerLonInit });
        }
        return { ...prev, width: w };
      });
    });
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bbox.minLat, bbox.maxLat, bbox.minLon, bbox.maxLon, centerLatInit, centerLonInit]);

  const recenter = () => {
    userMovedRef.current = false;
    setZoom(pickInitialZoom(bbox, size.width, size.height));
    setCenter({ lat: centerLatInit, lon: centerLonInit });
  };

  useEffect(() => {
    userMovedRef.current = false;
    setZoom(pickInitialZoom(bbox, size.width, size.height));
    setCenter({ lat: centerLatInit, lon: centerLonInit });
    setTileErrors(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bbox.minLat, bbox.maxLat, bbox.minLon, bbox.maxLon]);

  useEffect(() => {
    setSize((prev) => (prev.height === targetHeight ? prev : { ...prev, height: targetHeight }));
    if (!userMovedRef.current) {
      setZoom(pickInitialZoom(bbox, size.width, targetHeight));
      setCenter({ lat: centerLatInit, lon: centerLonInit });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetHeight]);

  useEffect(() => {
    setTileErrors(0);
  }, [cartoApiKey]);

  const gpsIndexed = useMemo(
    () =>
      series
        .map((p, idx) => ({ p, idx }))
        .filter(({ p }) => p.lat !== null && p.lon !== null),
    [series]
  );

  const ranges = useMemo(() => computeRouteMetricRanges(gpsIndexed), [gpsIndexed]);

  const effectiveColorMode: RouteColorMode = useMemo(() => {
    if (colorMode === 'hr' && ranges.hasHr) return 'hr';
    if (colorMode === 'pace' && ranges.hasPace) return 'pace';
    if (colorMode === 'altitude' && ranges.hasAlt) return 'altitude';
    if (ranges.hasHr) return 'hr';
    if (ranges.hasPace) return 'pace';
    if (ranges.hasAlt) return 'altitude';
    return 'hr';
  }, [colorMode, ranges.hasAlt, ranges.hasHr, ranges.hasPace]);

  const markers = useMemo(() => computeRouteMarkers(gpsIndexed), [gpsIndexed]);

  const worldCenterX = lonToWorldX(center.lon, zoom);
  const worldCenterY = latToWorldY(center.lat, zoom);
  const toScreen = (lat: number, lon: number) => ({
    x: lonToWorldX(lon, zoom) - worldCenterX + size.width / 2,
    y: latToWorldY(lat, zoom) - worldCenterY + size.height / 2,
  });

  // Tiles visibles
  const tiles = useMemo(() => {
    if (layer === 'radar') return [];
    const maxTileIdx = Math.pow(2, zoom) - 1;
    const minWorldX = worldCenterX - size.width / 2;
    const maxWorldX = worldCenterX + size.width / 2;
    const minWorldY = worldCenterY - size.height / 2;
    const maxWorldY = worldCenterY + size.height / 2;

    const minTx = Math.floor(minWorldX / TILE_SIZE);
    const maxTx = Math.floor(maxWorldX / TILE_SIZE);
    const minTy = Math.max(0, Math.floor(minWorldY / TILE_SIZE));
    const maxTy = Math.min(maxTileIdx, Math.floor(maxWorldY / TILE_SIZE));

    const out: Array<{ key: string; url: string; left: number; top: number }> = [];
    for (let ty = minTy; ty <= maxTy; ty += 1) {
      for (let tx = minTx; tx <= maxTx; tx += 1) {
        const wrappedX = ((tx % (maxTileIdx + 1)) + (maxTileIdx + 1)) % (maxTileIdx + 1);
        out.push({
          key: `${layer}-${zoom}-${tx}-${ty}`,
          url: getTileUrl(layer, zoom, wrappedX, ty, cartoApiKey),
          left: tx * TILE_SIZE - minWorldX,
          top: ty * TILE_SIZE - minWorldY,
        });
      }
    }
    return out;
  }, [layer, size.height, size.width, worldCenterX, worldCenterY, zoom, cartoApiKey]);

  const effectiveLayer: MapLayerMode = tileErrors > 3 && layer !== 'radar' ? 'radar' : layer;

  const polylineHalo = useMemo(
    () =>
      gpsIndexed
        .map(({ p }) => {
          const s = toScreen(p.lat!, p.lon!);
          return `${s.x.toFixed(1)},${s.y.toFixed(1)}`;
        })
        .join(' '),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [gpsIndexed, worldCenterX, worldCenterY, size.width, size.height, zoom]
  );

  const coloredSegments = useMemo(() => {
    const out: Array<{ d: string; color: string; key: number }> = [];
    for (let i = 1; i < gpsIndexed.length; i += 1) {
      const a = gpsIndexed[i - 1]!.p;
      const b = gpsIndexed[i]!.p;
      const sa = toScreen(a.lat!, a.lon!);
      const sb = toScreen(b.lat!, b.lon!);

      let color = '#38bdf8';
      if (effectiveColorMode === 'pace' && ranges.hasPace) {
        const v = b.paceSecPerKm ?? a.paceSecPerKm;
        if (v !== null) {
          const ratio = (v - ranges.pace[0]) / (ranges.pace[1] - ranges.pace[0]);
          color = lerpColor(ratio, PACE_STOPS);
        }
      } else if (effectiveColorMode === 'hr' && ranges.hasHr) {
        const v = b.hrBpm ?? a.hrBpm;
        if (v !== null) {
          const ratio = (v - ranges.hr[0]) / (ranges.hr[1] - ranges.hr[0]);
          color = lerpColor(ratio, HR_STOPS);
        }
      } else if (effectiveColorMode === 'altitude' && ranges.hasAlt) {
        const v = b.altMeters ?? a.altMeters;
        if (v !== null) {
          const ratio = (v - ranges.alt[0]) / (ranges.alt[1] - ranges.alt[0]);
          color = lerpColor(ratio, ALT_STOPS);
        }
      }

      out.push({
        key: i,
        d: `M${sa.x.toFixed(1)},${sa.y.toFixed(1)}L${sb.x.toFixed(1)},${sb.y.toFixed(1)}`,
        color,
      });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gpsIndexed, effectiveColorMode, ranges, worldCenterX, worldCenterY, size.width, size.height, zoom]);

  const startPos = gpsIndexed[0] ? toScreen(gpsIndexed[0].p.lat!, gpsIndexed[0].p.lon!) : null;
  const endPos =
    gpsIndexed.length > 1
      ? toScreen(
          gpsIndexed[gpsIndexed.length - 1]!.p.lat!,
          gpsIndexed[gpsIndexed.length - 1]!.p.lon!
        )
      : null;

  const activePoint =
    activeIndex !== null && series[activeIndex]?.lat != null && series[activeIndex]?.lon != null
      ? series[activeIndex]!
      : null;
  const activePos = activePoint ? toScreen(activePoint.lat!, activePoint.lon!) : null;

  const metersPerPx =
    (156_543.03392 * Math.cos((center.lat * Math.PI) / 180)) / Math.pow(2, zoom);
  const scaleBar = pickScaleBar(metersPerPx);

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement | null)?.closest('button')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 2) {
      const pts = [...pointersRef.current.values()];
      const dist = Math.hypot(pts[1]!.x - pts[0]!.x, pts[1]!.y - pts[0]!.y);
      pinchStartRef.current = { dist: Math.max(10, dist), zoom };
      dragRef.current = null;
      return;
    }

    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startWorldX: worldCenterX,
      startWorldY: worldCenterY,
    };
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (pointersRef.current.has(e.pointerId)) {
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (pointersRef.current.size === 2 && pinchStartRef.current) {
      const pts = [...pointersRef.current.values()];
      const dist = Math.hypot(pts[1]!.x - pts[0]!.x, pts[1]!.y - pts[0]!.y);
      const scale = dist / pinchStartRef.current.dist;
      const nextZoom = Math.max(
        MIN_ZOOM,
        Math.min(MAX_ZOOM, Math.round(pinchStartRef.current.zoom + Math.log2(scale)))
      );
      if (nextZoom !== zoom) {
        userMovedRef.current = true;
        setZoom(nextZoom);
      }
      return;
    }

    const drag = dragRef.current;
    if (drag && drag.pointerId === e.pointerId) {
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) {
        userMovedRef.current = true;
      }
      const nextWorldX = drag.startWorldX - dx;
      const nextWorldY = drag.startWorldY - dy;
      const worldSize = TILE_SIZE * Math.pow(2, zoom);
      const nextLon = (nextWorldX / worldSize) * 360 - 180;
      const n = Math.PI - (2 * Math.PI * nextWorldY) / worldSize;
      const nextLat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
      setCenter({
        lat: Math.max(-85, Math.min(85, nextLat)),
        lon: Math.max(-180, Math.min(180, nextLon)),
      });
      return;
    }

    if (disableHoverScrub || !onActiveIndexChange || !containerRef.current || gpsIndexed.length === 0) return;
    const rect = containerRef.current.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    let bestIdx: number | null = null;
    let bestDistSq = 28 * 28;
    for (const { p, idx } of gpsIndexed) {
      const sp = toScreen(p.lat!, p.lon!);
      const dSq = (sp.x - mx) * (sp.x - mx) + (sp.y - my) * (sp.y - my);
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestIdx = idx;
      }
    }
    if (bestIdx !== null) onActiveIndexChange(bestIdx);
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) {
      pinchStartRef.current = null;
    }
    if (dragRef.current && dragRef.current.pointerId === e.pointerId) {
      dragRef.current = null;
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    userMovedRef.current = true;
    setZoom((z) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z + (e.deltaY < 0 ? 1 : -1))));
  };

  const kmLabelStep =
    markers.kmMarkers.length > 35 && zoom <= 11
      ? 5
      : markers.kmMarkers.length > 15 && zoom <= 12
        ? 2
        : 1;
  const visibleKmMarkers = markers.kmMarkers.filter((m) => m.km % kmLabelStep === 0);

  const legendInfo = useMemo(() => {
    if (effectiveColorMode === 'hr' && ranges.hasHr) {
      return {
        gradient: 'linear-gradient(to right, rgb(56,189,248), rgb(16,185,129), rgb(245,158,11), rgb(244,63,94))',
        minLabel: `${Math.round(ranges.hr[0])}`,
        maxLabel: `${Math.round(ranges.hr[1])} bpm`,
      };
    }
    if (effectiveColorMode === 'pace' && ranges.hasPace) {
      return {
        gradient: 'linear-gradient(to right, rgb(16,185,129), rgb(56,189,248), rgb(245,158,11), rgb(244,63,94))',
        minLabel: formatPace(ranges.pace[0], { includeUnit: false }),
        maxLabel: formatPace(ranges.pace[1]),
      };
    }
    if (effectiveColorMode === 'altitude' && ranges.hasAlt) {
      return {
        gradient: 'linear-gradient(to right, rgb(34,211,238), rgb(139,92,246), rgb(245,158,11))',
        minLabel: `${Math.round(ranges.alt[0])}`,
        maxLabel: `${Math.round(ranges.alt[1])} m`,
      };
    }
    return null;
  }, [effectiveColorMode, ranges]);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-1.5">
          {placeLabel && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-500/15 border border-sky-500/30 text-sky-200 font-medium">
              <MapPin className="w-3 h-3 shrink-0" />
              {placeLabel}
            </span>
          )}
          <span className="text-zinc-500 tabular-nums">
            {t('map.area', {
              w: (bbox.spanEastWestMeters / 1000).toFixed(2),
              h: (bbox.spanNorthSouthMeters / 1000).toFixed(2),
            })}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex rounded-lg bg-zinc-950 border border-zinc-800 p-0.5">
            {(
              [
                ['hr', t('map.colorHr'), ranges.hasHr],
                ['pace', t('map.colorPace'), ranges.hasPace],
                ['altitude', t('map.colorAlt'), ranges.hasAlt],
              ] as const
            ).map(([k, lbl, enabled]) => (
              <button
                key={k}
                type="button"
                disabled={!enabled}
                onClick={() => setColorMode(k)}
                className={`px-2 py-0.5 rounded-md transition-colors ${
                  !enabled
                    ? 'text-zinc-600 cursor-not-allowed'
                    : effectiveColorMode === k
                      ? 'bg-zinc-800 text-zinc-100 font-medium cursor-pointer'
                      : 'text-zinc-400 hover:text-zinc-200 cursor-pointer'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

          <div className="inline-flex rounded-lg bg-zinc-950 border border-zinc-800 p-0.5">
            {(
              [
                ['dark', t('map.layerDark')],
                ['street', t('map.layerStreet')],
                ['radar', t('map.layerRadar')],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  setLayer(k);
                  if (k !== 'radar') setTileErrors(0);
                }}
                className={`px-2 py-0.5 rounded-md cursor-pointer ${
                  layer === k ? 'bg-zinc-800 text-zinc-100 font-medium' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div
        ref={containerRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onWheel={handleWheel}
        onPointerLeave={() => {
          if (!disableHoverScrub) onActiveIndexChange?.(null);
        }}
        style={{ height: size.height, touchAction: 'none' }}
        className="relative w-full overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950 select-none cursor-grab active:cursor-grabbing"
      >
        {/* Capa base de mapa o radar offline */}
        {effectiveLayer === 'radar' ? (
          <div
            className="absolute inset-0"
            style={{
              backgroundImage:
                'radial-gradient(circle at center, rgba(56,189,248,0.10) 0%, rgba(9,9,11,0.96) 72%), linear-gradient(to right, rgba(63,63,70,0.22) 1px, transparent 1px), linear-gradient(to bottom, rgba(63,63,70,0.22) 1px, transparent 1px)',
              backgroundSize: '100% 100%, 40px 40px, 40px 40px',
            }}
          />
        ) : (
          <div className="absolute inset-0 pointer-events-none">
            {tiles.map((t) => (
              <img
                key={t.key}
                src={t.url}
                alt=""
                draggable={false}
                onError={() => setTileErrors((c) => c + 1)}
                style={{
                  position: 'absolute',
                  left: t.left,
                  top: t.top,
                  width: TILE_SIZE,
                  height: TILE_SIZE,
                  filter: effectiveLayer === 'street' ? 'brightness(0.86) contrast(1.06)' : undefined,
                }}
              />
            ))}
          </div>
        )}

        {/* Trazado GPS y marcadores */}
        <svg
          width={size.width}
          height={size.height}
          className="absolute inset-0 pointer-events-none"
        >
          {polylineHalo && (
            <polyline
              points={polylineHalo}
              fill="none"
              stroke="rgba(9,9,11,0.82)"
              strokeWidth={7}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          )}
          {coloredSegments.map((seg) => (
            <path
              key={seg.key}
              d={seg.d}
              fill="none"
              stroke={seg.color}
              strokeWidth={3.5}
              strokeLinecap="round"
            />
          ))}

          {/* Hitos kilométricos */}
          {visibleKmMarkers.map((m) => {
            const sp = toScreen(m.lat, m.lon);
            return (
              <g key={`km-${m.km}`} transform={`translate(${sp.x},${sp.y})`}>
                <circle r={8} fill="#09090b" stroke="#a1a1aa" strokeWidth={1.25} />
                <text
                  textAnchor="middle"
                  dy="3.5"
                  fill="#f4f4f5"
                  fontSize="9"
                  fontWeight="700"
                >
                  {m.km}
                </text>
              </g>
            );
          })}

          {/* Cota máxima */}
          {markers.peakAltPoint && (
            (() => {
              const sp = toScreen(markers.peakAltPoint.lat, markers.peakAltPoint.lon);
              return (
                <g transform={`translate(${sp.x},${sp.y - 12})`}>
                  <polygon points="0,-6 6,5 -6,5" fill="#f59e0b" stroke="#09090b" strokeWidth={1} />
                </g>
              );
            })()
          )}

          {/* Inicio y Fin */}
          {startPos && (
            <g transform={`translate(${startPos.x},${startPos.y})`}>
              <circle r={6.5} fill="#10b981" stroke="#09090b" strokeWidth={2} />
            </g>
          )}
          {endPos && (
            <g transform={`translate(${endPos.x},${endPos.y})`}>
              <circle r={6.5} fill="#f4f4f5" stroke="#09090b" strokeWidth={2} />
              <circle r={2.5} fill="#f59e0b" />
            </g>
          )}

          {/* Cursor vivo sincronizado con la gráfica */}
          {activePos && (
            <g transform={`translate(${activePos.x},${activePos.y})`}>
              <circle r={11} fill="rgba(56,189,248,0.28)" />
              <circle r={5.5} fill="#38bdf8" stroke="#ffffff" strokeWidth={2} />
            </g>
          )}
        </svg>

        {/* Controles zoom y centrar */}
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute top-2.5 right-2.5 flex flex-col gap-1"
        >
          <button
            type="button"
            onClick={() => {
              userMovedRef.current = true;
              setZoom((z) => Math.min(MAX_ZOOM, z + 1));
            }}
            aria-label={t('map.zoomIn')}
            className="w-7 h-7 rounded-lg bg-zinc-950/90 hover:bg-zinc-900 border border-zinc-700/80 text-zinc-100 flex items-center justify-center cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              userMovedRef.current = true;
              setZoom((z) => Math.max(MIN_ZOOM, z - 1));
            }}
            aria-label={t('map.zoomOut')}
            className="w-7 h-7 rounded-lg bg-zinc-950/90 hover:bg-zinc-900 border border-zinc-700/80 text-zinc-100 flex items-center justify-center cursor-pointer"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={recenter}
            aria-label={t('map.recenter')}
            title={t('map.recenter')}
            className="w-7 h-7 rounded-lg bg-zinc-950/90 hover:bg-zinc-900 border border-zinc-700/80 text-sky-300 flex items-center justify-center cursor-pointer"
          >
            <LocateFixed className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setIsTall((prev) => !prev)}
            aria-label={isTall ? t('map.shrink') : t('map.expand')}
            title={isTall ? t('map.compact') : t('map.panorama')}
            className="w-7 h-7 rounded-lg bg-zinc-950/90 hover:bg-zinc-900 border border-zinc-700/80 text-zinc-200 flex items-center justify-center cursor-pointer"
          >
            {isTall ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
        </div>

        {/* Píldora flotante del punto activo */}
        {activePoint && (
          <div className="absolute top-2.5 left-2.5 max-w-[78%] px-2.5 py-1.5 rounded-lg bg-zinc-950/92 border border-sky-500/40 text-[11px] text-zinc-100 flex flex-wrap gap-x-2.5 gap-y-0.5 tabular-nums pointer-events-none">
            {activePoint.distMeters !== null && (
              <span className="font-semibold text-sky-300">
                {(activePoint.distMeters / 1000).toFixed(2)} km
              </span>
            )}
            <span className="text-zinc-400">{formatDurationMmSs(activePoint.tSec)}</span>
            {activePoint.hrBpm !== null && <span className="text-rose-300">{activePoint.hrBpm} bpm</span>}
            {activePoint.paceSecPerKm !== null && (
              <span className="text-emerald-300">{formatPace(activePoint.paceSecPerKm)}</span>
            )}
            {activePoint.altMeters !== null && (
              <span className="text-amber-300">{Math.round(activePoint.altMeters)} m</span>
            )}
            {activePoint.cadenceSpm !== null && (
              <span className="text-zinc-300">{activePoint.cadenceSpm} spm</span>
            )}
          </div>
        )}

        {/* Escala métrica + aviso offline + leyenda de color + atribución */}
        <div className="absolute bottom-2 left-2.5 flex items-center gap-2">
          <div className="px-1.5 py-0.5 rounded bg-zinc-950/85 border border-zinc-800 flex items-center gap-1.5 text-[10px] text-zinc-300 tabular-nums pointer-events-none">
            <span
              className="inline-block h-1 border-b border-l border-r border-zinc-200"
              style={{ width: scaleBar.widthPx }}
            />
            <span>{scaleBar.label}</span>
          </div>
          {effectiveLayer === 'radar' && (
            <span className="inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded bg-zinc-950/85 border border-zinc-800 text-[10px] text-zinc-400">
              <Compass className="w-3 h-3" />
              <span>{tileErrors > 3 && layer !== 'radar' ? t('map.offlineRadar') : t('map.vectorRadar')}</span>
              {tileErrors > 3 && layer !== 'radar' && (
                <button
                  type="button"
                  onClick={() => setTileErrors(0)}
                  className="text-sky-300 hover:text-sky-200 underline cursor-pointer"
                >
                  {t('map.retry')}
                </button>
              )}
            </span>
          )}
        </div>

        <div className="absolute bottom-1.5 right-2 flex flex-col items-end gap-1 pointer-events-none">
          {legendInfo && (
            <div className="flex items-center gap-1.5 px-1.5 py-0.5 rounded bg-zinc-950/85 border border-zinc-800 text-[9px] text-zinc-300 tabular-nums">
              <span>{legendInfo.minLabel}</span>
              <span
                className="inline-block w-14 h-1.5 rounded-full"
                style={{ background: legendInfo.gradient }}
              />
              <span>{legendInfo.maxLabel}</span>
            </div>
          )}
          {effectiveLayer !== 'radar' && (
            <span className="text-[9px] text-zinc-400/80 bg-zinc-950/70 px-1 rounded">
              © OpenStreetMap · © CARTO
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
