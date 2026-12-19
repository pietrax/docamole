import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { packageRoot } from '../core/paths.js';
import { callTool, toolError, tools } from './tools.js';

const MODERN = '2026-07-28';
const LEGACY = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const PREFIX = 'io.modelcontextprotocol/';
const appVersion = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')).version;
const capabilities = { tools: {} };
const instructions = 'List templates, then render an existing project-relative Markdown file. Choose a new output base name for revisions.';

type Id = string | number;
type Fields = Record<string, unknown>;

function object(v: unknown): v is Fields {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function validId(id: unknown): id is Id {
  return typeof id === 'string' || Number.isSafeInteger(id);
}

/** MCP stdio uses one JSON-RPC message per UTF-8 line. Never log to stdout. */
export async function startMcp(): Promise<void> {
  // Keep the advertised tool names stable for clients that pin a launcher.
  const oldLauncher = process.env.DOCAMOLE_LEGACY_CLI === '1';
  const serverInfo = { name: oldLauncher ? 'mdpress' : 'docamole', version: appVersion };
  const advertised = oldLauncher
    ? tools.map((tool) => ({ ...tool, name: tool.name.replace(/^docamole_/, 'mdpress_') }))
    : tools;
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  let legacy: 'new' | 'initializing' | 'ready' = 'new';
  const pending = new Map<Id, AbortController>();
  let queue = Promise.resolve();

  const send = (obj: Fields) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...obj }) + '\n');
  const error = (id: Id | null, code: number, message: string, data?: Fields) =>
    send({ id, error: { code, message, data } });

  for await (const line of lines) {
    if (!line.trim()) continue;
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      error(null, -32700, 'Parse error');
      continue;
    }
    if (!object(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
      error(null, -32600, 'Invalid request');
      continue;
    }
    const { id, method, params = {} } = message;
    if (id === undefined) {
      if (method === 'notifications/initialized' && legacy === 'initializing') legacy = 'ready';
      if (method === 'notifications/cancelled' && object(params) && validId(params.requestId)) {
        pending.get(params.requestId)?.abort();
      }
      continue;
    }
    if (!validId(id) || pending.has(id)) {
      error(null, -32600, 'Invalid or duplicate request ID');
      continue;
    }
    if (!object(params) || (params._meta !== undefined && !object(params._meta))) {
      error(id, -32602, 'Invalid params');
      continue;
    }

    // Modern requests negotiate per message. A previous discovery must never
    // grant a later request permission to omit its metadata.
    const meta = params._meta;
    const requested = meta?.[PREFIX + 'protocolVersion'];
    const modern = requested !== undefined;
    if (modern && typeof requested !== 'string') {
      error(id, -32602, 'Invalid protocol version');
      continue;
    }
    if (modern && requested !== MODERN) {
      error(id, -32022, 'Unsupported protocol version', { supported: [MODERN, ...LEGACY], requested });
      continue;
    }
    if (modern && !object(meta?.[PREFIX + 'clientCapabilities'])) {
      error(id, -32602, 'Missing client capabilities');
      continue;
    }
    const reply = (data: Fields) => send({
      id, result: modern ? { ...data, resultType: 'complete', _meta: { [PREFIX + 'serverInfo']: serverInfo } } : data,
    });

    if (method === 'initialize' && !modern) {
      const version = params.protocolVersion;
      if (legacy !== 'new' || typeof version !== 'string' || !object(params.capabilities)
        || !object(params.clientInfo) || typeof params.clientInfo.name !== 'string' || typeof params.clientInfo.version !== 'string') {
        error(id, -32602, 'Expected one initialize request with protocolVersion, capabilities and clientInfo');
        continue;
      }
      legacy = 'initializing';
      reply({ protocolVersion: LEGACY.includes(version) ? version : LEGACY[0], capabilities, serverInfo, instructions });
    } else if (method === 'ping') {
      reply({});
    } else if (!modern && (method === 'server/discover' || legacy !== 'ready')) {
      error(id, -32602, 'Include MCP version and client capabilities in _meta, or complete legacy initialization');
    } else if (method === 'server/discover') {
      reply({ supportedVersions: [MODERN, ...LEGACY], capabilities, instructions });
    } else if (method === 'tools/list') {
      if (params.cursor !== undefined) error(id, -32602, 'Invalid cursor');
      else reply({ tools: advertised });
    } else if (method === 'tools/call') {
      // Older clients may still have the original tool names in their cache.
      const { arguments: args = {} } = params;
      const name = typeof params.name === 'string' ? params.name.replace(/^mdpress_/, 'docamole_') : '';
      if (!tools.some((tool) => tool.name === name) || !object(args)) {
        error(id, -32602, 'Unknown tool or invalid arguments object');
        continue;
      }
      if (pending.size >= 8) {
        reply(toolError('The Docamole queue is full. Retry after a pending call completes.'));
        continue;
      }
      // Serialize rendering while still accepting cancellation and ping messages.
      const controller = new AbortController();
      pending.set(id, controller);
      queue = queue.then(async () => {
        try {
          if (controller.signal.aborted) return;
          const result = await callTool(name, args, controller.signal);
          if (!controller.signal.aborted) reply(result);
        } catch {
          if (!controller.signal.aborted) error(id, -32603, 'Internal error');
        } finally {
          pending.delete(id);
        }
      });
    } else {
      error(id, -32601, 'Method not found');
    }
  }
  await queue;
}
