import { mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import JSZip from 'jszip';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Catalog } from '../src/core/catalog.js';
import { builtinTemplatesDir } from '../src/core/paths.js';
import { renderFile } from '../src/core/render.js';
import { buildServer } from '../src/server/app.js';
import { hasTools, makePng, SVG_LOGO, svgLinking, tempDir, unzipText } from './helpers.js';

const SECRET = 'CONFINEMENT-SECRET-7f3a';

/** Every file stored in a DOCX, as text, to look for leaked bytes anywhere in the package. */
async function docxText(data: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(data);
  const parts = await Promise.all(Object.values(zip.files).map((file) => file.async('string')));
  return parts.join('\n');
}

/** Image XObjects in a PDF. Typst writes their dictionaries uncompressed. */
function pdfImages(data: Buffer): number {
  return data.toString('latin1').match(/\/Subtype\s*\/Image\b/g)?.length ?? 0;
}

// Standard (non-offline) rendering also processes Markdown received from other people.
// It must not copy files from outside the document folder into the output.
describe.runIf(hasTools)('standard rendering stays inside the document folder', () => {
  let root: string;
  let dir: string;
  let secretText: string;
  let catalog: Catalog;

  beforeAll(async () => {
    root = await tempDir('docamole-confine-');
    dir = join(root, 'project');
    secretText = join(root, 'private', 'token.txt');
    await mkdir(join(dir, 'img'), { recursive: true });
    await mkdir(join(root, 'private'));
    await writeFile(secretText, SECRET);
    await writeFile(join(root, 'private', 'outside.png'), makePng(30, 20));
    await writeFile(join(dir, 'img', 'inside.png'), makePng(40, 30));
    await writeFile(join(dir, 'img', 'vector.svg'), SVG_LOGO);
    await writeFile(join(dir, 'img', 'linking.svg'), svgLinking(secretText));
    await writeFile(join(dir, 'img', 'fake.png'), SECRET);
    const windows = process.platform === 'win32';
    await symlink(windows ? join(root, 'private') : join(root, 'private', 'outside.png'), join(dir, 'img', 'link.png'), windows ? 'junction' : 'file');
    catalog = new Catalog({ builtinDir: builtinTemplatesDir, userDir: join(root, 'templates') });
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  async function renderSource(name: string, markdown: string, formats: ('pdf' | 'docx')[]) {
    await writeFile(join(dir, name + '.md'), markdown);
    return renderFile(join(dir, name + '.md'), { formats, catalog, output: join(dir, 'out', name) });
  }

  it.each([
    ['block', '# R\n\n```{=typst}\n#raw(read("PATH"))\n```\n'],
    ['inline', '# R\n\nValue: `#raw(read("PATH"))`{=typst}\n'],
    ['title', '---\ntitle: "`#raw(read(\\"PATH\\"))`{=typst}"\n---\n\n# R\n'],
  ])('raw Typst (%s) cannot read a file outside the render folder', async (name, template) => {
    const markdown = template.replace('PATH', secretText.replaceAll('\\', '/'));
    // Typst resolves the path inside its project root, the private render folder, and fails.
    await expect(renderSource('raw-' + name, markdown, ['pdf'])).rejects.toMatchObject({ code: 'RENDER_FAILED' });
  });

  it.each([
    ['absolute', () => secretText],
    ['absolute image', () => join(root, 'private', 'outside.png')],
    ['parent', () => '../private/outside.png'],
    ['encoded parent', () => '%2e%2e/private/outside.png'],
    ['file URL', () => 'file://' + secretText.replaceAll('\\', '/')],
    ['symbolic link', () => 'img/link.png'],
    ['wrong content', () => 'img/fake.png'],
    ['linking SVG', () => 'img/linking.svg'],
  ])('skips a %s image with a warning in PDF and DOCX', async (name, src) => {
    const r = await renderSource('img-' + name.replace(/ /g, '-'), `# R\n\n![leak](<${src()}>)\n`, ['pdf', 'docx']);
    expect(r.warnings.map((w) => w.key)).toContain('warnings.imageRejected');
    expect(pdfImages(await readFile(r.outputs[0]))).toBe(0);
    const docx = await readFile(r.outputs[1]);
    expect(await docxText(docx)).not.toContain(SECRET);
    expect(await unzipText(docx, 'word/document.xml')).not.toContain('<w:drawing>');
  });

  it('keeps PNG and self-contained SVG images inside the document folder', async () => {
    const r = await renderSource('allowed', '# R\n\n![png](img/inside.png)\n\n![svg](img/vector.svg)\n', ['pdf', 'docx']);
    // Pandoc may also warn that rsvg-convert is missing for an SVG preview in Word.
    expect(r.warnings.filter((w) => w.key !== 'warnings.tool')).toEqual([]);
    expect(pdfImages(await readFile(r.outputs[0]))).toBeGreaterThan(0);
    const document = (await unzipText(await readFile(r.outputs[1]), 'word/document.xml')) ?? '';
    expect(document.match(/<w:drawing>/g)).toHaveLength(2);
  });

  it('keeps raw Typst that does not touch files', async () => {
    const r = await renderSource('pagebreak', '# One\n\n```{=typst}\n#pagebreak()\n```\n\n# Two\n', ['pdf']);
    expect((await readFile(r.outputs[0])).subarray(0, 4).toString()).toBe('%PDF');
  });

  it('the local web API cannot read files with offline turned off', async () => {
    const app = await buildServer({ catalog });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/render',
        headers: { host: '127.0.0.1', 'x-docamole': '1', 'content-type': 'application/json' },
        payload: { markdown: `# R\n\n\`\`\`{=typst}\n#raw(read("${secretText.replaceAll('\\', '/')}"))\n\`\`\`\n`, format: 'pdf', offline: false },
      });
      expect(res.statusCode).toBe(500);
      expect(res.json()).toMatchObject({ code: 'RENDER_FAILED' });
    } finally {
      await app.close();
    }
  });
});
