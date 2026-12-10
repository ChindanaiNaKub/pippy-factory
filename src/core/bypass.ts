import { finding, type Finding } from './findings.js';

/** A plain spelling that skips a git hook, as it appears in a command. */
export type HookBypass = '--no-verify' | 'commit -n' | 'LEFTHOOK=0' | 'core.hooksPath';

interface CommandToken {
  readonly text: string;
  /** Quoted text is an argument, never a flag: `'git commit -n'` in quotes names nothing. */
  readonly quoted: boolean;
}

const BYPASS_RULE = 'hook/bypass';
/** `git config` forms that read or remove a value instead of setting one. */
const READ_ONLY_CONFIG = new Set(['--get', '--get-all', '--get-regexp', '--unset', '--unset-all', '-l', '--list', '--rename-section', '--remove-section']);

/**
 * The first plain hook bypass a command names, on word boundaries.
 *
 * Quoting tricks that hide a spelling inside a string are not caught, by
 * design: the matcher reads the tokens a shell would run, so a spelling
 * inside quotes is an argument, never a flag. A flag's own argument is
 * skipped the same way, so a commit message that names a bypass is honest
 * work, and `core.hooksPath` counts only where a command sets it: reading
 * or unsetting it (`git config --get`, `--unset`) is never a bypass.
 */
export function findHookBypass(command: string): HookBypass | undefined {
  let expectingSubcommand = false;
  let inCommit = false;
  let inConfig = false;
  let configReadOnly = false;
  let previousWasHooksPathKey = false;
  let skipNext: 'argument' | 'config-value' | undefined;
  for (const token of tokenize(command)) {
    if (isSeparator(token)) {
      expectingSubcommand = false;
      inCommit = false;
      inConfig = false;
      configReadOnly = false;
      previousWasHooksPathKey = false;
      skipNext = undefined;
      continue;
    }
    if (skipNext === 'argument') {
      skipNext = undefined;
      previousWasHooksPathKey = false;
      continue;
    }
    if (!token.quoted) {
      const named = namedBypass(token.text);
      if (named !== undefined) return named;
    }
    if (inConfig && !configReadOnly && previousWasHooksPathKey && isValueToken(token)) return 'core.hooksPath';
    if (skipNext === 'config-value') {
      skipNext = undefined;
      previousWasHooksPathKey = false;
      continue;
    }
    previousWasHooksPathKey = !token.quoted && bareHooksPathKey(token.text);
    if (token.quoted) continue;
    if (inCommit) {
      if (token.text === '--') inCommit = false;
      else if (isShortFlagToken(token.text)) {
        const flag = scanCommitFlags(token.text);
        if (flag === 'commit -n') return flag;
        if (flag === 'skip-next') skipNext = 'argument';
      }
      continue;
    }
    if (inConfig) {
      if (READ_ONLY_CONFIG.has(token.text)) configReadOnly = true;
      continue;
    }
    if (expectingSubcommand) {
      if (token.text.startsWith('-')) {
        if (token.text === '-c' || token.text === '-C') skipNext = 'config-value';
        continue;
      }
      expectingSubcommand = false;
      inCommit = token.text === 'commit';
      inConfig = token.text === 'config';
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

/**
 * A bypass spelled as one token, on word boundaries so near misses name nothing.
 * `core.hooksPath` counts here only in its set-a-value token form
 * (`core.hooksPath=<value>`), never as a bare key being read or removed.
 */
function namedBypass(text: string): HookBypass | undefined {
  if (/^LEFTHOOK=0$/.test(text)) return 'LEFTHOOK=0';
  if (text === '--no-verify' || text.startsWith('--no-verify=')) return '--no-verify';
  if (/(?:^|[^\w.])core\.hooksPath=\S/.test(text)) return 'core.hooksPath';
  return undefined;
}

/** The bare key token a following value token would set, as in `git config core.hooksPath <path>`. */
function bareHooksPathKey(text: string): boolean {
  return /(?:^|[^\w.])core\.hooksPath$/.test(text);
}

/** A token that can be the value a bare `core.hooksPath` key is set to. */
function isValueToken(token: CommandToken): boolean {
  return token.quoted || !token.text.startsWith('-');
}

function isSeparator(token: CommandToken): boolean {
  return !token.quoted && (token.text === '&&' || token.text === '||' || token.text === ';' || token.text === '|' || token.text === '&' || token.text === '\n');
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

/** Splits a command into shell tokens, keeping a quoted run inside its token and separators as their own tokens. */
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
    if (char === '&' || char === '|' || char === ';') {
      flush();
      const pair = command[index + 1] === char && char !== ';';
      tokens.push({ text: pair ? char + char : char, quoted: false });
      if (pair) index += 1;
      continue;
    }
    if (char === '\n') {
      flush();
      tokens.push({ text: '\n', quoted: false });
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
