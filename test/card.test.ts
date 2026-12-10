import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CARD_WIDTH,
  WATCH_WIDTH,
  agentDiagnostics,
  buildIntent,
  countFindings,
  finding,
  glanceCard,
  hotspotScore,
  initialState,
  intentPrompt,
  rankHotspots,
  transition,
  verifyIntent,
  watchStrip,
  type CardInput,
  type FactoryAction,
  type FactoryState,
  type Finding,
} from '../src/core/index.js';

/**
 * Intent, from the captain's words ("i should understand under 2 seconds what is
 * going on", "it should acts like a sensor") and PIF-3 part 4: the glance card
 * is four chunks that name the state, the intent, the top places to look and the
 * next move, and the agent formatter is at most four repair lines.
 */
const SPEC_DIGEST = '826b01332bb00112233445566778899aabbccddeeff00112233445566778899';
const PROMPT = intentPrompt('core-shell');

function after(...actions: readonly FactoryAction[]): FactoryState {
  let state = initialState();
  for (const action of actions) {
    const result = transition(state, action);
    if (!result.ok) throw new Error(result.reason);
    state = result.state;
  }
  return state;
}

const BOUNDARY = finding('boundary/import', 'src/core/order.ts', 1, 'Core imports Shell; move the call out.');
const NESTING = finding('cognition/nesting', 'src/core/messy.ts', 40, 'nested too deep; return early.');
const SECRET = finding('integrity/secret', 'src/shell/env.ts', 9, 'a credential is written in source.');

function cardOf(state: FactoryState, findings: readonly Finding[], answer: 'yes' | 'no' | 'unverified'): CardInput {
  const intent =
    answer === 'unverified'
      ? verifyIntent(undefined, SPEC_DIGEST, PROMPT)
      : verifyIntent(buildIntent(SPEC_DIGEST, PROMPT, answer), SPEC_DIGEST, PROMPT);
  return {
    state,
    counts: countFindings(findings),
    files: 12,
    findings,
    invariants: 6,
    transitions: 4,
    specDigest: '826b01332bb0',
    intent,
  };
}

describe('the 4-chunk glance card', () => {
  it('reads in four chunks with a stable order', () => {
    const card = glanceCard(cardOf(after(), [BOUNDARY, NESTING, SECRET], 'unverified'));
    assert.deepEqual(
      card.chunks.map((chunk) => chunk.id),
      ['status', 'intent', 'hotspots', 'next'],
    );
    for (const chunk of card.chunks) assert.ok(chunk.text.length > 0 && chunk.text.length <= CARD_WIDTH);
  });

  it('leads with the needs-a-look verdict and the step the factory is on', () => {
    const card = glanceCard(cardOf(after('pass'), [BOUNDARY], 'unverified'));
    assert.equal(card.verdict, 'needs a look');
    assert.match(card.chunks[0]?.text ?? '', /^pippy · needs a look · ●─◉─○─○─○ · Build · 0 stopping · 1 advisory · 12 files$/);
  });

  it('asks the intent question in plain English and shows a recorded yes', () => {
    const open = glanceCard(cardOf(after(), [], 'unverified'));
    assert.match(open.chunks[1]?.text ?? '', /^Intent \? Core stays pure, and the Shell keeps every side effect\. Is that still true of this change\? · pippy intent --yes$/);

    const answered = glanceCard(cardOf(after(), [], 'yes'));
    assert.match(answered.chunks[1]?.text ?? '', /^Intent ✓ Core stays pure, and the Shell keeps every side effect\. · confirmed$/);
  });

  it('ranks the boundary finding above a deeper nest and names its repair next', () => {
    const card = glanceCard(cardOf(after(), [NESTING, BOUNDARY], 'unverified'));
    assert.match(card.chunks[2]?.text ?? '', /^Hotspots 1 src\/core\/order\.ts:1 boundary\/import \(costs the next change\) · 2 src\/core\/messy\.ts:40 cognition\/nesting$/);
    assert.match(card.chunks[3]?.text ?? '', /^Next src\/core\/order\.ts:1 boundary\/import · move the import outward or depend on an interface you own · what does Core need here/);
    assert.ok((card.chunks[3]?.text ?? '').length <= CARD_WIDTH);
  });

  it('keeps only the top three hotspots and counts the rest', () => {
    const many = [
      NESTING,
      finding('cognition/compound-condition', 'src/core/a.ts', 2, 'condition joins four tests.'),
      finding('structure/shallow-wrapper', 'src/core/b.ts', 3, 'wrapper adds nothing.'),
      SECRET,
      finding('purity/clock', 'src/core/c.ts', 4, 'Core reads the clock.'),
    ];
    const card = glanceCard(cardOf(after(), many, 'unverified'));
    const hotspots = card.chunks[2]?.text ?? '';
    assert.match(hotspots, /3 /);
    assert.match(hotspots, /\+2 more$/);
    assert.equal(rankHotspots(many).length, 3);
  });

  it('stays blocked after Ship when the change adds a stopping finding', () => {
    const card = glanceCard(cardOf(after('pass', 'pass', 'pass', 'pass', 'pass'), [SECRET], 'yes'));
    assert.equal(card.verdict, 'blocked');
    assert.match(card.chunks[0]?.text ?? '', /^pippy · blocked · ●─●─●─●─● · all five passed · 1 stopping/);
  });

  it('names a clean next step, then the intent check, then ship', () => {
    const building = glanceCard(cardOf(after('pass'), [], 'unverified'));
    assert.equal(building.verdict, 'clean');
    assert.equal(building.chunks[3]?.text, 'Next pippy step pass at Build · 6 invariants · 4 transitions · spec 826b01332bb0');

    const shipping = glanceCard(cardOf(after('pass', 'pass', 'pass', 'pass'), [], 'unverified'));
    assert.equal(shipping.chunks[3]?.text, 'Next answer the intent check · pippy intent --yes · 6 invariants · 4 transitions · spec 826b01332bb0');

    const done = glanceCard(cardOf(after('pass', 'pass', 'pass', 'pass', 'pass'), [], 'yes'));
    assert.equal(done.verdict, 'done');
    assert.equal(done.chunks[3]?.text, 'Next ship the change · 6 invariants · 4 transitions · spec 826b01332bb0');
  });

  it('refuses empty evidence instead of calling the factory clean', () => {
    const empty = { ...cardOf(after(), [], 'unverified'), evidence: { count: 0, skipped: [], capped: false } };
    const card = glanceCard(empty);
    assert.equal(card.verdict, 'refuse');
    assert.match(card.chunks[0]?.text ?? '', /^pippy · refuse · /);
    assert.match(card.chunks[3]?.text ?? '', /^Next supply readable source files · no sources were read · /);
  });

  it('cuts a long hotspot instead of wrapping the terminal row', () => {
    const long = finding('boundary/import', `src/core/${'deep/'.repeat(30)}order.ts`, 1, 'Core imports Shell.');
    const card = glanceCard(cardOf(after(), [long], 'unverified'));
    const line = card.chunks[2]?.text ?? '';
    assert.ok(line.length <= CARD_WIDTH);
    assert.ok(line.endsWith('…'));
  });
});

describe('ranked hotspots', () => {
  it('puts every block ahead of every warning, whatever the rule', () => {
    const findings = [NESTING, SECRET, BOUNDARY];
    const ranked = rankHotspots(findings);
    const severities = ranked.map((hotspot) => hotspot.finding.severity);
    assert.deepEqual(severities, ['block', 'block', 'warn']);
  });

  it('scores a boundary higher than a nest at the same severity', () => {
    assert.ok(hotspotScore(BOUNDARY) > hotspotScore(NESTING));
  });

  it('is a stable order for the same findings', () => {
    const findings = [NESTING, SECRET, BOUNDARY, NESTING];
    assert.deepEqual(rankHotspots(findings), rankHotspots(findings));
  });
});

describe('the watch strip and the agent formatter', () => {
  it('repaints one line with the step, the counts and the time', () => {
    const strip = watchStrip({ state: after('pass'), counts: countFindings([BOUNDARY]), files: 12, at: '14:03:22' });
    assert.equal(strip, 'pippy watch · ◉ Build · 0 stopping · 1 advisory · 12 files · 14:03:22');
    assert.ok(strip.length <= WATCH_WIDTH);
  });

  it('marks the strip as refused when the scan read nothing', () => {
    const strip = watchStrip({
      state: after('pass'),
      counts: countFindings([]),
      files: 0,
      evidence: { count: 0, skipped: [], capped: false },
      at: '14:03:22',
    });
    assert.equal(strip, 'pippy watch · ✕ refuse · no sources were read · 0 files · 14:03:22');
    assert.ok(strip.length <= WATCH_WIDTH);
  });

  it('says shipped once every step passed', () => {
    const strip = watchStrip({ state: after('pass', 'pass', 'pass', 'pass', 'pass'), counts: countFindings([]), files: 3, at: '09:00:00' });
    assert.match(strip, /^pippy watch · ✓ shipped · 0 stopping · 0 advisory · 3 files · 09:00:00$/);
  });

  it('gives an agent at most four repair lines and nothing when clean', () => {
    assert.deepEqual(agentDiagnostics([]), []);

    const many = [
      NESTING,
      SECRET,
      BOUNDARY,
      finding('purity/clock', 'src/core/c.ts', 4, 'Core reads the clock.'),
      finding('test/hollow', 'test/a.test.ts', 2, 'this test asserts nothing.'),
    ];
    const lines = agentDiagnostics(many);
    assert.equal(lines.length, 4);
    assert.match(lines[0] ?? '', /^src\/core\/order\.ts:1 boundary\/import · move the import outward or depend on an interface you own · why: /);
    assert.match(lines[0] ?? '', /· costs the next change · ask: what does Core need here/);
    for (const line of lines) assert.match(line, /^\S+:\d+ \S+ · \S+/);
  });
});
