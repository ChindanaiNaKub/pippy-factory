/**
 * The Model Context Protocol surface, as a pure translator: a line in, a line
 * out. It reads no disk and holds no project state. The shell supplies the
 * answers, so every tool reads the same gates the CLI reads and an MCP client
 * cannot see a second version of the truth.
 */
export const MCP_PROTOCOL_VERSION = '2025-06-18';

export interface McpTool {
  readonly name: string;
  readonly description: string;
  /** A JSON Schema object: the client shows it to the model before a call. */
  readonly inputSchema: Record<string, unknown>;
}

export interface McpResource {
  readonly uri: string;
  readonly name: string;
  readonly description: string;
  readonly mimeType: string;
}

/** The names the approved plan fixed, in the order a client should read them. */
export const MCP_TOOLS: readonly McpTool[] = [
  {
    name: 'factory_status',
    description: 'Where the change stands: the four-line card, blockers, intent and next move.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'factory_context',
    description: 'What pippy knows about this project: languages, commands, layers and the locked spec.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'scan_diff',
    description: 'Run every sensor on the change and return at most four repair lines.',
    inputSchema: {
      type: 'object',
      properties: {
        staged: { type: 'boolean', description: 'Read what is staged for commit instead of the working change.' },
        base: { type: 'string', description: 'Read what this branch adds over a git ref.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'check_invariants',
    description: 'Simulate seeded runs, check every transition and replay the recorded trace.',
    inputSchema: {
      type: 'object',
      properties: {
        seed: { type: 'string', description: 'Replay one seed.' },
        runs: { type: 'integer', minimum: 1, description: 'How many seeds to try.' },
        steps: { type: 'integer', minimum: 1, description: 'How many actions in one run.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'factory_advance',
    description: 'Pass, fail, retry or restart the current step. Refused when a gate is closed.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['pass', 'fail', 'retry', 'restart'], description: 'The move to attempt.' },
      },
      required: ['action'],
      additionalProperties: false,
    },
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

export interface McpToolOutcome {
  readonly text: string;
  /** True only when the tool could not answer, never for a blocked change. */
  readonly failed?: boolean;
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
}

export const MCP_ERRORS = {
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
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

/**
 * One request in, one reply out. A notification gets no reply, because the
 * protocol forbids one; a request the server does not know is an error the
 * client can read, never a closed connection.
 */
export async function handleMcpMessage(message: McpMessage, handlers: McpHandlers): Promise<McpReply | undefined> {
  const isNotification = message.id === null && message.method.startsWith('notifications/');
  if (isNotification) return undefined;

  if (message.method === 'initialize') {
    const requested = paramsOf(message)['protocolVersion'];
    return reply(message.id, {
      protocolVersion: typeof requested === 'string' && requested.length > 0 ? requested : MCP_PROTOCOL_VERSION,
      capabilities: { tools: { listChanged: false }, resources: { subscribe: false, listChanged: false } },
      serverInfo: handlers.serverInfo,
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

function reply(id: string | number | null, result: unknown): McpReply {
  return { jsonrpc: '2.0', id, result };
}

function failure(id: string | number | null, code: number, message: string): McpReply {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

/** One text block: every answer fits in a few lines, and a failure still says why. */
function toolContent(outcome: McpToolOutcome): unknown {
  return {
    content: [{ type: 'text', text: outcome.text }],
    ...(outcome.failed === true ? { isError: true } : {}),
  };
}
