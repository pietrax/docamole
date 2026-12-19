import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { assertLogo, Catalog, readManifestJson } from './catalog.js';
import { MdpressError } from './errors.js';
import { run } from './exec.js';
import { builtinTemplatesDir } from './paths.js';
import { parseTemplate } from './theme.js';
import { isWindowsDeviceName } from './windows.js';

/**
 * Refresh a dedicated, trusted checkout. Users configure the remote and credentials
 * in Git. Never run this implicitly on list, preview or render.
 */
export async function syncTemplates(dir: string): Promise<{ dir: string; commit: string }> {
  const fail = () => new MdpressError('errors.templateSync', 'BAD_INPUT', { dir });
  // Keep Git hooks disabled without relying on a platform-specific null device.
  const hooks = await mkdtemp(join(tmpdir(), 'docamole-hooks-'));
  async function git(...args: string[]) {
    const result = await run('git', [
      '-c', 'core.hooksPath=' + hooks.split(sep).join('/'), '-c', 'core.fsmonitor=false', '-c', 'submodule.recurse=false', ...args,
    ], { cwd: dir, env: { GIT_TERMINAL_PROMPT: '0' } });
    return result.stdout;
  }
  async function line(...args: string[]) {
    return (await git(...args)).toString().replace(/\r?\n$/, '');
  }
  try {
    // Refuse to pull an enclosing project when the templates folder is only a subdirectory.
    const root = await realpath(await line('rev-parse', '--show-toplevel'));
    if (relative(root, await realpath(dir)) !== '') throw fail();
    if (await line('status', '--porcelain', '--untracked-files=normal')) throw fail();
    await git('rev-parse', '--verify', '@{upstream}');
    await git('fetch', '--no-tags', '--no-recurse-submodules');
    const commit = await line('rev-parse', '--verify', '@{upstream}^{commit}');
    await git('merge-base', '--is-ancestor', 'HEAD', commit);

    // Check staged upstream data before accepting a new release. Reject links and
    // submodules even if their names look like templates or images.
    const tree = (await git('ls-tree', '-r', '-z', commit)).toString().split('\0').filter(Boolean);
    const files = new Set<string>();
    const spelling = new Map<string, string>();
    for (const record of tree) {
      if (!/^100(644|755) blob /.test(record)) throw fail();
      // Git paths always use '/' even on Windows. Reject aliased names and device paths
      // before checkout, including directory collisions such as Brand and brand.
      const path = record.slice(record.indexOf('\t') + 1);
      let prefix = '';
      for (const part of path.split('/')) {
        if (isWindowsDeviceName(part) || /[<>:"\\|?*\x00-\x1f]|[. ]$/.test(part)) throw fail();
        prefix += '/' + part;
        const key = prefix.normalize('NFC').toLowerCase();
        if (spelling.has(key) && spelling.get(key) !== prefix) throw fail();
        spelling.set(key, prefix);
      }
      files.add(path);
    }
    const names = new Set<string>();
    const builtins = await new Catalog({ builtinDir: builtinTemplatesDir, userDir: dir }).list();
    for (const { template, builtin } of builtins) {
      if (builtin) {
        names.add(template.id);
        names.add(template.slug);
      }
    }
    let count = 0;
    for (const path of files) {
      if (!/^[^.\/][^/]*\/template\.json$/.test(path)) continue;
      const template = parseTemplate(readManifestJson(await line('cat-file', 'blob', commit + ':' + path)));
      if (isWindowsDeviceName(template.slug) || names.has(template.slug) || names.has(template.id)) throw fail();
      names.add(template.slug);
      names.add(template.id);
      if (template.logo.file) {
        const image = path.split('/')[0] + '/' + template.logo.file;
        if (!files.has(image)) throw fail();
        assertLogo(await git('cat-file', 'blob', commit + ':' + image), template.logo.file.slice(5) as 'png' | 'jpg' | 'svg');
      }
      count++;
    }
    if (!count) throw fail();
    await git('merge', '--ff-only', '--no-overwrite-ignore', commit);
    return { dir, commit };
  } catch (error) {
    // Git diagnostics can include private remote URLs. Return a localized error instead.
    if (error instanceof MdpressError) throw error;
    throw fail();
  } finally {
    await rm(hooks, { recursive: true, force: true });
  }
}
