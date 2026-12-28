// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { SettingsDTO } from '../src/shared/types.js';
import { AuthPage } from '../src/client/pages/AuthPage.js';
import { RegionalSettingsSection } from '../src/client/components/settings/RegionalSettingsSection.js';
import { ToastProvider } from '../src/client/components/Toast.js';
import { DateInput } from '../src/client/components/DateInput.js';
import {
  ensureLocaleLoaded,
  resetUiPrefsForTests,
  setUiPrefs,
} from '../src/client/i18n/index.js';

afterEach(() => {
  cleanup();
  resetUiPrefsForTests();
  vi.restoreAllMocks();
});

const baseSettings = {
  username: 'admin',
  locale: 'es',
  dateFormat: 'dd/mm/yyyy',
  timeFormat: '24h',
  healthModuleEnabled: false,
} as SettingsDTO;

describe('UI i18n & regional prefs flows', () => {
  it('AuthPage cambia reactivamente entre ES y EN y actualiza documentElement.lang', async () => {
    await ensureLocaleLoaded('en');
    render(<AuthPage setupRequired={false} username="admin" onSuccess={() => {}} />);

    expect(screen.getByRole('button', { name: 'Entrar' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'EN' }));

    await waitFor(() => {
      expect(document.documentElement.lang).toBe('en');
      expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
    });
  });

  it('RegionalSettingsSection persiste cambios independientes con view-prefs y actualiza vista previa', async () => {
    await ensureLocaleLoaded('en');
    const calls: Array<{ url: string; body: unknown; kind: string | null }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const headers = new Headers(init?.headers);
      calls.push({
        url,
        body: init?.body ? JSON.parse(String(init.body)) : null,
        kind: headers.get('X-Petao-Mutation-Kind'),
      });
      return new Response(
        JSON.stringify({
          ...baseSettings,
          locale: 'en',
          dateFormat: 'mm/dd/yyyy',
          timeFormat: '12h',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <ToastProvider>
          <MemoryRouter>
            <RegionalSettingsSection settings={baseSettings} />
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>
    );

    fireEvent.change(screen.getByLabelText('Idioma de la interfaz'), { target: { value: 'en' } });
    fireEvent.change(screen.getByLabelText('Date format'), { target: { value: 'mm/dd/yyyy' } });
    fireEvent.change(screen.getByLabelText('Time format'), { target: { value: '12h' } });

    await waitFor(() => {
      expect(screen.getByText(/Preview: 12\/24\/2026 · 9:30 PM/)).toBeTruthy();
    });

    expect(calls.length).toBeGreaterThanOrEqual(3);
    expect(calls.every((c) => c.kind === 'view-prefs')).toBe(true);
  });

  it('DateInput se re-sincroniza en caliente al cambiar dateFormat', async () => {
    const onChange = vi.fn();
    render(<DateInput value="2026-12-24" onChange={onChange} ariaLabel="Fecha nacimiento" />);

    const input = screen.getByLabelText('Fecha nacimiento') as HTMLInputElement;
    expect(input.value).toBe('24/12/2026');

    setUiPrefs({ dateFormat: 'mm/dd/yyyy' });

    await waitFor(() => {
      expect(input.value).toBe('12/24/2026');
      expect(input.validationMessage).toBe('');
    });
  });
});
