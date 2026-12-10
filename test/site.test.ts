import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { DEFAULT_STOPPING_RULES, parseSpec, RULES, simulate, STEP_DEFINITIONS } from '../src/core/index.js';

/**
 * The GitHub Pages site is `docs/index.html`, served at the repository root
 * address. It states facts about the factory, so it must state the factory
 * that exists: a step, move, invariant or dependency change that leaves the
 * page untouched fails here, in `npm run check`, before CI even starts.
 */
const root = new URL('../../', import.meta.url);
const page = readFileSync(new URL('docs/index.html', root), 'utf8');
const spec = parseSpec(JSON.parse(readFileSync(new URL('.pippy/spec.json', root), 'utf8')));
const pkg = JSON.parse(readFileSync(new URL('package.json', root), 'utf8')) as {
  readonly dependencies?: Readonly<Record<string, string>>;
};

describe('github pages site', () => {
  it('shows every locked step on the rail, in order', () => {
    assert.ok(spec, 'the locked spec parses');
    let at = -1;
    for (const [index, step] of STEP_DEFINITIONS.entries()) {
      const node = page.indexOf(`data-step="${index}"`);
      assert.ok(node > at, `the rail carries step ${index} after the previous one`);
      at = node;
      assert.ok(page.indexOf(step.title, at) > at, `the rail names ${step.title}`);
      assert.equal(spec.steps[index]?.title, step.title, `the spec locks ${step.title} at step ${index}`);
    }
    assert.equal(page.match(/data-step=/g)?.length, STEP_DEFINITIONS.length);
  });

  it('states the move, state and invariant counts the spec locks', () => {
    assert.ok(spec);
    const states = simulate(spec, { seed: 'site', runs: 1, steps: 1 }).states;
    assert.ok(page.includes(`${spec.transitions.length} moves`), 'the page states the move count');
    assert.ok(page.includes(`${states} reachable states`), 'the page states the reachable state count');
    assert.ok(page.includes(`<b>${spec.invariants.length}</b> locked invariants`), 'the page states the invariant count');
    assert.ok(page.includes(`<b>${STEP_DEFINITIONS.length}</b> checkpoints`), 'the page states the checkpoint count');
    assert.ok(page.includes(`<b>${RULES.length}</b> rules`), 'the page states the rule count');
    assert.ok(page.includes(`<b>${DEFAULT_STOPPING_RULES.length}</b> stops by default`), 'the page states the default stopping count');
  });

  it('states the runtime dependency count package.json carries', () => {
    const count = Object.keys(pkg.dependencies ?? {}).length;
    assert.ok(page.includes(`<b>${count}</b> runtime dependencies`), 'the page states the dependency count');
  });

  it('keeps the interactive rail wired', () => {
    for (const hook of ['id="rail-figure"', 'id="rail-progress"', 'id="rail-dot"', 'id="rail-toggle"', 'id="rail-name"', 'prefers-reduced-motion']) {
      assert.ok(page.includes(hook), `the page keeps ${hook}`);
    }
  });
});
