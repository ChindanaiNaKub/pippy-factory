import { finding, type Finding } from './findings.js';

/** A plain spelling that skips a git hook, as it appears in a command. */
export type HookBypass = '--no-verify' | 'commit -n' | 'LEFTHOOK=0' | 'core.hooksPath';

interface CommandToken {
  readonly text: string;
  /** Quoted text is an argument, never a flag: `'git commit -n'` in quotes names nothing. */
  readonly quoted: boolean;
}

const BYPASS_RULE = 'hook/bypass';

/**
 * The first plain hook bypass a command names, on word boundaries.
 *
 * Quoting tricks that hide a spelling inside a string are not caught, by
 * design: the matcher reads the tokens a shell would run, so a spelling
 * inside quotes is an argument, never a flag.
 */
export function findHookBypass(command: string): HookBypass | undefined {
  let expectingSubcommand = false;
  let inCommit = false;
  let skipNext = false;
  for (const token of tokenize(command)) {
    if (isSeparator(token)) {
      expectingSubcommand = false;
      inCommit = false;
      skipNext = false;
      continue;
    }
    if (!token.quoted) {
      const named = namedBypass(token.text);
      if (named !== undefined) return named;
    }
    if (skipNext) {
      skipNext = false;
      continue;
    }
    if (token.quoted) continue;
    if (inCommit) {
      if (token.text === '--') inCommit = false;
      else if (isShortFlagToken(token.text)) {
        const flag = scanCommitFlags(token.text);
        if (flag === 'commit -n') return flag;
        if (flag === 'skip-next') skipNext = true;
      }
      continue;
    }
    if (expectingSubcommand) {
      if (token.text.startsWith('-')) {
        if (token.text === '-c' || token.text === '-C') skipNext = true;
        continue;
      }
      expectingSubcommand = false;
      inCommit = token.text === 'commit';
      continue;
    }
    if (token.text === 'git' || token.text.endsWith('/git')) expectingSubcommand = true;
  }
  return undefined;
}

/** The finding the command gate raises for the bypass a command names, at the command itself. */
export function hookBypassFindings(command: string): readonly Finding[] {
  const bypass = findHookBypass(command);
  if (bypass === undefined) return [];
  return [finding(BYPASS_RULE, 'command', 1, `command names ${bypass}, which skips a git hook; run it without the bypass`)];
}

/** A bypass spelled as one token, on word boundaries so near misses name nothing. */
function namedBypass(text: string): HookBypass | undefined {
  if (/^LEFTHOOK=(?:"0"|'0'|0)$/.test(text)) return 'LEFTHOOK=0';
  if (text === '--no-verify' || text.startsWith('--no-verify=')) return '--no-verify';
  if (/(?:^|[^\w.])core\.hooksPath(?![\w.])/.test(text)) return 'core.hooksPath';
  return undefined;
}

function isSeparator(token: CommandToken): boolean {
  return !token.quoted && (token.text === '&&' || token.text === '||' || token.text === ';' || token.text === '|');
}

function isShortFlagToken(text: string): boolean {
  return text.length > 1 && text.startsWith('-') && !text.startsWith('--');
}

/**
 * One short-flag cluster after `git commit`: `n` skips the hook, while `m` or
 * `F` at the end of the cluster takes the next token as its argument, so a
 * message that begins with `n` is never read as the flag.
 */
function scanCommitFlags(text: string): 'commit -n' | 'skip-next' | undefined {
  const cluster = text.slice(1);
  for (const [index, flag] of [...cluster].entries()) {
    if (flag === 'n') return 'commit -n';
    if (flag === 'm' || flag === 'F') return index === cluster.length - 1 ? 'skip-next' : undefined;
  }
  return undefined;
}

/** Splits a command into shell tokens, keeping a quoted run inside its token. */
function tokenize(command: string): readonly CommandToken[] {
  const tokens: CommandToken[] = [];
  let text = '';
  let quoted = false;
  let started = false;
  const flush = () => {
    if (!started) return;
    tokens.push({ text, quoted });
    text = '';
    quoted = false;
    started = false;
  };
  for (let index = 0; index < command.length; index += 1) {
    const char = command[index] ?? '';
    if (char === '"' || char === "'") {
      started = true;
      quoted = true;
      text += char;
      index += 1;
      while (index < command.length && command[index] !== char) {
        text += command[index];
        index += 1;
      }
      if (index < command.length) text += command[index];
      continue;
    }
    if (/\s/.test(char)) {
      flush();
      continue;
    }
    started = true;
    text += char;
  }
  flush();
  return tokens;
}
