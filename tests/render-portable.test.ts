import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/core/exec.js';
import { assetsDir } from '../src/core/paths.js';
import { hasTools, makePng, tempDir, unzipText } from './helpers.js';

// Exercise the Windows staging filter on every runner, including Unix CI.
describe.runIf(hasTools)('portable media staging', () => {
  let root: string;
  let work: string;
  let base: string;
  let input: string;
  const filter = join(assetsDir, 'filters', 'images.lua');

  beforeEach(async () => {
    root = await tempDir('mdpress media ');
    work = join(root, 'render');
    base = join(root, 'source \u03a9');
    await mkdir(base);
    await mkdir(join(work, 'mermaid-Abc123'), { recursive: true });
    const asset = join(base, 'chart 1.png');
    await writeFile(asset, makePng(60, 30));
    await writeFile(join(work, 'mermaid-Abc123', 'diagram-1.png'), makePng(80, 60));
    input = [
      '![Relative](<chart 1.png>)', '',
      `![Absolute](<${asset}>)`, '',
      '![Diagram](mermaid-Abc123/diagram-1.png)',
    ].join('\n');
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('prepares relative paths for a Typst project rooted at the render directory', async () => {
    const { stderr } = await run('pandoc', ['-f', 'markdown', '-t', 'typst', '--lua-filter', filter, '-o', 'doc.typ'], {
      input, cwd: work, env: { MDPRESS_BASE: base, MDPRESS_STAGE: '1' },
    });
    expect(stderr).not.toContain('mdpress:image-not-found');
    const template = await readFile(join(work, 'doc.typ'), 'utf8');
    expect(template).not.toContain('chart');
    expect(template.match(/media-1\.png/g)).toHaveLength(2);
    expect(template).toContain('mermaid-Abc123/diagram-1.png');
    expect((await readdir(work)).filter(name => name.startsWith('media-'))).toEqual(['media-1.png']);
    await run('typst', ['compile', '--root', '.', 'doc.typ', 'doc.pdf'], { cwd: work });
    expect((await readFile(join(work, 'doc.pdf'))).subarray(0, 4).toString()).toBe('%PDF');
  });

  it('embeds document images and generated diagrams from one local DOCX resource directory', async () => {
    const { stdout } = await run('pandoc', ['-f', 'markdown', '-t', 'docx', '--lua-filter', filter, '--resource-path=.', '-o', '-'], {
      input, cwd: work, env: { MDPRESS_BASE: base, MDPRESS_STAGE: '1' },
    });
    const document = await unzipText(stdout, 'word/document.xml');
    expect(document?.match(/<w:drawing>/g)).toHaveLength(3);
  });
});
