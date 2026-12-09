import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CANONICAL_TRANSITIONS,
  checkTrace,
  exploreTransitions,
  formatTrace,
  initialState,
  moveOf,
  parseTrace,
  transition,
  replayTrace,
  verifyTrace,
  type FactoryAction,
  type FactoryState,
  type SpecTransitionRule,
  type TraceMove,
} from '../src/core/index.js';
import { sampleSpec } from './helpers/spec.js';

/**
 * Intent, from the captain's words ("know that the ai code is match what our
 * intention want") and PIF-3 part 3: every move the factory takes is checked
 * against the allowed (from, action) -> to transitions in the locked spec, and
 * the spec is checked against the engine, so neither side can drift alone.
 */
function walk(actions: readonly FactoryAction[]): { readonly moves: TraceMove[]; readonly state: FactoryState } {
  let state = initialState();
  const moves: TraceMove[] = [];
  for (const action of actions) {
    const result = transition(state, action);
    if (!result.ok) continue;
    moves.push(moveOf(state, action, result.state));
    state = result.state;
  }
  return { moves, state };
}

describe('allowed-transition trace refinement', () => {
  it('records a move the spec allows and keeps the written trace readable', () => {
    const { moves } = walk(['pass', 'pass', 'retry']);
    assert.deepEqual(checkTrace(moves, CANONICAL_TRANSITIONS), []);

    const reread = parseTrace(formatTrace(moves));
    assert.deepEqual(reread, moves);
  });

  it('replays a recorded trace to the state it ends in', () => {
    const { moves, state } = walk(['pass', 'pass']);
    assert.deepEqual(replayTrace(moves), state);
    const forged: TraceMove = { ...(moves[0] as TraceMove), to: 'blocked' };
    assert.equal(replayTrace([forged]), undefined);
  });

  it('reports a move whose target status the spec never allows', () => {
    const { moves } = walk(['pass']);
    const forged: TraceMove = { ...(moves[0] as TraceMove), to: 'blocked' };
    const violations = checkTrace([forged], CANONICAL_TRANSITIONS);
    assert.equal(violations.length, 1);
    assert.equal(violations[0]?.rule, 'proof/trace');
    assert.match(violations[0]?.reason ?? '', /not a transition the spec allows/);
  });

  it('reports an action the spec does not list at all', () => {
    const { moves } = walk(['pass']);
    const narrowed = CANONICAL_TRANSITIONS.filter((rule) => rule.action !== 'pass');
    assert.equal(checkTrace(moves, narrowed).length, 1);
  });

  it('rejects a trace file whose line is not a move', () => {
    assert.equal(parseTrace('{"action":"pass"}'), undefined);
    assert.equal(parseTrace('not json'), undefined);
  });

  it('replays a recorded trace and holds the saved state to where it ends', () => {
    const { moves, state } = walk(['pass', 'pass', 'fail', 'retry', 'pass']);
    assert.deepEqual(verifyTrace(moves, CANONICAL_TRANSITIONS, state), []);

    const forged: FactoryState = { ...state, revision: state.revision + 3 };
    const violations = verifyTrace(moves, CANONICAL_TRANSITIONS, forged);
    assert.equal(violations.length, 1);
    assert.match(violations[0]?.reason ?? '', /saved state is at revision/);
  });

  it('rebases at a restart, so a trace can begin again and grow its revision', () => {
    // A trace that starts at a restart has no earlier move to establish the state the
    // restart left, so only the rebase can replay it.
    const restarted: FactoryState = { ...initialState(), revision: 6 };
    const move: TraceMove = { revision: 6, step: 'clean', from: 'active', action: 'restart', to: 'pending', active: 'brief' };

    assert.deepEqual(verifyTrace([move], CANONICAL_TRANSITIONS, restarted), []);
  });

  it('reports a restart that would lower the revision', () => {
    const { moves } = walk(['pass', 'pass']);
    const forged: TraceMove = { ...(moves[1] as TraceMove), action: 'restart', revision: moves[0]?.revision ?? 1 };
    const violations = verifyTrace([...(moves as TraceMove[]).slice(0, 1), forged], CANONICAL_TRANSITIONS, undefined);
    assert.ok(violations.some((violation) => /cannot lower revision/.test(violation.reason)));
  });

  it('reports a recorded action the engine would refuse', () => {
    const { moves } = walk(['pass']);
    const forged: TraceMove = { ...(moves[0] as TraceMove), action: 'retry', from: 'active', to: 'active' };
    const violations = verifyTrace([forged], CANONICAL_TRANSITIONS, undefined);
    assert.ok(violations.some((violation) => violation.rule === 'proof/engine'));
  });
});

describe('the spec and the engine agree on every transition', () => {
  it('exercises all four spec rules across the reachable states', () => {
    const exploration = exploreTransitions(sampleSpec());
    assert.equal(exploration.covered.length, CANONICAL_TRANSITIONS.length);
    assert.deepEqual(exploration.unlisted, []);
    assert.deepEqual(exploration.dead, []);
  });

  it('reports a spec rule the engine never takes', () => {
    const extra: SpecTransitionRule = { from: 'active', action: 'retry', to: 'active' };
    const spec = { ...sampleSpec(), transitions: [...CANONICAL_TRANSITIONS, extra] };
    const exploration = exploreTransitions(spec);
    assert.deepEqual(exploration.dead, [extra]);
  });

  it('reports a spec that leaves one engine move out', () => {
    const spec = { ...sampleSpec(), transitions: CANONICAL_TRANSITIONS.filter((rule) => rule.action !== 'fail') };
    const exploration = exploreTransitions(spec);
    assert.equal(exploration.unlisted.length, 1);
    assert.equal(exploration.unlisted[0]?.action, 'fail');
  });
});
