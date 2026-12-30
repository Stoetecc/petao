export {
  classifyEffectSize,
  computeCliffsDelta,
  evaluateHypothesisRule,
  extractRuleMetricValue,
  filterApplicablePlaybookRulesForSession,
} from './scientist/rule-evaluator.js';
export {
  discoverHypothesisCandidates,
  getRuleCanonicalKey,
  isRuleEvaluationDegenerate,
  promoteHypothesisToPlaybook,
  runScientificCycle,
  type ScientificCycleSummary,
  type ScientificDiscoverySummary,
} from './scientist/cycle-and-discovery.js';
