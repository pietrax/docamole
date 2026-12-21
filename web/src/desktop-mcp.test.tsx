import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import type { McpClient, McpSetup } from './desktop';
import { McpInstructions, McpPage } from './pages/McpPage';

afterEach(() => vi.unstubAllGlobals());

const setup: McpSetup = {
  platform: 'windows',
  command: 'C:\\My Apps\\Docamole.exe',
  folder: 'D:\\My Files\\Notes & drafts',
  args: ['--docamole-mcp', '--project=D:\\My Files\\Notes & drafts'],
  claude: '{"mcpServers":{"docamole":{}}}',
  codex: '[mcp_servers.docamole]\ncommand = "Docamole"',
};

const instructions = (client: McpClient) => renderToStaticMarkup(<McpInstructions client={client} setup={setup} />);

it('waits for a specific folder before showing server settings or running a local check', () => {
  const mcp = { chooseProject: vi.fn(), test: vi.fn(), openGuide: vi.fn() };
  vi.stubGlobal('window', { docamoleDesktop: { mcp } });
  const html = renderToStaticMarkup(<McpPage />);
  expect(html).toContain('Choose folder');
  for (const name of ['Claude Desktop', 'ChatGPT', 'Codex', 'Copy prompt']) expect(html).toContain(name);
  expect(html).not.toContain('Test local server');
  expect(html).not.toContain('Copy JSON');
  for (const method of Object.values(mcp)) expect(method).not.toHaveBeenCalled();
});

it('explains why the development build cannot be used to configure clients', () => {
  vi.stubGlobal('window', { docamoleDesktop: {} });
  const html = renderToStaticMarkup(<McpPage />);
  expect(html).toContain('installed version of Docamole Desktop');
  expect(html).not.toContain('<button');
});

it('offers the right configuration format without replacing existing servers', () => {
  const claude = instructions('claude');
  expect(claude).toContain('Copy JSON');
  expect(claude).toContain('keep the other entries');
  expect(claude).toContain('&quot;mcpServers&quot;');
  expect(claude).not.toContain('TOML');
  const codex = instructions('codex');
  expect(codex).toContain('Copy TOML');
  expect(codex).toContain('update just that section');
  expect(codex).toContain('[mcp_servers.docamole]');
  expect(codex).not.toContain('mcpServers');
});

it('separates ChatGPT desktop STDIO fields from the optional web tunnel', () => {
  const html = instructions('chatgpt');
  expect(html).toContain('STDIO');
  expect(html).toContain(setup.command);
  expect(html).toContain('--docamole-mcp');
  expect(html).toContain('--project=D:\\My Files\\Notes &amp; drafts');
  expect(html).toContain('Copy Command');
  expect(html).toContain('Copy Argument 2');
  expect(html).toContain('Secure MCP Tunnel');
  expect(html).not.toMatch(/localhost|127\.0\.0\.1|<input|href=/);
});
