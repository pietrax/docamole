import { spawnSync } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { expect, it } from 'vitest';
import { run } from '../src/core/exec.js';
import { syncTemplates } from '../src/core/template-sync.js';
import { testFont } from './font-fixture.js';
import { tempDir } from './helpers.js';

it.runIf(spawnSync('git', ['--version']).status === 0)('only fast-forwards a clean, dedicated clone to a valid catalog', async () => {
  const root = await tempDir();
  const upstream = join(root, 'design team');
  const clone = join(root, 'local templates');
  const hooks = join(root, 'empty-hooks').split(sep).join('/');
  const filename = 'official/template.json';
  const git = async (cwd: string, ...args: string[]) => (await run('git', [
    '-c', 'core.hooksPath=' + hooks, '-c', 'commit.gpgSign=false', '-c', 'user.name=Test',
    '-c', 'user.email=test@example.com', ...args,
  ], { cwd })).stdout.toString().trim();
  const commit = async (cwd: string) => {
    await git(cwd, 'add', '.');
    await git(cwd, 'commit', '-qm', 'Template edit');
    return git(cwd, 'rev-parse', 'HEAD');
  };
  const manifest = (revision: number) => '\uFEFF' + JSON.stringify({ slug: 'official', name: 'Official', id: 'template', revision }, null, 2) + '\n';
  const checkedOut = async () => (await readFile(join(clone, filename), 'utf8')).replace(/\r\n/g, '\n');
  try {
    await mkdir(hooks);
    await mkdir(join(upstream, 'official'), { recursive: true });
    await git(upstream, 'init', '-q', '-b', 'main');
    await git(upstream, 'config', 'core.autocrlf', 'input');
    await writeFile(join(upstream, filename), manifest(1));
    await commit(upstream);
    await git(root, 'clone', '-q', '--no-local', '--config', 'core.autocrlf=true', upstream, clone);
    await writeFile(join(upstream, filename), manifest(2));
    const head = await commit(upstream);
    const badSync = { key: 'errors.templateSync' };
    await expect(syncTemplates(join(clone, 'official'))).rejects.toMatchObject(badSync);
    await writeFile(join(clone, 'notes'), 'draft');
    await expect(syncTemplates(clone)).rejects.toMatchObject(badSync);
    await rm(join(clone, 'notes'));
    expect(await checkedOut()).toBe(manifest(1));
    expect(await syncTemplates(clone)).toEqual({ dir: clone, commit: head });
    expect(await checkedOut()).toBe(manifest(2));
    expect(await syncTemplates(clone)).toEqual({ dir: clone, commit: head });

    // Stage a real Git symlink without requiring file symlink permissions on the host.
    const blob = (await run('git', ['hash-object', '-w', '--stdin'], { cwd: upstream, input: 'template.json' })).stdout.toString().trim();
    await git(upstream, 'update-index', '--add', '--cacheinfo', '120000,' + blob + ',official/link');
    await git(upstream, 'commit', '-qm', 'Symlink');
    await expect(syncTemplates(clone)).rejects.toMatchObject(badSync);
    await git(upstream, 'update-index', '--force-remove', 'official/link');
    await git(upstream, 'update-index', '--add', '--cacheinfo', '100644,' + blob + ',OFFICIAL/notes');
    await git(upstream, 'commit', '-qm', 'Aliased directory');
    await expect(syncTemplates(clone)).rejects.toMatchObject(badSync);
    await git(upstream, 'update-index', '--force-remove', 'OFFICIAL/notes');
    await writeFile(join(upstream, filename), 'broken');
    await commit(upstream);
    await expect(syncTemplates(clone)).rejects.toMatchObject(badSync);
    expect(await git(clone, 'rev-parse', 'HEAD')).toBe(head);

    const withFonts = JSON.stringify({
      slug: 'official', name: 'Official', id: 'template', revision: 3, fonts: { files: ['Face.ttf', 'OFL.txt'] },
    });
    await writeFile(join(upstream, filename), withFonts);
    await commit(upstream);
    await expect(syncTemplates(clone)).rejects.toMatchObject({ key: 'errors.fontInvalid' });
    const fonts = join(upstream, 'official', 'fonts');
    await mkdir(fonts);
    await writeFile(join(fonts, 'OFL.txt'), 'License');
    await writeFile(join(fonts, 'Face.ttf'), testFont('Restricted', 0, 2));
    await commit(upstream);
    await expect(syncTemplates(clone)).rejects.toMatchObject({ key: 'errors.fontInvalid' });
    expect(await git(clone, 'rev-parse', 'HEAD')).toBe(head);
    await writeFile(join(fonts, 'Face.ttf'), testFont());
    const fontHead = await commit(upstream);
    expect(await syncTemplates(clone)).toEqual({ dir: clone, commit: fontHead });
    expect(await readFile(join(clone, 'official', 'fonts', 'Face.ttf'))).toEqual(testFont());
    await writeFile(join(upstream, filename), manifest(4));
    await commit(upstream);
    await writeFile(join(clone, 'notes'), 'local commit');
    const localHead = await commit(clone);
    await expect(syncTemplates(clone)).rejects.toMatchObject(badSync);
    expect(await git(clone, 'rev-parse', 'HEAD')).toBe(localHead);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
}, 20_000);
