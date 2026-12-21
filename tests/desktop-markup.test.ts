import { readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderDesktopFile } from '../src/core/desktop-render.js';
import { prepareDocument, prepareOffline } from '../src/core/offline.js';
import { t } from '../src/i18n/index.js';
import { buildServer } from '../src/server/app.js';
import { hasTools, pdfPageCount, tempDir, unzipText } from './helpers.js';

describe.runIf(hasTools)('Desktop Markdown compatibility', () => {
  let root: string;
  let file: string;
  beforeEach(async () => {
    root = await tempDir('desktop markdown ');
    file = join(root, 'Draft.md');
    vi.stubEnv('DOCAMOLE_TEMPLATES_DIR', join(root, 'templates'));
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(root, { force: true, recursive: true });
  });

  async function convert(source: string) {
    await writeFile(file, source);
    const result = await renderDesktopFile({
      file, template: 'standard', formats: ['pdf', 'docx'], toc: false, cover: false,
    });
    expect(await readFile(file, 'utf8')).toBe(source);
    const [pdf, word] = await Promise.all(result.outputs.map(path => readFile(path)));
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    const xml = await unzipText(word, 'word/document.xml');
    return { pdf, xml, warnings: result.warnings };
  }

  it('converts styled text, comments and table line breaks while preserving code examples', async () => {
    const { xml, warnings } = await convert([
      '# Draft', '', '<!-- private editing note -->', '',
      '| Section | Notes |', '| --- | --- |', '| <b><i>Survey</i></b> | North<br/>South |', '',
      'Literal `<br>` example.',
    ].join('\n'));
    expect(warnings).not.toContain(t('warnings.desktopMarkup', {}, 'en'));
    expect(xml).not.toContain('private editing note');
    expect(xml).toContain('Survey');
    expect(xml).toMatch(/<w:b\b/);
    expect(xml).toMatch(/<w:i\b/);
    expect(xml).toMatch(/North[\s\S]*<w:br\s*\/>[\s\S]*South/);
    expect(xml).toContain('&lt;br&gt;');
  });

  it('preserves explicit page breaks in both formats', async () => {
    const { pdf, xml, warnings } = await convert([
      'One', '\\newpage', 'Two', '<div style="page-break-after: always;"></div>',
      'Three', '<!-- pagebreak -->', 'Four', '```{=typst}\n#pagebreak()\n```', 'Five',
    ].join('\n\n'));
    expect(warnings).not.toContain(t('warnings.desktopMarkup', {}, 'en'));
    expect(pdfPageCount(pdf)).toBe(5);
    expect(xml?.match(/<w:br w:type="page"\s*\/>/g)).toHaveLength(4);
  });

  it('keeps unsupported raw content inert and emits one review notice', async () => {
    const source = [
      'Before', '```{=typst}\n#pagebreak()\n#panic("must not execute")\n```',
      '```{=openxml}\n<w:fldSimple w:instr="custom"/>\n```', 'After',
    ].join('\n\n');
    const { json, warnings } = await prepareDocument(source, root, root, { offline: true, desktop: true });
    expect(json).not.toMatch(/"Raw(Block|Inline)"/);
    expect(warnings.map(w => w.key)).toEqual(['warnings.desktopMarkup']);
    const result = await convert(source);
    expect(result.warnings.filter(value => value === t('warnings.desktopMarkup', {}, 'en'))).toHaveLength(1);
    expect(result.xml).not.toContain('<w:fldSimple');
    expect(result.xml).toContain('must not execute');
    expect(result.xml).toContain('After');
  });

  it('does not relax image checks or standalone offline policy', async () => {
    await writeFile(file, '<b>Map</b><br>![external](https://example.invalid/chart.png)');
    await expect(renderDesktopFile({ file, template: 'standard', formats: ['pdf'] })).rejects.toThrow();
    expect(await readdir(root)).toEqual(['Draft.md']);
    await expect(prepareOffline('One<br>Two', root, root)).rejects.toMatchObject({ key: 'errors.offlineRaw' });
  });

  it('applies the same rules to pasted text, with no switch in the HTTP request', async () => {
    for (const desktop of [true, false]) {
      const app = await buildServer({ desktop, offline: true, language: 'en' });
      try {
        const response = await app.inject({
          method: 'POST', url: '/api/render', headers: { 'x-docamole': '1', host: 'localhost' },
          payload: { markdown: 'One<BR />Two', template: 'standard', format: 'docx', desktop: true, offline: false },
        });
        if (desktop) {
          expect(response.statusCode).toBe(200);
          expect(await unzipText(response.rawPayload, 'word/document.xml')).toMatch(/One[\s\S]*<w:br\s*\/>[\s\S]*Two/);
        } else {
          expect(response.statusCode).toBe(400);
          expect(response.json()).toMatchObject({ key: 'errors.offlineRaw' });
        }
      } finally {
        await app.close();
      }
    }
  });
});
