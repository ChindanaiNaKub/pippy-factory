import { MCP_PROMPTS, MCP_TOOLS } from '../core/index.js';
import { MARKER, launcherCommand } from './launcher.js';

/**
 * One contract for every agent: the AGENTS.md block, the Cursor rule, the
 * native commands and the Claude skill are all built from these lines. A new
 * gate or tool changes one place, so a guide cannot drift from the server.
 */
export function guideBody(): readonly string[] {
  return [
    '## pippy-factory',
    '',
    'This project runs the pippy factory: Brief, Build, Clean, Prove, Ship. One `advance()` gate decides every move, from the terminal, a hook or MCP.',
    '',
    'For every change:',
    `1. Read \`${launcherCommand('glance')}\` for the state, intent, hotspots and next command.`,
    `2. Edit, run \`${launcherCommand('scan', '--agent')}\`, fix the first repair line and repeat until it prints nothing.`,
    `3. Run \`${launcherCommand('prove')}\` and read the verdict; a failing seed replays the run.`,
    `4. At Ship, ask a person to answer the intent check with \`${launcherCommand('intent', '--yes')}\` or \`${launcherCommand('intent', '--no')}\`. Never answer it for them.`,
    `5. Pass the step with \`${launcherCommand('step', 'pass')}\` only when the scan is silent and the proof passes.`,
    '',
    'Stop when the scan is silent, the proof passes and the next command needs a person. Do not edit `.pippy/spec.json` or `.pippy/state.json` to get past a gate; a spec edit breaks its lock until a person reviews it.',
    '',
    'Exit `0` means pass, `2` means blocked or a broken spec lock, `1` means an error. Silence from a hook means the edit passed; repair lines or exit `2` mean fix the first line and repeat.',
    '',
    'With MCP tools, use `scan_diff`, `check_invariants` and `pippy_check` for the card and its one next command, `factory_status` and `factory_context` to read, and `factory_advance` to move a step. The `fix_change`, `explain_block`, `explain_rule` and `ship_check` prompts follow this loop; `explain_rule` (or `pippy explain <rule>`) prints one rule\'s bad example, why it hurts, what it costs later, its good example and the question to ask.',
  ];
}

/** Tool names come from the server itself, so a renamed tool cannot leave a stale rule. */
export function guideTools(): readonly string[] {
  return [
    '',
    `MCP tools: ${MCP_TOOLS.map((tool) => `\`${tool.name}\``).join(', ')}.`,
    `Prompts: ${MCP_PROMPTS.map((prompt) => `/\`${prompt.name}\``).join(', ')}.`,
  ];
}

export function agentGuide(): string {
  return [`<!-- ${MARKER}: begin -->`, ...guideBody(), `<!-- ${MARKER}: end -->`].join('\n');
}
