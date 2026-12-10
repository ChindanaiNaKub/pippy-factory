import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  FACTORY_ACTIONS,
  checkInvariants,
  decideAdvance,
  initialState,
  intentPrompt,
  transition,
  verifyIntent,
  studioHtml,
  studioView,
  type AdvanceGates,
  type FactoryAction,
  type FactoryState,
  type StudioProofView,
} from '../src/core/index.js';

/**
 * Rule, from the approved plan and the contract in CONTRIBUTING.md: the studio
 * page never offers a move advance() would refuse, for every reachable factory
 * state and every combination of gate outcomes.
 *
 * Method: bounded check. Every reachable state and all eight gate outcomes are
 * run on the real view model. The expected moves are worked out twice apart
 * from it: once from the documented gate order and once by calling the same
 * decision the CLI calls, so a page that lies in either direction fails.
 */
const proof: StudioProofView = {
  verdict: 'pass',
  invariants: 6,
  transitions: { declared: 4, covered: 4 },
  states: 11,
  runs: 8,
  seed: 'pippy',
  digest: 'abcdef0123456789',
};
const intent = verifyIntent(undefined, 'a'.repeat(64), intentPrompt('core-shell'));
const digest = 'a'.repeat(64);

function reachableStates(): FactoryState[] {
  const seen = new Map<string, FactoryState>();
  const queue: FactoryState[] = [initialState()];
  while (queue.length > 0) {
    const state = queue.shift();
    if (state === undefined) break;
    const key = `${state.step}:${Object.values(state.statuses).join('')}`;
    if (seen.has(key)) continue;
    seen.set(key, state);
    for (const action of FACTORY_ACTIONS as readonly FactoryAction[]) {
      const moved = transition(state, action);
      if (moved.ok) queue.push(moved.state);
    }
  }
  return [...seen.values()];
}

function gateCombinations(): AdvanceGates[] {
  const combinations: AdvanceGates[] = [];
  for (const traceClear of [true, false]) {
    for (const scanClear of [true, false]) {
      for (const proofClear of [true, false]) {
        for (const intentClear of [true, false]) combinations.push({ traceClear, scanClear, proofClear, intentClear });
      }
    }
  }
  return combinations;
}

function needsProof(state: FactoryState, action: FactoryAction): boolean {
  if (action !== 'pass') return false;
  return state.step === 'prove' || state.step === 'ship';
}

function needsIntent(state: FactoryState, action: FactoryAction): boolean {
  return action === 'pass' && state.step === 'ship';
}

/** The gate order written down in src/cli/advance.ts, independent of studioView. */
function ruleAllows(state: FactoryState, action: FactoryAction, gates: AdvanceGates): boolean {
  if (action === 'restart') return true;
  if (!gates.traceClear) return false;
  if (action === 'pass' && !gates.scanClear) return false;
  if (needsProof(state, action) && !gates.proofClear) return false;
  if (needsIntent(state, action) && !gates.intentClear) return false;
  const status = state.statuses[state.step];
  if (action === 'pass' || action === 'fail') return status === 'active';
  return status === 'blocked';
}

describe('formal: studio view shows only moves advance() accepts', () => {
  it('walks all 11 reachable states and all 16 gate outcomes', () => {
    const states = reachableStates();
    assert.equal(states.length, 11, `expected 11 reachable states, walked ${states.length}`);
    let cases = 0;

    for (const state of states) {
      assert.deepEqual(checkInvariants(state), [], `${keyOf(state)} is not a legal state`);
      for (const gates of gateCombinations()) {
        const view = studioView({ state, gates, findings: [], files: 1, intent, proof, trace: [], digest });
        const stated = FACTORY_ACTIONS.filter((action) => ruleAllows(state, action, gates));
        const decided = FACTORY_ACTIONS.filter((action) => decideAdvance(state, action, gates).ok);
        assert.deepEqual(view.allowedActions, stated, `${keyOf(state)} with ${JSON.stringify(gates)} disagrees with the gate rule`);
        assert.deepEqual(view.allowedActions, decided, `${keyOf(state)} with ${JSON.stringify(gates)} disagrees with the CLI`);
        cases += 1;
      }
    }
    assert.equal(cases, 11 * 16);
  });

  it('keeps restart as the only move when the trace is untrusted', () => {
    const state = initialState();
    const gates: AdvanceGates = { traceClear: false, scanClear: false, proofClear: false, intentClear: false };
    const view = studioView({ state, gates, findings: [], files: 1, intent, proof, trace: [], digest });
    assert.deepEqual(view.allowedActions, ['restart']);
    assert.equal(view.step.title, 'Brief');
  });

  it('shows a needs-a-look verdict and the findings the scan handed in', () => {
    const state = initialState();
    const gates: AdvanceGates = { traceClear: true, scanClear: true, proofClear: true, intentClear: true };
    const view = studioView({
      state,
      gates,
      findings: [{ rule: 'boundary/import', severity: 'block', path: 'src/core/a.ts', line: 2, message: 'move the import outward' }],
      files: 4,
      intent,
      proof,
      trace: [],
      digest,
    });
    assert.equal(view.verdict, 'needs a look');
    assert.equal(view.change.blocking, 0);
    assert.equal(view.change.findings[0]?.path, 'src/core/a.ts');
    assert.deepEqual(view.change.stops, ['integrity/secret']);
    assert.match(studioHtml(view), /badge warn">advice</);
  });
});

function keyOf(state: FactoryState): string {
  return `${state.step}:${Object.values(state.statuses).join('')}@${state.revision}`;
}
