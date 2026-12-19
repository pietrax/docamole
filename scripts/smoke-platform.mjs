#!/usr/bin/env node
// Test the extracted distribution without relying on the checkout's node_modules or a shell.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

const [folder, option, ...rest] = process.argv.slice(2);
assert(folder && (!option || option === '--mermaid') && !rest.length,
  'Usage: node scripts/smoke-platform.mjs <extracted-app> [--mermaid]');
const app = resolve(folder);
const entry = join(app, 'bin', 'docamole.js');
const fleet = join(app, 'examples', 'fleet');
const JSZip = createRequire(entry)('jszip'); // Runtime dependency shipped with Docamole.
const run = promisify(execFile);
const root = await mkdtemp(join(tmpdir(), 'docamole smoke '));
// Exercise the mdpress fallback without inheriting the caller's own catalog.
const inherited = Object.fromEntries(Object.entries(process.env)
  .filter(([name]) => !/^(?:DOCAMOLE|MDPRESS)_/i.test(name)));

async function cli(args, input = '', command = 'docamole') {
  const prefix = command.toUpperCase();
  const env = {
    ...inherited,
    [prefix + '_HOME']: join(root, 'config home'),
    [prefix + '_TEMPLATES_DIR']: join(root, 'team templates'),
    [prefix + '_MCP_ROOT']: root,
    TMPDIR: root, TMP: root, TEMP: root,
  };
  const task = run(process.execPath, [join(app, 'bin', command + '.js'), '--lang', 'en', ...args], {
    cwd: root, env, timeout: 150_000, windowsHide: true,
  });
  task.child.stdin.end(input);
  const { stdout, stderr } = await task;
  if (stderr) process.stderr.write(stderr);
  return stdout;
}

async function checkPair(stem, chart) {
  const pdf = await readFile(join(root, stem + '.pdf'), 'latin1');
  assert(pdf.startsWith('%PDF-') && pdf.trimEnd().endsWith('%%EOF'), stem + ': invalid PDF');
  assert.match(pdf, /\/Subtype\s*\/Image\b/, stem + ': missing PDF image');

  const doc = await JSZip.loadAsync(await readFile(join(root, stem + '.docx')), { checkCRC32: true });
  const body = await doc.file('word/document.xml').async('string');
  assert.match(body, /<w:drawing\b/, stem + ': missing Word drawing');
  const images = doc.file(/^word\/media\/(?!mdpress-logo\.).+\.png$/i);
  assert.equal(images.length, 1, stem + ': expected one embedded body image');
  const png = await images[0].async('nodebuffer');
  assert(png.length > 32 && png.readUInt32BE(0) === 0x89504e47, stem + ': invalid PNG');
  if (chart) {
    assert(png.equals(chart), stem + ': embedded chart differs from the source');
    assert.match(body, /Fleet readiness/);
    assert.match(await doc.file('word/header1.xml').async('string'), /West District/);
    assert.match(await doc.file('word/media/mdpress-logo.svg').async('string'), /<svg\b/);
    assert(doc.file('word/media/mdpress-logo.png'), stem + ': missing Word logo fallback');
  }
  console.log('Verified PDF and DOCX:', stem);
}

async function checkMcp(file, chart, command) {
  const output = command + ' MCP output';
  const call = (id, method, params = {}) => ({ jsonrpc: '2.0', id, method, params });
  const messages = [
    call(1, 'initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } }),
    call(undefined, 'notifications/initialized'),
    call(2, 'tools/list'),
    call(3, 'tools/call', { name: command + '_list_templates' }),
    call(4, 'tools/call', { name: command + '_render', arguments: {
      file, template: 'fleet@1', formats: ['pdf', 'docx'], output,
    } }),
  ];
  const stdout = await cli(['mcp'], messages.map((m) => JSON.stringify(m) + '\n').join(''), command);
  const replies = stdout.trim().split(/\r?\n/).map((line) => JSON.parse(line));
  assert.deepEqual(replies.map((r) => r.id).sort(), [1, 2, 3, 4]);
  const results = new Map(replies.map((r) => {
    assert(r.jsonrpc === '2.0' && r.result && !r.error && !r.result.isError, JSON.stringify(r));
    return [r.id, r.result];
  }));
  assert.equal(results.get(1).serverInfo.name, command);
  const names = results.get(2).tools.map((t) => t.name);
  assert.deepEqual(names.sort(), [command + '_list_templates', command + '_render']);
  assert(results.get(3).structuredContent.templates.some((t) => t.slug === 'fleet' && t.revision === 1 && !t.builtin));
  assert.deepEqual(results.get(4).structuredContent.outputs, [output + '.pdf', output + '.docx']);
  await checkPair(output, chart);
}

try {
  const doctor = await cli(['doctor']);
  for (const dep of ['pandoc', 'typst']) assert.match(doctor, new RegExp('✓ ' + dep + ' [0-9]+\\.'));
  console.log(doctor.trim());
  await cli(['templates', 'import', join(fleet, 'fleet.zip')]);
  const template = JSON.parse(await cli(['templates', 'show', 'fleet@1']));
  assert.equal(template.logo.file, 'logo.svg');

  // Use fresh names and an empty output directory so packaged samples cannot pass these checks.
  const file = 'fleet report.md';
  const chart = await readFile(join(fleet, 'availability.png'));
  const source = await readFile(join(fleet, 'fleet.md'), 'utf8');
  assert(source.includes('(availability.png)'));
  await mkdir(join(root, 'local charts'));
  await writeFile(join(root, 'local charts', 'fleet availability.png'), chart);
  await writeFile(join(root, file), source.replace('(availability.png)', '(<local charts/fleet availability.png>)'));
  for (const mode of ['offline', 'normal']) {
    const stem = mode + ' output';
    await cli(['render', file, '-t', 'fleet@1', '-f', 'pdf,docx', '-o', stem, ...(mode === 'offline' ? ['--offline'] : [])]);
    await checkPair(stem, chart);
  }
  await checkMcp(file, chart, 'docamole');
  await checkMcp(file, chart, 'mdpress');

  if (option === '--mermaid') {
    await writeFile(join(root, 'simple chart.md'), '# Dispatch\n\n```mermaid\nflowchart LR\n  A[Check] --> B[Ready]\n```\n');
    await cli(['render', 'simple chart.md', '-t', 'standard', '-f', 'pdf,docx', '--mermaid']);
    await checkPair('simple chart');
  }
  console.log('Platform smoke test passed:', process.platform, process.arch);
} finally {
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
}
