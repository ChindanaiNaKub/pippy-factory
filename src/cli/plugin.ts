import { PIPPY_VERSION } from '../core/version.js';
import { guideBody, guideTools } from './guide.js';
import { LAUNCHER_PATH, MARKER } from './launcher.js';

/**
 * Where Claude Code auto-loads a repository plugin. A folder here with a
 * `.claude-plugin/plugin.json` loads its skill, hooks and MCP servers in a
 * session without a marketplace or an install step.
 */
export const CLAUDE_PLUGIN_DIR = '.claude/skills/pippy-factory';

export interface GeneratedFile {
  /** Project-relative path, so the same lines print on any computer. */
  readonly path: string;
  readonly text: string;
}

/**
 * One plugin for Claude Code: the skill teaches the loop, the SessionStart hook
 * puts the glance card in front of the model, and the MCP server offers the same
 * gate over stdio. Every command resolves the project-local launcher at run
 * time, so the whole bundle survives a moved checkout.
 */
export function claudePluginFiles(): readonly GeneratedFile[] {
  const root = CLAUDE_PLUGIN_DIR;
  return [
    {
      path: `${root}/.claude-plugin/plugin.json`,
      text: `${JSON.stringify(
        {
          name: 'pippy-factory',
          version: PIPPY_VERSION,
          description: `${MARKER}: the five-step factory gate, a pippy skill and a SessionStart glance hook`,
          author: { name: 'pippy-factory' },
          keywords: ['pippy', 'factory', 'agents'],
        },
        null,
        2,
      )}\n`,
    },
    {
      path: `${root}/hooks/hooks.json`,
      text: `${JSON.stringify(
        {
          hooks: {
            SessionStart: [
              {
                hooks: [
                  {
                    type: 'command',
                    command: `node "\${CLAUDE_PROJECT_DIR}/${LAUNCHER_PATH}" hook claude SessionStart`,
                    timeout: 30,
                  },
                ],
              },
            ],
          },
        },
        null,
        2,
      )}\n`,
    },
    {
      path: `${root}/.mcp.json`,
      text: `${JSON.stringify(
        {
          mcpServers: {
            pippy: {
              type: 'stdio',
              command: 'node',
              args: [`\${CLAUDE_PROJECT_DIR}/${LAUNCHER_PATH}`, 'mcp'],
            },
          },
        },
        null,
        2,
      )}\n`,
    },
    {
      path: `${root}/skills/pippy/SKILL.md`,
      text: skillText(),
    },
  ];
}

function skillText(): string {
  return [
    '---',
    'name: pippy',
    'description: Use this skill in a project that runs pippy-factory, to read its state, check a change, repair a finding, prove the gate or prepare a Ship step.',
    '---',
    '',
    `<!-- ${MARKER}: generated from the same guidance as AGENTS.md -->`,
    '',
    ...guideBody(),
    ...guideTools(),
    '',
  ].join('\n');
}
