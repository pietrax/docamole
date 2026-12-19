import { mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import JSZip from 'jszip';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Catalog } from '../src/core/catalog.js';
import { builtinTemplatesDir, configPath, userTemplatesDir } from '../src/core/paths.js';
import { makePng, SVG_LOGO, tempDir } from './helpers.js';

let root: string;
let local: Catalog;
let remote: Catalog;

beforeEach(async () => {
  root = await tempDir();
  local = new Catalog({ builtinDir: builtinTemplatesDir, userDir: join(root, 'local') });
  remote = new Catalog({ builtinDir: builtinTemplatesDir, userDir: join(root, 'remote') });
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { force: true, recursive: true });
});

it('selects a shared directory without sharing personal settings', () => {
  vi.stubEnv('DOCAMOLE_HOME', root);
  vi.stubEnv('DOCAMOLE_TEMPLATES_DIR', 'brand-templates');
  expect(userTemplatesDir()).toBe(resolve('brand-templates'));
  expect(configPath()).toBe(join(root, 'config.json'));
  expect(Catalog.default().opts.userDir).toBe(resolve('brand-templates'));
});

it('pins the installed revision by slug or id and resets the revision on duplicate', async () => {
  const { template } = await local.create({ slug: 'brand', name: 'Brand' });
  expect((await local.resolve('brand@1')).template.revision).toBe(1);
  await local.update('brand', { ...template, name: 'Brand II' });
  expect((await local.resolve(template.id + '@2')).template.name).toBe('Brand II');
  await expect(local.resolve('brand@1')).rejects.toMatchObject({
    key: 'errors.templateRevision', params: { required: '1', current: 2 },
  });
  const copy = await local.duplicate('brand', 'other');
  expect(copy.template.revision).toBe(1);
  expect(copy.template.id).not.toBe(template.id);
  await local.setLogo('brand', SVG_LOGO, 'svg');
  expect((await local.resolve('brand@3')).template.revision).toBe(3);
});

it('updates by slug in place without selecting by foreign id or changing the default id', async () => {
  const existing = await local.create({ slug: 'company', name: 'Local' });
  const unrelated = await local.create({ slug: 'second', name: 'Keep' });
  await local.setLogo('company', SVG_LOGO, 'svg');
  await writeFile(join(existing.dir, 'notes'), 'keep this');
  const from = await remote.create({ slug: 'company', name: 'Official' });
  const logo = makePng(16, 16);
  await remote.setLogo('company', logo, 'png');
  const zip = await JSZip.loadAsync(await remote.exportZip('company'));
  const manifest = JSON.parse(await zip.file('template.json')!.async('string'));
  zip.file('template.json', JSON.stringify({ ...manifest, id: unrelated.template.id, revision: 5 }));
  const data = await zip.generateAsync({ type: 'nodebuffer' });
  const updated = await local.importZip(data, { update: true });
  expect(from.template.id).not.toBe(existing.template.id);
  expect(updated.template).toMatchObject({ name: 'Official', id: existing.template.id, slug: 'company', revision: 5 });
  expect((await local.resolve(unrelated.template.id)).template).toEqual(unrelated.template);
  expect(await readFile(updated.logoPath!)).toEqual(logo);
  expect(await readdir(existing.dir)).not.toContain('logo.svg');
  expect(await readFile(join(existing.dir, 'notes'), 'utf8')).toBe('keep this');
  expect((await local.importZip(data, { update: true })).template).toEqual(updated.template);
  expect((await local.importZip(data)).template.slug).toBe('company-2');
});

it('rejects downgrades and incomplete updates without affecting the installed template', async () => {
  await local.create({ slug: 'brand', name: 'New' });
  const installed = await local.setLogo('brand', SVG_LOGO, 'svg');
  await remote.create({ slug: 'brand', name: 'Old' });
  await expect(local.importZip(await remote.exportZip('brand'), { update: true })).rejects.toMatchObject({ key: 'errors.templateOlder' });
  await remote.setLogo('brand', makePng(16, 16), 'png');
  const zip = await JSZip.loadAsync(await remote.exportZip('brand'));
  const incomplete = await zip.remove('logo.png').generateAsync({ type: 'nodebuffer' });
  await expect(local.importZip(incomplete, { update: true })).rejects.toMatchObject({ key: 'errors.zipMissingLogo' });
  expect(await local.resolve('brand')).toEqual(installed);
  expect(await readFile(installed.logoPath!)).toEqual(SVG_LOGO);
});

it('supports explicit same-revision updates for legacy authors and refuses to replace built-ins or create new entries', async () => {
  await expect(local.importZip(await local.exportZip('standard'), { update: true })).rejects.toMatchObject({ code: 'TEMPLATE_READONLY' });
  const zip = new JSZip();
  zip.file('template.json', JSON.stringify({ slug: 'brand', name: 'Official' }));
  const data = await zip.generateAsync({ type: 'nodebuffer' });
  await expect(local.importZip(data, { update: true })).rejects.toMatchObject({ code: 'TEMPLATE_NOT_FOUND' });
  await local.create({ slug: 'brand', name: 'Original' });
  const changed = await local.importZip(data, { update: true });
  expect(changed.template).toMatchObject({ name: 'Official', revision: 2 });
});

it('leaves unowned paths untouched when replacement fails', async () => {
  const before = await local.create({ slug: 'brand', name: 'Before' });
  await mkdir(join(before.dir, 'logo.svg'));
  await remote.create({ slug: 'brand', name: 'After' });
  await remote.setLogo('brand', SVG_LOGO, 'svg');
  await expect(local.importZip(await remote.exportZip('brand'), { update: true })).rejects.toMatchObject({ code: 'BAD_INPUT' });
  expect((await local.resolve('brand')).template).toEqual(before.template);
  expect((await readdir(before.dir)).sort()).toEqual(['logo.svg', 'template.json']);
});

it('ignores templates reached through symlinks', async () => {
  const original = await remote.create({ slug: 'original', name: 'Original' });
  await mkdir(local.opts.userDir);
  // Windows junctions support the same directory indirection without developer-mode privileges.
  await symlink(original.dir, join(local.opts.userDir, 'reference'), process.platform === 'win32' ? 'junction' : 'dir');
  await expect(local.resolve('original')).rejects.toMatchObject({ code: 'TEMPLATE_NOT_FOUND' });
});

it('never lets an imported id mask an existing slug or an imported slug mask an id', async () => {
  const zip = new JSZip();
  zip.file('template.json', JSON.stringify({ slug: 'mdprep01', id: 'standard', name: 'Official' }));
  const imported = await local.importZip(await zip.generateAsync({ type: 'nodebuffer' }));
  expect(imported.template.id).not.toBe('standard');
  expect(imported.template.slug).toBe('mdprep01-2');
  expect((await local.resolve('standard@1')).builtin).toBe(true);
  expect((await local.resolve('mdprep01@1')).builtin).toBe(true);
  expect((await local.resolve(imported.template.slug)).template.id).toBe(imported.template.id);
});

it('preserves a CLI default pin and fails closed after updating from a ZIP', async () => {
  vi.stubEnv('DOCAMOLE_HOME', root);
  const { main } = await import('../src/cli/program.js');
  const cli = (...args: string[]) => main(['node', 'docamole', ...args], { out: vi.fn(), err: vi.fn() }, local);
  const current = await local.create({ slug: 'brand', name: 'Brand' });
  expect(await cli('templates', 'default', 'brand@1')).toBe(0);
  expect(JSON.parse(await readFile(configPath(), 'utf8')).defaultTemplate).toBe(current.template.id + '@1');
  await remote.create({ slug: 'brand', name: 'Group' });
  await remote.setLogo('brand', SVG_LOGO, 'svg');
  const path = join(root, 'update.zip');
  await writeFile(path, await remote.exportZip('brand'));
  expect(await cli('templates', 'import', path, '--update')).toBe(0);
  expect(await cli('templates', 'show', 'brand@1')).toBe(1);
  expect(await cli('templates', 'show', 'brand@2')).toBe(0);
  const source = join(root, 'source.md');
  await writeFile(source, '# Test');
  expect(await cli('render', source)).toBe(1);
  expect(await readdir(root)).not.toContain('source.pdf');
});
