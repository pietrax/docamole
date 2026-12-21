// Windows GUI executables do not reliably preserve redirected stdio.
// Run the packaged MCP server with the console runtime shipped in this ZIP.
import { closeSync, openSync } from 'node:fs';
import { join } from 'node:path';
import { useBundledTools } from '../dist/core/exec.js';
import { projectRoot } from './mcp.mjs';

const resources = join(import.meta.dirname, '..', '..');
try {
  // A read handle keeps the Windows updater from swapping a running server.
  const marker = openSync(join(resources, 'DocamoleUpdate.sha256'), 'r');
  process.once('exit', () => closeSync(marker));
  useBundledTools(join(resources, 'tools'));
  process.env.DOCAMOLE_MCP_ROOT = await projectRoot(process.argv.slice(2));
  delete process.env.DOCAMOLE_LEGACY_CLI;
  const { startMcp } = await import('../dist/mcp/index.js');
  await startMcp();
} catch {
  console.error('Cannot start Docamole MCP. Check the installation and project folder.');
  process.exitCode = 1;
}
