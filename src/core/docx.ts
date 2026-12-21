import { randomUUID } from 'node:crypto';
import JSZip from 'jszip';
import { imageSize } from 'image-size';
import type { Language } from '../i18n/index.js';
import type { FontAsset } from './font-assets.js';
import type { DocMeta } from './frontmatter.js';
import { PAGE_SIZES_MM, SCALE, lighten, type Band, type Slot, type Template } from './theme.js';
import { parseBandText } from './variables.js';

export interface DocxContext {
  template: Template;
  meta: DocMeta & { title: string };
  cover: boolean;
  /** Raster logo; for an SVG logo `data` is its PNG rendering and `svg` the original, which Word prefers. */
  logo: { data: Buffer; ext: 'png' | 'jpg'; svg?: Buffer } | null;
}

const PART_NS =
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
  'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ' +
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
  'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
const REL_TYPE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const LOGO_REL_ID = 'rIdMdpressLogo';
const LOGO_SVG_REL_ID = 'rIdMdpressLogoSvg';
/** Office 2016+ extension: the SVG to draw, with the r:embed PNG as fallback for older readers. */
const SVG_BLIP_EXT = '{96DAC541-7B7A-43D3-8B79-37D633B846F1}';
const PROOFING: Record<Language, string> = { en: 'en-US', it: 'it-IT' };

export function xmlEscape(s: string): string {
  return s
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const halfPt = (pt: number) => Math.round(pt * 2);
const twips = (mm: number) => Math.round((mm / 25.4) * 1440);
const emu = (mm: number) => Math.round(mm * 36000);
const hex = (color: string) => color.slice(1).toUpperCase();
const fonts = (name: string) => {
  const n = xmlEscape(name);
  return `<w:rFonts w:ascii="${n}" w:hAnsi="${n}" w:eastAsia="${n}" w:cs="${n}"/>`;
};
const color = (c: string) => `<w:color w:val="${hex(c)}"/>`;
const size = (pt: number) => `<w:sz w:val="${halfPt(pt)}"/><w:szCs w:val="${halfPt(pt)}"/>`;

interface StyleDef {
  type: 'paragraph' | 'character' | 'table';
  id: string;
  name: string;
  basedOn?: string;
  next?: string;
  custom?: boolean;
  isDefault?: boolean;
  pPr?: string;
  rPr?: string;
  extra?: string;
}

function styleXml(d: StyleDef): string {
  return (
    `<w:style w:type="${d.type}"${d.isDefault ? ' w:default="1"' : ''}${d.custom ? ' w:customStyle="1"' : ''} w:styleId="${d.id}">` +
    `<w:name w:val="${d.name}"/>` +
    (d.basedOn ? `<w:basedOn w:val="${d.basedOn}"/>` : '') +
    (d.next ? `<w:next w:val="${d.next}"/>` : '') +
    '<w:qFormat/>' +
    (d.pPr ? `<w:pPr>${d.pPr}</w:pPr>` : '') +
    (d.rPr ? `<w:rPr>${d.rPr}</w:rPr>` : '') +
    (d.extra ?? '') +
    '</w:style>'
  );
}

function tableStyle(t: Template): StyleDef {
  const border = hex(lighten(t.colors.muted, 0.5));
  const side = (s: string) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="${border}"/>`;
  const band = t.blocks.tableStriped
    ? `<w:tblStylePr w:type="band2Horz"><w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="${hex(lighten(t.colors.accent, 0.9))}"/></w:tcPr></w:tblStylePr>`
    : '';
  return {
    type: 'table',
    id: 'Table',
    name: 'Table',
    isDefault: true,
    basedOn: 'TableNormal',
    extra:
      '<w:tblPr><w:tblStyleRowBandSize w:val="1"/>' +
      `<w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(side).join('')}</w:tblBorders>` +
      '<w:tblCellMar><w:top w:w="60" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr>' +
      // Avoid orphaning the last few characters of a row under a repeated header.
      // Word still flows a row taller than one page over as many pages as needed.
      '<w:trPr><w:cantSplit/></w:trPr>' +
      `<w:tblStylePr w:type="firstRow"><w:rPr><w:b/><w:bCs/></w:rPr><w:tcPr><w:tcBorders><w:bottom w:val="single" w:sz="8" w:space="0" w:color="${hex(t.colors.accent)}"/></w:tcBorders></w:tcPr></w:tblStylePr>` +
      band,
  };
}

function buildStyles(ctx: DocxContext): StyleDef[] {
  const t = ctx.template;
  const s = t.fonts.size;
  const c = t.colors;
  const k = ctx.cover ? 1 : 0.75;
  const heading = (level: number, scale: number, before: number): StyleDef => ({
    type: 'paragraph',
    id: `Heading${level}`,
    name: `heading ${level}`,
    basedOn: 'Normal',
    next: 'BodyText',
    pPr: `<w:keepNext/><w:keepLines/><w:spacing w:before="${before}" w:after="120"/><w:outlineLvl w:val="${level - 1}"/>`,
    rPr: `${fonts(t.fonts.heading)}<w:b/><w:bCs/>${color(c.heading)}${size(s * scale)}`,
  });
  const quotePPr = t.blocks.quoteBar
    ? `<w:pBdr><w:left w:val="single" w:sz="16" w:space="8" w:color="${hex(c.accent)}"/></w:pBdr><w:spacing w:before="100" w:after="100"/><w:ind w:left="284"/>`
    : '<w:spacing w:before="100" w:after="100"/><w:ind w:left="480" w:right="480"/>';
  return [
    { type: 'paragraph', id: 'Normal', name: 'Normal', isDefault: true, rPr: `${fonts(t.fonts.body)}${color(c.text)}${size(s)}` },
    heading(1, SCALE.h1, 480),
    heading(2, SCALE.h2, 360),
    heading(3, SCALE.h3, 280),
    heading(4, 1, 240),
    heading(5, 1, 240),
    heading(6, 1, 240),
    {
      type: 'paragraph',
      id: 'Title',
      name: 'Title',
      basedOn: 'Normal',
      next: 'BodyText',
      pPr: `<w:spacing w:before="${ctx.cover ? 2400 : 0}" w:after="${ctx.cover ? 240 : 120}"/>`,
      rPr: `${fonts(t.fonts.heading)}<w:b/><w:bCs/>${color(c.heading)}${size(s * SCALE.title * k)}`,
    },
    {
      type: 'paragraph',
      id: 'Subtitle',
      name: 'Subtitle',
      basedOn: 'Normal',
      next: 'BodyText',
      pPr: `<w:spacing w:after="${ctx.cover ? 480 : 160}"/>`,
      rPr: `${fonts(t.fonts.heading)}${color(c.muted)}${size(s * SCALE.subtitle * k)}`,
    },
    { type: 'paragraph', id: 'Author', name: 'Author', custom: true, basedOn: 'Normal', next: 'BodyText', pPr: '<w:spacing w:after="40"/>', rPr: size(s * SCALE.meta) },
    { type: 'paragraph', id: 'Date', name: 'Date', custom: true, basedOn: 'Normal', next: 'BodyText', pPr: '<w:spacing w:after="240"/>', rPr: `${color(c.muted)}${size(s * SCALE.meta)}` },
    { type: 'paragraph', id: 'BlockText', name: 'Block Text', basedOn: 'BodyText', next: 'BodyText', pPr: quotePPr, rPr: t.blocks.quoteBar ? undefined : color(c.muted) },
    {
      type: 'paragraph',
      id: 'SourceCode',
      name: 'Source Code',
      custom: true,
      basedOn: 'Normal',
      pPr: `<w:shd w:val="clear" w:color="auto" w:fill="${hex(t.blocks.codeBackground)}"/><w:wordWrap w:val="off"/><w:spacing w:before="0" w:after="0"/>`,
      rPr: `${fonts(t.fonts.mono)}${size(s * 0.9)}`,
    },
    { type: 'character', id: 'VerbatimChar', name: 'Verbatim Char', custom: true, rPr: `${fonts(t.fonts.mono)}${size(s * 0.9)}` },
    { type: 'character', id: 'Hyperlink', name: 'Hyperlink', rPr: `${color(c.accent)}<w:u w:val="single"/>` },
    {
      type: 'paragraph',
      id: 'TOCHeading',
      name: 'TOC Heading',
      basedOn: 'Heading1',
      next: 'BodyText',
      pPr: `${ctx.cover ? '<w:pageBreakBefore/>' : ''}<w:outlineLvl w:val="9"/>`,
    },
    tableStyle(t),
    // The band grid must not inherit the body table's bold first row and accent border.
    { type: 'table', id: 'DocamoleBand', name: 'Docamole Band', custom: true },
  ];
}

function replaceStyles(xml: string, defs: StyleDef[], t: Template): string {
  let out = xml;
  for (const d of defs) {
    out = out.replace(new RegExp(`<w:style\\b[^>]*w:styleId="${d.id}"[^>]*>[\\s\\S]*?</w:style>`), '');
  }
  out = out.replace(
    /<w:rPrDefault>[\s\S]*?<\/w:rPrDefault>/,
    () => `<w:rPrDefault><w:rPr>${fonts(t.fonts.body)}${size(t.fonts.size)}<w:lang w:val="${PROOFING[t.language]}" w:eastAsia="en-US" w:bidi="ar-SA"/></w:rPr></w:rPrDefault>`,
  );
  return out.replace('</w:styles>', () => `${defs.map(styleXml).join('')}</w:styles>`);
}

function pageDims(t: Template): { w: number; h: number } {
  const [w, h] = PAGE_SIZES_MM[t.page.size];
  return t.page.orientation === 'landscape' ? { w: h, h: w } : { w, h };
}

function isBlank(slot: Slot, ctx: DocxContext): boolean {
  return slot.type === 'empty' || (slot.type === 'logo' && !ctx.logo) || (slot.type === 'text' && slot.value.trim() === '');
}

function textRun(text: string, rPr: string): string {
  const lines = text.split(/\r?\n/).map((line) => `<w:t xml:space="preserve">${xmlEscape(line)}</w:t>`);
  return `<w:r>${rPr}${lines.join('<w:br/>')}</w:r>`;
}

function slotRuns(value: string, ctx: DocxContext, rPr: string): string {
  return parseBandText(value, ctx.meta.variables)
    .map((seg) => {
      if (seg.kind === 'text') return textRun(seg.value, rPr);
      if (seg.name === 'page' || seg.name === 'pages') {
        return `<w:fldSimple w:instr="${seg.name === 'page' ? 'PAGE' : 'NUMPAGES'}">${textRun('1', rPr)}</w:fldSimple>`;
      }
      const v = ctx.meta[seg.name];
      return v ? textRun(v, rPr) : '';
    })
    .join('');
}

function blip(svg: boolean): string {
  if (!svg) return `<a:blip r:embed="${LOGO_REL_ID}"/>`;
  return (
    `<a:blip r:embed="${LOGO_REL_ID}"><a:extLst><a:ext uri="${SVG_BLIP_EXT}">` +
    `<asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" r:embed="${LOGO_SVG_REL_ID}"/>` +
    '</a:ext></a:extLst></a:blip>'
  );
}

/** 1 twip = 635 EMU. */
const TWIP_EMU = 635;

function logoDrawing(logo: NonNullable<DocxContext['logo']>, heightMm: number, docPrId: number, maxWidthTwips: number) {
  const dims = imageSize(logo.data);
  let cy = emu(heightMm);
  let cx = Math.round((cy * (dims.width ?? 1)) / (dims.height ?? 1));
  // Shrink the logo to the cell width, keeping its proportions.
  const maxCx = maxWidthTwips * TWIP_EMU;
  if (cx > maxCx) {
    cy = Math.round((cy * maxCx) / cx);
    cx = maxCx;
  }
  const xml = (
    `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/>` +
    `<wp:docPr id="${docPrId}" name="mdpress-logo"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:pic><pic:nvPicPr><pic:cNvPr id="${docPrId}" name="logo"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill>${blip(Boolean(logo.svg))}<a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
    '</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>'
  );
  return { xml, height: Math.ceil(cy / TWIP_EMU) };
}

interface WordBand {
  xml: string;
  minHeight: number; // twips, including the gap on the body side
}

function bandXml(b: Band, kind: 'hdr' | 'ftr', ctx: DocxContext, docPrId: number): WordBand | null {
  const t = ctx.template;
  const slots = [b.left, b.center, b.right];
  if (!b.rule && slots.every((s) => isBlank(s, ctx))) return null;
  const textSize = b.textSize ?? t.fonts.size * SCALE.small;
  const rPr = `<w:rPr>${b.bold ? '<w:b/><w:bCs/>' : ''}${color(t.colors.muted)}${size(textSize)}</w:rPr>`;
  const { w } = pageDims(t);
  const full = twips(w - t.page.margins.left - t.page.margins.right);
  // Only the center slot in use: one full-width cell (one line, logo not squeezed into a third).
  const centerOnly = isBlank(b.left, ctx) && isBlank(b.right, ctx);
  const cellSlots: { slot: Slot; jc: string }[] = centerOnly
    ? [{ slot: b.center, jc: 'center' }]
    : [
        { slot: b.left, jc: 'left' },
        { slot: b.center, jc: 'center' },
        { slot: b.right, jc: 'right' },
      ];
  const col = Math.floor(full / cellSlots.length);
  // Allow one line for the paragraph mark, plus the space below an inline image's baseline.
  const descender = Math.ceil(t.fonts.size * 20 * 0.25);
  let rowHeight = Math.ceil(t.fonts.size * 20) + descender;
  const cells = cellSlots
    .map(({ slot, jc }) => {
      let inner = '';
      if (slot.type === 'text') {
        inner = slotRuns(slot.value, ctx, rPr);
        const lines = inner.split('<w:br/>').length;
        rowHeight = Math.max(rowHeight, Math.ceil(lines * textSize * 20 * 1.25));
      } else if (slot.type === 'logo' && ctx.logo) {
        const drawing = logoDrawing(ctx.logo, t.logo.height, docPrId, col);
        inner = drawing.xml;
        rowHeight = Math.max(rowHeight, drawing.height + descender);
      }
      return `<w:tc><w:tcPr><w:tcW w:w="${col}" w:type="dxa"/></w:tcPr><w:p><w:pPr><w:spacing w:before="0" w:after="0"/><w:jc w:val="${jc}"/></w:pPr>${inner}</w:p></w:tc>`;
    })
    .join('');
  const nil = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((s) => `<w:${s} w:val="nil"/>`).join('');
  const table =
    `<w:tbl><w:tblPr><w:tblStyle w:val="DocamoleBand"/><w:tblW w:w="${col * cellSlots.length}" w:type="dxa"/><w:tblBorders>${nil}</w:tblBorders><w:tblLayout w:type="fixed"/>` +
    '<w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="0" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar></w:tblPr>' +
    `<w:tblGrid>${`<w:gridCol w:w="${col}"/>`.repeat(cellSlots.length)}</w:tblGrid><w:tr>${cells}</w:tr></w:tbl>`;
  const edge = kind === 'hdr' ? 'bottom' : 'top';
  // A separate paragraph keeps a gap even when Word expands a wrapped band
  // and a table starts directly at the page boundary on a continuation page.
  const line = (height: number, border = '') =>
    `<w:p><w:pPr>${border}<w:spacing w:before="0" w:after="0" w:line="${height}" w:lineRule="exact"/></w:pPr></w:p>`;
  const gap = twips(3);
  const spacer = 120;
  const rule = b.rule ? line(spacer, `<w:pBdr><w:${edge} w:val="single" w:sz="4" w:space="1" w:color="${hex(t.colors.accent)}"/></w:pBdr>`) : '';
  // Word needs a paragraph after each band table. The rule takes 6pt plus 1pt space and a 0.5pt border.
  const body = kind === 'hdr' ? table + rule + line(gap) : line(gap) + rule + table + line(spacer);
  return {
    xml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:${kind} ${PART_NS}>${body}</w:${kind}>`,
    minHeight: rowHeight + gap + (b.rule ? spacer + 30 : 0) + (kind === 'ftr' ? spacer : 0),
  };
}

function sectPr(ctx: DocxContext, bands: { header: WordBand | null; footer: WordBand | null }): string {
  const t = ctx.template;
  const { w, h } = pageDims(t);
  const m = t.page.margins;
  const header = twips(Math.min(12.5, m.top / 2));
  const footer = twips(Math.min(12.5, m.bottom / 2));
  let top = Math.max(twips(m.top), header + (bands.header?.minHeight ?? 0));
  let bottom = Math.max(twips(m.bottom), footer + (bands.footer?.minHeight ?? 0));
  // An oversized field must not write a margin larger than the page. Let Word
  // lay out such bands dynamically with the same body-side spacers.
  if (top + bottom + Math.ceil(t.fonts.size * 20) > twips(h)) {
    top = twips(m.top);
    bottom = twips(m.bottom);
  }
  // With a cover the first page never has a header or footer (as in the PDF).
  const titlePg = ctx.cover || (bands.header && t.header.skipFirstPage) || (bands.footer && t.footer.skipFirstPage);
  const parts: string[] = [];
  const refs = (tag: 'headerReference' | 'footerReference', id: string, skip: boolean) => {
    parts.push(`<w:${tag} w:type="default" r:id="${id}"/>`);
    if (titlePg && !skip && !ctx.cover) parts.push(`<w:${tag} w:type="first" r:id="${id}"/>`);
  };
  if (bands.header) refs('headerReference', 'rIdMdpressHeader', t.header.skipFirstPage);
  if (bands.footer) refs('footerReference', 'rIdMdpressFooter', t.footer.skipFirstPage);
  parts.push(`<w:pgSz w:w="${twips(w)}" w:h="${twips(h)}"${t.page.orientation === 'landscape' ? ' w:orient="landscape"' : ''}/>`);
  parts.push(
    `<w:pgMar w:top="${top}" w:right="${twips(m.right)}" w:bottom="${bottom}" w:left="${twips(m.left)}" ` +
      `w:header="${header}" w:footer="${footer}" w:gutter="0"/>`,
  );
  if (titlePg) parts.push('<w:titlePg/>');
  return `<w:sectPr>${parts.join('')}</w:sectPr>`;
}

export async function buildReferenceDocx(base: Buffer, ctx: DocxContext): Promise<Buffer> {
  const zip = await JSZip.loadAsync(base);
  const read = async (path: string) => {
    const file = zip.file(path);
    if (!file) throw new Error(`reference.docx: missing ${path}`);
    return file.async('string');
  };

  zip.file('word/styles.xml', replaceStyles(await read('word/styles.xml'), buildStyles(ctx), ctx.template));

  const header = bandXml(ctx.template.header, 'hdr', ctx, 9001);
  const footer = bandXml(ctx.template.footer, 'ftr', ctx, 9002);
  let rels = await read('word/_rels/document.xml.rels');
  let types = await read('[Content_Types].xml');
  const ext = ctx.logo?.ext ?? 'png';
  const logoRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    `<Relationship Id="${LOGO_REL_ID}" Type="${REL_TYPE}/image" Target="media/mdpress-logo.${ext}"/>` +
    (ctx.logo?.svg ? `<Relationship Id="${LOGO_SVG_REL_ID}" Type="${REL_TYPE}/image" Target="media/mdpress-logo.svg"/>` : '') +
    '</Relationships>';
  let logoUsed = false;

  const parts = [
    { name: 'header1', xml: header?.xml, relId: 'rIdMdpressHeader', kind: 'header' },
    { name: 'footer1', xml: footer?.xml, relId: 'rIdMdpressFooter', kind: 'footer' },
  ] as const;
  for (const part of parts) {
    if (!part.xml) continue;
    zip.file(`word/${part.name}.xml`, part.xml);
    rels = rels.replace(
      '</Relationships>',
      () => `<Relationship Id="${part.relId}" Type="${REL_TYPE}/${part.kind}" Target="${part.name}.xml"/></Relationships>`,
    );
    types = types.replace(
      '</Types>',
      () => `<Override PartName="/word/${part.name}.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${part.kind}+xml"/></Types>`,
    );
    if (part.xml.includes(LOGO_REL_ID)) {
      zip.file(`word/_rels/${part.name}.xml.rels`, logoRels);
      logoUsed = true;
    }
  }
  if (ctx.logo && logoUsed) {
    zip.file(`word/media/mdpress-logo.${ext}`, ctx.logo.data);
    if (!new RegExp(`Extension="${ext}"`, 'i').test(types)) {
      types = types.replace('</Types>', () => `<Default Extension="${ext}" ContentType="${ext === 'png' ? 'image/png' : 'image/jpeg'}"/></Types>`);
    }
    if (ctx.logo.svg) {
      zip.file('word/media/mdpress-logo.svg', ctx.logo.svg);
      if (!/Extension="svg"/i.test(types)) {
        types = types.replace('</Types>', () => '<Default Extension="svg" ContentType="image/svg+xml"/></Types>');
      }
    }
  }
  zip.file('word/_rels/document.xml.rels', rels);
  zip.file('[Content_Types].xml', types);

  const doc = await read('word/document.xml');
  const section = sectPr(ctx, { header, footer });
  const SECT_RE = /<w:sectPr\b[^>]*>[\s\S]*?<\/w:sectPr>/;
  zip.file('word/document.xml', SECT_RE.test(doc) ? doc.replace(SECT_RE, () => section) : doc.replace('</w:body>', () => `${section}</w:body>`));

  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

/** settings.xml elements that follow updateFields in the schema. */
const AFTER_UPDATE_FIELDS =
  /<(?:w:hdrShapeDefaults|w:footnotePr|w:endnotePr|w:compat|w:docVars|w:rsids|m:mathPr|w:attachedSchema|w:themeFontLang|w:clrSchemeMapping|w:doNotIncludeSubdocsInStats|w:doNotAutoCompressPictures|w:forceUpgrade|w:captions|w:readModeInkLockDown|w:smartTagType|sl:schemaLibrary|w:shapeDefaults|w:doNotEmbedSmartTags|w:decimalSymbol|w:listSeparator)\b/;

/** pandoc also writes the local image path into the alt text of pic:cNvPr: align it with the wp:docPr text. */
function scrubImagePaths(xml: string): string {
  return xml.replace(/<w:drawing>[\s\S]*?<\/w:drawing>/g, (drawing) => {
    const descr = /<wp:docPr\b[^>]*?\bdescr="([^"]*)"/.exec(drawing)?.[1] ?? '';
    return drawing.replace(/(<pic:cNvPr\b[^>]*?\bdescr=")[^"]*"/, (_m, head: string) => `${head}${descr}"`);
  });
}

/** Table cells can inherit BodyText too. Only align prose outside tables, preserving explicit alignments. */
function justifyBody(xml: string): string {
  let depth = 0;
  return xml.replace(/<\/?w:tbl\b[^>]*>|<w:pPr\b[^>]*?(?:\/>|>[\s\S]*?<\/w:pPr>)/g, (tag) => {
    if (tag.startsWith('<w:tbl')) depth++;
    if (tag.startsWith('</w:tbl')) depth--;
    if (depth || !/<w:pStyle\b[^>]*\bw:val="(?:FirstParagraph|BodyText)"/.test(tag) || /<w:(?:jc|numPr)\b/.test(tag)) return tag;
    // CT_PPr requires alignment before these properties.
    return tag.replace(/<w:(?:textDirection|textAlignment|textboxTightWrap|outlineLvl|divId|cnfStyle|rPr|sectPr|pPrChange)\b|<\/w:pPr>/,
      (next) => `<w:jc w:val="both"/>${next}`);
  });
}

/** ISO 29500-1 §17.8.1. Embed the complete face so new text can be typed in Word. */
function wordFont(data: Buffer, guid: string): Buffer {
  const mask = Buffer.from(guid.replaceAll('-', ''), 'hex').reverse();
  const copy = Buffer.from(data);
  for (let i = 0; i < 32; i++) copy[i] ^= mask[i % 16];
  return copy;
}

const EMBED_TAG = { regular: 'embedRegular', bold: 'embedBold', italic: 'embedItalic', boldItalic: 'embedBoldItalic' } as const;

/** Pandoc builds its own font table. Attach fonts only after it has written the document. */
async function embedFonts(zip: JSZip, assets: readonly FontAsset[]): Promise<void> {
  const emptyRels = '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
  const tablePath = 'word/fontTable.xml';
  const relsPath = 'word/_rels/fontTable.xml.rels';
  let table = await zip.file(tablePath)?.async('string') ?? `<w:fonts ${PART_NS}></w:fonts>`;
  if (!table.includes('xmlns:r=')) table = table.replace('<w:fonts', `<w:fonts xmlns:r="${REL_TYPE}"`);
  let rels = await zip.file(relsPath)?.async('string') ?? emptyRels;
  const byFamily = new Map<string, Partial<Record<FontAsset['style'], string>>>();
  for (const [index, asset] of assets.entries()) {
    const id = `rIdDocamoleFont${index + 1}`;
    const target = `fonts/docamole${index + 1}.odttf`;
    const guid = randomUUID().toUpperCase();
    zip.file(`word/${target}`, wordFont(asset.data, guid));
    if (!rels.includes(`Id="${id}"`)) {
      rels = rels.replace('</Relationships>', () =>
        `<Relationship Id="${id}" Type="${REL_TYPE}/font" Target="${target}"/></Relationships>`);
    }
    const faces = byFamily.get(asset.family) ?? {};
    faces[asset.style] = `<w:${EMBED_TAG[asset.style]} r:id="${id}" w:fontKey="{${guid}}" w:subsetted="false"/>`;
    byFamily.set(asset.family, faces);
  }
  for (const [family, faces] of byFamily) {
    const name = xmlEscape(family);
    // CT_Font has a fixed order independent of the order of files in the template.
    const refs = [faces.regular, faces.bold, faces.italic, faces.boldItalic].join('');
    let found = false;
    table = table.replace(/<w:font\b[^>]*?(?:\/>|>[\s\S]*?<\/w:font>)/g, (entry) => {
      if (!entry.includes(`w:name="${name}"`)) return entry;
      found = true;
      return entry.replace(/<w:embed\w+\b[^>]*\/>/g, '')
        .replace(/\/>$/, '></w:font>').replace('</w:font>', () => `${refs}</w:font>`);
    });
    if (!found) table = table.replace('</w:fonts>', () => `<w:font w:name="${name}">${refs}</w:font></w:fonts>`);
  }
  zip.file(tablePath, table);
  zip.file(relsPath, rels);

  const docRels = await zip.file('word/_rels/document.xml.rels')!.async('string');
  if (!docRels.includes(`Type="${REL_TYPE}/fontTable"`)) {
    zip.file('word/_rels/document.xml.rels', docRels.replace('</Relationships>', () =>
      `<Relationship Id="rIdDocamoleFonts" Type="${REL_TYPE}/fontTable" Target="fontTable.xml"/></Relationships>`));
  }
  let types = await zip.file('[Content_Types].xml')!.async('string');
  if (!types.includes('PartName="/word/fontTable.xml"')) {
    types = types.replace('</Types>', '<Override PartName="/word/fontTable.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.fontTable+xml"/></Types>');
  }
  if (!/Extension="odttf"/i.test(types)) {
    types = types.replace('</Types>', '<Default Extension="odttf" ContentType="application/vnd.openxmlformats-officedocument.obfuscatedFont"/></Types>');
  }
  zip.file('[Content_Types].xml', types);
}

function enableFontEmbedding(xml: string): string {
  // Keep the CT_Settings element order and request complete fonts on subsequent saves.
  return xml.replace(/<w:(?:embedTrueTypeFonts|saveSubsetFonts)\b[^>]*\/>/g, '')
    .replace(/<w:settings\b[^>]*>(?:\s*<w:(?:writeProtection|view|zoom|removePersonalInformation|removeDateAndTime|doNotDisplayPageBoundaries|displayBackgroundShape|printPostScriptOverText|printFractionalCharacterWidth|printFormsData)\b[^>]*\/>)*/,
      (prefix) => `${prefix}<w:embedTrueTypeFonts w:val="true"/>`);
}

export async function finalizeDocx(
  docx: Buffer, opts: { updateFields: boolean; title?: string; justify?: boolean }, assets: readonly FontAsset[] = [],
): Promise<Buffer> {
  const zip = await JSZip.loadAsync(docx);
  let changed = assets.length > 0;
  if (assets.length) await embedFonts(zip, assets);

  const documentFile = zip.file('word/document.xml');
  if (documentFile) {
    const xml = await documentFile.async('string');
    const scrubbed = scrubImagePaths(opts.justify ? justifyBody(xml) : xml);
    if (scrubbed !== xml) {
      zip.file('word/document.xml', scrubbed);
      changed = true;
    }
  }

  const coreFile = zip.file('docProps/core.xml');
  if (coreFile && opts.title !== undefined) {
    const xml = await coreFile.async('string');
    const updated = xml.replace(/<dc:title>[\s\S]*?<\/dc:title>/, () => `<dc:title>${xmlEscape(opts.title ?? '')}</dc:title>`);
    if (updated !== xml) {
      zip.file('docProps/core.xml', updated);
      changed = true;
    }
  }

  const settingsFile = opts.updateFields || assets.length ? zip.file('word/settings.xml') : null;
  if (settingsFile) {
    const original = await settingsFile.async('string');
    let xml = assets.length ? enableFontEmbedding(original) : original;
    if (opts.updateFields && !xml.includes('w:updateFields')) {
      const tag = '<w:updateFields w:val="true"/>';
      const match = AFTER_UPDATE_FIELDS.exec(xml);
      xml =
        match && match.index !== undefined
          ? xml.slice(0, match.index) + tag + xml.slice(match.index)
          : xml.replace('</w:settings>', () => `${tag}</w:settings>`);
    }
    if (xml !== original) {
      zip.file('word/settings.xml', xml);
      changed = true;
    }
  }

  return changed ? zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }) : docx;
}
