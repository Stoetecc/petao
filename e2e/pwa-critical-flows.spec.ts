import { expect, test, type BrowserContext, type Page } from '@playwright/test';

const E2E_PASSWORD = process.env.PETAO_E2E_PASSWORD || 'e2e-test-password';

interface TelemetryGuard {
  pageErrors: string[];
  cspViolations: string[];
}

async function attachGuards(page: Page): Promise<TelemetryGuard> {
  const pageErrors: string[] = [];
  const cspViolations: string[] = [];

  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });

  await page.addInitScript(() => {
    const win = window as unknown as { __petaoCspViolations?: string[] };
    win.__petaoCspViolations = [];
    document.addEventListener('securitypolicyviolation', (ev) => {
      win.__petaoCspViolations?.push(
        `${ev.violatedDirective} -> ${ev.blockedURI || ev.documentURI}`
      );
    });
  });

  return { pageErrors, cspViolations };
}

async function collectCspViolations(page: Page, guard: TelemetryGuard): Promise<string[]> {
  const fromPage = await page.evaluate(() => {
    const win = window as unknown as { __petaoCspViolations?: string[] };
    return win.__petaoCspViolations ?? [];
  });
  return [...guard.cspViolations, ...fromPage];
}

async function login(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Contraseña').fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('button', { name: 'Entreno libre', exact: true })).toBeVisible({
    timeout: 15_000,
  });
}

async function ensureServiceWorkerControlling(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  const hasController = await page.evaluate(() => Boolean(navigator.serviceWorker.controller));
  if (!hasController) {
    await page.reload({ waitUntil: 'networkidle' });
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
  }
  await expect
    .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)), {
      timeout: 10_000,
    })
    .toBe(true);
}

test.describe.serial('E2E PWA sobre build real de producción (360×800)', () => {
  test('1. Guardia global de CSP, errores JS y cero overflow horizontal en móvil 360px', async ({
    page,
  }) => {
    const guard = await attachGuards(page);
    await login(page);

    const routes = ['/', '/routines', '/routes', '/body', '/coach', '/wrapped', '/settings'];
    for (const route of routes) {
      await page.goto(route, { waitUntil: 'networkidle' });
      await page.waitForTimeout(250);

      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(
        overflow.scrollWidth,
        `Overflow horizontal detectado en ${route}: scrollWidth=${overflow.scrollWidth} > innerWidth=${overflow.innerWidth}`
      ).toBeLessThanOrEqual(overflow.innerWidth);

      const csp = await collectCspViolations(page, guard);
      expect(csp, `Violaciones CSP en ${route}`).toEqual([]);
      expect(guard.pageErrors, `Errores JS en ${route}`).toEqual([]);
    }
  });

  test('2. Creación de ejercicio en /routines y cierre de <dialog> nativo con Escape', async ({
    page,
  }) => {
    const guard = await attachGuards(page);
    await login(page);

    await page.goto('/routines', { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Nuevo ejercicio' }).click();
    await page.getByPlaceholder('Nombre del ejercicio (ej. Press banca)').fill('Press Banca E2E');
    await page.getByRole('button', { name: 'Crear', exact: true }).click();
    await expect(page.getByText('Ejercicio creado')).toBeVisible();

    // Verificar persistencia tras recarga completa
    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.getByText('Press Banca E2E')).toBeVisible();

    // Comprobar <dialog> nativo real (showModal + Escape) en la vista de sesión activa
    await page.goto('/', { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Entreno libre', exact: true }).click();
    await page.getByRole('button', { name: 'Añadir ejercicio a la sesión...' }).click();
    const dialog = page.locator('dialog[open]');
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    // Descartar borrador para dejar el entorno limpio al test offline
    page.once('dialog', (d) => d.accept());
    await page.getByRole('button', { name: /Descartar/i }).click();

    const csp = await collectCspViolations(page, guard);
    expect(csp).toEqual([]);
    expect(guard.pageErrors).toEqual([]);
  });

  test('3. Supervivencia PWA offline: SW + recarga en frío + cola IndexedDB + reconexión', async ({
    browser,
    baseURL,
  }) => {
    const context: BrowserContext = await browser.newContext({
      baseURL,
      viewport: { width: 360, height: 800 },
      isMobile: true,
      hasTouch: true,
      locale: 'es-ES',
      timezoneId: 'Europe/Madrid',
      serviceWorkers: 'allow',
    });

    try {
      const page = await context.newPage();
      const guard = await attachGuards(page);
      await login(page);
      await ensureServiceWorkerControlling(page);

      // Calentar la caché SWR de overview/rutinas antes de cortar la red
      await page.waitForTimeout(300);

      // Cortar la red completamente y recargar en frío
      await context.setOffline(true);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect(page.getByRole('button', { name: 'Entreno libre', exact: true })).toBeVisible({
        timeout: 15_000,
      });

      // Iniciar entreno libre offline, añadir ejercicio creado en el test 2 y completar serie 1
      await page.getByRole('button', { name: 'Entreno libre', exact: true }).click();
      await page.getByRole('button', { name: 'Añadir ejercicio a la sesión...' }).click();
      const modal = page.locator('dialog[open]');
      await expect(modal).toBeVisible();
      await modal.getByRole('button', { name: /Press Banca E2E/i }).click();
      await expect(modal).toBeHidden();

      await page
        .getByRole('combobox', { name: /Tipo de equipamiento para Press Banca E2E/i })
        .selectOption('barbell');
      await page.getByRole('textbox', { name: 'Peso en kg serie 1' }).fill('80');
      await page.getByRole('button', { name: 'Completar serie 1' }).click();
      await page.getByRole('button', { name: 'Finalizar y guardar entreno' }).click();

      await expect(page.getByText(/Sesiones en cola offline \(1\)/i)).toBeVisible();

      // Cerrar pestaña y reabrir en frío SIGUIENDO offline (hidratación real desde IndexedDB)
      await page.close();
      const page2 = await context.newPage();
      const guard2 = await attachGuards(page2);
      await page2.goto('/', { waitUntil: 'domcontentloaded' });
      await expect(page2.getByText(/Sesiones en cola offline \(1\)/i)).toBeVisible({
        timeout: 15_000,
      });

      // Restaurar red y verificar sincronización única al servidor
      await context.setOffline(false);
      await page2.evaluate(() => window.dispatchEvent(new Event('online')));
      await expect(page2.getByText(/Sesiones en cola offline/i)).toBeHidden({
        timeout: 15_000,
      });

      const workoutsJson = await page2.evaluate(async () => {
        const res = await fetch('/api/fitness/workouts?limit=20');
        return (await res.json()) as { items?: Array<{ name: string; id: number }> };
      });
      const items = workoutsJson.items ?? [];
      expect(items.length).toBe(1);

      expect(await collectCspViolations(page2, guard2)).toEqual([]);
      expect(guard.pageErrors).toEqual([]);
      expect(guard2.pageErrors).toEqual([]);
    } finally {
      await context.close();
    }
  });

  test('4. Cambio dinámico ES ↔ EN y descarga de exportación JSON sin bloqueo CSP', async ({
    page,
  }) => {
    const guard = await attachGuards(page);
    await login(page);

    await page.goto('/settings', { waitUntil: 'networkidle' });

    // Descarga real de exportación JSON verificando ausencia de violaciones CSP
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('link', { name: 'JSON completo' }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/\.json$/i);

    // Cambiar idioma a inglés (carga diferida del chunk en.json)
    await page.locator('#settings-locale').selectOption('en');
    await expect(page.getByRole('link', { name: 'Settings' })).toBeVisible({ timeout: 10_000 });

    // Restaurar idioma a español para dejar estado limpio
    await page.locator('#settings-locale').selectOption('es');
    await expect(page.getByRole('link', { name: 'Ajustes' })).toBeVisible({ timeout: 10_000 });

    const csp = await collectCspViolations(page, guard);
    expect(csp).toEqual([]);
    expect(guard.pageErrors).toEqual([]);
  });

  test('5. Importación GPX en /routes y vista /wrapped a 360×800 sin errores', async ({
    page,
  }) => {
    const guard = await attachGuards(page);
    await login(page);

    await page.goto('/routes', { waitUntil: 'networkidle' });
    const gpxSample = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<gpx version="1.1" creator="E2E">',
      '  <trk><name>Parque E2E</name><type>running</type><trkseg>',
      '    <trkpt lat="40.4168" lon="-3.7038"><ele>650</ele><time>2026-12-28T08:00:00Z</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>140</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions></trkpt>',
      '    <trkpt lat="40.4190" lon="-3.7020"><ele>658</ele><time>2026-12-28T08:03:00Z</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>148</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions></trkpt>',
      '    <trkpt lat="40.4220" lon="-3.7000"><ele>665</ele><time>2026-12-28T08:06:00Z</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>152</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions></trkpt>',
      '  </trkseg></trk>',
      '</gpx>',
    ].join('\n');

    const fileInput = page.locator('input[type="file"][accept*=".gpx"]');
    await fileInput.setInputFiles({
      name: 'parque-e2e.gpx',
      mimeType: 'application/gpx+xml',
      buffer: Buffer.from(gpxSample, 'utf-8'),
    });

    await expect(page.getByText(/Ruta importada: Parque E2E/i)).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText('Parque E2E').first()).toBeVisible({ timeout: 10_000 });

    const overflowRoutes = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(overflowRoutes.scrollWidth).toBeLessThanOrEqual(overflowRoutes.innerWidth);

    await page.goto('/wrapped', { waitUntil: 'networkidle' });
    const overflowWrapped = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(overflowWrapped.scrollWidth).toBeLessThanOrEqual(overflowWrapped.innerWidth);

    const csp = await collectCspViolations(page, guard);
    expect(csp).toEqual([]);
    expect(guard.pageErrors).toEqual([]);
  });
});
