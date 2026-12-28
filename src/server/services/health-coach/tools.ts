import type { CoachEvidenceItemDTO } from '../../../shared/types.js';
import type {
  InvestigatorToolboxContext,
  ToolExecutionResult,
} from './tools/definitions.js';
import { executeCoreAnalysisTool } from './tools/handlers-part1.js';
import { executeDomainExtraTool } from './tools/handlers-part2.js';

export {
  INVESTIGATOR_TOOL_DEFINITIONS,
  type InvestigatorToolboxContext,
  type ToolExecutionResult,
} from './tools/definitions.js';

export function createInvestigatorToolbox(ctx: InvestigatorToolboxContext) {
  let toolSeq = 0;
  const dailyByDate = new Map(ctx.dailyLogs.map((d) => [d.dateIso, d]));
  const bodyByDate = new Map(ctx.bodyMetrics.map((b) => [b.dateIso, b]));

  const registerEvidence = (item: CoachEvidenceItemDTO): string => {
    ctx.sessionEvidence.set(item.id, item);
    return item.id;
  };

  return {
    async execute(toolName: string, rawArgs: Record<string, unknown> = {}): Promise<ToolExecutionResult> {
      toolSeq += 1;
      const runtime = { toolSeq, dailyByDate, bodyByDate, registerEvidence };
      const r1 = await executeCoreAnalysisTool(ctx, runtime, toolName, rawArgs);
      if (r1) return r1;
      const r2 = await executeDomainExtraTool(ctx, runtime, toolName, rawArgs);
      if (r2) return r2;
      return {
        summary: `Herramienta desconocida: ${toolName}`,
        data: { error: `Unknown tool ${toolName}` },
        evidenceIds: [],
      };
    },
  };
}
