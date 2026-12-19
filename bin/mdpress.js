#!/usr/bin/env node
// Preserve the original MCP identity for clients configured before Docamole.
process.env.DOCAMOLE_LEGACY_CLI = '1';
await import('../dist/cli/index.js');
