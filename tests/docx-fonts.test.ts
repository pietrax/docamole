import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { finalizeDocx } from '../src/core/docx.js';
import { parseFont } from '../src/core/font-assets.js';
import { render } from '../src/core/render.js';
import { parseTemplate } from '../src/core/theme.js';
import { testFont } from './font-fixture.js';
import { hasTools, unzipText } from './helpers.js';

async function base(body = '', table?: string) {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<Types></Types>');
  zip.file('word/_rels/document.xml.rels', '<Relationships></Relationships>');
  zip.file('word/document.xml', '<w:document><w:body>' + body + '</w:body></w:document>');
  zip.file('word/settings.xml', '<w:settings><w:zoom w:percent="100"/><w:embedSystemFonts/><w:saveSubsetFonts/><w:compat/></w:settings>');
  if (table) zip.file('word/fontTable.xml', '<w:fonts>' + table + '</w:fonts>');
  return zip.generateAsync({ type: 'nodebuffer' });
}

describe('portable Word documents', () => {
  it('embeds each complete face in schema order and preserves other font metadata', async () => {
    const faces = [33, 1, 0, 32].map((flags) => parseFont('face' + flags + '.ttf', testFont('A & B', flags)));
    faces.push(parseFont('mono.ttf', testFont('Example Mono')));
    const original = faces.map((face) => Buffer.from(face.data));
    const input = await base('', '<w:font w:name="Other"/><w:font w:name="A &amp; B"><w:pitch w:val="variable"/></w:font>');
    const doc = await finalizeDocx(input, { updateFields: true }, faces);
    const zip = await JSZip.loadAsync(doc);
    const table = await zip.file('word/fontTable.xml')!.async('string');
    expect(table).toContain('xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"');
    expect(table).toContain('<w:font w:name="Other"/>');
    expect(table).toContain('<w:font w:name="A &amp; B"><w:pitch w:val="variable"/>');
    expect(table.match(/w:name="A &amp; B"/g)).toHaveLength(1);
    expect(table).toContain('<w:font w:name="Example Mono"><w:embedRegular');
    const refs = [...table.matchAll(/<w:embed(\w+) r:id="([^"]+)" w:fontKey="\{([A-F0-9-]+)\}" w:subsetted="false"\/>/g)];
    expect(refs.map(m => m[1])).toEqual(['Regular', 'Bold', 'Italic', 'BoldItalic', 'Regular']);
    const rels = await zip.file('word/_rels/fontTable.xml.rels')!.async('string');
    expect(rels.match(/\/relationships\/font"/g)).toHaveLength(5);
    expect(new Set(refs.map(m => m[3])).size).toBe(5);
    for (const [i, ref] of refs.entries()) {
      const expected = Buffer.from(original[[2, 3, 1, 0, 4][i]]);
      const guid = Buffer.from(ref[3].replaceAll('-', ''), 'hex');
      expect(guid.length).toBe(16);
      for (let j = 0; j < 16; j++) {
        expected[j] ^= guid[15 - j];
        expected[16 + j] ^= guid[15 - j];
      }
      const rel = rels.split('Id="' + ref[2] + '"')[1].split('/>')[0];
      const target = /Target="(fonts\/[^"]+\.odttf)"/.exec(rel)![1];
      expect(await zip.file('word/' + target)!.async('nodebuffer')).toEqual(expected);
    }
    expect(faces.map(face => face.data)).toEqual(original);
    const types = await zip.file('[Content_Types].xml')!.async('string');
    expect(types).toContain('Extension="odttf" ContentType="application/vnd.openxmlformats-officedocument.obfuscatedFont"');
    expect(types).toContain('PartName="/word/fontTable.xml"');
    expect(await unzipText(doc, 'word/_rels/document.xml.rels')).toContain('/relationships/fontTable" Target="fontTable.xml"');
    const settings = await zip.file('word/settings.xml')!.async('string');
    expect(settings).toContain('<w:zoom w:percent="100"/><w:embedTrueTypeFonts w:val="true"/><w:embedSystemFonts/>');
    expect(settings).toContain('<w:updateFields w:val="true"/><w:compat/>');
    expect(settings).not.toContain('w:saveSubsetFonts');
  });

  it('adds a missing font table and avoids duplicate declarations on repeated finalization', async () => {
    const faces = [parseFont('face.ttf', testFont())];
    const once = await finalizeDocx(await base(), { updateFields: false }, faces);
    const twice = await finalizeDocx(once, { updateFields: false }, faces);
    expect((await unzipText(twice, 'word/fontTable.xml'))?.match(/<w:embedRegular/g)).toHaveLength(1);
    expect((await unzipText(twice, 'word/_rels/fontTable.xml.rels'))?.match(/\/relationships\/font"/g)).toHaveLength(1);
    expect((await unzipText(twice, '[Content_Types].xml'))?.match(/Extension="odttf"/g)).toHaveLength(1);
    const settings = await unzipText(twice, 'word/settings.xml');
    expect(settings?.match(/<w:embedTrueTypeFonts/g)).toHaveLength(1);
    expect(settings).not.toContain('w:updateFields');
  });

  it('justifies only body prose, leaving nested tables, lists and explicit alignment alone', async () => {
    const paragraph = (style: string, extra = '') => '<w:p><w:pPr><w:pStyle w:val="' + style + '"/>' + extra + '</w:pPr></w:p>';
    const table = '<w:tbl><w:tbl>' + paragraph('BodyText') + '</w:tbl>' + paragraph('FirstParagraph') + '</w:tbl>';
    const keep = table + paragraph('Title') + paragraph('SourceCode') + paragraph('Heading1') + paragraph('Compact') +
      paragraph('BodyText', '<w:numPr/>') + paragraph('BodyText', '<w:jc w:val="center"/>');
    const input = await base(paragraph('FirstParagraph') + keep + paragraph('BodyText', '<w:rPr/>'));
    expect(await finalizeDocx(input, { updateFields: false })).toBe(input);
    const doc = await finalizeDocx(input, { updateFields: false, justify: true });
    const align = '<w:jc w:val="both"/>';
    expect(await unzipText(doc, 'word/document.xml')).toContain(
      paragraph('FirstParagraph', align) + keep + paragraph('BodyText', align + '<w:rPr/>'),
    );
    expect(await unzipText(doc, 'word/fontTable.xml')).toBeNull();
  });

  it.runIf(hasTools)('keeps embedding and body justification through the actual Pandoc export', async () => {
    const font = parseFont('test.ttf', testFont());
    const template = parseTemplate({ id: 'abcd1234', slug: 'test', name: 'Test',
      fonts: { body: font.family, files: [font.file] }, blocks: { justify: true } });
    const { data } = await render({
      markdown: '# Heading\n\nFirst.\n\nSecond.\n\n| Left | Right |\n| --- | ---: |\n| Name | 1 |\n\n~~~\ncode\n~~~',
      template, baseDir: '.', fallbackTitle: 'Test', fontAssets: [font], kind: 'docx', desktop: true, offline: true, logoPath: null,
    });
    const body = await unzipText(data, 'word/document.xml');
    expect(body?.match(/w:jc w:val="both"/g)).toHaveLength(2);
    expect((await unzipText(data, 'word/footer1.xml'))).not.toContain('w:val="both"');
    expect(await unzipText(data, 'word/styles.xml')).toContain('w:ascii="Test Sans"');
    expect(await unzipText(data, 'word/fontTable.xml')).toContain('<w:font w:name="Test Sans"><w:embedRegular');
    expect((await unzipText(data, 'word/_rels/document.xml.rels'))?.match(/\/relationships\/fontTable"/g)).toHaveLength(1);
    expect((await unzipText(data, '[Content_Types].xml'))?.match(/Extension="odttf"/g)).toHaveLength(1);
    expect(await unzipText(data, 'word/settings.xml')).toContain('<w:embedTrueTypeFonts w:val="true"/>');
  });
});
