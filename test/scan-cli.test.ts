import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, describe, it } from 'node:test';
import { detectLayersOf, scanSources } from '../src/core/index.js';

const CLI = fileURLToPath(new URL('../src/cli/main.js', import.meta.url));
const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const roots: string[] = [];

/**
 * Intent, from the approved plan as revised by PIF-39 ("suggested but not
 * forced") and the captain's words ("detect the ai slop producing code",
 * "understand under 2 seconds"): the real pippy command advises on a bad
 * change at exit 0 by default, exits 2 only for a stopping rule or refused
 * evidence, says what and where in one line per finding, and stays quiet on a
 * clean project.
 */
describe('pippy scan end to end', () => {
  after(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  it('flags a Core file that imports the Shell as needing a look and names the line', () => {
    const root = repo({
      'package.json': JSON.stringify({ name: 'fixture', scripts: { test: 'node --test' } }),
      'src/core/order.ts': ["import { saveOrder } from '../shell/store.js';", 'export function place(id: string) {', '  return saveOrder(id);', '}'].join('\n'),
      'src/shell/store.ts': ['export function saveOrder(id: string) {', '  return id;', '}'].join('\n'),
    });

    const result = run(root, 'scan');
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /pippy scan · needs a look · 0 stopping findings · \d+ advisory/);
    assert.match(result.stdout, /! src\/core\/order\.ts:1 boundary\/import/);
    assert.match(result.stdout, /src\/core\/order\.ts:1 boundary\/import/);
  });

  it('scans a source folder that happens to share a skipped name', () => {
    const root = repo({
      'package.json': JSON.stringify({ name: 'fixture', scripts: { test: 'node --test' } }),
      'src/core/build/order.ts': ["import { saveOrder } from '../../shell/store.js';", 'export const total = saveOrder;'].join('\n'),
      'src/shell/store.ts': 'export const saveOrder = 1;\n',
      'dist/generated.ts': ["import { saveOrder } from '../src/shell/store.js';", 'export const copy = saveOrder;'].join('\n'),
    });

    const result = run(root, 'scan');
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /src\/core\/build\/order\.ts:1 boundary\/import/);
    assert.doesNotMatch(result.stdout, /dist\/generated\.ts/);
  });

  it('resolves a tsconfig path alias to the file it names', () => {
    const root = repo({
      'package.json': JSON.stringify({ name: 'fixture', scripts: { test: 'node --test' } }),
      'tsconfig.json': JSON.stringify({ compilerOptions: { baseUrl: '.', paths: { '@/*': ['src/*'] } } }),
      'src/core/order.ts': ["import { saveOrder } from '@/shell/store.js';", 'export const total = saveOrder;'].join('\n'),
      'src/shell/store.ts': 'export const saveOrder = 1;\n',
    });

    const result = run(root, 'scan');
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /src\/core\/order\.ts:1 boundary\/import/);
  });

  it('resolves a package imports alias to the file it names', () => {
    const root = repo({
      'package.json': JSON.stringify({
        name: 'fixture',
        scripts: { test: 'node --test' },
        imports: { '#shell/*': './src/shell/*.ts', '#exact': { node: './src/shell/store.ts' } },
      }),
      'src/core/order.ts': ["import { saveOrder } from '#shell/store.js';", 'export const total = saveOrder;'].join('\n'),
      'src/shell/store.ts': 'export const saveOrder = 1;\n',
    });

    const result = run(root, 'scan');
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /src\/core\/order\.ts:1 boundary\/import/);
  });

  it('refuses a project with no readable sources instead of calling it clean', () => {
    const root = repo({ 'package.json': JSON.stringify({ name: 'empty', scripts: {} }) });

    const result = run(root, 'scan');
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stdout, /pippy scan · refuse · 0 stopping findings · 0 advisory · 0 files/);
    assert.match(result.stdout, /no sources were read/);

    const json = run(root, 'scan', '--json');
    assert.equal(json.status, 2);
    const parsed = JSON.parse(json.stdout) as { verdict: string; evidence: { count: number }; reasons: string[] };
    assert.equal(parsed.verdict, 'refuse');
    assert.equal(parsed.evidence.count, 0);
    assert.deepEqual(parsed.reasons, ['no sources were read']);
  });

  it('refuses a tree whose source file could not be read', () => {
    const root = repo({
      'package.json': JSON.stringify({ name: 'unreadable', scripts: {} }),
      'src/core/good.ts': 'export const good = 1;\n',
    });
    mkdirSync(join(root, 'src', 'core'), { recursive: true });
    writeFileSync(join(root, 'src', 'core', 'binary.ts'), Buffer.from([0, 1, 2, 3]));

    const result = run(root, 'scan');
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stdout, /pippy scan · refuse · 0 stopping findings/);
    assert.match(result.stdout, /1 unreadable source skipped/);
  });

  it('reports a clean project with exit code 0', () => {
    const root = repo({
      'package.json': JSON.stringify({ name: 'clean', scripts: { test: 'node --test' } }),
      'src/core/order.ts': ['export function total(items: number[]) {', '  return items.length;', '}'].join('\n'),
      'src/shell/store.ts': ["import { total } from '../core/order.js';", 'export const save = total;'].join('\n'),
    });

    const result = run(root, 'scan');
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /pippy scan · clean · 0 stopping findings · 0 advisory/);
  });

  it('reports only the lines the working change added', () => {
    const root = repo({
      'package.json': JSON.stringify({ name: 'diff', scripts: { test: 'node --test' } }),
      'src/core/clock.ts': ['export function now() {', '  return Date.now();', '}'].join('\n'),
    });

    const before = run(root, 'scan', '--diff');
    assert.equal(before.status, 0, before.stderr);
    assert.match(before.stdout, /0 stopping findings/);

    writeFileSync(
      join(root, 'src', 'core', 'random.ts'),
      ['export function pick() {', '  return Math.random();', '}'].join('\n'),
    );

    const afterEdit = run(root, 'scan', '--diff');
    assert.equal(afterEdit.status, 0, afterEdit.stderr);
    assert.match(afterEdit.stdout, /src\/core\/random\.ts:2 purity\/random/);
    assert.doesNotMatch(afterEdit.stdout, /src\/core\/clock\.ts/);
  });

  it('prints every finding as json for an agent', () => {
    const root = repo({
      'package.json': JSON.stringify({ name: 'json', scripts: {} }),
      'src/core/order.ts': ['export function chaos() {', '  return { at: Date.now(), id: Math.random() };', '}'].join('\n'),
    });

    const result = run(root, 'scan', '--json');
    assert.equal(result.status, 0, result.stderr);
    const parsed = JSON.parse(result.stdout) as {
      verdict: string;
      blocking: number;
      findings: { rule: string; path: string; line: number; message: string }[];
    };
    assert.equal(parsed.verdict, 'needs a look');
    assert.equal(parsed.blocking, 0);
    assert.deepEqual(
      parsed.findings.map((entry) => `${entry.rule}@${entry.path}:${entry.line}`),
      ['purity/clock@src/core/order.ts:2', 'purity/random@src/core/order.ts:2'],
    );
  });

  it('reads a diff larger than one mebibyte instead of reporting a missing repository', () => {
    const wide = (marker: string): string =>
      Array.from({ length: 10_000 }, (_unused, index) => `export const value${index} = '${marker}';`).join('\n');
    const names = ['wide.ts', 'wide2.ts', 'wide3.ts', 'wide4.ts'];
    const root = repo({
      'package.json': JSON.stringify({ name: 'wide', scripts: {} }),
      ...Object.fromEntries(names.map((name) => [`src/shell/${name}`, wide('one')])),
    });
    for (const name of names) writeFileSync(join(root, 'src', 'shell', name), wide('two'));

    const result = run(root, 'scan', '--diff');
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /pippy scan · clean/);
  });

  it('scans pippy-factory itself clean', () => {
    const result = run(REPO_ROOT, 'scan');
    assert.equal(result.status, 0, result.stdout);
    assert.match(result.stdout, /pippy scan · clean · 0 stopping findings · \d+ advisory/);
  });
});

/**
 * Intent, from the approved plan: the scan runs on every edit, so it has to stay
 * under 300ms or it becomes the reason people turn it off. Measured in process,
 * without node startup, over a repository larger than pippy-factory itself.
 */
describe('scan speed', () => {
  it('scans 200 files well under the 300ms edit budget', () => {
    const sources = Array.from({ length: 200 }, (_unused, index) => ({
      path: `src/core/module${index}.ts`,
      content: [
        ...(index === 0 ? [] : ["import { compute0 } from './module0.js';"]),
        `export function compute${index}(items: number[]) {`,
        '  let total = 0;',
        '  for (const item of items) {',
        '    if (item > 0) {',
        '      total += item;',
        '    }',
        '  }',
        '  return total;',
        '}',
      ].join('\n'),
    }));

    const started = performance.now();
    const report = scanSources(sources, detectLayersOf(sources));
    const elapsed = performance.now() - started;

    assert.equal(report.counts.blocking, 0);
    assert.ok(elapsed < 300, `scan of 200 files took ${elapsed.toFixed(1)}ms`);
  });
});

function run(cwd: string, ...args: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function repo(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(join(tmpdir(), 'pippy-scan-'));
  roots.push(root);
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
