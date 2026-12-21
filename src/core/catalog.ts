import { lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { Readable } from 'node:stream';
import JSZip from 'jszip';
import { MdpressError } from './errors.js';
import { readFontBundle, readLocalFontBundle } from './font-assets.js';
import { boundedBytes } from './team-download.js';
import { builtinTemplatesDir, userTemplatesDir } from './paths.js';
import { ID_RE, newId, parseTemplate, type Template } from './theme.js';
import { uniqueSlug } from './slug.js';
import { isWindowsDeviceName } from './windows.js';

export const TEMPLATE_FILE = 'template.json';

/** Some Windows editors include an optional UTF-8 byte order mark. */
export function readManifestJson(text: string): unknown {
  return JSON.parse(text.replace(/^\uFEFF/, ''));
}

export interface CatalogEntry {
  template: Template;
  dir: string;
  builtin: boolean;
  logoPath: string | null;
}

export interface CatalogOptions {
  builtinDir: string;
  userDir: string;
}

async function exists(path: string): Promise<boolean> {
  try {
    // A broken link also occupies a name. Never use it as an output location.
    await lstat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

/** Preflight the central directory, then enforce the limit even when its size is forged. */
export async function readZipEntry(file: JSZip.JSZipObject, limit: number): Promise<Buffer> {
  const mode = Number(file.unixPermissions) & 0o170000;
  const declared = (file as JSZip.JSZipObject & { _data?: { uncompressedSize?: number } })._data?.uncompressedSize;
  if (file.dir || file.unsafeOriginalName !== file.name || (mode && mode !== 0o100000) ||
      (declared !== undefined && (declared < 0 || declared > limit))) throw new MdpressError('errors.zipInvalid', 'BAD_INPUT');
  try {
    return await boundedBytes(new Readable().wrap(file.nodeStream()), limit);
  } catch {
    throw new MdpressError('errors.zipInvalid', 'BAD_INPUT');
  }
}

/** Leave unrelated assets alone, including case variants on other platforms. */
export async function assertNoFontConflicts(dir: string, currentFiles: string[], incomingFiles: string[]): Promise<void> {
  if (!currentFiles.length && !incomingFiles.length) return;
  const folder = join(dir, 'fonts');
  if (!(await lstat(dir)).isDirectory() || (await readdir(dir)).some(name => name.toLowerCase() === 'fonts' && name !== 'fonts')) {
    throw new MdpressError('errors.fontInvalid', 'BAD_INPUT', { file: 'fonts' });
  }
  if (!(await exists(folder))) return;
  if (!(await lstat(folder)).isDirectory()) throw new MdpressError('errors.fontInvalid', 'BAD_INPUT', { file: 'fonts' });
  const targets = new Set([...currentFiles, ...incomingFiles].map(name => name.toLowerCase()));
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (targets.has(entry.name.toLowerCase()) && (!entry.isFile() || !currentFiles.includes(entry.name))) {
      throw new MdpressError('errors.fontInvalid', 'BAD_INPUT', { file: entry.name });
    }
  }
}

function isImage(data: Buffer, ext: 'png' | 'jpg' | 'svg'): boolean {
  if (ext === 'png') return data.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  if (ext === 'svg') return /^(?:\uFEFF)?\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*|<!DOCTYPE[^>]*>\s*)*<svg[\s>]/i.test(data.subarray(0, 4096).toString('utf8'));
  return data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
}

/**
 * True when an SVG draws only from itself. Typst loads linked images relative to the SVG,
 * so a crafted logo could pull other local files into the output: every href and url()
 * must point inside the SVG (#id) or be a data: URI, and entities may not carry markup.
 */
export function isSelfContainedSvg(data: Buffer): boolean {
  const text = data.toString('utf8');
  const local = (ref: string) => /^(?:#|data:)/i.test(ref.trim());
  for (const m of text.matchAll(/<!ENTITY\s[^>]*?(["'])([\s\S]*?)\1/gi)) if (/[<&%]/.test(m[2])) return false;
  if (/<!ENTITY[^>]*\b(?:SYSTEM|PUBLIC)\b/i.test(text) || /@import/i.test(text)) return false;
  for (const m of text.matchAll(/\bhref\s*=\s*(["'])([\s\S]*?)\1/gi)) if (!local(m[2])) return false;
  for (const m of text.matchAll(/url\(\s*(["']?)([\s\S]*?)\1\s*\)/gi)) if (!local(m[2])) return false;
  return true;
}

export function assertLogo(data: Buffer, ext: 'png' | 'jpg' | 'svg'): void {
  if (!isImage(data, ext)) throw new MdpressError('errors.logoType', 'BAD_INPUT');
  if (ext === 'svg' && !isSelfContainedSvg(data)) throw new MdpressError('errors.logoExternal', 'BAD_INPUT');
  if (data.length > 2 * 1024 * 1024) throw new MdpressError('errors.logoTooLarge', 'BAD_INPUT');
}

export class Catalog {
  constructor(readonly opts: CatalogOptions) {}

  static default(): Catalog {
    return new Catalog({ builtinDir: builtinTemplatesDir, userDir: userTemplatesDir() });
  }

  async list(): Promise<CatalogEntry[]> {
    return [...(await this.loadDir(this.opts.builtinDir, true)), ...(await this.loadDir(this.opts.userDir, false))];
  }

  async resolve(ref: string): Promise<CatalogEntry> {
    // Neither slugs nor ids may contain '@'. A pin verifies the installed version.
    const pin = /^([a-z0-9-]+)@([1-9]\d*)$/.exec(ref);
    const key = pin?.[1] ?? ref;
    const all = await this.list();
    const hit = all.find((e) => e.template.id === key) ?? all.find((e) => e.template.slug === key);
    if (!hit) {
      throw new MdpressError('errors.templateNotFound', 'TEMPLATE_NOT_FOUND', { ref });
    }
    if (pin && String(hit.template.revision) !== pin[2]) {
      throw new MdpressError('errors.templateRevision', 'TEMPLATE_NOT_FOUND', {
        ref: key, required: pin[2], current: hit.template.revision,
      });
    }
    return hit;
  }

  async create(input: Record<string, unknown>): Promise<CatalogEntry> {
    const template = parseTemplate({ ...input, id: newId(), schemaVersion: 1, revision: 1 });
    if (template.fonts.files?.length) throw new MdpressError('errors.fontInvalid', 'BAD_INPUT', { file: template.fonts.files[0] });
    await this.assertSlugFree(template.slug);
    await this.assertDirFree(join(this.opts.userDir, template.slug));
    return this.write(template);
  }

  async update(ref: string, input: Record<string, unknown>): Promise<CatalogEntry> {
    const current = await this.writable(ref);
    const template = parseTemplate({
      ...input, id: current.template.id, schemaVersion: 1, revision: current.template.revision + 1,
    });
    // General edits cannot turn arbitrary existing files into downloadable attachments.
    // Older clients omit the list. Only setFonts and ZIP imports can change it.
    if (template.fonts.files && JSON.stringify(template.fonts.files) !== JSON.stringify(current.template.fonts.files ?? [])) {
      throw new MdpressError('errors.fontInvalid', 'BAD_INPUT', { file: 'fonts' });
    }
    if (current.template.fonts.files) template.fonts.files = current.template.fonts.files;
    let targetDir = current.dir;
    if (template.slug !== current.template.slug) {
      await this.assertSlugFree(template.slug, template.id);
      await this.assertDirFree(join(this.opts.userDir, template.slug));
      targetDir = join(this.opts.userDir, template.slug);
      await rename(current.dir, targetDir);
    }
    return this.write(template, targetDir);
  }

  async duplicate(ref: string, slug: string, name?: string): Promise<CatalogEntry> {
    const source = await this.resolve(ref);
    const template = parseTemplate({
      ...source.template,
      id: newId(),
      revision: 1,
      slug,
      name: name ?? `${source.template.name} (copy)`,
    });
    await this.assertSlugFree(template.slug);
    await this.assertDirFree(join(this.opts.userDir, template.slug));
    const { files } = await readLocalFontBundle(source.dir, source.template);
    return this.install(template, source.logoPath ? await readFile(source.logoPath) : null, files);
  }

  async remove(ref: string): Promise<void> {
    const entry = await this.writable(ref);
    await rm(entry.dir, { recursive: true, force: true });
  }

  async setLogo(ref: string, data: Buffer, ext: string): Promise<CatalogEntry> {
    const entry = await this.writable(ref);
    const normalized = ext.toLowerCase() === 'jpeg' ? 'jpg' : ext.toLowerCase();
    if (normalized !== 'png' && normalized !== 'jpg' && normalized !== 'svg') {
      throw new MdpressError('errors.logoType', 'BAD_INPUT');
    }
    assertLogo(data, normalized);
    const updated = parseTemplate({
      ...entry.template,
      revision: entry.template.revision + 1,
      logo: { ...entry.template.logo, file: `logo.${normalized}` },
    });
    return this.replace(entry, updated, data);
  }

  async setFonts(ref: string, files: Map<string, Buffer>): Promise<CatalogEntry> {
    const entry = await this.writable(ref);
    const updated = parseTemplate({
      ...entry.template,
      revision: entry.template.revision + 1,
      fonts: { ...entry.template.fonts, files: files.size ? [...files.keys()] : undefined },
    });
    const bundle = await readFontBundle(updated, async file => files.get(file)!);
    return this.replace(entry, updated, undefined, bundle.files);
  }

  async exportZip(ref: string): Promise<Buffer> {
    const entry = await this.resolve(ref);
    const zip = new JSZip();
    zip.file(TEMPLATE_FILE, JSON.stringify(entry.template, null, 2) + '\n');
    if (entry.logoPath && entry.template.logo.file) {
      zip.file(entry.template.logo.file, await readFile(entry.logoPath));
    }
    const { files } = await readLocalFontBundle(entry.dir, entry.template);
    for (const [file, bytes] of files) zip.file('fonts/' + file, bytes, { createFolders: false });
    return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  }

  async importZip(data: Buffer, opts: { update?: boolean } = {}): Promise<CatalogEntry> {
    let zip: JSZip;
    try {
      zip = await JSZip.loadAsync(data);
    } catch {
      throw new MdpressError('errors.zipInvalid', 'BAD_INPUT');
    }
    const jsonFile = zip.file(TEMPLATE_FILE) ?? zip.file(/(^|\/)template\.json$/)[0];
    if (!jsonFile) throw new MdpressError('errors.zipNoTemplate', 'BAD_INPUT');
    const prefix = jsonFile.name.slice(0, -TEMPLATE_FILE.length);

    let raw: unknown;
    try {
      raw = readManifestJson((await readZipEntry(jsonFile, 64 * 1024)).toString('utf8'));
    } catch {
      throw new MdpressError('errors.zipBadJson', 'BAD_INPUT');
    }
    const input = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
    const parsed = parseTemplate({
      ...input,
      id: typeof input.id === 'string' && ID_RE.test(input.id) ? input.id : newId(),
    });

    const logoFile = parsed.logo.file ? zip.file(prefix + parsed.logo.file) : null;
    const logo = logoFile ? await readZipEntry(logoFile, 2 * 1024 * 1024) : null;
    if (logo && parsed.logo.file) {
      assertLogo(logo, parsed.logo.file.slice('logo.'.length) as 'png' | 'jpg' | 'svg');
    }

    const { files } = await readFontBundle(parsed, async (file, limit) => {
      const item = zip.file(prefix + 'fonts/' + file);
      if (!item) throw new MdpressError('errors.fontInvalid', 'BAD_INPUT', { file });
      return readZipEntry(item, limit);
    });
    const all = await this.list();
    if (opts.update) {
      // Match the exact slug only. An imported id must never select an unrelated template.
      const current = all.find((e) => e.template.slug === parsed.slug);
      if (!current) throw new MdpressError('errors.templateNotFound', 'TEMPLATE_NOT_FOUND', { ref: parsed.slug });
      if (current.builtin) throw new MdpressError('errors.templateReadonly', 'TEMPLATE_READONLY', { name: current.template.name });
      if (parsed.logo.file && !logo) throw new MdpressError('errors.zipMissingLogo', 'BAD_INPUT');
      if (parsed.revision < current.template.revision) {
        throw new MdpressError('errors.templateOlder', 'BAD_INPUT', { current: current.template.revision, incoming: parsed.revision });
      }
      parsed.id = current.template.id;
      if (parsed.revision === current.template.revision) {
        if (JSON.stringify(parsed) === JSON.stringify(current.template) &&
          (!logo || (current.logoPath && logo.equals(await readFile(current.logoPath))))) {
          const local = await readLocalFontBundle(current.dir, current.template);
          if ([...files].every(([file, bytes]) => bytes.equals(local.files.get(file)!))) return current;
        }
        // Two separate catalogs (or pre-revision ZIPs) may start at the same revision.
        parsed.revision++;
      }
      return this.replace(current, parsed, logo, files);
    }
    // Both namespaces are accepted as references. Never mask an existing slug with an imported id.
    const id = all.some((e) => e.template.id === parsed.id || e.template.slug === parsed.id) ? newId() : parsed.id;

    // Collect taken slugs from the catalog and existing folder names
    let existingDirs: string[] = [];
    try {
      existingDirs = await readdir(this.opts.userDir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    // Keep an imported catalog usable on case-insensitive file systems as well.
    const taken = [...all.flatMap((e) => [e.template.slug, e.template.id]), ...existingDirs.map((name) => name.toLowerCase())];
    if (isWindowsDeviceName(parsed.slug)) taken.push(parsed.slug);
    const slug = uniqueSlug(parsed.slug, taken);
    await this.assertDirFree(join(this.opts.userDir, slug));

    const template: Template = {
      ...parsed,
      id,
      slug,
      logo: { ...parsed.logo, file: logoFile ? parsed.logo.file : null },
    };

    return this.install(template, logo, files);
  }

  private async install(template: Template, logo: Buffer | null, fonts: Map<string, Buffer>): Promise<CatalogEntry> {
    const dir = join(this.opts.userDir, template.slug);
    await mkdir(this.opts.userDir, { recursive: true });
    const stage = await mkdtemp(join(this.opts.userDir, '.docamole-install-'));
    try {
      if (logo && template.logo.file) await writeFile(join(stage, template.logo.file), logo);
      if (fonts.size) await mkdir(join(stage, 'fonts'));
      for (const [file, bytes] of fonts) await writeFile(join(stage, 'fonts', file), bytes);
      await writeFile(join(stage, TEMPLATE_FILE), JSON.stringify(template, null, 2) + '\n');
      await this.assertDirFree(dir);
      await rename(stage, dir);
    } finally {
      await rm(stage, { recursive: true, force: true });
    }
    return this.entry(template, dir, false);
  }

  /** Stage and replace only Docamole assets. Keep other files and restore the old assets on I/O errors. */
  private async replace(
    current: CatalogEntry, template: Template, logo?: Buffer | null, fonts?: Map<string, Buffer>,
  ): Promise<CatalogEntry> {
    const { dir } = current;
    // Undefined leaves a group untouched. A null value removes a previously owned asset.
    const changes = new Map<string, Buffer | null>();
    if (logo !== undefined) {
      if (current.template.logo.file) changes.set(current.template.logo.file, null);
      if (template.logo.file && logo) changes.set(template.logo.file, logo);
    }
    const folder = join(dir, 'fonts');
    if (fonts) {
      const currentFiles = current.template.fonts.files ?? [];
      await assertNoFontConflicts(dir, currentFiles, [...fonts.keys()]);
      for (const file of currentFiles) changes.set(join('fonts', file), null);
      for (const [file, bytes] of fonts) changes.set(join('fonts', file), bytes);
    }
    changes.set(TEMPLATE_FILE, Buffer.from(JSON.stringify(template, null, 2) + '\n'));
    const stage = await mkdtemp(join(dir, '.docamole-update-'));
    const backup = new Map<string, string>();
    const installed: string[] = [];
    let createdFolder = false;
    try {
      const staged = new Map<string, string>();
      for (const [file, bytes] of changes) {
        if (!bytes) continue;
        const path = join(stage, 'new-' + staged.size);
        await writeFile(path, bytes);
        staged.set(file, path);
      }
      if (fonts?.size && !(await exists(folder))) {
        await mkdir(folder);
        createdFolder = true;
      }
      for (const file of changes.keys()) {
        const path = join(dir, file);
        if (!(await exists(path))) continue;
        if (!(await lstat(path)).isFile()) throw new MdpressError('errors.zipInvalid', 'BAD_INPUT');
        const old = join(stage, 'old-' + backup.size);
        await rename(path, old);
        backup.set(path, old);
      }
      for (const [file, stagedPath] of staged) {
        const path = join(dir, file);
        await rename(stagedPath, path);
        installed.push(path);
      }
    } catch (err) {
      for (const path of installed) await rm(path, { force: true });
      for (const [path, old] of backup) await rename(old, path);
      if (createdFolder) await rmdir(folder);
      await rm(stage, { recursive: true, force: true });
      throw err;
    }
    await rm(stage, { recursive: true, force: true });
    return this.entry(template, dir, false);
  }

  protected async write(template: Template, dir = join(this.opts.userDir, template.slug)): Promise<CatalogEntry> {
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, TEMPLATE_FILE), JSON.stringify(template, null, 2) + '\n');
    return this.entry(template, dir, false);
  }

  protected async entry(template: Template, dir: string, builtin: boolean): Promise<CatalogEntry> {
    const logoPath = template.logo.file ? join(dir, template.logo.file) : null;
    return { template, dir, builtin, logoPath: logoPath && (await exists(logoPath)) ? logoPath : null };
  }

  private async writable(ref: string): Promise<CatalogEntry> {
    const entry = await this.resolve(ref);
    if (entry.builtin) {
      throw new MdpressError('errors.templateReadonly', 'TEMPLATE_READONLY', { name: entry.template.name });
    }
    return entry;
  }

  private async assertSlugFree(slug: string, exceptId?: string): Promise<void> {
    if (isWindowsDeviceName(slug)) {
      throw new MdpressError('errors.templateReserved', 'BAD_INPUT', { slug });
    }
    const all = await this.list();
    if (all.some((e) => (e.template.slug === slug || e.template.id === slug) && e.template.id !== exceptId)) {
      throw new MdpressError('errors.slugTaken', 'SLUG_TAKEN', { slug });
    }
  }

  private async assertDirFree(dir: string): Promise<void> {
    if (await exists(dir)) {
      const slug = basename(dir);
      throw new MdpressError('errors.folderTaken', 'SLUG_TAKEN', { slug });
    }
  }

  private async loadDir(root: string, builtin: boolean): Promise<CatalogEntry[]> {
    let names: string[];
    try {
      names = (await readdir(root, { withFileTypes: true }))
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
        .map((entry) => entry.name);
    } catch {
      return [];
    }
    const entries: CatalogEntry[] = [];
    for (const name of names) {
      const dir = join(root, name);
      const file = join(dir, TEMPLATE_FILE);
      try {
        if (!(await exists(file))) continue;
        if (!(await lstat(file)).isFile()) continue;
        const template = parseTemplate(readManifestJson(await readFile(file, 'utf8')));
        if (template.logo.file) {
          const logo = join(dir, template.logo.file);
          if (await exists(logo) && !(await lstat(logo)).isFile()) continue;
        }
        entries.push(await this.entry(template, dir, builtin));
      } catch (err) {
        process.emitWarning(`docamole: skipped template in ${dir}: ${(err as Error).message}`);
      }
    }
    return entries.sort((a, b) => a.template.name.localeCompare(b.template.name));
  }
}
