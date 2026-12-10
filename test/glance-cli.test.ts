import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, describe, it } from 'node:test';

const CLI = fileURLToPath(new URL('../src/cli/main.js', import.meta.url));
const roots: string[] = [];

/**
 * Intent, from the captain's words ("i should understand under 2 seconds what is
 * going on", "have to understand at all") and PIF-3 part 4: the real commands
 * print a four-line card, one live strip, at most four agent repair lines, and
 * Ship waits for a person to answer the intent check.
 */
describe('pippy glance, watch and intent end to end', () => {
  after(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  it('shows the whole factory in four lines on a clean project', () => {
    const root = briefed('clean');
    const result = run(root, 'glance');
    assert.equal(result.status, 0, result.stderr);

    const lines = result.stdout.trimEnd().split('\n');
    assert.equal(lines.length, 4);
    assert.match(lines[0] ?? '', /^pippy · clean · ◉─○─○─○─○ · Brief · 0 stopping · 0 advisory · 3 files$/);
    assert.match(lines[1] ?? '', /^Intent \? .*Is that still true of this change\? · pippy intent --yes$/);
    assert.match(lines[2] ?? '', /^Hotspots none/);
    assert.match(lines[3] ?? '', /^Next pippy step pass at Brief · 6 invariants · 4 transitions · spec [0-9a-f]{12}$/);
  });

  it('names the boundary leak first, needs a look, and exits ready', () => {
    const root = briefed('leak');
    writeFileSync(
      join(root, 'src', 'core', 'bad.ts'),
      ['import { save } from "../shell/save.js";', 'export const leak = save;'].join('\n'),
    );

    const result = run(root, 'glance');
    assert.equal(result.status, 0, result.stderr);
    const lines = result.stdout.trimEnd().split('\n');
    assert.equal(lines.length, 4);
    // PIF-39 decision-ledger: the status line also names the open decision waiting on a person.
    assert.match(lines[0] ?? '', /^pippy · needs a look · ◉─○─○─○─○ · Brief · 0 stopping · 1 advisory · \d+ files · 1 open decision$/);
    assert.match(lines[2] ?? '', /^Hotspots 1 src\/core\/bad\.ts:1 boundary\/import/);
    assert.match(lines[3] ?? '', /^Next src\/core\/bad\.ts:1 boundary\/import · /);
  });

  it('gives an agent at most four terse repair lines, and silence on a clean change', () => {
    const clean = briefed('agent-clean');
    const quiet = run(clean, 'scan', '--agent');
    assert.equal(quiet.status, 0, quiet.stderr);
    assert.equal(quiet.stdout, '');

    const root = briefed('agent');
    writeFileSync(
      join(root, 'src', 'core', 'bad.ts'),
      ['export function fetchNow() {', '  return Date.now();', '}'].join('\n'),
    );
    const result = run(root, 'scan', '--agent');
    assert.equal(result.status, 0, result.stderr);
    // PIF-39 part 1: the repair line now carries why, later, horizon and the
    // ask, still as one of at most four lines. Full coverage is rule-voice.test.ts.
    assert.equal(
      result.stdout.trimEnd(),
      'src/core/bad.ts:2 purity/clock · pass the instant in from the shell · why: a result that depends on the real clock cannot be replayed, so the same input gives a different answer each run · later: a failing test passes on retry, and nobody can say which run was right · breaks now · ask: which instant should this decision use, and who owns supplying it?',
    );
  });

  it('prints one live strip, once when asked', () => {
    const root = briefed('watch');
    const result = run(root, 'watch', '--once');
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^pippy watch · ◉ Brief · 0 stopping · 0 advisory · 3 files · \d{2}:\d{2}:\d{2}\n$/);

    writeFileSync(join(root, 'src', 'core', 'bad.ts'), 'export const at = Date.now();\n');
    const advised = run(root, 'watch', '--once');
    assert.equal(advised.status, 0, advised.stderr);
    assert.match(advised.stdout, /0 stopping · 1 advisory/);
  });

  it('refuses an interval it cannot mean', () => {
    const root = briefed('interval');
    const result = run(root, 'watch', '--interval', 'soon');
    assert.equal(result.status, 1);
    assert.match(result.stderr, /--interval must be a whole number above zero/);
  });

  it('keeps Ship shut until a person confirms the intent', () => {
    const root = briefed('ship');
    for (let step = 0; step < 4; step += 1) {
      const passed = run(root, 'step', 'pass');
      assert.equal(passed.status, 0, passed.stderr);
    }

    const blocked = run(root, 'step', 'pass');
    assert.equal(blocked.status, 2);
    assert.match(blocked.stderr, /ship needs the intent check: Core stays pure/);
    assert.match(blocked.stderr, /no intent answer is recorded/);

    const shown = run(root, 'intent');
    assert.equal(shown.status, 0, shown.stderr);
    assert.match(shown.stdout, /^pippy intent · unverified/);
    assert.match(shown.stdout, /Is that still true of this change\?/);

    const recorded = run(root, 'intent', '--yes');
    assert.equal(recorded.status, 0, recorded.stderr);
    assert.match(recorded.stdout, /^pippy intent · confirmed · spec sha256 [0-9a-f]{12}/);
    assert.ok(existsSync(join(root, '.pippy', 'intent.json')));

    const shipped = run(root, 'step', 'pass');
    assert.equal(shipped.status, 0, shipped.stderr);
    assert.match(shipped.stdout, /all five steps passed · ready to ship/);

    const card = run(root, 'glance');
    assert.equal(card.status, 0, card.stderr);
    assert.match(card.stdout, /^pippy · done · ●─●─●─●─● · all five passed/m);
    assert.match(card.stdout, /^Intent ✓ Core stays pure, and the Shell keeps every side effect\. · confirmed$/m);
    assert.match(card.stdout, /^Next ship the change · /m);
  });

  it('records a no and leaves Ship shut', () => {
    const root = briefed('declined');
    for (let step = 0; step < 4; step += 1) run(root, 'step', 'pass');

    const declined = run(root, 'intent', '--no');
    assert.equal(declined.status, 2, declined.stdout);
    assert.match(declined.stdout, /^pippy intent · not confirmed/);

    const blocked = run(root, 'step', 'pass');
    assert.equal(blocked.status, 2);
    assert.match(blocked.stderr, /the person said this change does not match the intent/);

    const saved = JSON.parse(readFileSync(join(root, '.pippy', 'intent.json'), 'utf8')) as { answer: string };
    assert.equal(saved.answer, 'no');
  });

  it('refuses to read or record an intent before the project is briefed', () => {
    const root = repo({ 'package.json': JSON.stringify({ name: 'unbriefed', scripts: {} }) });
    for (const args of [['intent'], ['intent', '--yes'], ['glance'], ['watch', '--once']] as const) {
      const result = run(root, ...args);
      assert.equal(result.status, 1, `pippy ${args.join(' ')} should refuse`);
      assert.match(result.stderr, /no readable \.pippy\/spec\.json; run pippy init/);
    }
  });
});

function run(cwd: string, ...args: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** A committed project that has been through `pippy init`, ready to glance at. */
function briefed(name: string): string {
  const root = repo({
    'package.json': JSON.stringify({ name, scripts: { test: 'node --test' } }),
    'src/core/order.ts': 'export const total = (items: number[]) => items.length;\n',
    'src/shell/save.ts': 'import { total } from "../core/order.js";\nexport const save = total;\n',
    'test/order.test.ts': 'import assert from "node:assert/strict";\nassert.equal(1, 1);\n',
  });
  const init = run(root, 'init');
  if (init.status !== 0) throw new Error(`pippy init failed: ${init.stderr}`);
  return root;
}

function repo(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(join(tmpdir(), 'pippy-glance-'));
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
