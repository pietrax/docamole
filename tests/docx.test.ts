import { describe, expect, it } from 'vitest';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import JSZip from 'jszip';
import { buildReferenceDocx, finalizeDocx, xmlEscape, type DocxContext } from '../src/core/docx.js';
import { render } from '../src/core/render.js';
import { parseTemplate } from '../src/core/theme.js';
import { hasTools, makePng, SVG_LOGO, tempDir, unzipText } from './helpers.js';

async function minimalBase(): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>',
  );
  zip.file(
    'word/_rels/document.xml.rels',
    '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>',
  );
  zip.file(
    'word/styles.xml',
    '<?xml version="1.0"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:sz w:val="24"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style><w:style w:type="character" w:styleId="Heading1Char"><w:name w:val="Heading 1 Char"/></w:style></w:styles>',
  );
  zip.file(
    'word/document.xml',
    '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body><w:p/><w:sectPr><w:footnotePr/></w:sectPr></w:body></w:document>',
  );
  zip.file(
    'word/settings.xml',
    '<?xml version="1.0"?><w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:zoom w:percent="100"/><w:compat/></w:settings>',
  );
  return zip.generateAsync({ type: 'nodebuffer' });
}

const tpl = (over: Record<string, unknown> = {}) => parseTemplate({ id: 'abcd1234', slug: 'p', name: 'P', ...over });

async function build(over: Record<string, unknown> = {}, extra: Partial<DocxContext> = {}) {
  const docx = await buildReferenceDocx(await minimalBase(), {
    template: tpl(over),
    meta: { title: 'Report & co', author: 'Ada <Lovelace>' },
    cover: false,
    logo: null,
    ...extra,
  });
  const text = async (path: string) => (await unzipText(docx, path)) ?? '';
  return { docx, text };
}

describe('xmlEscape', () => {
  it('escapes XML characters', () => {
    expect(xmlEscape(`a&b<c>"d"`)).toBe('a&amp;b&lt;c&gt;&quot;d&quot;');
  });
  it('removes control characters that are illegal in XML 1.0', () => {
    expect(xmlEscape('a\x01b\x0bc')).toBe('abc');
  });
});

describe('buildReferenceDocx', () => {
  it('replaces styles exactly once and sets fonts and colours', async () => {
    const { text } = await build({ fonts: { body: 'Georgia' }, colors: { heading: '#0b3d91' } });
    const styles = await text('word/styles.xml');
    expect(styles.match(/w:styleId="Heading1"/g)).toHaveLength(1);
    expect(styles).toMatch(/w:styleId="Heading1"[\s\S]*?<w:color w:val="0B3D91"\/>/);
    expect(styles).toContain('w:styleId="Heading1Char"');
    expect(styles).toMatch(/<w:rPrDefault><w:rPr><w:rFonts w:ascii="Georgia"/);
    expect(styles).toContain('w:styleId="SourceCode"');
    expect(styles).toContain('w:styleId="TOCHeading"');
  });

  it('a $ in the font name does not corrupt styles.xml', async () => {
    const { text } = await build({ fonts: { body: 'A$&B$$C' } });
    const styles = await text('word/styles.xml');
    expect(styles).toContain('w:ascii="A$&amp;B$$C"');
    expect(styles.match(/w:styleId="Heading1"/g)).toHaveLength(1);
  });

  it('standard: only the footer with PAGE and NUMPAGES fields', async () => {
    const { text } = await build();
    expect(await text('word/header1.xml')).toBe('');
    const footer = await text('word/footer1.xml');
    expect(footer).toContain('w:instr="PAGE"');
    expect(footer).toContain('w:instr="NUMPAGES"');
    expect(await text('word/_rels/document.xml.rels')).toContain('Target="footer1.xml"');
    expect(await text('[Content_Types].xml')).toContain('/word/footer1.xml');
  });

  it('header placeholders become escaped text', async () => {
    const { text } = await build({ header: { right: { type: 'text', value: '{title} · {author} · {subtitle}' } } });
    const header = await text('word/header1.xml');
    expect(header).toContain('Report &amp; co');
    expect(header).toContain('Ada &lt;Lovelace&gt;');
  });

  it('line breaks in band text become Word line breaks', async () => {
    const { text } = await build({ footer: { center: { type: 'text', value: 'ACME S.r.l.\nVia Roma 1\r\n{title}' } } });
    const footer = await text('word/footer1.xml');
    expect(footer).toContain('ACME S.r.l.</w:t><w:br/><w:t xml:space="preserve">Via Roma 1</w:t><w:br/>');
    expect(footer).toContain('Report &amp; co');
  });

  it('sectPr: A4, margins in twips, titlePg with skipFirstPage', async () => {
    const { text } = await build({ footer: { skipFirstPage: true } });
    const doc = await text('word/document.xml');
    expect(doc).toContain('<w:pgSz w:w="11906" w:h="16838"/>');
    expect(doc).toContain('w:top="1417"');
    expect(doc).toContain('<w:titlePg/>');
    expect(doc).toContain('r:id="rIdMdpressFooter"');
    expect(doc).not.toContain('footnotePr');
  });

  it('with a cover the first page has no header or footer even if skipFirstPage is false', async () => {
    const { text } = await build({ header: { right: { type: 'text', value: 'x' } } }, { cover: true });
    const doc = await text('word/document.xml');
    expect(doc).toContain('<w:titlePg/>');
    expect(doc).toContain('w:type="default"');
    expect(doc).not.toContain('w:type="first"');
  });

  it('landscape: swaps the dimensions', async () => {
    const { text } = await build({ page: { orientation: 'landscape' } });
    expect(await text('word/document.xml')).toContain('<w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/>');
  });

  it('logo in the header: media, relationships, content type and size', async () => {
    const { docx, text } = await build(
      { header: { left: { type: 'logo' } } },
      { logo: { data: makePng(30, 10), ext: 'png' } },
    );
    expect((await JSZip.loadAsync(docx)).file('word/media/mdpress-logo.png')).not.toBeNull();
    expect(await text('word/_rels/header1.xml.rels')).toContain('media/mdpress-logo.png');
    expect(await text('[Content_Types].xml')).toContain('Extension="png"');
    const header = await text('word/header1.xml');
    expect(header).toContain('cy="432000"');
    expect(header).toContain('cx="1296000"');
  });

  it('SVG logo: PNG fallback plus the SVG through the Office svgBlip extension', async () => {
    const { docx, text } = await build(
      { header: { center: { type: 'logo' } } },
      { logo: { data: makePng(30, 10), ext: 'png', svg: SVG_LOGO } },
    );
    const zip = await JSZip.loadAsync(docx);
    expect(zip.file('word/media/mdpress-logo.png')).not.toBeNull();
    expect(await zip.file('word/media/mdpress-logo.svg')?.async('string')).toContain('<svg');
    const rels = await text('word/_rels/header1.xml.rels');
    expect(rels).toContain('Target="media/mdpress-logo.png"');
    expect(rels).toContain('Target="media/mdpress-logo.svg"');
    expect(await text('[Content_Types].xml')).toContain('<Default Extension="svg" ContentType="image/svg+xml"/>');
    expect(await text('word/header1.xml')).toMatch(/<a:blip r:embed="rIdMdpressLogo"><a:extLst><a:ext uri="\{96DAC541-7B7A-43D3-8B79-37D633B846F1\}"><asvg:svgBlip [^>]*r:embed="rIdMdpressLogoSvg"\/>/);
  });

  it('with a cover the title is spaced out and the table of contents starts a new page', async () => {
    const { text } = await build({}, { cover: true });
    const styles = await text('word/styles.xml');
    expect(styles).toMatch(/w:styleId="Title"[\s\S]*?w:before="2400"/);
    expect(styles).toMatch(/w:styleId="TOCHeading"[\s\S]*?<w:pageBreakBefore\/>/);
  });

  it('sets the Word proofing language from the template', async () => {
    expect(await (await build()).text('word/styles.xml')).toContain('w:val="en-US"');
    expect(await (await build({ language: 'it' })).text('word/styles.xml')).toContain('w:val="it-IT"');
  });
});

describe('finalizeDocx', () => {
  it('adds updateFields before w:compat, only once', async () => {
    const once = await finalizeDocx(await minimalBase(), { updateFields: true });
    const twice = await finalizeDocx(once, { updateFields: true });
    const settings = (await unzipText(twice, 'word/settings.xml')) ?? '';
    expect(settings.match(/w:updateFields/g)).toHaveLength(1);
    expect(settings.indexOf('w:updateFields')).toBeLessThan(settings.indexOf('<w:compat'));
  });
  it('without a table of contents nothing changes', async () => {
    const base = await minimalBase();
    expect(await finalizeDocx(base, { updateFields: false })).toBe(base);
  });
});

describe('header and footer layout', () => {
  it('uses the displayed logo size and leaves sufficient margins unchanged', async () => {
    const { text } = await build(
      { header: { left: { type: 'logo' }, rule: true }, logo: { height: 45 } },
      { logo: { data: makePng(300, 10), ext: 'png' } },
    );
    expect(await text('word/document.xml')).toContain('w:top="1417"');
  });

  it('reserves space for explicit lines in resolved band fields', async () => {
    const { text } = await build(
      { header: { center: { type: 'text', value: '{title}' }, textSize: 12 } },
      { meta: { title: 'First\nSecond\nThird' } },
    );
    const doc = await text('word/document.xml');
    const top = Number(/w:top="(\d+)"/.exec(doc)?.[1]);
    const start = Number(/w:header="(\d+)"/.exec(doc)?.[1]);
    expect(top - start).toBeGreaterThanOrEqual(3 * 12 * 20 + 170);
  });

  it('does not let oversized multiline metadata set margins beyond the page', async () => {
    const { text } = await build(
      { header: { center: { type: 'text', value: '{title}' } } },
      { meta: { title: 'Row\n'.repeat(100) } },
    );
    expect(await text('word/document.xml')).toContain('w:top="1417"');
  });

  it.runIf(hasTools)('keeps a long editable table clear of both band rules after Pandoc export', async () => {
    const dir = await tempDir();
    try {
      const logoPath = join(dir, 'logo.png');
      await writeFile(logoPath, makePng(90, 45));
      const template = tpl({
        page: { margins: { top: 20, bottom: 15 } },
        header: { center: { type: 'logo' }, right: { type: 'text', value: '{title}' }, rule: true },
        footer: { rule: true },
        logo: { file: 'logo.png', height: 12 },
      });
      const markdown = [
        '| Date | Model | Sample | Mean | North | West | South | East |',
        '| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |',
        ...Array.from({ length: 95 }, (_, i) => '| 2026-11-04 | v6A | test_city_coast_' + i + ' | 0.6342 | 0.8149 | | 0.9009 | |'),
      ].join('\n');
      const { data } = await render({
        markdown, template, baseDir: dir, fallbackTitle: 'Survey model versions', logoPath, kind: 'docx', desktop: true, offline: true,
      });
      const xml = (await unzipText(data, 'word/document.xml'))!;
      const header = (await unzipText(data, 'word/header1.xml'))!;
      const footer = (await unzipText(data, 'word/footer1.xml'))!;
      const styles = (await unzipText(data, 'word/styles.xml'))!;
      expect(styles).toContain('w:styleId="DocamoleBand"');
      const bodyTable = styles.split('w:styleId="Table"')[1].split('</w:style>')[0];
      expect(bodyTable).toMatch(/<w:trPr><w:cantSplit\s*\/><\/w:trPr>/);
      expect(xml).toContain('<w:tblStyle w:val="Table"');
      for (const band of [header, footer]) expect(band).toContain('<w:tblStyle w:val="DocamoleBand"/>');
      expect(xml).not.toContain('DocamoleBand');
      const margin = (name: string) => Number(new RegExp('w:' + name + '="(\\d+)"').exec(xml)?.[1]);
      const logoTwips = Number(/<wp:extent [^>]*cy="(\d+)"/.exec(header)?.[1]) / 635;
      // The rule needs 150 twips and the separate body-side gap needs 3 mm (170 twips).
      expect(margin('top') - margin('header')).toBeGreaterThanOrEqual(logoTwips + 150 + 170);
      expect(margin('bottom') - margin('footer')).toBeGreaterThanOrEqual(150 + 170 + 120 + 180);
      expect(header).toMatch(/<w:bottom w:val="single"[\s\S]*?<\/w:p><w:p><w:pPr><w:spacing [^>]*w:line="170"/);
      expect(footer).toMatch(/w:line="170"[\s\S]*?<w:top w:val="single"[\s\S]*?<w:tbl>/);
      expect(xml.match(/<w:gridCol\b/g)).toHaveLength(8);
      expect(xml.match(/<w:tr>/g)).toHaveLength(96);
      expect(xml).toContain('<w:tblHeader');
      expect(xml).not.toMatch(/<w:(?:noWrap|tblpPr)\b/);
      expect(xml).toContain('test_city_coast_94');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('uses a single full-width cell when only the center slot is filled', async () => {
    const { text } = await build({ footer: { right: { type: 'empty' }, center: { type: 'text', value: 'contacts' } } });
    const footer = await text('word/footer1.xml');
    // A4 width 210 mm minus 20 + 20 mm margins = 170 mm = 9638 twips
    expect(footer.match(/<w:gridCol /g)).toHaveLength(1);
    expect(footer).toContain('<w:gridCol w:w="9638"/>');
    expect(footer).toContain('<w:jc w:val="center"/>');
  });

  it('keeps three cells when a side slot is filled', async () => {
    const { text } = await build();
    expect((await text('word/footer1.xml')).match(/<w:gridCol /g)).toHaveLength(3);
  });

  it('applies the band text size and bold', async () => {
    const { text } = await build({ footer: { textSize: 6.5, bold: true } });
    expect(await text('word/footer1.xml')).toContain('<w:rPr><w:b/><w:bCs/><w:color w:val="6E7781"/><w:sz w:val="13"/><w:szCs w:val="13"/></w:rPr>');
  });

  it('scales the logo down to fit its column', async () => {
    // 300x10 px logo at 12 mm height would be 360 mm wide: it must shrink to the 56 mm column
    const { text } = await build({ header: { left: { type: 'logo' } } }, { logo: { data: makePng(300, 10), ext: 'png' } });
    const header = await text('word/header1.xml');
    const cx = Number(/<wp:extent cx="(\d+)"/.exec(header)?.[1]);
    expect(cx).toBeLessThanOrEqual(Math.round((9638 / 3 / 1440) * 25.4 * 36000));
  });
});
