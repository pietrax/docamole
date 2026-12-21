import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { join } from 'node:path';
import { isUtf8 } from 'node:buffer';
import { MdpressError } from './errors.js';
import { fontFileList, fontFileName, type Template } from './theme.js';
import { boundedBytes } from './team-download.js';

export interface FontAsset {
  file: string;
  data: Buffer;
  family: string;
  style: 'regular' | 'bold' | 'italic' | 'boldItalic';
}

const MAX_FACE = 2 * 1024 * 1024;
const MAX_LICENSE = 64 * 1024;
const MAX_BUNDLE = 3 * 1024 * 1024;

function invalid(file: string) {
  return new MdpressError('errors.fontInvalid', 'BAD_INPUT', { file });
}

/** Prefer the Unicode typographic family, then the legacy family. Names are UTF-16BE. */
function familyName(file: string, names: Buffer): string {
  const count = names.readUInt16BE(2);
  const base = names.readUInt16BE(4);
  if (names.readUInt16BE(0) > 1 || base < 6 + count * 12 || base > names.length) throw invalid(file);
  let family = '';
  let score = 0;
  for (let i = 6; i < 6 + count * 12; i += 12) {
    const platform = names.readUInt16BE(i);
    const language = names.readUInt16BE(i + 4);
    const id = names.readUInt16BE(i + 6);
    const length = names.readUInt16BE(i + 8);
    const start = base + names.readUInt16BE(i + 10);
    if (start + length > names.length) throw invalid(file);
    if ((platform !== 0 && platform !== 3) || (id !== 1 && id !== 16)) continue;
    const rank = (id === 16 ? 4 : 1) + (language === 0x409 ? 2 : 0);
    if (rank <= score || !length || length > 200 || length % 2) continue;
    const value = Buffer.from(names.subarray(start, start + length)).swap16().toString('utf16le').trim();
    if (!value || /[\x00-\x1f\x7f-\x9f\ud800-\udfff]/u.test(value)) throw invalid(file);
    family = value;
    score = rank;
  }
  if (!family) throw invalid(file);
  return family;
}

/** Read static TrueType metadata without installing a font or consulting system font paths. */
export function parseFont(file: string, data: Buffer): FontAsset {
  if (!fontFileName.safeParse(file).success || !/\.ttf$/i.test(file) || data.length < 12 || data.length > MAX_FACE ||
      data.readUInt32BE(0) !== 0x00010000) throw invalid(file);
  const count = data.readUInt16BE(4);
  const directoryEnd = 12 + count * 16;
  if (count > 128 || directoryEnd > data.length) throw invalid(file);
  const tables = new Map<string, Buffer>();
  const ranges: [number, number][] = [];
  for (let i = 12; i < directoryEnd; i += 16) {
    const tag = data.toString('latin1', i, i + 4);
    const start = data.readUInt32BE(i + 8);
    const end = start + data.readUInt32BE(i + 12);
    if (start < directoryEnd || start % 4 || end > data.length || tables.has(tag) ||
        ranges.some(([a, b]) => start < b && end > a)) throw invalid(file);
    ranges.push([start, end]);
    tables.set(tag, data.subarray(start, end));
  }
  function table(tag: string, min: number): Buffer {
    const bytes = tables.get(tag);
    if (!bytes || bytes.length < min) throw invalid(file);
    return bytes;
  }
  const head = table('head', 54);
  const os2 = table('OS/2', 78);
  const glyphs = table('maxp', 6).readUInt16BE(4);
  const metrics = table('hhea', 36).readUInt16BE(34);
  const locFormat = head.readInt16BE(50);
  // Restricted, preview-only, bitmap-only and no-subsetting flags are incompatible
  // with editable Word documents and subsetted PDF output.
  if (tables.has('fvar') || tables.has('gvar') || head.readUInt32BE(12) !== 0x5f0f3cf5 ||
      ![0, 8].includes(os2.readUInt16BE(8)) || ![0, 1].includes(locFormat) ||
      !glyphs || !metrics || metrics > glyphs) throw invalid(file);
  table('cmap', 12);
  table('glyf', 1);
  table('loca', (glyphs + 1) * (locFormat ? 4 : 2));
  table('hmtx', metrics * 4 + (glyphs - metrics) * 2);
  const family = familyName(file, table('name', 6));
  const selection = os2.readUInt16BE(62);
  const macStyle = head.readUInt16BE(44);
  const bold = !!(selection & 32) || !!(macStyle & 1) || os2.readUInt16BE(4) >= 700;
  // Some static DM Sans releases expose italics through post.italicAngle only.
  const italic = !!(selection & 0x201) || !!(macStyle & 2) ||
    (tables.has('post') && table('post', 8).readInt32BE(4) !== 0);
  return { file, data, family, style: bold ? (italic ? 'boldItalic' : 'bold') : (italic ? 'italic' : 'regular') };
}

/** The same validation and cumulative size budget apply to ZIP, Git and local templates. */
export async function readFontBundle(template: Template, read: (file: string, limit: number) => Promise<Buffer>) {
  const files = new Map<string, Buffer>();
  const assets: FontAsset[] = [];
  const list = fontFileList.safeParse(template.fonts.files ?? []);
  if (!list.success) throw invalid('fonts');
  let remaining = MAX_BUNDLE;
  for (const file of list.data) {
    const license = /\.txt$/i.test(file);
    const limit = Math.min(remaining, license ? MAX_LICENSE : MAX_FACE);
    const data = await read(file, limit).catch(() => { throw invalid(file); });
    if (!data.length || data.length > limit) throw invalid(file);
    remaining -= data.length;
    if (license) {
      if (!isUtf8(data) || data.includes(0)) throw invalid(file);
    } else {
      const asset = parseFont(file, data);
      if (assets.some(a => a.family.toLowerCase() === asset.family.toLowerCase() && a.style === asset.style)) throw invalid(file);
      assets.push(asset);
    }
    files.set(file, data);
  }
  if (files.size && !assets.length) throw invalid(list.data[0]);
  return { files, assets };
}

export async function readLocalFontBundle(dir: string, template: Template) {
  const folder = join(dir, 'fonts');
  return readFontBundle(template, async (file, limit) => {
    if (!(await lstat(dir)).isDirectory() || !(await lstat(folder)).isDirectory()) throw invalid(file);
    const path = join(folder, file);
    const before = await lstat(path);
    if (!before.isFile() || before.size > limit) throw invalid(file);
    const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.dev !== before.dev || stat.ino !== before.ino || stat.size > limit) throw invalid(file);
      return await boundedBytes(handle.createReadStream({ autoClose: false, end: limit }), limit);
    } finally {
      await handle.close();
    }
  });
}

export async function readFontAssets(dir: string, template: Template): Promise<FontAsset[]> {
  return (await readLocalFontBundle(dir, template)).assets;
}
