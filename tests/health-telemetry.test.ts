import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createPetaoApp, type PetaoContext } from '../src/server/app.js';
import { getTodayIsoMadrid, shiftDateIso } from '../src/server/utils/time.js';
import type { HealthDailyLogDTO, HealthTelemetryDTO } from '../src/shared/types.js';

const tempDirs: string[] = [];

function createTestContext(): PetaoContext {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-health-tel-'));
  tempDirs.push(dir);
  return createPetaoApp({
    configOverrides: {
      dataDir: dir,
      backupsDir: path.join(dir, 'backups'),
      dbPath: path.join(dir, 'petao.db'),
      initialPassword: 'test-password',
      isProduction: false,
    },
  });
}

async function loginCookie(ctx: PetaoContext): Promise<string> {
  const res = await ctx.app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'test-password' }),
  });
  expect(res.status).toBe(200);
  const cookie = res.headers.get('set-cookie');
  expect(cookie).toBeTruthy();
  return cookie!.split(';')[0]!;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Health Telemetry Lab (/api/fitness/health-telemetry)', () => {
  it('computes 30d ± 1σ bands, readiness breakdown, autonomic state and circadian jetlag across midnight', async () => {
    const ctx = createTestContext();
    try {
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie, 'Content-Type': 'application/json' };
      const todayIso = getTodayIsoMadrid(new Date(), ctx.config.timeZone);

      // Seed 14 days of consistent baseline logs
      for (let offset = 14; offset >= 1; offset -= 1) {
        const dIso = shiftDateIso(todayIso, -offset);
        const dt = new Date(`${dIso}T12:00:00Z`);
        const isWknd = dt.getUTCDay() === 0 || dt.getUTCDay() === 6;
        const bedClock = isWknd ? '00:40' : '23:30';
        const wakeClock = isWknd ? '08:40' : '07:10';
        const bedDate = bedClock === '00:40' ? dIso : shiftDateIso(dIso, -1);

        ctx.googleHealth.upsertDailyLog(
          {
            dateIso: dIso,
            steps: 8500 + (offset % 3) * 700,
            activeMinutes: 42,
            activeCaloriesKcal: 380,
            totalCaloriesKcal: 2350,
            sleepMinutes: 450,
            sleepDeepMinutes: 85,
            sleepRemMinutes: 95,
            sleepLightMinutes: 270,
            sleepAwakeMinutes: 25,
            sleepStartAt: `${bedDate}T${bedClock}:00`,
            sleepEndAt: `${dIso}T${wakeClock}:00`,
            restingHrBpm: 54 + (offset % 2),
            hrvMs: 60 + (offset % 3) * 2,
            spo2AvgPct: 97.5,
            respiratoryRateBrpm: 14.0,
            skinTempDeviationC: 0.05,
          },
          'google_health'
        );
      }

      // Today: supercompensation peak (high HRV, low RHR, good sleep)
      ctx.googleHealth.upsertDailyLog(
        {
          dateIso: todayIso,
          steps: 10500,
          activeMinutes: 65,
          activeCaloriesKcal: 540,
          sleepMinutes: 495,
          sleepDeepMinutes: 105,
          sleepRemMinutes: 110,
          sleepLightMinutes: 280,
          sleepAwakeMinutes: 15,
          sleepStartAt: `${shiftDateIso(todayIso, -1)}T23:20:00`,
          sleepEndAt: `${todayIso}T07:50:00`,
          restingHrBpm: 50,
          hrvMs: 74,
          spo2AvgPct: 98.2,
          respiratoryRateBrpm: 13.8,
          skinTempDeviationC: 0.0,
        },
        'google_health'
      );

      // Save manual biosensor override for an earlier day via POST /api/fitness/health-logs
      const manualDate = shiftDateIso(todayIso, -2);
      const postRes = await ctx.app.request('/api/fitness/health-logs', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          dateIso: manualDate,
          spo2AvgPct: 96.4,
          respiratoryRateBrpm: 14.5,
          skinTempDeviationC: 0.15,
        }),
      });
      expect(postRes.status).toBe(201);
      const savedManual = (await postRes.json()) as HealthDailyLogDTO;
      expect(savedManual.spo2AvgPct).toBe(96.4);
      expect(savedManual.respiratoryRateBrpm).toBe(14.5);
      expect(savedManual.skinTempDeviationC).toBe(0.15);

      const res = await ctx.app.request('/api/fitness/health-telemetry?days=30', { headers });
      expect(res.status).toBe(200);
      const tel = (await res.json()) as HealthTelemetryDTO;

      expect(tel.windowDays).toBe(30);
      expect(tel.series).toHaveLength(30);
      expect(tel.autonomicSnapshot.dateIso).toBe(todayIso);
      expect(tel.autonomicSnapshot.readiness.score).toBeGreaterThanOrEqual(75);
      expect(tel.autonomicSnapshot.readiness.breakdown.base).toBe(70);
      expect(tel.autonomicSnapshot.readiness.breakdown.hrvDeltaPts).toBeGreaterThan(0);
      expect(tel.autonomicSnapshot.autonomicState).toBe('supercompensation');
      expect(tel.autonomicSnapshot.nocturnalStrain.status).toBe('ok');

      const latestPt = tel.series.at(-1)!;
      expect(latestPt.dateIso).toBe(todayIso);
      expect(latestPt.hrvBandRange).not.toBeNull();
      expect(latestPt.hrvBandRange![0]).toBeLessThan(latestPt.hrvBandRange![1]);
      expect(latestPt.rhrBandRange).not.toBeNull();
      expect(latestPt.sleepEfficiencyPct).toBeGreaterThan(90);
      expect(latestPt.sleepSpanHours).not.toBeNull();
      // 23:20 -> ~23.33, 07:50 -> ~31.83
      expect(latestPt.sleepSpanHours![0]).toBeGreaterThan(23);
      expect(latestPt.sleepSpanHours![1]).toBeGreaterThan(31);

      expect(tel.circadianSummary.avgEfficiencyPct).toBeGreaterThan(90);
      expect(tel.circadianSummary.socialJetlagMinutes).not.toBeNull();
      expect(tel.circadianSummary.socialJetlagMinutes!).toBeGreaterThan(30);
      expect(tel.circadianSummary.regularityScore).not.toBeNull();
      // Sleep phases: deep/rem/light divide by asleep time (without awake), awake divides by in-bed time (with awake)
      // 14 days * (85, 95, 270, 25) + 1 day * (105, 110, 280, 15) => asleep=6795, awake=365, totalInBed=7160
      expect(tel.circadianSummary.deepPct).toBe(19.1);
      expect(tel.circadianSummary.remPct).toBe(21.2);
      expect(tel.circadianSummary.lightPct).toBe(59.7);
      expect(tel.circadianSummary.awakePct).toBe(5.1);
      expect(tel.heatmapDays.length).toBe(365);
    } finally {
      ctx.dbCtx.sqlite.close();
    }
  });

  it('detects systemic_strain when nocturnal respiratory rate and skin temp spike with autonomic fatigue', async () => {
    const ctx = createTestContext();
    try {
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie };
      const todayIso = getTodayIsoMadrid(new Date(), ctx.config.timeZone);

      for (let offset = 10; offset >= 1; offset -= 1) {
        ctx.googleHealth.upsertDailyLog(
          {
            dateIso: shiftDateIso(todayIso, -offset),
            sleepMinutes: 460,
            restingHrBpm: 54 + (offset % 2),
            hrvMs: 65 + (offset % 3),
            respiratoryRateBrpm: 14.0 + (offset % 2) * 0.2,
            skinTempDeviationC: 0.0,
            spo2AvgPct: 97.5,
          },
          'google_health'
        );
      }

      ctx.googleHealth.upsertDailyLog(
        {
          dateIso: todayIso,
          sleepMinutes: 360,
          restingHrBpm: 66,
          hrvMs: 38,
          respiratoryRateBrpm: 17.5,
          skinTempDeviationC: 0.8,
          spo2AvgPct: 95.5,
        },
        'google_health'
      );

      const res = await ctx.app.request('/api/fitness/health-telemetry?days=14', { headers });
      expect(res.status).toBe(200);
      const tel = (await res.json()) as HealthTelemetryDTO;

      expect(tel.autonomicSnapshot.nocturnalStrain.status).toBe('alert');
      expect(tel.autonomicSnapshot.autonomicState).toBe('systemic_strain');
      expect(tel.autonomicSnapshot.readiness.breakdown.strainPenaltyPts).toBeLessThan(0);
    } finally {
      ctx.dbCtx.sqlite.close();
    }
  });

  it('does not generate synthetic readiness for future heatmap days or past days without biometrics', async () => {
    const ctx = createTestContext();
    try {
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie };
      const todayIso = getTodayIsoMadrid(new Date(), ctx.config.timeZone);
      const currentYear = Number(todayIso.slice(0, 4));
      const gapDateIso = shiftDateIso(todayIso, -2);

      // Seed 10 days with sleep deficit so sleepDebt7dMin is non-null, leaving gapDateIso empty
      for (let offset = 10; offset >= 0; offset -= 1) {
        const dIso = shiftDateIso(todayIso, -offset);
        if (dIso === gapDateIso) continue;
        ctx.googleHealth.upsertDailyLog(
          {
            dateIso: dIso,
            sleepMinutes: 360,
            restingHrBpm: 55,
            hrvMs: 62,
          },
          'google_health'
        );
      }

      const res = await ctx.app.request(`/api/fitness/health-telemetry?year=${currentYear}`, {
        headers,
      });
      expect(res.status).toBe(200);
      const tel = (await res.json()) as HealthTelemetryDTO;

      const futureDays = tel.heatmapDays.filter((d) => d.dateIso > todayIso);
      for (const d of futureDays) {
        expect(d.readinessScore).toBeNull();
        expect(d.readinessLevel).toBe(0);
      }

      const gapDay = tel.heatmapDays.find((d) => d.dateIso === gapDateIso);
      if (gapDay) {
        expect(gapDay.readinessScore).toBeNull();
        expect(gapDay.readinessLevel).toBe(0);
      }

      const todayEntry = tel.heatmapDays.find((d) => d.dateIso === todayIso);
      expect(todayEntry).toBeDefined();
      expect(todayEntry!.readinessScore).not.toBeNull();
    } finally {
      ctx.dbCtx.sqlite.close();
    }
  });

  it('respects custom coachGoalSleepMinutes across 180..840 in goals and sleepDebt7dMinutes', async () => {
    const ctx = createTestContext();
    try {
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie, 'Content-Type': 'application/json' };
      const todayIso = getTodayIsoMadrid(new Date(), ctx.config.timeZone);

      for (let offset = 6; offset >= 0; offset -= 1) {
        ctx.googleHealth.upsertDailyLog(
          {
            dateIso: shiftDateIso(todayIso, -offset),
            sleepMinutes: 420,
          },
          'google_health'
        );
      }

      const lowGoalRes = await ctx.app.request('/api/settings', {
        method: 'PUT',
        headers,
        body: JSON.stringify({ coachGoalSleepMinutes: 210 }),
      });
      expect(lowGoalRes.status).toBe(200);

      const lowTelRes = await ctx.app.request('/api/fitness/health-telemetry?days=14', {
        headers,
      });
      expect(lowTelRes.status).toBe(200);
      const lowTel = (await lowTelRes.json()) as HealthTelemetryDTO;
      expect(lowTel.goals.sleepMinutes).toBe(210);
      expect(lowTel.circadianSummary.sleepDebt7dMinutes).toBe(0);

      const highGoalRes = await ctx.app.request('/api/settings', {
        method: 'PUT',
        headers,
        body: JSON.stringify({ coachGoalSleepMinutes: 780 }),
      });
      expect(highGoalRes.status).toBe(200);

      const highTelRes = await ctx.app.request('/api/fitness/health-telemetry?days=14', {
        headers,
      });
      expect(highTelRes.status).toBe(200);
      const highTel = (await highTelRes.json()) as HealthTelemetryDTO;
      expect(highTel.goals.sleepMinutes).toBe(780);
      expect(highTel.circadianSummary.sleepDebt7dMinutes).toBe((780 - 420) * 7);
    } finally {
      ctx.dbCtx.sqlite.close();
    }
  });

  it('requires >= 3 nights for sleepDebt7dMinutes and flags SpO2 < 94% even without 30d baseline', async () => {
    const ctx = createTestContext();
    try {
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie };
      const todayIso = getTodayIsoMadrid(new Date(), ctx.config.timeZone);

      ctx.googleHealth.upsertDailyLog(
        {
          dateIso: todayIso,
          sleepMinutes: 360,
          spo2AvgPct: 92.8,
        },
        'google_health'
      );

      const res = await ctx.app.request('/api/fitness/health-telemetry?days=14', { headers });
      expect(res.status).toBe(200);
      const tel = (await res.json()) as HealthTelemetryDTO;

      expect(tel.circadianSummary.sleepDebt7dMinutes).toBeNull();
      expect(tel.autonomicSnapshot.nocturnalStrain.status).toBe('watch');
      expect(tel.autonomicSnapshot.nocturnalStrain.triggeredMetrics.some((m) => m.includes('SpO₂'))).toBe(true);
      expect(tel.autonomicSnapshot.readiness.score).toBe(58);
      expect(tel.autonomicSnapshot.readiness.label).toBe('normal');
      expect(tel.autonomicSnapshot.readiness.breakdown.strainPenaltyPts).toBe(-12);
    } finally {
      ctx.dbCtx.sqlite.close();
    }
  });

  it('calibrates activeKcalLevel heatmap tiers using personal percentiles when >=14 closed days exist', async () => {
    const ctx = createTestContext();
    try {
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie };
      const todayIso = getTodayIsoMadrid(new Date(), ctx.config.timeZone);

      // Athlete with lower absolute watch active kcal (100..260 kcal), all below legacy 450/700 cutoffs
      for (let offset = 16; offset >= 1; offset -= 1) {
        const kcal = 100 + (16 - offset) * 10; // 100, 110, ..., 250
        ctx.googleHealth.upsertDailyLog(
          {
            dateIso: shiftDateIso(todayIso, -offset),
            activeCaloriesKcal: kcal,
          },
          'google_health'
        );
      }

      const res = await ctx.app.request('/api/fitness/health-telemetry?days=30', { headers });
      expect(res.status).toBe(200);
      const tel = (await res.json()) as HealthTelemetryDTO;

      const lowDay = tel.heatmapDays.find((d) => d.dateIso === shiftDateIso(todayIso, -16))!;
      const midDay = tel.heatmapDays.find((d) => d.dateIso === shiftDateIso(todayIso, -8))!;
      const highDay = tel.heatmapDays.find((d) => d.dateIso === shiftDateIso(todayIso, -1))!;

      expect(lowDay.activeKcalLevel).toBe(1);
      expect(midDay.activeKcalLevel).toBe(3);
      expect(highDay.activeKcalLevel).toBe(4);
    } finally {
      ctx.dbCtx.sqlite.close();
    }
  });
});
