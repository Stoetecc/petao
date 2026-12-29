// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { wrapLines as wrapPosterLines } from '../src/client/components/wrapped/WrappedPosterCanvas.js';
import {
  renderWrappedRpgCardBlob,
  wrapLines as wrapRpgLines,
} from '../src/client/components/wrapped/WrappedRpgCardCanvas.js';
import { WrappedPage } from '../src/client/pages/WrappedPage.js';
import { ToastProvider } from '../src/client/components/Toast.js';

function makeMockCtx(charWidth = 10) {
  return {
    measureText: (txt: string) => ({ width: txt.length * charWidth }),
  } as unknown as CanvasRenderingContext2D;
}

describe('Wrapped UI & Canvas regressions', () => {
  it('wrapLines trunca una palabra sobredimensionada seguida de otra palabra en línea intermedia', () => {
    const ctx = makeMockCtx(10); // maxWidth 100 => ~10 chars
    const posterLines = wrapPosterLines(ctx, 'SUPERPALABRALARGUISIMA hola mundo', 100, 3);
    const rpgLines = wrapRpgLines(ctx, 'SUPERPALABRALARGUISIMA hola mundo', 100, 3);

    expect(posterLines[0]!.length * 10).toBeLessThanOrEqual(100);
    expect(posterLines[0]!.endsWith('…')).toBe(true);
    expect(rpgLines[0]!.length * 10).toBeLessThanOrEqual(100);
    expect(rpgLines[0]!.endsWith('…')).toBe(true);
  });

  it('WrappedRpgCardCanvas mantiene margen vertical >= 24px sobre el footer con título y grito de 2 líneas', async () => {
    const drawnBoxes: Array<{ y: number; h: number }> = [];
    let currentY = 0;
    const footerTexts: Array<{ text: string; y: number }> = [];

    const ctxMock = {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      font: '600 22px system-ui',
      textAlign: 'left',
      textBaseline: 'top',
      measureText: (t: string) => ({ width: t.length * 14 }),
      createRadialGradient: () => ({ addColorStop: () => {} }),
      fillRect: () => {},
      beginPath: () => {},
      moveTo: (_x: number, y: number) => {
        currentY = y;
      },
      lineTo: () => {},
      quadraticCurveTo: (_cx: number, _cy: number, _x: number, y: number) => {
        if (y > currentY) drawnBoxes.push({ y: currentY, h: y - currentY });
      },
      closePath: () => {},
      fill: () => {},
      stroke: () => {},
      fillText: (text: string, _x: number, y: number) => {
        if (text.startsWith('PETAO WRAPPED')) footerTexts.push({ text, y });
      },
    };

    const origCreate = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      if (tag === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext: () => ctxMock,
          toBlob: (cb: (b: Blob | null) => void) => cb(new Blob(['ok'], { type: 'image/png' })),
        } as unknown as HTMLCanvasElement;
      }
      return origCreate(tag);
    });

    await renderWrappedRpgCardBlob(
      {
        source: 'llm',
        model: 'test',
        characterClass: 'Guerrero de Hierro y Pared',
        title: 'TITULO EPICO MUY LARGO QUE OCUPA DOS LINEAS COMPLETAS EN LA CARTA',
        rarity: 'legendario',
        battleCry:
          'Un grito de guerra extremadamente largo pensado para ocupar exactamente dos líneas en el lienzo',
        weaponName: 'Barra',
        weaponNote: 'Siempre cargada',
        relicName: 'Magnesio',
        relicNote: 'Nunca falla',
        passiveBuffTitle: 'Constancia',
        passiveBuffText: 'Entrenar incluso los días flojos.',
        kryptoniteTitle: 'Sueño corto',
        kryptoniteText: 'Menos de 6 horas baja la HRV.',
        epicLore: 'Lore',
        dmRoast: 'Roast',
      },
      { str: 90, dex: 80, con: 75, sta: 85, wis: 70, brd: 65 },
      2026,
      'es'
    );

    vi.restoreAllMocks();

    const footerY = footerTexts[0]!.y;
    const effectBoxYs = drawnBoxes.filter((b) => b.h >= 117 && b.h <= 119).map((b) => b.y + b.h);
    const kryptoniteBottom = Math.max(...effectBoxYs);
    expect(footerY - kryptoniteBottom).toBeGreaterThanOrEqual(24);
  });

  it('/wrapped espera a que resuelva statusQ antes de pedir /api/wrapped/:year en enero', async () => {
    const requestedUrls: string[] = [];
    let resolveStatus!: () => void;
    const statusPromise = new Promise<Response>((resolve) => {
      resolveStatus = () =>
        resolve(
          new Response(
            JSON.stringify({
              currentYear: 2027,
              showNewYearBanner: true,
              bannerTargetYear: 2026,
              availableYears: [2026],
              snapshots: [],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        );
    });

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url === '/api/wrapped') return statusPromise;
      return Promise.resolve(new Response(JSON.stringify({ error: 'stop' }), { status: 404 }));
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <ToastProvider>
          <MemoryRouter initialEntries={['/wrapped']}>
            <Routes>
              <Route path="/wrapped" element={<WrappedPage />} />
            </Routes>
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>
    );

    await waitFor(() => expect(requestedUrls).toEqual(['/api/wrapped']));
    expect(requestedUrls).not.toContain('/api/wrapped/2027?useLlm=1');

    resolveStatus();
    await waitFor(() => expect(requestedUrls).toContain('/api/wrapped/2026?useLlm=1'));
    expect(requestedUrls).not.toContain('/api/wrapped/2027?useLlm=1');

    fetchSpy.mockRestore();
  });
});
