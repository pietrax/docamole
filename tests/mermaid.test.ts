import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Catalog } from '../src/core/catalog.js';
import { prepareMermaid, windowsMermaidEntry } from '../src/core/mermaid.js';
import { builtinTemplatesDir } from '../src/core/paths.js';
import { renderFile } from '../src/core/render.js';
import { hasTools, makePng, tempDir, unzipText } from './helpers.js';

const source = '```mermaid\nflowchart LR\n  A --> B\n```';

async function npmShim(prefix: string, local: boolean, entry = './src/cli.js') {
  const modules = join(prefix, 'node_modules');
  const bin = local ? join(modules, '.bin') : prefix;
  const pkg = join(modules, '@mermaid-js', 'mermaid-cli');
  await mkdir(bin, { recursive: true });
  await mkdir(join(pkg, 'src'), { recursive: true });
  await writeFile(join(bin, 'mmdc.cmd'), '@exit /b 99\r\n');
  await writeFile(join(pkg, 'package.json'), JSON.stringify({ name: '@mermaid-js/mermaid-cli', bin: { mmdc: entry } }));
  const file = join(pkg, 'src', 'cli.js');
  await writeFile(file, '');
  return { bin, file };
}

describe('Mermaid preprocessing', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await tempDir('mdpress diagrams ');
    vi.stubEnv('PATH', dir + delimiter + process.env.PATH);
    const executable = process.platform === 'win32' ? (await npmShim(dir, false)).file : join(dir, 'mmdc');
    await writeFile(executable, `#!/usr/bin/env node
const fs = require('node:fs');
const arg = (flag) => process.argv[process.argv.indexOf(flag) + 1];
const config = JSON.parse(fs.readFileSync(arg('-c')));
if (config.securityLevel !== 'strict' || arg('-s') !== '2') process.exit(1);
const source = fs.readFileSync(arg('-i'), 'utf8');
if (source.includes('BAD')) {
  console.error('diagram syntax problem');
  process.exit(2);
}
fs.writeFileSync(arg('-o'), source.includes('INVALID') ? 'wrong format' : Buffer.from('${makePng(60, 35).toString('base64')}', 'base64'));
`, { mode: 0o755 });
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(dir, { recursive: true, force: true });
  });

  it('resolves global and local npm packages without running their Windows shims', async () => {
    const global = await npmShim(join(dir, 'global package'), false);
    const local = await npmShim(join(dir, 'local package'), true);
    const bad = await npmShim(join(dir, 'bad package'), true, '../other.js');
    await writeFile(join(dir, 'bad package', 'node_modules', '@mermaid-js', 'other.js'), '');
    expect(await windowsMermaidEntry(`"${global.bin}";${local.bin}`)).toBe(global.file);
    expect(await windowsMermaidEntry(`${bad.bin};${local.bin}`)).toBe(local.file);
    await expect(windowsMermaidEntry(bad.bin)).rejects.toMatchObject({ code: 'DEPENDENCY_MISSING' });
  });

  it('skips front matter, literal examples, other languages and unfinished fences', async () => {
    const text = ['---', 'example: |', '  ~~~mermaid', '  BAD', '  ~~~', '---',
      '````markdown', source, '````', '```js', 'BAD', '```', '~~~mermaid', 'BAD'].join('\n');
    expect(await prepareMermaid(text, dir)).toBe(text);
    expect((await readdir(dir)).filter((p) => p.startsWith('mermaid-'))).toEqual([]);
  });

  it('handles two styles of fence and preserves the surrounding source', async () => {
    const text = ['# Test', '', source, '', '~~~ {.mermaid}', 'graph TD', 'X --> Y', '~~~~', '', 'End.'].join('\n').replaceAll('\n', '\r\n');
    const result = await prepareMermaid(text, dir);
    expect(result).toMatch(/^# Test\r\n\r\n!\[\]\(<.*diagram-1\.png>\)\{width=95%\}\r\n\r\n!\[\]\(<.*diagram-2\.png>\)\{width=95%\}\r\n\r\nEnd\.$/);
    const subdir = (await readdir(dir)).find((p) => p.startsWith('mermaid-'))!;
    expect(result).toContain(`![](<${subdir}/diagram-1.png>)`);
    expect(await readFile(join(dir, subdir, 'diagram-1.mmd'), 'utf8')).toContain('A --> B');
    expect(await readFile(join(dir, subdir, 'diagram-2.mmd'), 'utf8')).toContain('X --> Y');
  });

  it('only requires mmdc when a diagram needs rendering', async () => {
    vi.stubEnv('PATH', join(dir, 'empty'));
    expect(await prepareMermaid('Plain document.', dir)).toBe('Plain document.');
    await expect(prepareMermaid(source, dir)).rejects.toMatchObject({ key: 'errors.mermaidMissing', code: 'DEPENDENCY_MISSING' });
  });

  it('reports the failing block and rejects invalid output', async () => {
    await expect(prepareMermaid(source + '\n\n~~~mermaid\nBAD\n~~~', dir)).rejects.toMatchObject({
      key: 'errors.mermaidFailed', params: { index: 2, details: 'diagram syntax problem' },
    });
    await expect(prepareMermaid('~~~mermaid\nINVALID\n~~~', dir)).rejects.toMatchObject({ code: 'RENDER_FAILED' });
  });

  it.runIf(hasTools)('embeds PNGs in PDF and DOCX only when explicitly enabled', async () => {
    const path = join(dir, 'source', 'report.md');
    await mkdir(join(dir, 'source'));
    await writeFile(path, source);
    const catalog = new Catalog({ builtinDir: builtinTemplatesDir, userDir: join(dir, 'templates') });
    const plain = await renderFile(path, { formats: ['docx'], templateRef: 'standard', catalog });
    const xml = await unzipText(await readFile(plain.outputs[0]), 'word/document.xml');
    expect(xml).toContain('flowchart');
    expect(xml).not.toContain('<a:blip');
    const result = await renderFile(path, { formats: ['pdf', 'docx'], templateRef: 'standard', mermaid: true, catalog });
    expect(result.warnings.map((w) => w.key)).not.toContain('warnings.imageNotFound');
    expect((await readFile(result.outputs[0])).toString('latin1')).toMatch(/\/Subtype\s*\/Image/);
    expect(await unzipText(await readFile(result.outputs[1]), 'word/document.xml')).toContain('<a:blip');
    await expect(renderFile(path, { formats: ['pdf'], offline: true, mermaid: true, catalog })).rejects.toMatchObject({
      key: 'errors.offlineMermaid', code: 'BAD_INPUT',
    });
  });
});
