import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { applyMutant, BUILTIN_MUTANTS, type Mutant, type MutantOutcome } from '../core/index.js';
import { projectCommandEnvironment } from './git.js';

const MUTANT_TIMEOUT_MS = 180_000;
const EXCLUDED = new Set(['.git', 'node_modules', 'dist', '.pippy']);

/**
 * Runs the test command once per mutant against a throwaway copy of the
 * project, so the real tree is never broken. `node_modules` is linked, not
 * copied. A mutant whose text is absent is reported unapplied, never killed.
 */
export function runMutants(root: string, testCommand: string, mutants: readonly Mutant[] = BUILTIN_MUTANTS): readonly MutantOutcome[] {
  const applicable = mutants.filter((mutant) => appliesTo(root, mutant));
  if (applicable.length === 0) return mutants.map((mutant) => ({ id: mutant.id, applied: false, killed: false }));
  const copy = mkdtempSync(join(tmpdir(), 'pippy-mutants-'));
  try {
    prepareCopy(root, copy);
    return mutants.map((mutant) => (applicable.includes(mutant) ? runOne(copy, testCommand, mutant) : { id: mutant.id, applied: false, killed: false }));
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
}

function appliesTo(root: string, mutant: Mutant): boolean {
  const path = join(root, mutant.file);
  if (!existsSync(path)) return false;
  return applyMutant(readFileSync(path, 'utf8'), mutant) !== undefined;
}

function prepareCopy(root: string, copy: string): void {
  cpSync(root, copy, {
    recursive: true,
    filter: (source) => !source.split(sep).some((segment) => EXCLUDED.has(segment)),
  });
  const modules = join(root, 'node_modules');
  if (existsSync(modules)) symlinkSync(modules, join(copy, 'node_modules'), 'dir');
}

function runOne(copy: string, testCommand: string, mutant: Mutant): MutantOutcome {
  const path = join(copy, mutant.file);
  if (!existsSync(path)) return { id: mutant.id, applied: false, killed: false };
  const original = readFileSync(path, 'utf8');
  const broken = applyMutant(original, mutant);
  if (broken === undefined) return { id: mutant.id, applied: false, killed: false };
  writeFileSync(path, broken, 'utf8');
  try {
    // A runner left inside `node --test` passes NODE_TEST_CONTEXT down; a nested
    // discovery run would then exit 0 without running any test file at all.
    const env: NodeJS.ProcessEnv = { ...projectCommandEnvironment(process.env), PIPPY_NATIVE_TREE: 'mutant-copy', CI: '1' };
    delete env['NODE_TEST_CONTEXT'];
    const run = spawnSync(testCommand, {
      shell: true, cwd: copy, encoding: 'utf8', timeout: MUTANT_TIMEOUT_MS, env,
    });
    return { id: mutant.id, applied: true, killed: run.status !== 0 };
  } finally {
    writeFileSync(path, original, 'utf8');
  }
}
