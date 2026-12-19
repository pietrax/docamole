import { constants } from 'node:fs';
import { lstat, open, writeFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { imageSize } from 'image-size';
import { MdpressError } from './errors.js';
import { run } from './exec.js';
import { isWindowsDeviceName } from './windows.js';

type ImageTarget = [string, string];

/** Walk the parser's AST, including nested figures, reference images and metadata. */
function inspect(value: unknown, targets: ImageTarget[]): void {
  if (!value || typeof value !== 'object') return;
  const node = value as { t?: string; c?: unknown };
  if (node.t === 'RawBlock' || node.t === 'RawInline') {
    throw new MdpressError('errors.offlineRaw', 'BAD_INPUT');
  }
  if (node.t === 'Image') {
    const target = Array.isArray(node.c) && node.c[2];
    if (!Array.isArray(target) || typeof target[0] !== 'string') {
      throw new MdpressError('errors.offlineImage', 'BAD_INPUT', { src: '?' });
    }
    targets.push(target as ImageTarget);
  }
  for (const child of Object.values(value)) inspect(child, targets);
}

/** Accept only regular PNG and JPEG files below the document directory. */
async function localRaster(src: string, base: string, work: string) {
  try {
    const decoded = decodeURIComponent(src);
    const windows = process.platform === 'win32';
    const path = windows ? decoded.replaceAll('\\', '/') : decoded;
    // The browser has no source directory. Its base is the private render folder.
    if (!base || resolve(base) === resolve(work) || isAbsolute(path) || /[:\\\x00-\x1f]/.test(path)) {
      throw new Error();
    }
    const parts = path.split('/');
    const ext = /\.(png|jpe?g)$/i.exec(path)?.[1].toLowerCase();
    if (!ext || parts.includes('..')) throw new Error();
    let file = resolve(base);
    for (const part of parts) {
      // Win32 treats trailing dots and spaces as aliases and reserves device names.
      if (windows && part !== '.' && (/[. ]$/.test(part) || isWindowsDeviceName(part))) throw new Error();
      file = join(file, part);
      if ((await lstat(file)).isSymbolicLink()) throw new Error();
    }
    const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
    const handle = await open(file, flags);
    try {
      if (!(await handle.stat()).isFile()) throw new Error();
      const bytes = await handle.readFile();
      const type = ext === 'jpeg' ? 'jpg' : ext;
      if (imageSize(bytes).type !== type) throw new Error();
      return { bytes, type };
    } finally {
      await handle.close();
    }
  } catch {
    // Do not echo a full URL, data URI or a signed query in logs.
    const display = src.includes(':') ? '…' : src.split(/[?#]/)[0].slice(0, 100);
    throw new MdpressError('errors.offlineImage', 'BAD_INPUT', { src: display });
  }
}

/**
 * Return the checked Pandoc JSON document. The writer must read this JSON
 * directly with --sandbox, without parsing the original Markdown a second time.
 */
export async function prepareOffline(markdown: string, baseDir: string, workDir: string): Promise<string> {
  const { stdout } = await run('pandoc', ['--sandbox', '-f', 'markdown', '-t', 'json'], {
    cwd: workDir,
    input: markdown,
  });
  const doc = JSON.parse(stdout.toString('utf8')) as { meta: Record<string, unknown> };
  // Only Docamole's display fields reach the writer. Configuration and template
  // directives in the source cannot select a resource or an include.
  const fields = new Set(['title', 'subtitle', 'author', 'date']);
  doc.meta = Object.fromEntries(Object.entries(doc.meta).filter(([name]) => fields.has(name)));

  const targets: ImageTarget[] = [];
  inspect(doc, targets);
  const staged = new Map<string, string>();
  for (const target of targets) {
    const src = target[0];
    let name = staged.get(src);
    if (!name) {
      const { bytes, type } = await localRaster(src, baseDir, workDir);
      name = `mdpress-asset-${staged.size + 1}.${type}`;
      await writeFile(join(workDir, name), bytes, { flag: 'wx' });
      staged.set(src, name);
    }
    target[0] = name;
  }
  return JSON.stringify(doc);
}
