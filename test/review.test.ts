import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, describe, it } from 'node:test';
import {
  fingerprintOf,
  formatReviewLedger,
  openDecisions,
  parseReviewLedger,
  quietAcceptedFindings,
  recordForFinding,
  studioHtml,
  studioView,
  type Finding,
} from '../src/core/index.js';
import { initialState } from '../src/core/index.js';

const CLI = fileURLToPath(new URL('../src/cli/main.js', import.meta.url));
const roots: string[] = [];

const LEAK: Finding = {
  rule: 'boundary/import',
  severity: 'block',
  path: 'src/core/bad.ts',
  line: 1,
  message: 'core imports shell',
};
const TEXT = () => 'import { save } from "../shell/save.js";';

/**
 * Intent, from PIF-39 part decision-ledger: one record per decision in
 * `.pippy/review.jsonl` with a stable fingerprint of rule, path and a short
 * hash of the line; a person's accepted reason is the project's declared
 * exception and quirks that finding on later runs. A write then a read
 * returns the same decision, and an accepted finding is not reported again
 * unless a later decision supersedes it.
 */
describe('the decision ledger', () => {
  after(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  it('round-trips a record through the ledger text unchanged', () => {
    const record = recordForFinding(LEAK, TEXT(), 'accepted', 'the shell adapter is the seam here', '2026-12-10T00:00:00.000Z');
    assert.deepEqual(parseReviewLedger(formatReviewLedger([record])), [record]);
    assert.match(record.fingerprint, /^boundary\/import\|src\/core\/bad\.ts\|[0-9a-f]{8}$/);
  });

  it('fingerprints the line text, never the line number', () => {
    const line = TEXT();
    assert.equal(fingerprintOf(LEAK.rule, LEAK.path, line), fingerprintOf(LEAK.rule, LEAK.path, line));
    assert.notEqual(
      fingerprintOf(LEAK.rule, LEAK.path, line),
      fingerprintOf(LEAK.rule, LEAK.path, 'import { load } from "../shell/load.js";'),
    );
    assert.notEqual(fingerprintOf(LEAK.rule, LEAK.path, line), fingerprintOf('purity/io', LEAK.path, line));
  });

  it('quiets an accepted finding, and a later ask brings it back', () => {
    const textAt = () => TEXT();
    const accepted = recordForFinding(LEAK, TEXT(), 'accepted', 'declared exception');
    assert.deepEqual(quietAcceptedFindings([LEAK], [accepted], textAt), []);
    assert.deepEqual(openDecisions([LEAK], [accepted], textAt), []);

    const asked = recordForFinding(LEAK, TEXT(), 'ask', 'can this move to an interface?');
    assert.deepEqual(quietAcceptedFindings([LEAK], [accepted, asked], textAt), [LEAK]);
    const open = openDecisions([LEAK], [accepted, asked], textAt);
    assert.equal(open.length, 1);
    assert.equal(open[0]?.reason, 'can this move to an interface?');
  });

  it('records, quiets and lists through the real CLI', () => {
    const root = briefed('ledger');

    const listed = run(root, 'review');
    assert.equal(listed.status, 0, listed.stderr);
    assert.match(listed.stdout, /^pippy review · 1 open decision · 0 recorded$/m);
    assert.match(listed.stdout, /1\. src\/core\/bad\.ts:1 boundary\/import/);

    const refused = run(root, 'review', '--accept', '1');
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /accepting needs --reason/);

    const recorded = run(root, 'review', '--accept', '1', '--reason', 'the shell seam is intentional here');
    assert.equal(recorded.status, 0, recorded.stderr);

    const ledgerText = readFileSync(join(root, '.pippy', 'review.jsonl'), 'utf8');
    const records = parseReviewLedger(ledgerText);
    assert.equal(records?.length, 1);
    assert.equal(records?.[0]?.decision, 'accepted');
    assert.equal(records?.[0]?.reason, 'the shell seam is intentional here');
    assert.equal(records?.[0]?.rule, 'boundary/import');
    assert.equal(records?.[0]?.path, 'src/core/bad.ts');
    assert.equal(records?.[0]?.fingerprint, fingerprintOf('boundary/import', 'src/core/bad.ts', TEXT()));

    const scanned = run(root, 'scan', '--json');
    assert.equal(scanned.status, 0, scanned.stderr);
    const scan = JSON.parse(scanned.stdout) as { findings: Finding[] };
    assert.equal(scan.findings.filter((finding) => finding.rule === 'boundary/import').length, 0);

    const glance = run(root, 'glance', '--json');
    assert.equal(glance.status, 0, glance.stderr);
    const card = JSON.parse(glance.stdout) as { openDecisions: unknown[] };
    assert.deepEqual(card.openDecisions, []);

    const intent = run(root, 'intent');
    assert.equal(intent.status, 0, intent.stderr);
    assert.doesNotMatch(intent.stdout, /open decision/);
  });

  it('keeps an accepted line quiet when it moves, and asks again when it changes', () => {
    const root = briefed('ledger-move');
    assert.equal(run(root, 'review', '--accept', '1', '--reason', 'declared').status, 0);

    writeFileSync(join(root, 'src', 'core', 'bad.ts'), `// moved down\n${TEXT()}\nexport const leak = save;\n`);
    const moved = run(root, 'scan', '--json');
    const afterMove = JSON.parse(moved.stdout) as { findings: Finding[] };
    assert.equal(afterMove.findings.filter((finding) => finding.rule === 'boundary/import').length, 0);

    writeFileSync(
      join(root, 'src', 'core', 'bad.ts'),
      '// moved down\nimport { load } from "../shell/save.js";\nexport const leak = load;\n',
    );
    const edited = run(root, 'scan', '--json');
    const afterEdit = JSON.parse(edited.stdout) as { findings: Finding[] };
    assert.equal(afterEdit.findings.filter((finding) => finding.rule === 'boundary/import').length, 1);
  });

  it('shows open decisions at Ship and in the studio page', () => {
    const root = briefed('ledger-ship');
    assert.equal(run(root, 'review', '--ask', '1', '--reason', 'why is shell imported here?').status, 0);

    const intent = run(root, 'intent');
    assert.equal(intent.status, 0, intent.stderr);
    assert.match(intent.stdout, /open decision src\/core\/bad\.ts:1 boundary\/import/);
    assert.match(intent.stdout, /asked: why is shell imported here\?/);

    const view = studioView({
      state: initialState(),
      gates: { traceClear: true, scanClear: true, proofClear: true, intentClear: false },
      findings: [LEAK],
      files: 1,
      intent: {
        answer: 'no',
        confirmed: false,
        reason: 'unverified',
        prompt: { statement: 'Core stays pure', question: 'Is that still true?' },
      },
      proof: { verdict: 'pass', invariants: 1, transitions: { declared: 1, covered: 1 }, states: 1, runs: 1, seed: '1', digest: 'x' },
      trace: [],
      digest: 'digest',
      decisions: openDecisions([LEAK], [recordForFinding(LEAK, TEXT(), 'ask', 'why?')], () => TEXT()),
    });
    const html = studioHtml(view);
    assert.match(html, /Decisions/);
    assert.match(html, /src\/core\/bad\.ts:1/);
    assert.match(html, /asked: why\?/);
  });

  it('names a finding by rule, path and line, and a changed fingerprint does not quiet the new line', () => {
    const root = briefed('ledger-names');
    // The flagged line is line 2 while the open decision is number 1, so a
    // `--line 2` read as the list number would fail instead of recording.
    writeFileSync(join(root, 'src', 'core', 'bad.ts'), `// heading\n${TEXT()}\nexport const leak = save;\n`);

    const byLine = run(root, 'review', '--ask', '--rule', 'boundary/import', '--path', 'src/core/bad.ts', '--line', '2', '--reason', 'why is shell imported here?');
    assert.equal(byLine.status, 0, byLine.stderr);
    assert.match(byLine.stdout, /recorded ask/);

    const wrongHash = run(
      root, 'review', '--accept', '--fingerprint', 'boundary/import|src/core/bad.ts|deadbeef', '--reason', 'stale line',
    );
    assert.equal(wrongHash.status, 0, wrongHash.stderr);
    const scanned = run(root, 'scan', '--json');
    const scan = JSON.parse(scanned.stdout) as { findings: Finding[] };
    assert.equal(scan.findings.filter((finding) => finding.rule === 'boundary/import').length, 1);
    const records = parseReviewLedger(readFileSync(join(root, '.pippy', 'review.jsonl'), 'utf8'));
    assert.equal(records?.at(-1)?.fingerprint, 'boundary/import|src/core/bad.ts|deadbeef');
    assert.equal(records?.at(-1)?.decision, 'accepted');
  });

  it('refuses a malformed ledger instead of half-trusting it', () => {
    const root = briefed('ledger-bad');
    writeFileSync(join(root, '.pippy', 'review.jsonl'), 'not json\n');
    const result = run(root, 'scan');
    assert.equal(result.status, 1);
    assert.match(result.stderr, /review\.jsonl is not a decision ledger/);
  });
});

function run(cwd: string, ...args: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** A briefed project whose one flagged line is a boundary leak in Core. */
function briefed(name: string): string {
  const root = mkdtempSync(join(tmpdir(), 'pippy-review-'));
  roots.push(root);
  const files: Record<string, string> = {
    'package.json': JSON.stringify({ name, scripts: { test: 'node --test' } }),
    '.gitignore': '.pippy/state.json\n.pippy/trace.jsonl\n.pippy/intent.json\n',
    'src/core/order.ts': 'export const total = (items: number[]) => items.length;\n',
    'src/core/bad.ts': `${TEXT()}\nexport const leak = save;\n`,
    'src/shell/save.ts': 'import { total } from "../core/order.js";\nexport const save = total;\nexport const load = total;\n',
    'test/order.test.ts': 'import assert from "node:assert/strict";\nassert.equal(1, 1);\n',
  };
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  git(root, 'init', '-q');
  git(root, 'add', '-A');
  git(root, '-c', 'user.name=pippy', '-c', 'user.email=pippy@example.com', 'commit', '-qm', 'fixture');
  const init = run(root, 'init', '--no-adapters');
  if (init.status !== 0) throw new Error(`pippy init failed: ${init.stderr}`);
  return root;
}

function git(cwd: string, ...args: string[]): void {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`);
}
