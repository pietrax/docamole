import { mkdir, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import JSZip from 'jszip';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { Catalog } from '../src/core/catalog.js';
import { parseFont, readFontAssets } from '../src/core/font-assets.js';
import { builtinTemplatesDir } from '../src/core/paths.js';
import { testFont } from './font-fixture.js';
import { SVG_LOGO, tempDir } from './helpers.js';

let root: string;
let catalog: Catalog;
const files = new Map([
  ['Regular.ttf', testFont()], ['Bold.ttf', testFont('Test Sans', 32)], ['OFL.txt', Buffer.from('License text')],
]);
const invalid = { key: 'errors.fontInvalid', code: 'BAD_INPUT' };
beforeEach(async () => {
  root = await tempDir();
  catalog = new Catalog({ builtinDir: builtinTemplatesDir, userDir: join(root, 'templates') });
  await catalog.create({ slug: 'brand', name: 'Brand', fonts: { body: 'Test Sans' } });
});
afterEach(async () => { await rm(root, { force: true, recursive: true }); });

it('reads Unicode family and styling from the font itself and rejects unsupported faces', () => {
  expect(parseFont('different.TTF', testFont('Caf\u00e9 Sans', 33, 8))).toMatchObject({ family: 'Caf\u00e9 Sans', style: 'boldItalic' });
  expect(parseFont('plain.ttf', testFont('Book', 1)).style).toBe('italic');
  for (const rights of [2, 4, 0x100, 0x200]) expect(() => parseFont('book.ttf', testFont('Book', 0, rights))).toThrow();
  for (const file of ['../test.ttf', 'fonts/a.ttf', 'con.ttf', 'x.otf', 'text.txt']) {
    expect(() => parseFont(file, testFont())).toThrow();
  }
  const broken = testFont();
  broken.writeUInt32BE(0xffffffff, 20);
  const variable = testFont();
  variable.write('fvar', 12);
  for (const data of [broken, variable, testFont().subarray(0, 60), Buffer.from('not a font')]) {
    expect(() => parseFont('bad.ttf', data)).toThrow();
  }
});

it('carries only declared files across edits, logo changes, duplication and ZIP transfers', async () => {
  const { dir, template } = await catalog.setFonts('brand', files);
  expect(template.revision).toBe(2);
  await writeFile(join(dir, 'fonts', 'private.txt'), 'unrelated notes');
  const moved = await catalog.update('brand', { slug: 'moved', name: 'Brand', fonts: { body: 'Test Sans' } });
  expect(moved.template.fonts.files).toEqual([...files.keys()]);
  await catalog.setLogo('moved', SVG_LOGO, 'svg');
  const copy = await catalog.duplicate('moved', 'copied');
  const archive = await catalog.exportZip('copied');
  expect(Object.keys((await JSZip.loadAsync(archive)).files).sort()).toEqual([
    'fonts/Bold.ttf', 'fonts/OFL.txt', 'fonts/Regular.ttf', 'logo.svg', 'template.json',
  ]);
  const imported = await catalog.importZip(archive);
  for (const entry of [copy, imported]) {
    for (const [file, bytes] of files) expect(await readFile(join(entry.dir, 'fonts', file))).toEqual(bytes);
    expect((await readFontAssets(entry.dir, entry.template)).map(a => a.style)).toEqual(['regular', 'bold']);
    expect(await readFile(entry.logoPath!)).toEqual(SVG_LOGO);
  }
  const cleared = await catalog.setFonts('moved', new Map());
  expect(cleared.template.fonts.files).toBeUndefined();
  expect(await readdir(join(cleared.dir, 'fonts'))).toEqual(['private.txt']);
  expect(await readFile(cleared.logoPath!)).toEqual(SVG_LOGO);
});

it('compares bytes on same-revision updates and keeps the original assets on failure', async () => {
  const installed = await catalog.setFonts('brand', files);
  const path = join(installed.dir, 'fonts', 'OFL.txt');
  const archive = await catalog.exportZip('brand');
  expect(await catalog.importZip(archive, { update: true })).toEqual(installed);
  const zip = await JSZip.loadAsync(archive);
  zip.file('fonts/OFL.txt', 'Revised');
  const updated = await catalog.importZip(await zip.generateAsync({ type: 'nodebuffer' }), { update: true });
  expect(updated.template.revision).toBe(3);
  expect(await readFile(path, 'utf8')).toBe('Revised');
  const next = await JSZip.loadAsync(await catalog.exportZip('brand'));
  next.remove('fonts/Bold.ttf');
  await expect(catalog.importZip(await next.generateAsync({ type: 'nodebuffer' }), { update: true })).rejects.toMatchObject(invalid);
  expect(await catalog.resolve('brand')).toEqual(updated);
  expect(await readFile(join(installed.dir, 'fonts', 'Bold.ttf'))).toEqual(files.get('Bold.ttf'));
});

it('does not expose local files via draft edits or replace unrelated files', async () => {
  const { dir, template } = await catalog.resolve('brand');
  await mkdir(join(dir, 'fonts'));
  await writeFile(join(dir, 'fonts', 'OFL.txt'), 'private');
  const fonts = { ...template.fonts, files: [...files.keys()] };
  await expect(catalog.create({ slug: 'new', name: 'New', fonts })).rejects.toMatchObject(invalid);
  await expect(catalog.update('brand', { ...template, fonts })).rejects.toMatchObject(invalid);
  await expect(catalog.setFonts('brand', files)).rejects.toMatchObject(invalid);
  expect(await readFile(join(dir, 'fonts', 'OFL.txt'), 'utf8')).toBe('private');
  expect((await catalog.resolve('brand')).template).toEqual(template);
});

it('rejects links inside template folders without changing their targets', async () => {
  const { dir } = await catalog.setFonts('brand', files);
  const outside = join(root, 'outside');
  await rename(join(dir, 'fonts'), outside);
  await symlink(outside, join(dir, 'fonts'), process.platform === 'win32' ? 'junction' : 'dir');
  await expect(catalog.exportZip('brand')).rejects.toMatchObject(invalid);
  await expect(catalog.duplicate('brand', 'other')).rejects.toMatchObject(invalid);
  await expect(catalog.setFonts('brand', new Map())).rejects.toMatchObject(invalid);
  expect(await readFile(join(outside, 'Regular.ttf'))).toEqual(files.get('Regular.ttf'));
});

it('refuses oversized, duplicate, linked or traversal ZIP assets before installation', async () => {
  const zip = new JSZip();
  const pack = () => zip.generateAsync({ type: 'nodebuffer', platform: 'UNIX', compression: 'DEFLATE' });
  const manifest = (names: string[]) => zip.file('folder/template.json', JSON.stringify({
    slug: 'other', name: 'Other', fonts: { files: names },
  }));
  manifest(['face.ttf']);
  zip.file('folder/fonts/face.ttf', testFont(), { unixPermissions: 0o120777 });
  await expect(catalog.importZip(await pack())).rejects.toMatchObject(invalid);
  zip.file('folder/fonts/face.ttf', Buffer.alloc(2 * 1024 * 1024 + 1));
  await expect(catalog.importZip(await pack())).rejects.toMatchObject(invalid);
  zip.remove('folder/fonts/face.ttf');
  zip.file('folder/fonts/other/../face.ttf', testFont());
  await expect(catalog.importZip(await pack())).rejects.toMatchObject(invalid);
  for (const names of [['../face.ttf'], ['face.ttf', 'Face.ttf'], ['nul.txt'], ['other\\face.ttf']]) {
    manifest(names);
    await expect(catalog.importZip(await pack())).rejects.toMatchObject({ code: 'TEMPLATE_INVALID' });
  }
  expect(await readdir(catalog.opts.userDir)).toEqual(['brand']);
});
