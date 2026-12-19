import { spawnSync } from 'node:child_process';
import { link, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { packageRoot } from '../src/core/paths.js';
import { hasTools, tempDir, unzipText } from './helpers.js';

let home: string;
let root: string;

beforeEach(async () => {
  home = await tempDir();
  root = join(home, 'project');
  await mkdir(join(root, 'reports'), { recursive: true });
  await writeFile(join(root, 'reports/status.md'), '---\ntitle: Flight report\n---\n\n# Status\n\nReady.\n');
});
afterEach(async () => { await rm(home, { recursive: true, force: true }); });

function exchange(...messages: unknown[]) {
  return exchangeWith({}, ...messages);
}

function exchangeWith(env: NodeJS.ProcessEnv, ...messages: unknown[]) {
  const input = messages.map((m) => typeof m === 'string' ? m : JSON.stringify(m)).join('\r\n') + '\r\n';
  const client = spawnSync(process.execPath, ['--import', 'tsx', 'src/cli/index.ts', 'mcp'], {
    cwd: packageRoot,
    env: {
      ...process.env,
      DOCAMOLE_HOME: home, DOCAMOLE_TEMPLATES_DIR: join(home, 'templates'),
      DOCAMOLE_MCP_ROOT: root, MDPRESS_MCP_ROOT: join(home, 'missing'),
      DOCAMOLE_LEGACY_CLI: undefined, ...env,
    },
    input, encoding: 'utf8', timeout: 30000,
  });
  expect(client.status, client.stderr || client.error?.message).toBe(0);
  return client.stdout.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

const meta = {
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
  'io.modelcontextprotocol/clientCapabilities': {},
};
const request = (id: number, method: string, params: object = {}) => ({ jsonrpc: '2.0', id, method, params });
const render = (id: number, args: object) => request(id, 'tools/call', {
  _meta: meta, name: 'docamole_render', arguments: { file: 'reports/status.md', ...args },
});

describe('MCP stdio', () => {
  it('uses discovery and per-request metadata without an initialize handshake', () => {
    const [discovery, unsupported, missing, list, templates] = exchange(
      request(1, 'server/discover', { _meta: meta }),
      request(2, 'tools/list', { _meta: { ...meta, 'io.modelcontextprotocol/protocolVersion': 'unknown' } }),
      request(3, 'tools/list'),
      request(4, 'tools/list', { _meta: meta }),
      request(5, 'tools/call', { _meta: meta, name: 'docamole_list_templates' }),
    );
    expect(discovery.result).toMatchObject({ resultType: 'complete', capabilities: { tools: {} } });
    expect(discovery.result._meta['io.modelcontextprotocol/serverInfo'].name).toBe('docamole');
    expect(discovery.result.supportedVersions).toContain('2026-07-28');
    expect(unsupported.error).toMatchObject({ code: -32022, data: { requested: 'unknown' } });
    expect(missing.error.code).toBe(-32602);
    expect(list.result.tools.map((tool: { name: string }) => tool.name)).toEqual(['docamole_list_templates', 'docamole_render']);
    expect(templates.result.structuredContent.templates).toContainEqual(expect.objectContaining({ slug: 'standard', isDefault: true, revision: 1 }));
    expect(JSON.parse(templates.result.content[0].text)).toEqual(templates.result.structuredContent);
  });

  it.each([['2025-06-18', '2025-06-18'], ['unknown', '2025-11-25']])('negotiates the legacy version %s', (version, negotiated) => {
    const [init, early, list, ping] = exchange(
      request(0, 'initialize', { protocolVersion: version, capabilities: {}, clientInfo: { name: 'test', version: '1' } }),
      request(1, 'tools/list'),
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      request(2, 'tools/list'),
      request(3, 'ping'),
    );
    expect(init.result).toMatchObject({ protocolVersion: negotiated, serverInfo: { name: 'docamole' } });
    expect(early.error.code).toBe(-32602);
    expect(list.result.tools).toHaveLength(2);
    expect(ping).toEqual({ jsonrpc: '2.0', id: 3, result: {} });
  });

  it('advertises only the original pair for the mdpress launcher and accepts both names', () => {
    const [init, list, oldCall, newCall, unknown] = exchangeWith({ DOCAMOLE_LEGACY_CLI: '1' },
      request(0, 'initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } }),
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      request(1, 'tools/list'),
      request(2, 'tools/call', { name: 'mdpress_list_templates' }),
      request(3, 'tools/call', { name: 'docamole_list_templates' }),
      request(4, 'tools/call', { name: 'mdpress_invalid' }),
    ).sort((a, b) => a.id - b.id);
    expect(init.result.serverInfo.name).toBe('mdpress');
    expect(list.result.tools.map((tool: { name: string }) => tool.name)).toEqual(['mdpress_list_templates', 'mdpress_render']);
    expect(oldCall.result.structuredContent.templates.length).toBeGreaterThan(0);
    expect(newCall.result).toEqual(oldCall.result);
    expect(unknown.error.code).toBe(-32602);
  });

  it.runIf(hasTools)('accepts cached mdpress tools and falls back to MDPRESS_MCP_ROOT', async () => {
    const [templates, rendered] = exchangeWith({ DOCAMOLE_MCP_ROOT: undefined, MDPRESS_MCP_ROOT: root },
      request(0, 'tools/call', { _meta: meta, name: 'mdpress_list_templates' }),
      request(1, 'tools/call', { _meta: meta, name: 'mdpress_render', arguments: { file: 'reports/status.md' } }),
    );
    expect(templates.result.structuredContent.templates.length).toBeGreaterThan(0);
    expect(rendered.result.structuredContent.outputs).toEqual(['reports/status.pdf']);
    expect((await readFile(join(root, 'reports/status.pdf'))).subarray(0, 4).toString()).toBe('%PDF');
  });

  it('distinguishes malformed protocol messages and bad arguments, recovering after an error', () => {
    const responses = exchange(
      '{', [], request(1, 'unknown', { _meta: meta }), request(2, 'tools/call', { _meta: meta, name: 'unknown' }),
      render(3, { formats: ['png'] }), render(4, { offline: false }),
    );
    expect(responses.slice(0, 4).map((r) => r.error.code)).toEqual([-32700, -32600, -32601, -32602]);
    expect(responses.slice(4).map((r) => r.result.isError)).toEqual([true, true]);
  });

  it('rejects rooted, drive-relative and ambiguous paths before looking up files on any OS', () => {
    const invalid = [
      '/root.md', 'C:status.md', 'D:\\docs\\status.md', '\\\\server\\share\\status.md',
      'reports\\..\\status.md', 'reports/name:stream.md', 'LPT¹/notes.md', 'reports/nul.tar.md',
    ];
    const results = exchange(...invalid.map((file, i) => render(i, { file })));
    expect(results).toHaveLength(invalid.length);
    for (const { result } of results) {
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('relative .md');
    }
  });

  it('rejects reserved output stems, special characters, and paths on all platforms', () => {
    const invalid = ['con', 'CoM9.v2', 'aux .2', 'draft.', 'draft ', 'a*', 'folder\\export', 'C:export'];
    const results = exchange(...invalid.map((output, i) => render(i, { output })));
    expect(results).toHaveLength(invalid.length);
    for (const { result } of results) {
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('portable base name');
    }
  });

  it('rejects path escapes, links, non-Markdown inputs, and overwrites of any requested format', async () => {
    const outside = join(home, 'outside');
    await mkdir(outside);
    await writeFile(join(outside, 'outside.md'), 'Outside');
    await link(join(outside, 'outside.md'), join(root, 'hardlink.md'));
    // NTFS junctions work without the administrator privileges needed for file symlinks.
    await symlink(outside, join(root, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
    const outputLink = join(root, 'reports/link.pdf');
    if (process.platform === 'win32') await symlink(outside, outputLink, 'junction');
    else await symlink(join(outside, 'missing.pdf'), outputLink, 'file');
    await writeFile(join(root, 'reports/status.docx'), 'Keep');
    const invalid = [
      { file: '../outside/outside.md' }, { file: join(outside, 'outside.md') }, { file: 'hardlink.md' }, { file: 'linked\\outside.md' },
      { file: 'reports/status.txt' }, { output: '../other' }, { output: 'link' }, { formats: ['pdf', 'docx'] },
    ];
    const results = exchange(...invalid.map((args, i) => render(i, args)));
    expect(results.map((r) => r.result.isError)).toEqual(invalid.map(() => true));
    expect(results[2].result.content[0].text).toContain('hard links');
    expect(results[3].result.content[0].text).toContain('junctions');
    expect(results[6].result.content[0].text).toContain('already exists');
    expect(await readFile(join(root, 'reports/status.docx'), 'utf8')).toBe('Keep');
    expect((await readdir(join(root, 'reports'))).sort()).toEqual(['link.pdf', 'status.docx', 'status.md']);
    expect(await readdir(outside)).toEqual(['outside.md']);
  });

  it('honors cancellation before publishing and never responds to a notification', async () => {
    const responses = exchange(render(1, {}), { jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 1 } }, request(2, 'ping'));
    expect(responses).toEqual([{ jsonrpc: '2.0', id: 2, result: {} }]);
    expect(await readdir(join(root, 'reports'))).toEqual(['status.md']);
  });

  it.runIf(hasTools)('renders both files offline from a pinned template, returning only paths and warnings', async () => {
    const [both, collision] = exchange(
      render(1, { file: '.\\reports\\status.md', template: 'report@1', formats: ['pdf', 'docx'], toc: true, output: 'approved' }),
      render(2, { output: 'approved' }),
    );
    expect(both.result.structuredContent, both.result.content[0].text).toMatchObject({
      outputs: ['reports/approved.pdf', 'reports/approved.docx'], warnings: expect.any(Array),
    });
    expect(collision.result.isError).toBe(true);
    expect((await readFile(join(root, 'reports/approved.pdf'))).subarray(0, 4).toString()).toBe('%PDF');
    expect(await unzipText(await readFile(join(root, 'reports/approved.docx')), 'word/document.xml')).toContain('Ready.');
  });

  it.runIf(hasTools)('rejects remote images without leaking the source URL or leaving output behind', async () => {
    await writeFile(join(root, 'reports/status.md'), '![Logo](https://example.invalid/logo.png?secret=test)');
    const [result] = exchange(render(1, {}));
    expect(result.result.isError).toBe(true);
    expect(result.result.content[0].text).not.toContain('secret');
    expect(await readdir(join(root, 'reports'))).toEqual(['status.md']);
  });
});
