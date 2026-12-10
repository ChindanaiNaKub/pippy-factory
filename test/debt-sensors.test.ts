import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  countFindings,
  detectLayersOf,
  rankHotspots,
  scanSources,
  type DiffScope,
} from '../src/core/index.js';
import { rulesOf, scanOf, sourcesOf } from './helpers/sensors.js';

/**
 * Intent, from the captain's words for PIF-39 part 5 ("detect the slop... that
 * will lead to bugs", offered as a choice with a reason, never forced): six
 * debt shapes warn with their why and never block, each at the line a person
 * would look at. A threshold crossing is typed here from the goal (40 lines,
 * 300 lines, six repeated lines, more than five importers), not computed by
 * the sensor under test.
 */
function longFunction(lines: number): string {
  const body = Array.from({ length: lines - 2 }, (_unused, index) => `  const step${index} = 1;`).join('\n');
  return `export function big() {\n${body}\n}\n`;
}

function longFile(lines: number): string {
  return Array.from({ length: lines }, (_unused, index) => `export const value${index} = 1;`).join('\n') + '\n';
}

const BLOCK = [
  '  const doubled = value * 2;',
  '  const shifted = doubled + 1;',
  '  const checked = shifted > 0;',
  '  const label = checked ? doubled : shifted;',
  '  const total = label + doubled;',
  '  return total;',
];

function repeatedTwice(): string {
  return [
    'export function first(value: number) {',
    ...BLOCK,
    '}',
    'export function second(value: number) {',
    ...BLOCK,
    '}',
    '',
  ].join('\n');
}

describe('debt sensors warn and never block', () => {
  it('flags a function over 40 lines at its declaration and leaves 40 alone', () => {
    const over = scanOf({ 'src/a.ts': longFunction(41) });
    assert.deepEqual(rulesOf(over.findings), ['debt/function-length@src/a.ts:1']);
    assert.equal(over.findings[0]?.severity, 'warn');
    assert.deepEqual(rulesOf(scanOf({ 'src/a.ts': longFunction(40) }).findings), []);
  });

  it('flags a file over 300 lines at line 301 and leaves 300 alone', () => {
    assert.deepEqual(rulesOf(scanOf({ 'src/a.ts': longFile(301) }).findings), ['debt/file-length@src/a.ts:301']);
    assert.deepEqual(rulesOf(scanOf({ 'src/a.ts': longFile(300) }).findings), []);
  });

  it('flags the second copy of a repeated six-line block, at its first line', () => {
    const report = scanOf({ 'src/a.ts': repeatedTwice() });
    assert.deepEqual(rulesOf(report.findings), ['debt/repeated-block@src/a.ts:10']);
  });

  it('flags an inline magic number and leaves named values and small counts alone', () => {
    const report = scanOf({
      'src/a.ts': [
        'export function poll() { return wait(30000); }',
        'export const MAX_RETRIES = 30000;',
        'export const timeout = 30000;',
        'export const pair = 2;',
        '',
      ].join('\n'),
    });
    assert.deepEqual(rulesOf(report.findings), ['debt/magic-number@src/a.ts:1']);
    const inTest = scanOf({ 'test/a.test.ts': 'test("adds up", () => { assert.equal(total(), 42); });\n' });
    assert.deepEqual(rulesOf(inTest.findings), []);
  });

  it('flags a hub imported by six production files and leaves five alone', () => {
    const importers = (count: number): Record<string, string> =>
      Object.fromEntries(
        Array.from({ length: count }, (_unused, index) => [
          `src/shell/importer${index}.ts`,
          "import { hub } from './hub.js';\n",
        ]),
      );
    const hub = "import { value } from './leaf.js';\nexport const hub = value;\n";
    const over = scanOf({ 'src/shell/hub.ts': hub, 'src/shell/leaf.ts': 'export const value = 1;\n', ...importers(6) });
    assert.deepEqual(rulesOf(over.findings), ['debt/hub-module@src/shell/hub.ts:1']);
    const atLimit = scanOf({ 'src/shell/hub.ts': hub, 'src/shell/leaf.ts': 'export const value = 1;\n', ...importers(5) });
    assert.deepEqual(rulesOf(atLimit.findings), []);
  });

  it('does not count test files as hub importers', () => {
    const files: Record<string, string> = {
      'src/hub.ts': 'export const hub = 1;\n',
    };
    for (let index = 0; index < 6; index += 1) {
      files[`test/importer${index}.test.ts`] =
        "import { hub } from '../src/hub.js';\ntest('uses it', () => { assert.equal(hub, 1); });\n";
    }
    assert.deepEqual(rulesOf(scanOf(files).findings), []);
  });
});

describe('a changed module with no test beside it', () => {
  function changedScan(files: Record<string, string>, path: string, line: number) {
    const sources = sourcesOf(files);
    const changed: DiffScope = { changed: new Map([[path, new Set([line])]]) };
    return scanSources(sources, detectLayersOf(sources), [], changed);
  }

  it('flags a changed module at its first changed line when no test names it', () => {
    const report = changedScan(
      {
        'src/pricing.ts': 'export const total = 1;\nexport const again = 1;\n',
        'test/other.test.ts': 'test("other", () => { assert.equal(1, 1); });\n',
      },
      'src/pricing.ts',
      2,
    );
    assert.deepEqual(rulesOf(report.findings), ['debt/untested-module@src/pricing.ts:2']);
  });

  it('stays quiet when a test beside the module exists, or a test imports it', () => {
    const beside = changedScan(
      {
        'src/pricing.ts': 'export const total = 1;\n',
        'test/pricing.test.ts': 'test("totals", () => { assert.equal(1, 1); });\n',
      },
      'src/pricing.ts',
      1,
    );
    assert.deepEqual(rulesOf(beside.findings), []);
    const imported = changedScan(
      {
        'src/pricing.ts': 'export const total = 1;\n',
        'test/checkout.test.ts':
          "import { total } from '../src/pricing.js';\ntest('totals', () => { assert.equal(total, 1); });\n",
      },
      'src/pricing.ts',
      1,
    );
    assert.deepEqual(rulesOf(imported.findings), []);
  });

  it('stays quiet on a whole-project scan, where nothing is marked changed', () => {
    const report = scanOf({ 'src/pricing.ts': 'export const total = 1;\n' });
    assert.deepEqual(rulesOf(report.findings), []);
  });
});

describe('debt joins the ranked advice without blocking the change', () => {
  it('warns only, so the verdict stays clean, and ranks with its voice attached', () => {
    const report = scanOf({
      'src/a.ts': 'export function poll() { return wait(30000); }\n',
      'src/b.ts': longFunction(41),
    });
    assert.equal(countFindings(report.findings).verdict, 'clean');
    assert.ok(report.findings.length > 0);
    assert.ok(report.findings.every((entry) => entry.severity === 'warn'));
    const [top] = rankHotspots(report.findings);
    assert.equal(top?.finding.rule.startsWith('debt/'), true);
    assert.ok((top?.why.length ?? 0) > 0);
    assert.ok((top?.ask.endsWith('?') ?? false));
    assert.ok((top?.horizon.length ?? 0) > 0);
  });
});
