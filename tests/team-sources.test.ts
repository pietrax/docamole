import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import JSZip from 'jszip';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Catalog } from '../src/core/catalog.js';
import { builtinTemplatesDir } from '../src/core/paths.js';
import { TeamSources } from '../src/core/team-sources.js';
import { testFont } from './font-fixture.js';
import { makePng, SVG_LOGO, svgLinking, tempDir } from './helpers.js';

const link = 'https://example.com/reports.zip';
const otherLink = 'https://example.com/letter.zip';
let root: string;
let state: string;
let catalog: Catalog;
let publisher: Catalog;
let team: TeamSources;
const files = new Map<string, Buffer>();
const download = vi.fn(async (url: string) => {
  const data = files.get(url);
  if (!data) throw new Error('Offline');
  return data;
});

beforeEach(async () => {
  files.clear();
  download.mockClear();
  root = await tempDir('docamole-team-');
  state = join(root, 'team-sources.json');
  publisher = new Catalog({ builtinDir: builtinTemplatesDir, userDir: join(root, 'publisher') });
  catalog = new Catalog({ builtinDir: builtinTemplatesDir, userDir: join(root, 'reader') });
  await publisher.create({ slug: 'weekly', name: 'Weekly' });
  files.set(link, await publisher.exportZip('weekly'));
  team = new TeamSources(catalog, state, download);
});

afterEach(async () => {
  vi.useRealTimers();
  await rm(root, { recursive: true, force: true });
});

async function subscribe() {
  const preview = await team.inspect(link);
  return team.apply(preview.token);
}

async function archive(template: object, logo?: Buffer) {
  const zip = new JSZip();
  zip.file('template.json', JSON.stringify({ slug: 'report-a', id: 'report01', name: 'Report A', ...template }));
  if (logo) zip.file('logo.svg', logo);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

function fontArchive(revision: number, font = testFont(), license = 'License') {
  const zip = new JSZip();
  zip.file('template.json', JSON.stringify({
    slug: 'report-a', id: 'report01', name: 'Report A', revision,
    fonts: { body: 'Test Sans', heading: 'Other Sans', files: ['face.ttf', 'OFL.txt'] },
  }));
  zip.file('fonts/face.ttf', font);
  zip.file('fonts/OFL.txt', license);
  return zip;
}

describe('Team template subscriptions', () => {
  it('keeps subscriptions created before font bundles and justification compatible', async () => {
    const { template } = await publisher.setLogo('weekly', SVG_LOGO, 'svg');
    files.set(link, await publisher.exportZip('weekly'));
    const saved = await subscribe();
    const original = JSON.parse(JSON.stringify(template));
    delete original.fonts.files;
    delete original.blocks.justify;
    const digest = createHash('sha256').update(JSON.stringify(original)).update(SVG_LOGO).digest('hex');
    await writeFile(state, JSON.stringify([{ ...saved, digest }]));
    expect(await team.refresh(saved.id)).toMatchObject({ action: 'current' });
  });

  it('checks font files and licenses on install, re-export, refresh and approval', async () => {
    files.set(link, await fontArchive(1).generateAsync({ type: 'nodebuffer' }));
    const saved = await subscribe();
    const dir = join((await catalog.resolve(saved.id)).dir, 'fonts');
    expect(await readFile(join(dir, 'face.ttf'))).toEqual(testFont());
    expect(await readFile(join(dir, 'OFL.txt'), 'utf8')).toBe('License');
    files.set(link, await catalog.exportZip(saved.id));
    expect(await team.refresh(saved.id)).toMatchObject({ action: 'current' });
    for (const changed of [fontArchive(1, testFont('Other Sans')), fontArchive(1, testFont(), 'New license')]) {
      files.set(link, await changed.generateAsync({ type: 'nodebuffer' }));
      await expect(team.refresh(saved.id)).rejects.toThrow(/without a new revision/);
    }
    files.set(link, await fontArchive(2, testFont('Other Sans')).generateAsync({ type: 'nodebuffer' }));
    const preview = await team.refresh(saved.id);
    await writeFile(join(dir, 'OFL.txt'), 'Personal notes');
    await expect(team.apply(preview.token)).rejects.toThrow(/local template has changed/);
    expect(await readFile(join(dir, 'OFL.txt'), 'utf8')).toBe('Personal notes');
    await writeFile(join(dir, 'OFL.txt'), 'License');
    expect(await subscribe()).toMatchObject({ revision: 2 });
    expect(await readFile(join(dir, 'face.ttf'))).toEqual(testFont('Other Sans'));
  });

  it('never overwrites an unrelated file when a subscription starts shipping fonts', async () => {
    files.set(link, await archive({ revision: 1 }));
    const saved = await subscribe();
    files.set(link, await fontArchive(2).generateAsync({ type: 'nodebuffer' }));
    const preview = await team.refresh(saved.id);
    const dir = join((await catalog.resolve(saved.id)).dir, 'fonts');
    await mkdir(dir);
    await writeFile(join(dir, 'FACE.ttf'), 'Keep me');
    await expect(team.apply(preview.token)).rejects.toThrow(/local template has changed/);
    expect(await readFile(join(dir, 'FACE.ttf'), 'utf8')).toBe('Keep me');
    expect(await team.list()).toEqual([saved]);
    await rm(join(dir, 'FACE.ttf'));
    await writeFile(join(dir, 'notes.txt'), 'Keep me');
    expect(await subscribe()).toMatchObject({ revision: 2 });
    expect(await readFile(join(dir, 'face.ttf'))).toEqual(testFont());
    files.set(link, await archive({ revision: 3 }));
    expect(await subscribe()).toMatchObject({ revision: 3 });
    await expect(readFile(join(dir, 'face.ttf'))).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await readFile(join(dir, 'notes.txt'), 'utf8')).toBe('Keep me');
  });

  it('rejects undeclared, missing, aliased, malformed or oversized font assets before approval', async () => {
    for (const zip of [
      fontArchive(1).file('fonts/extra.ttf', testFont()),
      fontArchive(1).remove('fonts/OFL.txt'),
      fontArchive(1).remove('fonts/face.ttf').file('tmp/../fonts/face.ttf', testFont(), { createFolders: false }),
      fontArchive(1, Buffer.from('not a font')),
      fontArchive(1, testFont(), 'x'.repeat(64 * 1024 + 1)),
    ]) {
      files.set(link, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
      await expect(team.inspect(link)).rejects.toThrow(/Invalid template ZIP/);
    }
    expect(await team.list()).toEqual([]);
  });

  it('only installs the inspected bytes once and keeps two independent sources offline', async () => {
    const preview = await team.inspect(link);
    expect(preview).toMatchObject({ name: 'Weekly', slug: 'weekly', action: 'install', revision: 1, currentRevision: null });
    await expect(catalog.resolve('weekly')).rejects.toThrow();
    expect(await team.list()).toEqual([]);
    await publisher.create({ slug: 'invite', name: 'Invitation' });
    files.set(otherLink, await publisher.exportZip('invite'));
    const second = await team.inspect(otherLink);
    files.clear();
    const first = await team.apply(preview.token);
    await expect(team.apply(preview.token)).rejects.toThrow(/expired/i);
    const saved = await team.apply(second.token);
    expect(await new TeamSources(catalog, state, download).list()).toEqual([first, saved]);
    expect((await catalog.resolve(first.id)).template.slug).toBe('weekly');
    expect((await catalog.resolve(saved.id)).template.slug).toBe('invite');
    await expect(team.inspect(first.url)).rejects.toThrow('Offline');
    await team.forget(first.id);
    expect((await catalog.resolve(first.id)).template.revision).toBe(1);
    expect(await team.list()).toEqual([saved]);
    expect(download).toHaveBeenCalledTimes(3);
  });

  it('detects an unchanged re-export, then updates a linked logo with approval', async () => {
    const old = await subscribe();
    files.set(link, await publisher.exportZip('weekly'));
    expect(await team.refresh(old.id)).toMatchObject({ action: 'current', currentRevision: 1 });
    await publisher.setLogo('weekly', SVG_LOGO, 'svg');
    files.set(link, await publisher.exportZip('weekly'));
    const preview = await team.inspect(link);
    expect(preview).toMatchObject({ id: old.id, action: 'update', revision: 2, currentRevision: 1 });
    expect((await catalog.resolve(old.id)).logoPath).toBeNull();
    expect(await team.apply(preview.token)).toMatchObject({ id: old.id, revision: 2 });
    expect(await readFile((await catalog.resolve(old.id)).logoPath!)).toEqual(SVG_LOGO);
    await team.forget(old.id);
    const reconnect = await team.inspect(link);
    expect(reconnect).toMatchObject({ action: 'install', currentRevision: 2 });
    await team.apply(reconnect.token);
    expect((await catalog.resolve(old.id)).template.revision).toBe(2);
    await catalog.remove(old.id);
    expect((await subscribe()).id).toBe(old.id);
  });

  it('preserves local edits made during review, including a direct logo edit', async () => {
    await publisher.setLogo('weekly', makePng(4, 4), 'png');
    files.set(link, await publisher.exportZip('weekly'));
    const saved = await subscribe();
    await publisher.update('weekly', { ...(await publisher.resolve('weekly')).template, name: 'Version 3' });
    files.set(link, await publisher.exportZip('weekly'));
    const preview = await team.inspect(link);
    const local = await catalog.resolve(saved.id);
    await writeFile(local.logoPath!, makePng(8, 8));
    await expect(team.apply(preview.token)).rejects.toThrow(/local template has changed/);
    expect(await readFile(local.logoPath!)).toEqual(makePng(8, 8));
    await catalog.update(saved.id, { ...local.template, name: 'Local edit' });
    await expect(team.inspect(link)).rejects.toThrow(/local template has changed/);
    expect((await catalog.resolve(saved.id)).template.name).toBe('Local edit');
    expect(await team.list()).toEqual([saved]);
  });

  it('rejects replaced identities, revision reuse and downgrades even after local removal', async () => {
    files.set(link, await archive({ revision: 2 }));
    const saved = await subscribe();
    files.set(otherLink, files.get(link)!);
    await expect(team.inspect(otherLink)).rejects.toThrow(/another template/);
    await catalog.remove(saved.id);
    files.set(link, await archive({ revision: 3, id: 'report02' }));
    await expect(team.inspect(link)).rejects.toThrow(/different template/);
    files.set(link, await archive({ revision: 2, name: 'Changed' }));
    await expect(team.inspect(link)).rejects.toThrow(/without a new revision/);
    files.set(link, await archive({ revision: 1 }));
    await expect(team.inspect(link)).rejects.toThrow(/older revision/);
    expect(await team.list()).toEqual([saved]);
  });

  it('keeps an unrelated file when the incoming logo would replace it', async () => {
    const saved = await subscribe();
    await publisher.setLogo('weekly', SVG_LOGO, 'svg');
    files.set(link, await publisher.exportZip('weekly'));
    const preview = await team.inspect(link);
    const path = join((await catalog.resolve(saved.id)).dir, 'logo.svg');
    await writeFile(path, 'personal logo');
    await expect(team.apply(preview.token)).rejects.toThrow(/local template has changed/);
    expect(await readFile(path, 'utf8')).toBe('personal logo');
    expect(await team.list()).toEqual([saved]);
  });

  it('never remaps a colliding slug, ID, built-in or unrelated folder', async () => {
    files.set(link, await catalog.exportZip('report'));
    await expect(team.inspect(link)).rejects.toThrow(/another template/);
    const local = await catalog.create({ slug: 'taken', name: 'Local' });
    for (const attrs of [{ slug: 'taken' }, { slug: local.template.id }, { id: local.template.id }]) {
      files.set(link, await archive(attrs));
      await expect(team.inspect(link)).rejects.toThrow(/another template/);
    }
    await mkdir(join(catalog.opts.userDir, 'REPORT-A'));
    files.set(link, await archive({}));
    await expect(team.inspect(link)).rejects.toThrow(/another template/);
    expect(await team.list()).toEqual([]);
  });

  it('rejects malformed or oversized archives and invalid logos before approval', async () => {
    const logo = { logo: { file: 'logo.svg' } };
    for (const data of [
      Buffer.from('not a zip'), await archive({ id: 'bad' }), await archive(logo),
      await archive(logo, svgLinking('https://example.com/logo.png')),
      await archive({ padding: 'x'.repeat(150_000) }),
      await archive(logo, Buffer.concat([SVG_LOGO, Buffer.alloc(2 * 1024 * 1024)])),
    ]) {
      files.set(link, data);
      await expect(team.inspect(link)).rejects.toThrow(/Invalid template ZIP/);
    }
    expect(await team.list()).toEqual([]);
  });

  it('invalidates an old preview on recheck, disconnect or expiry', async () => {
    const old = await team.inspect(link);
    const current = await team.inspect(link);
    await expect(team.apply(old.token)).rejects.toThrow(/expired/i);
    await team.forget(current.id);
    await expect(team.apply(current.token)).rejects.toThrow(/expired/i);
    const later = await team.inspect(link);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 11 * 60_000);
    await expect(team.apply(later.token)).rejects.toThrow(/expired/i);
    expect(await team.list()).toEqual([]);
  });

  it('does not silently reset corrupted subscriptions or expose URL secrets', async () => {
    await expect(team.inspect(link + '?token=private')).rejects.toThrow(/HTTPS link/);
    expect(download).not.toHaveBeenCalled();
    await writeFile(state, 'broken');
    await expect(team.list()).rejects.toThrow(/team-sources/);
    await expect(team.inspect(link)).rejects.toThrow(/team-sources/);
    expect(await readFile(state, 'utf8')).toBe('broken');
  });

  it('only shares the picked filename, caches the exact preview and refreshes by saved ID', async () => {
    const path = join(root, 'Private Team.ZIP');
    await writeFile(path, files.get(link)!);
    const preview = await team.inspectFile(path);
    expect(preview).toMatchObject({ local: true, url: 'Private Team.ZIP', action: 'install', revision: 1 });
    expect(JSON.stringify(preview)).not.toContain('filePath');
    expect(await team.list()).toEqual([]);
    await publisher.setLogo('weekly', SVG_LOGO, 'svg');
    await writeFile(path, await publisher.exportZip('weekly'));
    const first = await team.apply(preview.token);
    expect(first).toEqual({ local: true, url: 'Private Team.ZIP', id: preview.id, name: 'Weekly', slug: 'weekly', revision: 1 });
    expect(JSON.parse(await readFile(state, 'utf8'))[0].filePath).toBe(path);
    const reopened = new TeamSources(catalog, state, download);
    expect(await reopened.list()).toEqual([first]);
    const update = await reopened.refresh(first.id);
    expect(update).toMatchObject({ local: true, url: 'Private Team.ZIP', action: 'update', revision: 2 });
    expect((await catalog.resolve(first.id)).template.revision).toBe(1);
    await rm(path);
    expect(await reopened.apply(update.token)).toEqual({ ...first, revision: 2 });
    await expect(reopened.refresh(first.id)).rejects.toThrow(/^Choose a regular ZIP file.*locally\.$/);
    expect((await catalog.resolve(first.id)).template.revision).toBe(2);
    await reopened.forget(first.id);
    await expect(reopened.refresh(first.id)).rejects.toThrow(/no longer connected/);
    expect(await reopened.list()).toEqual([]);
    expect(download).not.toHaveBeenCalled();
  });

  it('keeps same-named ZIPs in separate folders distinct, preventing duplicate template identities', async () => {
    const path = join(root, 'team.zip');
    const second = join(publisher.opts.userDir, 'team.zip');
    await writeFile(path, files.get(link)!);
    await writeFile(second, await archive({}));
    const one = await team.inspectFile(path);
    const two = await team.inspectFile(second);
    await team.apply(one.token);
    await team.apply(two.token);
    expect(await team.list()).toHaveLength(2);
    await expect(team.inspect(link)).rejects.toThrow(/another template/);
    await writeFile(path, await archive({ id: 'report03', slug: 'other' }));
    await expect(team.refresh(one.id)).rejects.toThrow(/different template/);
    expect(await team.refresh(two.id)).toMatchObject({ action: 'current', id: two.id });
  });

  it('never treats renderer strings as paths, and rejects nonregular or oversized selections', async () => {
    const path = join(root, 'team.zip');
    await writeFile(path, files.get(link)!);
    await expect(team.inspect(path)).rejects.toThrow(/public HTTPS/);
    await expect(team.refresh(path)).rejects.toThrow(/no longer connected/);
    expect(download).not.toHaveBeenCalled();
    const oversized = join(root, 'big.zip');
    const folder = join(root, 'folder.zip');
    const wrong = join(root, 'bad.docx');
    await writeFile(wrong, files.get(link)!);
    await mkdir(folder);
    await writeFile(oversized, Buffer.alloc(3 * 1024 * 1024 + 1));
    for (const invalid of ['team.zip', link, wrong, folder, oversized]) {
      await expect(team.inspectFile(invalid)).rejects.toThrow(/regular ZIP/);
    }
    if (process.platform !== 'win32') {
      const alias = join(root, 'alias.zip');
      await symlink(path, alias);
      await expect(team.inspectFile(alias)).rejects.toThrow(/regular ZIP/);
    }
    expect(await team.list()).toEqual([]);
  });
});
