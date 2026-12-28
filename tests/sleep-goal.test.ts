import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  SLEEP_GOAL_MAX_MINUTES,
  SLEEP_GOAL_MIN_MINUTES,
  formatSleepGoalHoursInput,
  parseSleepGoalHoursToMinutes,
  stepSleepGoalMinutes,
} from '../src/client/lib/sleep-goal.js';

describe('sleep-goal helpers', () => {
  it('formatea minutos a horas decimales limpias', () => {
    expect(formatSleepGoalHoursInput(450)).toBe('7.5');
    expect(formatSleepGoalHoursInput(480)).toBe('8');
    expect(formatSleepGoalHoursInput(465)).toBe('7.75');
    expect(formatSleepGoalHoursInput(390)).toBe('6.5');
  });

  it('parsea horas con punto o coma decimal y valida límites 3..14h', () => {
    expect(parseSleepGoalHoursToMinutes('7.5')).toBe(450);
    expect(parseSleepGoalHoursToMinutes('7,5')).toBe(450);
    expect(parseSleepGoalHoursToMinutes('8')).toBe(480);
    expect(parseSleepGoalHoursToMinutes('3')).toBe(SLEEP_GOAL_MIN_MINUTES);
    expect(parseSleepGoalHoursToMinutes('14')).toBe(SLEEP_GOAL_MAX_MINUTES);
    expect(parseSleepGoalHoursToMinutes('2.5')).toBeNull();
    expect(parseSleepGoalHoursToMinutes('14.5')).toBeNull();
    expect(parseSleepGoalHoursToMinutes('')).toBeNull();
    expect(parseSleepGoalHoursToMinutes('abc')).toBeNull();
  });

  it('ajusta por pasos de 15 minutos respetando los límites', () => {
    expect(stepSleepGoalMinutes(450, 15)).toBe(465);
    expect(stepSleepGoalMinutes(450, -15)).toBe(435);
    expect(stepSleepGoalMinutes(180, -15)).toBe(180);
    expect(stepSleepGoalMinutes(840, 15)).toBe(840);
  });

  it('los componentes que modifican coachGoalSleepMinutes invalidan también coach-pre-workout', () => {
    const sleepPanel = fs.readFileSync(
      path.join(process.cwd(), 'src/client/components/health/SleepArchitectureAndCircadianPanel.tsx'),
      'utf-8'
    );
    const coachSettings = fs.readFileSync(
      path.join(process.cwd(), 'src/client/components/health-coach/CoachSettingsSection.tsx'),
      'utf-8'
    );
    expect(sleepPanel).toContain("queryKey: ['coach-pre-workout']");
    expect(coachSettings).toContain("queryKey: ['coach-pre-workout']");
  });
});
