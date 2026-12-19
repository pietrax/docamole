import { spawnSync } from 'node:child_process';
import { mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { run } from '../src/core/exec.js';
import { syncTemplates } from '../src/core/template-sync.js';
import { tempDir } from './helpers.js';

it.runIf(spawnSync('git', ['--version']).status === 0)('only fast-forwards a clean, dedicated clone to a valid catalog', async () => {
  const root = await tempDir();
  const upstream = join(root, 'brand');
  const clone = join(root, 'local');
  const filename = 'official/template.json';
  const git = async (cwd: string, ...args: string[]) => (await run('git', [
    '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgSign=false', '-c', 'user.name=Test',
    '-c', 'user.email=test@example.com', ...args,
  ], { cwd })).stdout.toString().trim();
  const commit = async (cwd: string) => {
    await git(cwd, 'add', '.');
    await git(cwd, 'commit', '-qm', 'Template edit');
    return git(cwd, 'rev-parse', 'HEAD');
  };
  const manifest = (revision: number) => JSON.stringify({ slug: 'official', name: 'Official', id: 'template', revision });
  try {
    await mkdir(join(upstream, 'official'), { recursive: true });
    await git(upstream, 'init', '-q', '-b', 'main');
    await writeFile(join(upstream, filename), manifest(1));
    await commit(upstream);
    await git(root, 'clone', '-q', '--no-local', upstream, clone);
    await writeFile(join(upstream, filename), manifest(2));
    const head = await commit(upstream);
    const badSync = { key: 'errors.templateSync' };
    await expect(syncTemplates(join(clone, 'official'))).rejects.toMatchObject(badSync);
    await writeFile(join(clone, 'notes'), 'draft');
    await expect(syncTemplates(clone)).rejects.toMatchObject(badSync);
    await rm(join(clone, 'notes'));
    expect(await readFile(join(clone, filename), 'utf8')).toBe(manifest(1));
    expect(await syncTemplates(clone)).toEqual({ dir: clone, commit: head });
    expect(await readFile(join(clone, filename), 'utf8')).toBe(manifest(2));
    expect(await syncTemplates(clone)).toEqual({ dir: clone, commit: head });

    await symlink('template.json', join(upstream, 'official', 'link'));
    await commit(upstream);
    await expect(syncTemplates(clone)).rejects.toMatchObject(badSync);
    await rm(join(upstream, 'official', 'link'));
    await writeFile(join(upstream, filename), 'broken');
    await commit(upstream);
    await expect(syncTemplates(clone)).rejects.toMatchObject(badSync);
    expect(await git(clone, 'rev-parse', 'HEAD')).toBe(head);

    await writeFile(join(upstream, filename), manifest(3));
    await commit(upstream);
    await writeFile(join(clone, 'notes'), 'local commit');
    const localHead = await commit(clone);
    await expect(syncTemplates(clone)).rejects.toMatchObject(badSync);
    expect(await git(clone, 'rev-parse', 'HEAD')).toBe(localHead);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});
