import {
  advanceNeedsIntent,
  advanceNeedsProof,
  FACTORY_STEPS,
  checkInvariants,
  decideAdvance,
  formatTrace,
  isComplete,
  intentPrompt,
  moveOf,
  parseIntent,
  stepDefinition,
  verifyIntent,
  type FactoryAction,
  type FactoryState,
} from '../core/index.js';
import { appendLine, readJson, writeLines, writeState, type PippyPaths } from '../shell/index.js';
import { DEFAULT_RUNS, DEFAULT_SEED, DEFAULT_STEPS, checkRecordedTrace, prove } from './prove.js';
import { readFactoryState, readVerifiedSpec } from './project.js';

export interface AdvanceOutcome {
  readonly code: number;
  /** Human-facing lines in reading order; empty when refused. */
  readonly lines: readonly string[];
  readonly errors: readonly string[];
  readonly state: FactoryState | undefined;
}

/**
 * One move, on the gates the factory enforces whatever is asking: a person at a
 * terminal, a git hook, or an agent through MCP. The order is fixed: an untrusted
 * trace first, then the proof the step needs, then the person's intent, then the
 * engine's own rules. Every surface prints this same outcome, so an agent can
 * never be told a move passed that the CLI would refuse.
 */
export function advance(root: string, paths: PippyPaths, action: FactoryAction): AdvanceOutcome {
  const read = readVerifiedSpec(paths);
  if ('error' in read) return refused(read.code, [read.error], undefined);
  const saved = readFactoryState(paths);
  if ('error' in saved) return refused(1, [saved.error], undefined);

  const spec = read.spec;
  const state = saved.state;

  // A recorded trace that does not reach the saved state means a hand-edited file
  // could skip a gate. A restart is the way out of a broken trace, so it is exempt.
  let traceClear = true;
  if (action !== 'restart') {
    const violations = checkRecordedTrace(root, spec);
    if (violations.length > 0) {
      traceClear = false;
      return refused(
        2,
        [
          'the recorded trace does not reach the saved state, so the step stays put:',
          ...violations.slice(0, 2).map((violation) => `  ${violation.rule} · ${violation.reason}`),
          'run pippy step restart to begin again, or pippy prove to see the whole proof',
        ],
        state,
      );
    }
  }

  let proofClear = true;
  if (advanceNeedsProof(state, action)) {
    const outcome = prove(root, { seed: DEFAULT_SEED, runs: DEFAULT_RUNS, steps: DEFAULT_STEPS, json: false });
    if (outcome.code !== 0) {
      proofClear = false;
      return refused(
        2,
        [
          `prove did not pass, so the step stays at ${stepDefinition(state.step).title}:`,
          ...outcome.errors.slice(0, 2).map((error) => `  ${error}`),
        ],
        state,
      );
    }
  }

  let intentClear = true;
  if (advanceNeedsIntent(state, action)) {
    const prompt = intentPrompt(spec.layers.kind);
    const verification = verifyIntent(parseIntent(readJson(paths.intent)), read.digest, prompt);
    if (!verification.confirmed) {
      intentClear = false;
      return refused(
        2,
        [
          `ship needs the intent check: ${prompt.question}`,
          `${verification.reason}; run pippy intent --yes once the change matches it`,
        ],
        state,
      );
    }
  }

  const decision = decideAdvance(state, action, { traceClear, proofClear, intentClear });
  if (!decision.ok) return refused(1, [decision.reason], state);

  writeState(paths.state, decision.state);
  const line = formatTrace([moveOf(state, action, decision.state)]);
  // A restart begins a new history, so a trace left behind by the old one does not carry over.
  if (action === 'restart') writeLines(paths.trace, [line]);
  else appendLine(paths.trace, line);

  return { code: 0, lines: stateLines(decision.state), errors: [], state: decision.state };
}

/** The five-step bar and the current step, in the two lines every surface shows. */
export function stateLines(state: FactoryState): string[] {
  const complete = isComplete(state);
  const current = stepDefinition(state.step);
  const bar = FACTORY_STEPS.map((step) => {
    const status = state.statuses[step];
    if (status === 'passed') return '●';
    if (status === 'active') return '◉';
    if (status === 'blocked') return '✕';
    return '○';
  }).join('─');

  const lines = [`pippy step · ${bar} · revision ${state.revision}`];
  if (complete) {
    lines.push(`  ${current.title}: all five steps passed · ready to ship`);
    return lines;
  }
  lines.push(`  ${current.title} (${state.statuses[state.step]}) · ${current.purpose}`);
  const violations = checkInvariants(state);
  if (violations.length > 0) lines.push(`  invariant violations: ${violations.join(', ')}`);
  return lines;
}

function refused(code: number, errors: readonly string[], state: FactoryState | undefined): AdvanceOutcome {
  return { code, lines: [], errors, state };
}
