import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import {
  getInvestigatorSystemPrompt,
  getRepairUserPrompt,
  getSynthesisFinalUserPrompt,
} from '../src/server/services/health-coach/prompts.js';
import { numberCheck } from '../src/server/services/health-coach/validate.js';
import { createChatThread, sendChatMessageStream } from '../src/server/services/health-coach/chat.js';
import type { CoachAnalyticsResponseDTO } from '../src/shared/types.js';
import { cleanStreamText } from '../src/client/components/health-coach/stream-utils.js';

describe('Coach i18n (ES / EN)', () => {
  it('incluye instrucciones de salida en inglés en prompts cuando locale=en', () => {
    const sysEs = getInvestigatorSystemPrompt('day', 'overview', 'Alex', { locale: 'es' });
    const sysEn = getInvestigatorSystemPrompt('day', 'overview', 'Alex', { locale: 'en' });
    expect(sysEs).not.toContain('IDIOMA DE SALIDA OBLIGATORIO (INGLÉS)');
    expect(sysEn).toContain('IDIOMA DE SALIDA OBLIGATORIO (INGLÉS)');

    const synEs = getSynthesisFinalUserPrompt(['sig:1'], { locale: 'es' });
    const synEn = getSynthesisFinalUserPrompt(['sig:1'], { locale: 'en' });
    expect(synEs).not.toContain('OUTPUT LANGUAGE (ENGLISH)');
    expect(synEn).toContain('OUTPUT LANGUAGE (ENGLISH)');

    const repEn = getRepairUserPrompt(
      { passed: false, issues: ['bad ref'], unmatchedNumbers: [], invalidEvidenceRefs: [], verifiedRefsCount: 0, repaired: false },
      ['sig:1'],
      { locale: 'en' }
    );
    expect(repEn).toContain('natural English');
  });

  it('valida duraciones en inglés en numberCheck', () => {
    const input = { sleepMinutes: 450, prevSleepMinutes: 405, napMinutes: 495 };
    const text =
      'You slept 7 hours and 30 minutes tonight, compared to 6h 45min yesterday and 8 hrs 15 mins on Friday.';
    const check = numberCheck(text, input);
    expect(check.unmatched).toEqual([]);
    expect(check.matched).toBe(3);
  });

  it('renombra automáticamente hilos creados con "Nueva consulta" o "New chat"', async () => {
    const sqlite = new Database(':memory:');
    sqlite.exec(`
      CREATE TABLE coach_chat_threads (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        context_period TEXT,
        context_range_start TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE coach_chat_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        thread_id INTEGER NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        tool_calls_json TEXT NOT NULL,
        evidence_refs_json TEXT NOT NULL,
        evidence_items_json TEXT,
        model TEXT,
        ms INTEGER,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE coach_playbook (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        slug TEXT NOT NULL,
        domain TEXT NOT NULL,
        status TEXT NOT NULL,
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        confidence TEXT NOT NULL,
        drift_note TEXT,
        rule_json TEXT,
        stats_json TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);

    const enThread = createChatThread(sqlite, { locale: 'en' });
    expect(enThread.title).toBe('New chat');
    const esThread = createChatThread(sqlite, { locale: 'es' });
    expect(esThread.title).toBe('Nueva consulta');

    const analyticsStub = {
      period: 'week',
      readiness: { score: 80, label: 'alta', components: {} },
      v2: { evidenceCatalog: { items: [], byId: {} } },
    } as unknown as CoachAnalyticsResponseDTO;

    const llmStub = {
      chatTurn: async () => ({
        content: 'Your recovery looks solid.',
        toolCalls: [],
        ms: 10,
      }),
    };
    const memoryStub = {
      syncIndex: async () => {},
      searchSimilar: async () => [],
    };

    const events: string[] = [];
    await sendChatMessageStream({
      sqlite,
      threadId: enThread.id,
      userContent: 'How did my sleep affect HRV this week?',
      model: 'test-model',
      maxToolRounds: 2,
      rangeEnd: '2026-12-24',
      analytics: analyticsStub,
      dayMap: new Map(),
      dailyLogs: [],
      bodyMetrics: [],
      workouts: [],
      goals: { sleepMinutes: 480, stepsWeekly: 70000 },
      llm: llmStub as never,
      memory: memoryStub as never,
      onEvent: (ev) => {
        events.push(ev.type);
      },
      locale: 'en',
    });

    const renamed = sqlite
      .prepare('SELECT title FROM coach_chat_threads WHERE id = ?')
      .get(enThread.id) as { title: string };
    expect(renamed.title).toBe('How did my sleep affect HRV this week?');
    expect(events).toContain('done');
  });

  it('cleanStreamText traduce etiquetas en inglés cuando locale=en y conserva español por defecto', () => {
    const raw = '{"titular":"Buen descanso","resumen":"7h de sueño"}';
    expect(cleanStreamText(raw, 'output')).toBe(' Titular: Buen descanso · Resumen: 7h de sueño');
    expect(cleanStreamText(raw, 'output', 'en')).toBe(
      ' Headline: Buen descanso · Summary: 7h de sueño'
    );
  });
});
