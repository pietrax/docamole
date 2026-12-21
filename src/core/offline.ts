import { constants } from 'node:fs';
import { lstat, open, writeFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { imageSize } from 'image-size';
import { isSelfContainedSvg } from './catalog.js';
import { normalizeDesktopMarkup } from './desktop-markup.js';
import { MdpressError } from './errors.js';
import { run } from './exec.js';
import type { Warning } from './render.js';
import { isWindowsDeviceName } from './windows.js';

type ImageNode = { t: string; c: [unknown, unknown, [string, string]] };

/** Walk the parser's AST, including nested figures, reference images and metadata. */
function inspect(value: unknown, images: ImageNode[], allowRaw: boolean): void {
  if (!value || typeof value !== 'object') return;
  const node = value as { t?: string; c?: unknown };
  if (!allowRaw && (node.t === 'RawBlock' || node.t === 'RawInline')) {
    throw new MdpressError('errors.offlineRaw', 'BAD_INPUT');
  }
  if (node.t === 'Image') {
    const target = Array.isArray(node.c) && node.c[2];
    if (!Array.isArray(target) || typeof target[0] !== 'string') {
      throw new MdpressError('errors.offlineImage', 'BAD_INPUT', { src: '?' });
    }
    images.push(node as ImageNode);
  }
  for (const child of Object.values(value)) inspect(child, images, allowRaw);
}

/** Offline accepts rasters only. Standard rendering adds GIF and self-contained SVG. */
const OFFLINE_TYPES = ['png', 'jpg'];
const STANDARD_TYPES = ['png', 'jpg', 'gif', 'svg'];

class MissingImage extends Error {}

/** Accept only regular image files of an allowed type below the document directory. */
async function localImage(src: string, base: string, work: string, types: string[]) {
  const decoded = decodeURIComponent(src);
  const windows = process.platform === 'win32';
  const path = windows ? decoded.replaceAll('\\', '/') : decoded;
  // The browser has no source directory. Its base is the private render folder.
  if (!base || resolve(base) === resolve(work) || isAbsolute(path) || /[:\\\x00-\x1f]/.test(path)) {
    throw new Error();
  }
  const parts = path.split('/');
  const match = /\.(png|jpe?g|gif|svg)$/i.exec(path)?.[1].toLowerCase();
  const ext = match === 'jpeg' ? 'jpg' : match;
  if (!ext || !types.includes(ext) || parts.includes('..')) throw new Error();
  let file = resolve(base);
  for (const part of parts) {
    // Win32 treats trailing dots and spaces as aliases and reserves device names.
    if (windows && part !== '.' && (/[. ]$/.test(part) || isWindowsDeviceName(part))) throw new Error();
    file = join(file, part);
    const stat = await lstat(file).catch((err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') throw new MissingImage();
      throw err;
    });
    if (stat.isSymbolicLink()) throw new Error();
  }
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
  const handle = await open(file, flags);
  try {
    if (!(await handle.stat()).isFile()) throw new Error();
    const bytes = await handle.readFile();
    let type: string | undefined;
    try {
      type = imageSize(bytes).type;
    } catch {
      throw new Error();
    }
    // Typst resolves links in an SVG against the file: only self-contained drawings pass.
    if (type !== ext || (ext === 'svg' && !isSelfContainedSvg(bytes))) throw new Error();
    return { bytes, type: ext };
  } finally {
    await handle.close();
  }
}

/** Do not echo a full URL, data URI or a signed query in logs. */
function displaySource(src: string): string {
  return src.includes(':') ? '…' : src.split(/[?#]/)[0].slice(0, 100);
}

/** Accept only regular PNG and JPEG files below the document directory. */
async function localRaster(src: string, base: string, work: string) {
  try {
    return await localImage(src, base, work, OFFLINE_TYPES);
  } catch {
    throw new MdpressError('errors.offlineImage', 'BAD_INPUT', { src: displaySource(src) });
  }
}

/** Replace an image the policy refuses with its alternative text. */
function dropImage(node: ImageNode): void {
  node.t = 'Span';
  node.c = [node.c[0], node.c[1]] as unknown as ImageNode['c'];
}

export interface PreparedDocument {
  json: string;
  warnings: Warning[];
}

export interface PrepareOptions {
  /** Reject remote images and raw markup instead of passing them through. */
  offline: boolean;
  /** Adapt common formatting from desktop documents before the same offline checks. */
  desktop?: boolean;
  /** Diagrams rendered by prepareMermaid live under the render folder. */
  mermaid?: boolean;
}

/**
 * Parse the Markdown once and stage every local image in the private render folder.
 * The writers read this checked JSON document. Typst compiles with its project root
 * set to the render folder, so neither images nor raw Typst can reach other files.
 */
export async function prepareDocument(markdown: string, baseDir: string, workDir: string, opts: PrepareOptions): Promise<PreparedDocument> {
  const { stdout } = await run('pandoc', ['--sandbox', '-f', 'markdown', '-t', 'json'], {
    cwd: workDir,
    input: markdown,
  });
  const doc = JSON.parse(stdout.toString('utf8')) as { meta: Record<string, unknown> };
  if (opts.offline) {
    // Only Docamole's display fields reach the writer. Configuration and template
    // directives in the source cannot select a resource or an include.
    const fields = new Set(['title', 'subtitle', 'author', 'date']);
    doc.meta = Object.fromEntries(Object.entries(doc.meta).filter(([name]) => fields.has(name)));
  }

  const warnings: Warning[] = [];
  if (opts.offline && opts.desktop && normalizeDesktopMarkup(doc)) {
    warnings.push({ key: 'warnings.desktopMarkup', params: {} });
  }
  const images: ImageNode[] = [];
  inspect(doc, images, !opts.offline);
  const staged = new Map<string, string>();
  for (const image of images) {
    const target = image.c[2];
    const src = target[0];
    if (!opts.offline) {
      // The image filter and Pandoc fetch remote images. Data URIs carry their own bytes.
      if (/^(?:https?:\/\/|data:)/i.test(src)) continue;
      if (opts.mermaid && /^mermaid-[A-Za-z0-9]+\/diagram-\d+\.png$/.test(src)) continue;
    }
    let name = staged.get(src);
    if (!name) {
      if (opts.offline) {
        const { bytes, type } = await localRaster(src, baseDir, workDir);
        name = `mdpress-asset-${staged.size + 1}.${type}`;
        await writeFile(join(workDir, name), bytes, { flag: 'wx' });
      } else {
        try {
          const { bytes, type } = await localImage(src, baseDir, workDir, STANDARD_TYPES);
          name = `mdpress-asset-${staged.size + 1}.${type}`;
          await writeFile(join(workDir, name), bytes, { flag: 'wx' });
        } catch (error) {
          const key = error instanceof MissingImage ? 'warnings.imageNotFound' : 'warnings.imageRejected';
          warnings.push({ key, params: { src: displaySource(src) } });
          dropImage(image);
          continue;
        }
      }
      staged.set(src, name);
    }
    target[0] = name;
  }
  return { json: JSON.stringify(doc), warnings };
}

/**
 * Return the checked Pandoc JSON document. The writer must read this JSON
 * directly with --sandbox, without parsing the original Markdown a second time.
 */
export async function prepareOffline(markdown: string, baseDir: string, workDir: string): Promise<string> {
  return (await prepareDocument(markdown, baseDir, workDir, { offline: true })).json;
}

