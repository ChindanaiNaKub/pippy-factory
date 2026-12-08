import type { DiffFile } from './diff.js';
import { finding, type Finding } from './findings.js';

/**
 * The change itself, held to what the factory means: an agent may edit code, but
 * not the locked spec, and not the tests that stand between a broken behaviour
 * and a green run. These are facts about a diff, so they are read from its text.
 */
const SPEC_FILES = new Set(['.pippy/spec.json', '.pippy/spec.lock.json']);

/** A file a test runner would collect: a test folder, or a `*.test.ts` / `*_test.py` name. */
export function isTestFile(path: string): boolean {
  if (/(?:^|\/)(?:tests?|__tests__)\//.test(path)) return true;
  return /\.(?:test|spec)\.[cm]?[jt]sx?$|_test\.py$|(?:^|\/)test_[^/]+\.py$/.test(path);
}

/** A line that holds a test's claim about behaviour, in either language pippy reads. */
const ASSERTION = /\bassert\b|\bexpect\s*\(|\bshould\.|\bself\.assert|\bt\.(?:assert|is|deepEqual)\b/;

export function checkTamper(files: readonly DiffFile[]): Finding[] {
  const findings: Finding[] = [];
  for (const file of files) {
    // A spec a project adds has no earlier locked version to weaken; only an edit does.
    if (SPEC_FILES.has(file.path) && file.status !== 'added') {
      findings.push(
        finding('spec/tampered', file.path, 1, `the locked spec changed; review it, then run pippy spec lock`),
      );
      continue;
    }
    if (!isTestFile(file.path)) continue;
    if (file.status === 'deleted') {
      findings.push(
        finding('test/deleted', file.path, 1, 'a test file was deleted; restore it or say what now covers that behaviour'),
      );
      continue;
    }
    const removed = file.removed.filter((entry) => ASSERTION.test(entry.text));
    if (removed.length === 0) continue;
    const added = file.added.filter((entry) => ASSERTION.test(entry.text));
    if (added.length >= removed.length) continue;
    const where = removed[0] as { line: number };
    findings.push(
      finding(
        'test/weakened',
        file.path,
        where.line,
        `${removed.length - added.length} assertion(s) removed from a test; a weakened test hides a broken behaviour`,
      ),
    );
  }
  return findings;
}
