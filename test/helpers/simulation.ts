import type { SimulationReport } from '../../src/core/index.js';

/**
 * What a run produced, with the echoed seed names left out, so two runs only look
 * different because the generator was really seeded differently.
 */
export function runFacts(report: SimulationReport): string {
  return JSON.stringify({ moves: report.moves, verdict: report.verdict, violations: report.violations });
}
