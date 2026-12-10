/**
 * The Model Context Protocol surface, as a pure translator: a line in, a line
 * out. It reads no disk and holds no project state. The shell supplies the
 * answers, so every tool reads the same gates the CLI reads and an MCP client
 * cannot see a second version of the truth.
 *
 * Two eras share this stream: the legacy initialize handshake and the stateless
 * requests that name their version in per-request _meta. One tool list serves
 * both, so a client cannot reach a different factory by choosing an era.
 */

import { RULES, formatRuleExplanation, ruleExplanation } from './findings.js';

/** The highest legacy version this server speaks; the initialize answer uses it. */
export const MCP_PROTOCOL_VERSION = '2025-06-18';
/** The stateless version whose per-request metadata and discovery this server speaks. */
export const MCP_MODERN_VERSION = '2026-07-28';
/** Advertised highest first, so a client picking the first entry gets the newest era. */
export const MCP_SUPPORTED_VERSIONS: readonly string[] = [MCP_MODERN_VERSION, MCP_PROTOCOL_VERSION];

/** Handed to a model by a client at connection time: the loop in three sentences. */
export const MCP_INSTRUCTIONS = [
  'Edit the change, then call scan_diff and repair the first line it reports.',
  'Call check_invariants to prove the gate, then pippy_check for the card and the one next command.',
  'Move a step only with factory_advance; a written intent answer belongs to a person, not to a tool.',
].join(' ');

export interface McpToolAnnotations {
  readonly readOnlyHint: boolean;
  readonly destructiveHint?: boolean;
  readonly openWorldHint: false;
}

export interface McpTool {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  /** A JSON Schema object: the client shows it to the model before a call. */
  readonly inputSchema: Record<string, unknown>;
  readonly outputSchema?: Record<string, unknown>;
  readonly annotations: McpToolAnnotations;
}

export interface McpResource {
  readonly uri: string;
  readonly name: string;
  readonly description: string;
  readonly mimeType: string;
}

export interface McpPromptArgument {
  readonly name: string;
  readonly description: string;
  readonly required?: boolean;
}

export interface McpPromptMessage {
  readonly role: 'user';
  readonly content: { readonly type: 'text'; readonly text: string };
}

export interface McpPrompt {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly arguments: readonly McpPromptArgument[];
  readonly messages: readonly McpPromptMessage[];
}

/** Bounds an MCP client can impose on a proof run over the serial stdio queue. */
export const MCP_MAX_RUNS = 64;
export const MCP_MAX_STEPS = 1024;

const EMPTY_ARGS: Record<string, unknown> = { type: 'object', properties: {}, additionalProperties: false };
const READ_ONLY: McpToolAnnotations = { readOnlyHint: true, openWorldHint: false };
const CHANGES_STATE: McpToolAnnotations = { readOnlyHint: false, destructiveHint: true, openWorldHint: false };

const STATUS_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    verdict: { type: 'string', enum: ['needs a look', 'blocked', 'clean', 'done', 'refuse'] },
    blocking: { type: 'integer', minimum: 0 },
    warnings: { type: 'integer', minimum: 0 },
    files: { type: 'integer', minimum: 0 },
    spec: { type: 'string' },
    intent: {
      type: 'object',
      properties: {
        answer: { type: 'string', enum: ['yes', 'no', 'unverified'] },
        confirmed: { type: 'boolean' },
        question: { type: 'string' },
        reason: { type: 'string' },
      },
      required: ['answer', 'confirmed', 'question', 'reason'],
    },
    chunks: {
      type: 'array',
      items: {
        type: 'object',
        properties: { id: { type: 'string' }, text: { type: 'string' } },
        required: ['id', 'text'],
      },
    },
    hotspots: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          rank: { type: 'integer' },
          path: { type: 'string' },
          line: { type: 'integer' },
          rule: { type: 'string' },
          severity: { type: 'string' },
          fix: { type: 'string' },
          why: { type: 'string' },
          later: { type: 'string' },
          horizon: { type: 'string' },
          ask: { type: 'string' },
          goodExample: { type: 'string' },
          badExample: { type: 'string' },
        },
        required: ['rank', 'path', 'line', 'rule', 'severity', 'fix', 'why', 'later', 'horizon', 'ask', 'goodExample', 'badExample'],
      },
    },
  },
  required: ['verdict', 'blocking', 'warnings', 'files', 'spec', 'intent', 'chunks', 'hotspots'],
};

const CONTEXT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    project: { type: 'string' },
    languages: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          language: { type: 'string' },
          files: { type: 'integer' },
          lines: { type: 'integer' },
        },
        required: ['language', 'files', 'lines'],
      },
    },
    commands: { type: 'array', items: { type: 'string' } },
    layers: {
      type: 'object',
      properties: {
        kind: { type: 'string' },
        count: { type: 'integer' },
        rule: { type: 'string' },
      },
      required: ['kind', 'count', 'rule'],
    },
    spec: {
      type: 'object',
      properties: {
        digest: { type: 'string' },
        verified: { type: 'boolean' },
        invariants: { type: 'integer' },
        transitions: { type: 'integer' },
      },
      required: ['digest', 'verified', 'invariants', 'transitions'],
    },
    step: { type: 'string' },
  },
  required: ['project', 'languages', 'commands', 'layers', 'spec', 'step'],
};

const SCAN_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    verdict: { type: 'string', enum: ['clean', 'needs a look', 'blocked', 'refuse'] },
    files: { type: 'integer', minimum: 0 },
    blocking: { type: 'integer', minimum: 0 },
    warnings: { type: 'integer', minimum: 0 },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          line: { type: 'integer' },
          rule: { type: 'string' },
          severity: { type: 'string' },
          message: { type: 'string' },
          fix: { type: 'string' },
          why: { type: 'string' },
          later: { type: 'string' },
          horizon: { type: 'string' },
          ask: { type: 'string' },
          goodExample: { type: 'string' },
          badExample: { type: 'string' },
        },
        required: ['path', 'line', 'rule', 'severity', 'message', 'fix', 'why', 'later', 'horizon', 'ask', 'goodExample', 'badExample'],
      },
    },
  },
  required: ['verdict', 'files', 'blocking', 'warnings', 'findings'],
};

const CHECK_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    verdict: { type: 'string', enum: ['needs a look', 'blocked', 'clean', 'done', 'refuse'] },
    card: {
      type: 'array',
      items: {
        type: 'object',
        properties: { id: { type: 'string' }, text: { type: 'string' } },
        required: ['id', 'text'],
      },
    },
    next: { type: 'string' },
    scan: { type: 'string' },
    proof: { type: 'string' },
    check: { type: 'string' },
  },
  required: ['verdict', 'card', 'next', 'scan', 'proof', 'check'],
};

/** The names the approved plan fixed, in the order a client should read them. */
export const MCP_TOOLS: readonly McpTool[] = [
  {
    name: 'factory_status',
    title: 'pippy status',
    description: 'Where the change stands: the four-line card, stopping findings, intent and next move.',
    inputSchema: EMPTY_ARGS,
    outputSchema: STATUS_SCHEMA,
    annotations: READ_ONLY,
  },
  {
    name: 'factory_context',
    title: 'pippy context',
    description: 'What pippy knows about this project: languages, commands, layers and the locked spec.',
    inputSchema: EMPTY_ARGS,
    outputSchema: CONTEXT_SCHEMA,
    annotations: READ_ONLY,
  },
  {
    name: 'scan_diff',
    title: 'Scan the change',
    description: 'Run every sensor on the change and return at most four repair lines.',
    inputSchema: {
      type: 'object',
      properties: {
        staged: { type: 'boolean', description: 'Read what is staged for commit instead of the working change.' },
        base: { type: 'string', description: 'Read what this branch adds over a git ref.' },
        strict: { type: 'boolean', description: 'Restore the pre-advice answer: every historically blocking rule stops.' },
      },
      additionalProperties: false,
    },
    outputSchema: SCAN_SCHEMA,
    annotations: READ_ONLY,
  },
  {
    name: 'check_invariants',
    title: 'Check invariants',
    description: 'Simulate seeded runs, check every transition and replay the recorded trace.',
    inputSchema: {
      type: 'object',
      properties: {
        seed: { type: 'string', description: 'Replay one seed.' },
        runs: { type: 'integer', minimum: 1, maximum: MCP_MAX_RUNS, description: 'How many seeds to try.' },
        steps: { type: 'integer', minimum: 1, maximum: MCP_MAX_STEPS, description: 'How many actions in one run.' },
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: 'factory_advance',
    title: 'Advance the step',
    description: 'Pass, fail, retry or restart the current step. Refused when a gate is closed.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['pass', 'fail', 'retry', 'restart'], description: 'The move to attempt.' },
        strict: { type: 'boolean', description: 'Restore the pre-advice answer for the scan gate.' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    annotations: CHANGES_STATE,
  },
  {
    name: 'pippy_check',
    title: 'Check the change',
    description: 'Scan the change, prove the gate and return the card with the one next command.',
    inputSchema: {
      type: 'object',
      properties: {
        strict: { type: 'boolean', description: 'Restore the pre-advice answer: every historically blocking rule stops.' },
      },
      additionalProperties: false,
    },
    outputSchema: CHECK_SCHEMA,
    annotations: READ_ONLY,
  },
];

export const MCP_RESOURCES: readonly McpResource[] = [
  {
    uri: 'pippy://context',
    name: 'pippy context',
    description: 'Languages, commands, layers and the locked spec.',
    mimeType: 'text/plain',
  },
  {
    uri: 'pippy://status',
    name: 'pippy status',
    description: 'The same four chunks as pippy glance.',
    mimeType: 'text/plain',
  },
];

/** Static, user-invoked helpers; a client shows each as a slash command. */
export const MCP_PROMPTS: readonly McpPrompt[] = [
  {
    name: 'fix_change',
    title: 'Fix the change',
    description: 'Repair the first finding it reports and prove the fix before moving on.',
    arguments: [],
    messages: [
      {
        role: 'user',
        content: {
          type: 'text',
          text: [
            'Call scan_diff on this change. Repair the first line it reports, following the fix on that line.',
            'Run scan_diff again until it says clean or only advice remains, then check_invariants, then pippy_check.',
            'Stop when pippy_check gives a next command you have carried out and the change is clean.',
          ].join(' '),
        },
      },
    ],
  },
  {
    name: 'explain_block',
    title: 'Explain the block',
    description: 'Say which finding needs a look, what clears it and what proves the repair.',
    arguments: [],
    messages: [
      {
        role: 'user',
        content: {
          type: 'text',
          text: [
            'Call factory_status. If the card says it needs a look, name the finding and why it matters.',
            'Quote the one repair line it gives, say which tool proves the repair, and do not call factory_advance yet.',
          ].join(' '),
        },
      },
    ],
  },
  {
    name: 'explain_rule',
    title: 'Explain one rule',
    description: 'Why one pippy rule matters: the bad example, why it hurts, what it costs later, the good example and the question to ask.',
    arguments: [
      {
        name: 'rule',
        description: `A pippy rule id, such as boundary/import. Known rules: ${RULES.map((rule) => rule.id).join(', ')}.`,
        required: true,
      },
    ],
    // prompts/get replaces this template with the named rule's sections from RULES; the template only stands for listing.
    messages: [
      {
        role: 'user',
        content: {
          type: 'text',
          text: 'Explain the pippy rule named by the rule argument: show its bad example, why it hurts, what it costs later, its good example, and end with the question only a person can answer.',
        },
      },
    ],
  },
  {
    name: 'ship_check',
    title: 'Check before shipping',
    description: 'Read the whole gate before a Ship move, and ask a person for the intent answer.',
    arguments: [],
    messages: [
      {
        role: 'user',
        content: {
          type: 'text',
          text: [
            'Call pippy_check and read the card and its one next command.',
            'Only after a person confirms the intent sentence is true, record it with pippy intent --yes.',
            'Then move the step with factory_advance only if the card is clean and the proof passes; never answer the intent check on a person\'s behalf.',
          ].join(' '),
        },
      },
    ],
  },
];

export interface McpToolOutcome {
  readonly text: string;
  /** True only when the tool could not answer, never for a change that needs a look. */
  readonly failed?: boolean;
  /** A JSON object matching the tool's outputSchema; the text stays for older clients. */
  readonly structured?: Readonly<Record<string, unknown>>;
}

export interface McpHandlers {
  readonly serverInfo: { readonly name: string; readonly version: string };
  callTool(name: string, args: Readonly<Record<string, unknown>>): Promise<McpToolOutcome> | McpToolOutcome;
  readResource(uri: string): Promise<McpToolOutcome> | McpToolOutcome;
}

export interface McpMessage {
  readonly jsonrpc: '2.0';
  readonly id: string | number | null;
  readonly method: string;
  readonly params?: unknown;
}

export type McpReply =
  | { readonly jsonrpc: '2.0'; readonly id: string | number | null; readonly result: unknown }
  | { readonly jsonrpc: '2.0'; readonly id: string | number | null; readonly error: McpError };

export interface McpError {
  readonly code: number;
  readonly message: string;
  readonly data?: unknown;
}

export const MCP_ERRORS = {
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
  unsupportedProtocolVersion: -32022,
} as const;

export type ParsedLine =
  | { readonly kind: 'message'; readonly message: McpMessage }
  | { readonly kind: 'invalid'; readonly reason: string }
  | { readonly kind: 'empty' };

/** An empty line is nothing to answer; a line that is not a request is an error with no id. */
export function parseMcpLine(line: string): ParsedLine {
  const text = line.trim();
  if (text.length === 0) return { kind: 'empty' };

  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { kind: 'invalid', reason: 'the line is not JSON' };
  }
  return parseMcpMessage(value);
}

export function parseMcpMessage(value: unknown): ParsedLine {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { kind: 'invalid', reason: 'a request must be a JSON object' };
  }
  const record = value as Record<string, unknown>;
  const method = record['method'];
  if (typeof method !== 'string' || method.length === 0) {
    return { kind: 'invalid', reason: 'a request must name a method' };
  }
  const rawId = record['id'];
  const id = typeof rawId === 'string' || typeof rawId === 'number' ? rawId : null;
  return {
    kind: 'message',
    message: { jsonrpc: '2.0', id, method, ...(record['params'] !== undefined ? { params: record['params'] } : {}) },
  };
}

/** The version a modern request declares; absent means a legacy request with no declaration. */
export function requestedProtocolVersion(message: McpMessage): string | undefined {
  const params = paramsOf(message);
  const meta = params['_meta'];
  if (typeof meta !== 'object' || meta === null || Array.isArray(meta)) return undefined;
  const version = (meta as Record<string, unknown>)['io.modelcontextprotocol/protocolVersion'];
  return typeof version === 'string' ? version : undefined;
}

function mcpCapabilities(): Record<string, unknown> {
  return {
    tools: { listChanged: false },
    resources: { subscribe: false, listChanged: false },
    prompts: { listChanged: false },
  };
}

/**
 * One request in, one reply out. A notification gets no reply, because the
 * protocol forbids one; a request the server does not know is an error the
 * client can read, never a closed connection.
 */
export async function handleMcpMessage(message: McpMessage, handlers: McpHandlers): Promise<McpReply | undefined> {
  const isNotification = message.id === null && message.method.startsWith('notifications/');
  if (isNotification) return undefined;

  // A declared version is a claim about every field in the request. Answering a
  // version we do not speak would make the client parse our reply under the wrong rules.
  const requested = requestedProtocolVersion(message);
  if (requested !== undefined && !MCP_SUPPORTED_VERSIONS.includes(requested)) {
    return failure(
      message.id,
      MCP_ERRORS.unsupportedProtocolVersion,
      'Unsupported protocol version',
      { supported: [...MCP_SUPPORTED_VERSIONS], requested },
    );
  }

  if (message.method === 'server/discover') {
    return reply(message.id, {
      supportedVersions: [...MCP_SUPPORTED_VERSIONS],
      capabilities: mcpCapabilities(),
      _meta: { 'io.modelcontextprotocol/serverInfo': handlers.serverInfo },
      instructions: MCP_INSTRUCTIONS,
    });
  }

  if (message.method === 'initialize') {
    return reply(message.id, {
      // The only legacy version implemented, so an older client never gets a version
      // the server cannot speak just because it asked for one.
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: mcpCapabilities(),
      serverInfo: handlers.serverInfo,
      instructions: MCP_INSTRUCTIONS,
    });
  }

  if (message.method === 'ping') return reply(message.id, {});

  if (message.method === 'tools/list') return reply(message.id, { tools: MCP_TOOLS });

  if (message.method === 'tools/call') {
    const params = paramsOf(message);
    const name = params['name'];
    if (typeof name !== 'string' || name.length === 0) {
      return failure(message.id, MCP_ERRORS.invalidParams, 'tools/call needs a tool name');
    }
    if (!MCP_TOOLS.some((tool) => tool.name === name)) {
      return failure(message.id, MCP_ERRORS.invalidParams, `unknown tool: ${name}`);
    }
    const args = params['arguments'];
    const outcome = await handlers.callTool(name, typeof args === 'object' && args !== null ? (args as Record<string, unknown>) : {});
    return reply(message.id, toolContent(outcome));
  }

  if (message.method === 'resources/list') return reply(message.id, { resources: MCP_RESOURCES });

  if (message.method === 'resources/read') {
    const uri = paramsOf(message)['uri'];
    if (typeof uri !== 'string' || uri.length === 0) {
      return failure(message.id, MCP_ERRORS.invalidParams, 'resources/read needs a uri');
    }
    if (!MCP_RESOURCES.some((resource) => resource.uri === uri)) {
      return failure(message.id, MCP_ERRORS.invalidParams, `unknown resource: ${uri}`);
    }
    const outcome = await handlers.readResource(uri);
    return reply(message.id, {
      contents: [{ uri, mimeType: 'text/plain', text: outcome.text }],
      ...(outcome.failed === true ? { isError: true } : {}),
    });
  }

  if (message.method === 'prompts/list') {
    return reply(message.id, {
      prompts: MCP_PROMPTS.map(({ name, title, description, arguments: args }) => ({ name, title, description, arguments: args })),
    });
  }

  if (message.method === 'prompts/get') {
    const params = paramsOf(message);
    const name = params['name'];
    if (typeof name !== 'string' || name.length === 0) {
      return failure(message.id, MCP_ERRORS.invalidParams, 'prompts/get needs a prompt name');
    }
    const prompt = MCP_PROMPTS.find((candidate) => candidate.name === name);
    if (prompt === undefined) return failure(message.id, MCP_ERRORS.invalidParams, `unknown prompt: ${name}`);
    if (prompt.name === 'explain_rule') {
      const args = params['arguments'];
      const ruleId = typeof args === 'object' && args !== null ? (args as Record<string, unknown>)['rule'] : undefined;
      const known = RULES.map((rule) => rule.id).join(', ');
      if (typeof ruleId !== 'string' || ruleId.length === 0) {
        return failure(message.id, MCP_ERRORS.invalidParams, `explain_rule needs a rule argument: ${known}`);
      }
      const explanation = ruleExplanation(ruleId);
      if (explanation === undefined) {
        return failure(message.id, MCP_ERRORS.invalidParams, `unknown rule: ${ruleId} · known rules: ${known}`);
      }
      const text = [
        `Explain pippy rule ${explanation.id} to a person learning to judge agent-written code, without blindly trusting it.`,
        'Use these pippy facts and the same section order as `pippy explain`, then end by asking the question only a person can answer. Do not fix the code yet.',
        ...formatRuleExplanation(explanation),
      ].join('\n');
      return reply(message.id, { description: prompt.description, messages: [{ role: 'user', content: { type: 'text', text } }] });
    }
    return reply(message.id, { description: prompt.description, messages: prompt.messages });
  }

  return failure(message.id, MCP_ERRORS.methodNotFound, `unknown method: ${message.method}`);
}

/** The reply for a line that was never a request. */
export function invalidRequest(reason: string): McpReply {
  return failure(null, MCP_ERRORS.invalidRequest, reason);
}

export function parseError(): McpReply {
  return failure(null, MCP_ERRORS.parse, 'the line is not JSON');
}

function paramsOf(message: McpMessage): Record<string, unknown> {
  const params = message.params;
  return typeof params === 'object' && params !== null ? (params as Record<string, unknown>) : {};
}

function reply(id: string | number | null, result: Record<string, unknown>): McpReply {
  // Modern clients expect resultType; a legacy client treats an unknown key as noise.
  return { jsonrpc: '2.0', id, result: { resultType: 'complete', ...result } };
}

function failure(id: string | number | null, code: number, message: string, data?: unknown): McpReply {
  return { jsonrpc: '2.0', id, error: { code, message, ...(data !== undefined ? { data } : {}) } };
}

/** One text block: every answer fits in a few lines, and a failure still says why. */
function toolContent(outcome: McpToolOutcome): Record<string, unknown> {
  return {
    content: [{ type: 'text', text: outcome.text }],
    ...(outcome.structured !== undefined ? { structuredContent: outcome.structured } : {}),
    ...(outcome.failed === true ? { isError: true } : {}),
  };
}
