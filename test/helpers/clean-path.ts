import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * A PATH that can run git, node and a shell hook but holds no coding-agent CLI.
 * Detection then depends on the fixtures, not on what happens to be installed on
 * the machine running the tests.
 */
const directory = mkdtempSync(join(tmpdir(), 'pippy-clean-path-'));
for (const name of ['git', 'node', 'npm', 'sh', 'dirname', 'rm', 'touch', 'mkdir', 'cat']) {
  const found = spawnSync('which', [name], { encoding: 'utf8' });
  const target = found.stdout.trim();
  if (target.length === 0) continue;
  try {
    symlinkSync(target, join(directory, name));
  } catch {
    // Already linked or unavailable; the tests that need it will say so.
  }
}

export const CLEAN_ENV: NodeJS.ProcessEnv = { ...process.env, PATH: directory };

export function removeCleanPath(): void {
  rmSync(directory, { recursive: true, force: true });
}
