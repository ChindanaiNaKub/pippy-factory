import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { readSourceTexts } from './scan.js';

export interface WorkingDiff {
  /** Unified diff text with no context lines: only the added lines matter to a sensor. */
  readonly text: string;
  /** Paths git does not track yet; every line of a new file is new. */
  readonly untracked: readonly string[];
}

export interface DiffRequest {
  readonly staged?: boolean;
  readonly base?: string;
}

/**
 * Reads what changed without writing anything. `--diff` follows an agent's
 * working edit, `--staged` what is about to be committed, `--base` what a branch
 * adds. Untracked files are separate because git diff cannot see them.
 */
export function readWorkingDiff(root: string, request: DiffRequest = {}): WorkingDiff | undefined {
  const base = request.base;
  const args =
    request.staged === true
      ? ['diff', '--unified=0', '--no-color', '--cached']
      : base !== undefined
        ? ['diff', '--unified=0', '--no-color', base]
        : ['diff', '--unified=0', '--no-color', 'HEAD'];

  let result = run(root, args);
  if (result === undefined && base === undefined && request.staged !== true) {
    result = run(root, ['diff', '--unified=0', '--no-color']);
  }
  if (result === undefined) return undefined;

  const untracked = base === undefined && request.staged !== true ? listUntracked(root) : [];
  return { text: result, untracked };
}

/**
 * Where git keeps its hooks, asked of git itself so a linked worktree, a common
 * directory and a configured hooks path all resolve to the folder git will run.
 * Outside a repository there is no such folder, so the caller must skip instead
 * of creating one.
 */
export function gitHooksDirectory(root: string): string | undefined {
  const result = spawnSync('git', ['rev-parse', '--git-path', 'hooks'], { cwd: root, encoding: 'utf8' });
  if (result.error !== undefined || result.status !== 0) return undefined;
  const path = result.stdout.trim();
  return path.length === 0 ? undefined : resolve(root, path);
}

/**
 * A digest of HEAD plus every readable source file, so an answer given for
 * one tree cannot be spent on another. Factory state lives outside the
 * scanned sources, so recording the answer itself does not move the digest.
 */
export function treeDigest(root: string): string {
  const hash = createHash('sha256');
  hash.update(run(root, ['rev-parse', 'HEAD'])?.trim() ?? 'none');
  const { sources } = readSourceTexts(root);
  for (const source of [...sources].sort((left, right) => left.path.localeCompare(right.path))) {
    hash.update(source.path);
    hash.update('\0');
    hash.update(source.content);
    hash.update('\0');
  }
  return hash.digest('hex');
}

/**
 * The variables git can hand a hook, and with them a repository other than the
 * one the command was run in. A push from a linked worktree exports GIT_DIR to
 * its pre-push hook, so the suite the hook runs makes its fixture repositories
 * inside the worktree being pushed: 159 and then 117 fixture commits once landed
 * on a real branch that way. pippy keeps the variables for its own git reads,
 * which must see the project, and removes them for the commands it runs to
 * check it.
 */
const HOOK_GIT_VARIABLES = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_COMMON_DIR',
  'GIT_NAMESPACE',
  'GIT_PREFIX',
  'GIT_QUARANTINE_PATH',
  'GIT_SHALLOW_FILE',
  'GIT_CEILING_DIRECTORIES',
] as const;

/** The environment for a project command pippy runs: the person's, without the repository a hook passed in. */
export function projectCommandEnvironment(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const clean: NodeJS.ProcessEnv = { ...environment };
  for (const name of HOOK_GIT_VARIABLES) delete clean[name];
  return clean;
}

/** A generated file or a wide rename can exceed spawnSync's 1 MiB default and fail as a missing repository. */
const MAX_GIT_OUTPUT = 64 * 1024 * 1024;

function run(root: string, args: readonly string[]): string | undefined {
  const result = spawnSync('git', [...args], { cwd: root, encoding: 'utf8', maxBuffer: MAX_GIT_OUTPUT });
  if (result.error !== undefined || result.status !== 0) return undefined;
  return result.stdout;
}

function listUntracked(root: string): string[] {
  const output = run(root, ['ls-files', '--others', '--exclude-standard']);
  if (output === undefined) return [];
  return output
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}
