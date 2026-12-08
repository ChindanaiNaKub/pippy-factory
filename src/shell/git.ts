import { spawnSync } from 'node:child_process';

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

function run(root: string, args: readonly string[]): string | undefined {
  const result = spawnSync('git', [...args], { cwd: root, encoding: 'utf8' });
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
