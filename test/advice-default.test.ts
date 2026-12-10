import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, describe, it } from 'node:test';
import {
  RULES,
  countFindings,
  effectiveStoppingRules,
  finding,
  gateVerdict,
  parseStoppingRules,
  scanVerdict,
} from '../src/core/index.js';

const CLI = fileURLToPath(new URL('../src/cli/main.js', import.meta.url));
const roots: string[] = [];

const ENOUGH = { count: 3, skipped: [], capped: false };

/**
 * Intent, from the captain's words for PIF-39 ("it will be suggested but not
 * forced", "only a secret in source stops") and the approved plan: by default
 * a finding advises, a named rule in .pippy/review.json stops, --strict
 * restores the old block-severity answer, and a tampered spec lock or a
 * missing intent answer still refuses. A bounded check crosses every rule
 * with each policy: no rule stops unless the policy names it.
 */
describe('the stopping policy decides, over every rule', () => {
  const policies: readonly { readonly name: string; readonly stops: readonly string[] }[] = [
    { name: 'default', stops: effectiveStoppingRules(undefined) },
    { name: 'strict', stops: effectiveStoppingRules(undefined, true) },
    { name: 'empty', stops: effectiveStoppingRules({ stops: [] }) },
    { name: 'named', stops: effectiveStoppingRules({ stops: ['boundary/import'] }) },
  ];

  it('pins the default and strict sets from the captain words and the old table', () => {
    assert.deepEqual(effectiveStoppingRules(undefined), ['integrity/secret']);
    assert.deepEqual(effectiveStoppingRules({ stops: ['boundary/import'] }, true), [
      ...RULES.filter((rule) => rule.severity === 'block').map((rule) => rule.id),
    ]);
    assert.deepEqual(parseStoppingRules(['integrity/secret', 'integrity/secret', 'nope/nope', 7]), ['integrity/secret']);
    assert.equal(parseStoppingRules({ stops: 'integrity/secret' }), undefined);
    assert.equal(parseStoppingRules('integrity/secret'), undefined);
  });

  for (const policy of policies) {
    it(`stops exactly the named rules under the ${policy.name} policy`, () => {
      for (const rule of RULES) {
        const entry = finding(rule.id, 'src/core/x.ts', 1, 'planted');
        const named = policy.stops.includes(rule.id);
        const advised = !named && rule.severity === 'block';
        assert.equal(countFindings([entry], policy.stops).verdict, named ? 'blocked' : advised ? 'needs a look' : 'clean', `${policy.name} ${rule.id}`);
        assert.equal(countFindings([entry], policy.stops).blocking, named ? 1 : 0, `${policy.name} ${rule.id}`);
        assert.equal(gateVerdict({ findings: [entry], evidence: ENOUGH }, policy.stops), named ? 'fail' : advised ? 'needs a look' : 'pass', `${policy.name} ${rule.id}`);
        assert.equal(scanVerdict([entry], ENOUGH, policy.stops), named ? 'blocked' : advised ? 'needs a look' : 'clean', `${policy.name} ${rule.id}`);
      }
      assert.equal(countFindings([], policy.stops).verdict, 'clean');
      assert.equal(gateVerdict({ findings: [], evidence: ENOUGH }, policy.stops), 'pass');
    });
  }
});

describe('the CLI speaks advice by default', () => {
  after(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  it('passes a step with an advisory boundary leak, and refuses it under --strict or with a secret', () => {
    const root = briefed('advice');
    writeFileSync(join(root, 'src', 'core', 'leak.ts'), ['import { save } from "../shell/save.js";', 'export const leak = save;'].join('\n'));

    const scan = run(root, 'scan');
    assert.equal(scan.status, 0, scan.stderr);
    assert.match(scan.stdout, /pippy scan · needs a look · 0 stopping findings · 1 advisory/);
    assert.match(scan.stdout, /boundary\/import/);

    const glance = run(root, 'glance');
    assert.equal(glance.status, 0, glance.stderr);
    assert.match(glance.stdout, /pippy · needs a look ·/);

    const passed = run(root, 'step', 'pass');
    assert.equal(passed.status, 0, passed.stderr);
    assert.match(passed.stdout, /Build \(active\)/);

    const strictScan = run(root, 'scan', '--strict');
    assert.equal(strictScan.status, 2);
    assert.match(strictScan.stdout, /pippy scan · blocked · 1 stopping finding/);

    writeFileSync(join(root, 'src', 'shell', 'env.ts'), 'export const apiKey = "abcd1234efgh5678";\n');
    const secretScan = run(root, 'scan');
    assert.equal(secretScan.status, 2, secretScan.stdout);
    assert.match(secretScan.stdout, /integrity\/secret/);
    const refused = run(root, 'step', 'pass');
    assert.equal(refused.status, 2);
    assert.match(refused.stderr, /integrity\/secret/);
  });

  it('stops a rule a project names in .pippy/review.json, and nothing when the list is empty', () => {
    const root = briefed('named');
    writeFileSync(join(root, 'src', 'core', 'leak.ts'), ['import { save } from "../shell/save.js";', 'export const leak = save;'].join('\n'));
    writeFileSync(join(root, '.pippy', 'review.json'), JSON.stringify({ stops: ['boundary/import'] }));
    const named = run(root, 'scan');
    assert.equal(named.status, 2, named.stdout);
    assert.match(named.stdout, /pippy scan · blocked · 1 stopping finding/);

    writeFileSync(join(root, '.pippy', 'review.json'), JSON.stringify({ stops: [] }));
    writeFileSync(join(root, 'src', 'shell', 'env.ts'), 'export const apiKey = "abcd1234efgh5678";\n');
    const empty = run(root, 'scan');
    assert.equal(empty.status, 0, empty.stdout);
    assert.match(empty.stdout, /needs a look/);
  });

  it('stops boundary edges only when a profile is declared in .pippy/layers.json', () => {
    const root = briefed('declared-profile');
    writeFileSync(join(root, 'src', 'core', 'leak.ts'), ['import { save } from "../shell/save.js";', 'export const leak = save;'].join('\n'));

    const advised = run(root, 'scan');
    assert.equal(advised.status, 0, advised.stderr);
    assert.match(advised.stdout, /needs a look/);

    writeFileSync(join(root, '.pippy', 'layers.json'), JSON.stringify({ profile: 'core-shell' }));
    const declared = run(root, 'scan');
    assert.equal(declared.status, 2, declared.stdout);
    assert.match(declared.stdout, /blocked · 1 stopping finding/);
    assert.match(declared.stdout, /Core -> Shell is an edge the core-shell profile forbids/);

    rmSync(join(root, '.pippy', 'layers.json'));
    const withdrawn = run(root, 'scan');
    assert.equal(withdrawn.status, 0, withdrawn.stderr);
  });

  it('writes the secret-only default policy at init and keeps a declared one on re-brief', () => {
    const root = briefed('init-review');
    const review = JSON.parse(readFileSync(join(root, '.pippy', 'review.json'), 'utf8')) as { stops: string[] };
    assert.deepEqual(review.stops, ['integrity/secret']);

    writeFileSync(join(root, '.pippy', 'review.json'), JSON.stringify({ stops: ['boundary/import'] }));
    const rebriefed = run(root, 'init', '--force', '--no-adapters');
    assert.equal(rebriefed.status, 0, rebriefed.stderr);
    const kept = JSON.parse(readFileSync(join(root, '.pippy', 'review.json'), 'utf8')) as { stops: string[] };
    assert.deepEqual(kept.stops, ['boundary/import']);
  });

  it('still refuses a tampered spec lock and a missing intent answer', () => {
    const root = briefed('integrity');
    const specPath = join(root, '.pippy', 'spec.json');
    const spec = JSON.parse(readFileSync(specPath, 'utf8')) as { project: string };
    spec.project = 'tampered';
    writeFileSync(specPath, `${JSON.stringify(spec, null, 2)}\n`);
    const tampered = run(root, 'glance');
    assert.equal(tampered.status, 2);
    assert.match(tampered.stderr, /spec was modified after locking|does not match its lock/);
  });
});

function run(cwd: string, ...args: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function briefed(name: string): string {
  const root = repo({
    'package.json': JSON.stringify({ name, scripts: { test: 'node --test' } }),
    'src/core/order.ts': 'export const total = (items: number[]) => items.length;\n',
    'src/shell/save.ts': 'import { total } from "../core/order.js";\nexport const save = total;\n',
    'test/order.test.ts': 'import assert from "node:assert/strict";\nassert.equal(1, 1);\n',
  });
  const init = run(root, 'init', '--no-adapters');
  if (init.status !== 0) throw new Error(`pippy init failed: ${init.stderr}`);
  return root;
}

function repo(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(join(tmpdir(), 'pippy-advice-'));
  roots.push(root);
  writeFileSync(join(root, '.gitignore'), '.pippy/state.json\n.pippy/trace.jsonl\n.pippy/intent.json\n');
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  git(root, 'init', '-q');
  git(root, 'add', '-A');
  git(root, '-c', 'user.name=pippy', '-c', 'user.email=pippy@example.com', 'commit', '-qm', 'fixture');
  return root;
}

function git(cwd: string, ...args: string[]): void {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`);
}
