import { closeSync, existsSync, openSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  advanceNeedsIntent,
  advanceNeedsProof,
  advanceNeedsScan,
  FACTORY_STEPS,
  checkInvariants,
  decideAdvance,
  formatTrace,
  isComplete,
  intentPrompt,
  moveOf,
  parseIntent,
  refusalReasons,
  stepDefinition,
  verifyIntent,
  type FactoryAction,
  type FactoryState,
} from '../core/index.js';
import { appendLine, readJson, treeDigest, writeLines, writeState, type PippyPaths } from '../shell/index.js';
import { DEFAULT_RUNS, DEFAULT_SEED, DEFAULT_STEPS, checkRecordedTrace, prove, recordedEndState } from './prove.js';
import { readFactoryState, readVerifiedSpec } from './project.js';
import { collectFindings } from './scan.js';

export interface AdvanceOutcome {
  readonly code: number;
  /** Human-facing lines in reading order; empty when refused. */
  readonly lines: readonly string[];
  readonly errors: readonly string[];
  readonly state: FactoryState | undefined;
}

export interface AdvanceOptions {
  /** Restore the pre-advice answer: every historically blocking rule stops a pass. */
  readonly strict?: boolean;
}

/**
 * One move, on the gates the factory enforces whatever is asking: a person at a
 * terminal, a git hook, or an agent through MCP. The order is fixed: an untrusted
 * trace first, then the proof the step needs, then the person's intent, then the
 * engine's own rules. Every surface prints this same outcome, so an agent can
 * never be told a move passed that the CLI would refuse.
 */
export function advance(root: string, paths: PippyPaths, action: FactoryAction, options: AdvanceOptions = {}): AdvanceOutcome {
  const lock = acquireAdvanceLock(paths);
  if ('error' in lock) return refused(2, [lock.error], undefined);
  try {
    return advanceLocked(root, paths, action, options);
  } finally {
    releaseAdvanceLock(lock);
  }
}

function advanceLocked(root: string, paths: PippyPaths, action: FactoryAction, options: AdvanceOptions): AdvanceOutcome {
  const read = readVerifiedSpec(paths);
  if ('error' in read) return refused(read.code, [read.error], undefined);
  const saved = readFactoryState(paths);
  if ('error' in saved) return refused(1, [saved.error], undefined);

  const spec = read.spec;
  // The trace is written before the state, so a crash can leave the state
  // behind it. The trace end is the truth then; a state ahead of it is not.
  const healed = recordedEndState(root, spec);
  const state = healed !== undefined && healed.revision > saved.state.revision ? healed : saved.state;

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

  // A pass claims the change is guarded, so no finding the stopping policy
  // names may stand before the expensive proof or the person's intent is even
  // consulted. Advisory findings are recorded advice, not a refusal.
  let scanClear = true;
  if (advanceNeedsScan(action)) {
    const collected = collectFindings(root, { diff: false, staged: false, base: undefined, strict: options.strict === true });
    if ('error' in collected) {
      return refused(2, [`scan could not read the project, so the step stays put:`, `  ${collected.error}`], state);
    }
    if (collected.facts.verdict === 'blocked' || collected.facts.verdict === 'refuse') {
      scanClear = false;
      const stops = collected.facts.stops;
      const blocking = collected.facts.findings
        .filter((finding) => stops.includes(finding.rule))
        .slice(0, 2)
        .map((finding) => `  ${finding.rule} · ${finding.path}:${finding.line} · ${finding.message}`);
      const refusedEvidence = refusalReasons(collected.facts.evidence).map((reason) => `  evidence refused · ${reason}`);
      return refused(
        2,
        [`a finding the stopping policy names stands in the scan, so the step stays at ${stepDefinition(state.step).title}:`, ...blocking, ...refusedEvidence],
        state,
      );
    }
  }

  let proofClear = true;
  if (advanceNeedsProof(state, action)) {
    const outcome = prove(root, { seed: DEFAULT_SEED, runs: DEFAULT_RUNS, steps: DEFAULT_STEPS, json: false, strict: options.strict === true });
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
    const verification = verifyIntent(parseIntent(readJson(paths.intent)), read.digest, prompt, treeDigest(root));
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

  const decision = decideAdvance(state, action, { traceClear, scanClear, proofClear, intentClear });
  if (!decision.ok) return refused(1, [decision.reason], state);

  // Trace first, state second: a crash between them leaves a state that
  // trails the trace, which the heal above replays on the next move.
  const line = formatTrace([moveOf(state, action, decision.state)]);
  // A restart begins a new history, so a trace left behind by the old one does not carry over.
  if (action === 'restart') writeLines(paths.trace, [line]);
  else appendLine(paths.trace, line);
  writeState(paths.state, decision.state);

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

interface AdvanceLock {
  readonly path: string;
  readonly token: string;
  readonly descriptor: number;
}

const LOCK_STALE_MS = 30_000;
let lockCounter = 0;

/** One move at a time: parallel agents serialise instead of racing the state file. */
function acquireAdvanceLock(paths: PippyPaths): AdvanceLock | { readonly error: string } {
  const path = join(paths.dir, 'advance.lock');
  lockCounter += 1;
  const token = `${process.pid}:${lockCounter}:${Date.now()}`;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const descriptor = openSync(path, 'wx');
      writeFileSync(descriptor, token, 'utf8');
      return { path, token, descriptor };
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'EEXIST') return { error: `could not lock the factory state: ${error instanceof Error ? error.message : String(error)}` };
      const stale = existsSync(path) && Date.now() - statSync(path).mtimeMs > LOCK_STALE_MS;
      if (!stale || attempt === 1) {
        return { error: 'another pippy move is in progress; wait for it, or remove .pippy/advance.lock if no move is running' };
      }
      unlinkSync(path);
    }
  }
  return { error: 'another pippy move is in progress; wait for it, or remove .pippy/advance.lock if no move is running' };
}

function releaseAdvanceLock(lock: AdvanceLock): void {
  closeSync(lock.descriptor);
  try {
    if (readFileSync(lock.path, 'utf8') === lock.token) unlinkSync(lock.path);
  } catch {
    return;
  }
}
