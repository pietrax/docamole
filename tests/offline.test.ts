import { mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Catalog } from '../src/core/catalog.js';
import { prepareOffline } from '../src/core/offline.js';
import { builtinTemplatesDir } from '../src/core/paths.js';
import { render, renderFile } from '../src/core/render.js';
import { buildServer } from '../src/server/app.js';
import { hasTools, makePng, SVG_LOGO, tempDir, unzipText } from './helpers.js';

describe.runIf(hasTools)('offline rendering', () => {
  let root: string;
  let base: string;
  let work: string;
  let catalog: Catalog;

  beforeAll(async () => {
    root = await tempDir();
    base = join(root, 'source files');
    work = join(root, 'render');
    await mkdir(join(base, 'img'), { recursive: true });
    await mkdir(work);
    await writeFile(join(base, 'img', 'one two.png'), makePng(40, 30));
    await writeFile(join(base, 'img', 'drawing.svg'), SVG_LOGO);
    await writeFile(join(base, 'img', 'wrong.png'), 'Not a PNG');
    await writeFile(join(root, 'other.png'), makePng(20, 10));
    // A junction is possible without Windows developer mode or administrator privileges.
    const windows = process.platform === 'win32';
    if (windows) await symlink(root, join(base, 'link.png'), 'junction');
    else await symlink(join(root, 'other.png'), join(base, 'link.png'));
    await symlink(root, join(base, 'linked'), windows ? 'junction' : 'dir');
    catalog = new Catalog({ builtinDir: builtinTemplatesDir, userDir: join(root, 'templates') });
    await catalog.duplicate('report', 'vector', 'Vector report');
    await catalog.setLogo('vector', SVG_LOGO, 'svg');
  });

  afterAll(async () => {
    await rm(root, { force: true, recursive: true });
  });

  it.each([
    '![external](https://example.invalid/x.png)',
    '![ref][a]\n\n[a]: //example.invalid/x.png',
    '---\ntitle: "![remote](https://example.invalid/plot.jpg)"\n---\n\nTest',
    '![inline](data:image/png;base64,abc)',
    '![outside](../other.png)',
    '![outside](%2e%2e%2fother.png)',
    '![outside](file:///other.png)',
    '![alias](link.png)',
    '![alias](linked/other.png)',
    '![vector](img/drawing.svg)',
    '![malformed](img/wrong.png)',
    '![missing](missing.png)',
  ])('rejects disallowed images before writing output: %s', async markdown => {
    await expect(prepareOffline(markdown, base, work)).rejects.toMatchObject({
      code: 'BAD_INPUT', key: 'errors.offlineImage',
    });
  });

  it.each([
    '<img src="local.png">',
    'Text with `raw`{=typst}',
    '```{=openxml}\n<w:p/>\n```',
  ])('rejects raw input: %s', async markdown => {
    await expect(prepareOffline(markdown, base, work)).rejects.toMatchObject({ key: 'errors.offlineRaw' });
  });

  it('keeps links and literal code, drops template directives and stages each image once', async () => {
    const source = [
      '---', 'title: Sample', 'template: other', 'header-includes: ignored', '---',
      '![First](<img/one two.png>)', '', '![Second](img/one%20two.png)', '',
      '[Read](https://example.invalid/) and `![example](foo.png)`.',
    ].join('\n');
    const doc = await prepareOffline(source, base, work);
    expect(Object.keys(JSON.parse(doc).meta)).toEqual(['title']);
    expect(doc).toContain('https://example.invalid/');
    expect(doc).toContain('![example](foo.png)');
    expect(doc.match(/mdpress-asset-1\.png/g)).toHaveLength(2);
    expect(await readFile(join(work, 'mdpress-asset-1.png'))).toEqual(makePng(40, 30));
  });

  it('does not use a server-side source directory for pasted Markdown', async () => {
    const { template } = await catalog.resolve('standard');
    await expect(render({
      template, kind: 'pdf', offline: true, pasted: true, logoPath: null,
      fallbackTitle: 'Draft', baseDir: base, markdown: '![local](<img/one two.png>)',
    })).rejects.toMatchObject({ key: 'errors.offlineImage' });
  });

  it('enforces the server policy even when a client asks to disable it', async () => {
    const app = await buildServer({ catalog, offline: true, language: 'en' });
    try {
      const response = await app.inject({
        method: 'POST', url: '/api/render', headers: { 'x-mdpress': '1', host: 'localhost' },
        payload: { template: 'standard', markdown: '![local](chart.png)', offline: false },
      });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ key: 'errors.offlineImage' });
    } finally {
      await app.close();
    }
  });

  it('rejects optional renderer execution in offline mode', async () => {
    const { template } = await catalog.resolve('standard');
    await expect(render({
      template, kind: 'pdf', offline: true, mermaid: true, logoPath: null,
      fallbackTitle: 'Draft', baseDir: base, markdown: '# Report',
    })).rejects.toMatchObject({ key: 'errors.offlineMermaid' });
  });

  it.each(['report', 'vector'])('renders PDF and DOCX with a local image, placeholders and the %s logo', async templateRef => {
    const file = join(base, templateRef + '.md');
    await writeFile(file, [
      '---', 'title: Report', 'variables:', '  client: Northwind', '---', '',
      '# Results', '', 'For {{client}}.', '', '![Chart](<img/one two.png>)',
    ].join('\n'));
    const result = await renderFile(file, { formats: ['pdf', 'docx'], catalog, templateRef, offline: true });
    expect(result.warnings.filter(item => item.key !== 'warnings.fontMissing')).toEqual([]);
    expect((await readFile(result.outputs[0])).subarray(0, 4).toString()).toBe('%PDF');
    const docx = await readFile(result.outputs[1]);
    const document = await unzipText(docx, 'word/document.xml');
    expect(document).toContain('Northwind');
    expect(document?.match(/<w:drawing>/g)).toHaveLength(2);
    if (templateRef === 'vector') expect(await unzipText(docx, 'word/media/mdpress-logo.svg')).toContain('<svg');
  });
});
