import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CARD_WIDTH,
  RULES,
  agentDiagnostics,
  buildIntent,
  countFindings,
  finding,
  glanceCard,
  initialState,
  intentPrompt,
  rankHotspots,
  ruleVoice,
  transition,
  verifyIntent,
  type FactoryState,
  type RuleHorizon,
} from '../src/core/index.js';

/**
 * Intent, from the captain's words for PIF-39 part 1 ("give the reason why",
 * "offer for humans to ask good questions like why? how?"): every one of the
 * 33 rules in the one table carries why, later, horizon, ask, and a good and
 * a bad example, and the surfaces print that voice inside the existing caps.
 * A rule with a missing explanation fails the first test below.
 */
const HORIZONS: readonly RuleHorizon[] = ['breaks now', 'costs a debug session', 'slows every read', 'costs the next change'];
const SPEC_DIGEST = '826b01332bb00112233445566778899aabbccddeeff00112233445566778899';

function afterPass(): FactoryState {
  const result = transition(initialState(), 'pass');
  if (!result.ok) throw new Error(result.reason);
  return result.state;
}

const BOUNDARY = finding('boundary/import', 'src/core/order.ts', 1, 'Core imports Shell; move the call out.');

describe('every rule carries its voice', () => {
  it('has why, later, horizon, ask, and a good and a bad example on all 33 rules', () => {
    assert.equal(RULES.length, 33);
    for (const rule of RULES) {
      for (const field of ['why', 'later', 'horizon', 'ask', 'goodExample', 'badExample'] as const) {
        const value = rule[field];
        assert.equal(typeof value, 'string', `${rule.id}.${field} must be a string`);
        assert.ok(value.trim().length > 0, `${rule.id}.${field} must not be empty`);
      }
      assert.ok(HORIZONS.includes(rule.horizon), `${rule.id}.horizon must name when the cost lands: ${rule.horizon}`);
      assert.ok(rule.ask.endsWith('?'), `${rule.id}.ask must be a question a person can answer: ${rule.ask}`);
      assert.notEqual(rule.goodExample, rule.badExample, `${rule.id} good and bad examples must differ`);
      assert.notEqual(rule.why, rule.later, `${rule.id} why and later must say different things`);
      assert.deepEqual(ruleVoice(rule.id), {
        why: rule.why,
        later: rule.later,
        horizon: rule.horizon,
        ask: rule.ask,
        goodExample: rule.goodExample,
        badExample: rule.badExample,
      });
    }
  });
});

describe('the voice prints inside the existing caps', () => {
  it('keeps the card at four chunks and puts horizon and ask on it', () => {
    const prompt = intentPrompt('core-shell');
    const card = glanceCard({
      state: afterPass(),
      counts: countFindings([BOUNDARY]),
      files: 12,
      findings: [BOUNDARY],
      invariants: 6,
      transitions: 4,
      specDigest: '826b01332bb0',
      intent: verifyIntent(buildIntent(SPEC_DIGEST, prompt, 'yes'), SPEC_DIGEST, prompt),
    });
    assert.equal(card.chunks.length, 4);
    for (const chunk of card.chunks) assert.ok(chunk.text.length <= CARD_WIDTH, chunk.text);
    assert.match(card.chunks[2]?.text ?? '', /\(costs the next change\)/);
    assert.match(card.chunks[3]?.text ?? '', /what does Core need here/);
  });

  it('puts why, later, horizon and ask on at most four agent repair lines', () => {
    const findings = [
      BOUNDARY,
      finding('cognition/nesting', 'src/core/messy.ts', 40, 'nested too deep; return early.'),
      finding('integrity/secret', 'src/shell/env.ts', 9, 'a credential is written in source.'),
      finding('purity/clock', 'src/core/c.ts', 4, 'Core reads the clock.'),
      finding('test/hollow', 'test/a.test.ts', 2, 'this test asserts nothing.'),
    ];
    const lines = agentDiagnostics(findings);
    assert.equal(lines.length, 4);
    assert.match(lines[0] ?? '', /^src\/core\/order\.ts:1 boundary\/import · move the import outward/);
    assert.match(lines[0] ?? '', /why: the Core depends on Shell details/);
    assert.match(lines[0] ?? '', /later: every Shell refactor risks Core behaviour/);
    assert.match(lines[0] ?? '', /costs the next change · ask: what does Core need here/);
  });

  it('carries the voice on ranked hotspots, the shape glance JSON prints', () => {
    const [top] = rankHotspots([BOUNDARY]);
    assert.equal(top?.horizon, 'costs the next change');
    assert.match(top?.why ?? '', /Shell details/);
    assert.match(top?.ask ?? '', /interface Core owns\?$/);
    assert.notEqual(top?.goodExample, top?.badExample);
  });
});
