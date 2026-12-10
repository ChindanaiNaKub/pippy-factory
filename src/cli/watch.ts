import { cardVerdict, countFindings, watchStrip } from '../core/index.js';
import { pippyPaths } from '../shell/index.js';
import { readFactoryState, readVerifiedSpec } from './project.js';
import { collectFindings, type ScanRequest } from './scan.js';

export interface WatchOptions {
  readonly request: ScanRequest;
  readonly once: boolean;
  readonly intervalMs: number;
}

/**
 * A live strip that repaints one line: the step, the blockers and how much the
 * project holds. It reads the spec, the state and the sensors again on every
 * tick, so passing a step in another shell shows up without a restart.
 */
export async function watch(root: string, options: WatchOptions): Promise<number> {
  if (!options.once) {
    process.once('SIGINT', () => {
      process.stdout.write('\n');
      process.exit(0);
    });
  }

  const paths = pippyPaths(root);
  for (;;) {
    const read = readVerifiedSpec(paths);
    if ('error' in read) return fail(read.error, read.code);

    const state = readFactoryState(paths);
    if ('error' in state) return fail(state.error, 1);

    const collected = collectFindings(root, options.request);
    if ('error' in collected) return fail(collected.error, 1);

    const counts = countFindings(collected.facts.findings, collected.facts.stops);
    const line = watchStrip({
      state: state.state,
      counts,
      files: collected.facts.files,
      evidence: collected.facts.evidence,
      at: clockNow(),
    });

    if (options.once) {
      process.stdout.write(`${line}\n`);
      const verdict = cardVerdict(state.state, counts, collected.facts.evidence);
      return verdict === 'blocked' || verdict === 'refuse' ? 2 : 0;
    }
    process.stdout.write(`\r\u001b[2K${line}`);
    await sleep(options.intervalMs);
  }
}

function clockNow(): string {
  const now = new Date();
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
}

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function fail(error: string, code: number): number {
  process.stderr.write(`pippy: ${error}\n`);
  return code;
}
