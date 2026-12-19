import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readFrontmatter } from '../src/core/frontmatter.js';
import { render } from '../src/core/render.js';
import { parseTemplate } from '../src/core/theme.js';
import { textContent } from '../src/core/typst.js';
import { parseBandText } from '../src/core/variables.js';
import { hasTools, tempDir, unzipText } from './helpers.js';

describe('document variables', () => {
  it('preserves scalar values and punctuation', () => {
    const md = '---\nvariables: { client: "**Acme**", revision: 0, project_ID: "001", is-final: false }\n---\n';
    expect(readFrontmatter(md).variables).toEqual({ client: '**Acme**', revision: '0', project_ID: '001', 'is-final': 'false' });
  });

  it.each(['[a, b]', '{client: [a, b]}', '{nested: {name: demo}}', '{bad name: 7}', '{count: .inf}'])(
    'reports invalid input %s',
    (input) => {
      expect(() => readFrontmatter(`---\nvariables: ${input}\n---\n`)).toThrow(
        expect.objectContaining({ code: 'BAD_INPUT', key: 'errors.variablesInvalid' }),
      );
    },
  );

  it('keeps unknown fields literal, prioritizes built-ins and expands only once', () => {
    expect(parseBandText('{client} {project} {constructor} {page}', { client: '{page}', page: 'wrong' })).toEqual([
      { kind: 'text', value: '{page} {project} {constructor} ' },
      { kind: 'field', name: 'page' },
    ]);
    expect(textContent('{ref}', { ref: 'A\"B $body$ #hello' })).toBe('[#"A\\"B $$body$$ #hello"]');
  });
});

describe.runIf(hasTools)('document variables in PDF and DOCX', () => {
  const template = parseTemplate({
    id: 'testvars',
    slug: 'review',
    name: 'Review',
    header: { center: { type: 'text', value: '{client}\n{project} / {protocol}' } },
    footer: { left: { type: 'text', value: '{classification} r{revision}' } },
  });
  const markdown = [
    '---',
    'title: Report',
    'variables:',
    '  client: \'North & <West> "$body$"\'',
    '  project: Transit',
    '  protocol: "007"',
    '  classification: Internal',
    '  revision: 2',
    '  offer: |-',
    '    10% **off**',
    '    {{project}}',
    '---',
    '',
    'Hello, {{client}}. {{unknown}}',
    '',
    'Offer {{offer}}',
    '',
    'Inline code `{{project}}`',
    '',
    '| Name | Reference |',
    '|---|---|',
    '| {{project}} | {{protocol}} |',
  ].join('\n');

  it.each([false, true])('renders literal text in bands, prose and tables (offline %s)', async (offline) => {
    const baseDir = await tempDir();
    const request = { template, markdown, baseDir, logoPath: null, fallbackTitle: 'review', offline };
    try {
      const pdf = await render({ ...request, kind: 'pdf', debug: true });
      try {
        expect(pdf.data.subarray(0, 4).toString()).toBe('%PDF');
        const typst = await readFile(join(pdf.workDir!, 'doc.typ'), 'utf8');
        expect(typst).toContain('North & <West> \\"$body$\\"\\nTransit / 007');
        expect(typst).toContain('Internal r2');
        expect(typst).toContain('Hello, North &');
        expect(typst).toContain('{{unknown}}');
      } finally {
        if (pdf.workDir) await rm(pdf.workDir, { recursive: true, force: true });
      }
      const docx = await render({ ...request, kind: 'docx' });
      const header = await unzipText(docx.data, 'word/header1.xml');
      expect(header).toContain('North &amp; &lt;West&gt; &quot;$body$&quot;');
      expect(header).toContain('<w:br/>');
      expect(header).toContain('Transit / 007');
      expect(await unzipText(docx.data, 'word/footer1.xml')).toContain('Internal r2');
      const body = await unzipText(docx.data, 'word/document.xml');
      expect(body).toContain('North &amp; &lt;West&gt;');
      expect(body).toContain('10% **off**');
      expect(body).toContain('{{unknown}}');
      expect(body?.match(/\{\{project\}\}/g)).toHaveLength(2);
      expect(body).toContain('>Transit</w:t>');
      expect(body).toContain('>007</w:t>');
    } finally {
      await rm(baseDir, { recursive: true, force: true });
    }
  });
});
