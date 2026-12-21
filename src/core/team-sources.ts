import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join } from 'node:path';
import JSZip from 'jszip';
import { z } from 'zod';
import {
  assertLogo, assertNoFontConflicts, Catalog, type CatalogEntry, readManifestJson, readZipEntry, TEMPLATE_FILE,
} from './catalog.js';
import { readFontBundle, readLocalFontBundle } from './font-assets.js';
import { docamoleHome } from './paths.js';
import { boundedBytes, downloadTemplate, MAX_ARCHIVE, teamURL } from './team-download.js';
import { ID_RE, parseTemplate, SLUG_RE, type Template } from './theme.js';
import { isWindowsDeviceName } from './windows.js';

export interface TeamSource {
  id: string;
  slug: string;
  name: string;
  revision: number;
  /** HTTPS URL, or just a display filename when local is true. */
  url: string;
  local?: boolean;
}

export interface TeamPreview extends TeamSource {
  token: string;
  action: 'install' | 'update' | 'current';
  currentRevision: number | null;
}

function validZipPath(path: string): boolean {
  if (!isAbsolute(path) || path.includes('\0') || extname(path).toLowerCase() !== '.zip') return false;
  // Only local drives on Windows. Do not follow UNC paths, device names or alternate streams.
  return process.platform !== 'win32' ||
    (/^[a-z]:[\\/][^:]+$/i.test(path) && !path.split(/[\\/]/).some(isWindowsDeviceName));
}

type Location = { url: string } | { filePath: string };
const details = z.object({
  id: z.string().regex(ID_RE),
  slug: z.string().regex(SLUG_RE),
  name: z.string().min(1).max(80),
  revision: z.number().int().positive(),
  digest: z.string().regex(/^[0-9a-f]{64}$/),
});
const sourcesSchema = z.array(z.union([
  details.extend({ url: z.string().transform((u) => teamURL(u).href) }).strict(),
  details.extend({ filePath: z.string().refine(validZipPath) }).strict(),
]));
type Subscription = z.infer<typeof sourcesSchema>[number];
type Downloaded = { source: Subscription; logoFile: string | null; fontFiles: string[] };
type Preview = Downloaded & { archive: Buffer; info: TeamPreview; expires: number };

function sameLocation(a: Location, b: Location): boolean {
  return 'url' in a ? 'url' in b && a.url === b.url : 'filePath' in b && a.filePath === b.filePath;
}

function summary(source: Subscription): TeamSource {
  const { id, slug, name, revision } = source;
  const display = 'filePath' in source ? { local: true, url: basename(source.filePath) } : { url: source.url };
  return { id, slug, name, revision, ...display };
}

async function readPickedFile(path: string): Promise<Buffer> {
  try {
    if (!validZipPath(path)) throw new Error();
    const before = await lstat(path);
    if (!before.isFile() || before.size > MAX_ARCHIVE) throw new Error();
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const current = await file.stat();
      if (!current.isFile() || current.size > MAX_ARCHIVE ||
        before.dev !== current.dev || before.ino !== current.ino) throw new Error();
      return await boundedBytes(file.createReadStream({ autoClose: false, end: MAX_ARCHIVE }), MAX_ARCHIVE);
    } finally {
      await file.close();
    }
  } catch {
    // Filesystem errors include absolute paths. Never forward them over IPC.
    throw new Error('Choose a regular ZIP file up to 3 MiB. Check that the synced file is available locally.');
  }
}

// ZIP timestamps and compression can change across exports of the same revision.
function fingerprint(template: Template, logo: Buffer | undefined, fonts: Map<string, Buffer>): string {
  // Keep the original digest for subscriptions predating the justify flag.
  const hash = createHash('sha256').update(JSON.stringify({
    ...template,
    blocks: { ...template.blocks, justify: template.blocks.justify || undefined },
  }));
  if (logo) hash.update(logo);
  // Fixed-length digests preserve file boundaries, including adjacent license texts.
  for (const name of template.fonts.files ?? []) hash.update(createHash('sha256').update(fonts.get(name)!).digest());
  return hash.digest('hex');
}

async function localFingerprint(entry: CatalogEntry): Promise<string> {
  const logo = entry.logoPath ? await readFile(entry.logoPath) : undefined;
  const { files } = await readLocalFontBundle(entry.dir, entry.template);
  return fingerprint(entry.template, logo, files);
}

// Validate exactly the declared assets before requesting approval.
async function describe(data: Buffer, location: Location): Promise<Downloaded> {
  try {
    if (data.length > MAX_ARCHIVE) throw new Error();
    const zip = await JSZip.loadAsync(data);
    async function read(name: string, limit: number) {
      const file = zip.file(name);
      if (!file) throw new Error();
      return readZipEntry(file, limit);
    }
    const manifest = await read(TEMPLATE_FILE, 64 * 1024);
    const template = parseTemplate(readManifestJson(manifest.toString('utf8')));
    const { id, slug, name, revision, logo } = template;
    const fontFiles = template.fonts.files ?? [];
    const expected = new Set([TEMPLATE_FILE, ...fontFiles.map((file) => 'fonts/' + file)]);
    if (logo.file) expected.add(logo.file);
    if (fontFiles.length && zip.files['fonts/']?.dir) expected.add('fonts/');
    if (Object.keys(zip.files).some((path) => !expected.has(path)) || isWindowsDeviceName(slug)) throw new Error();
    const image = logo.file ? await read(logo.file, 2 * 1024 * 1024) : undefined;
    if (image && logo.file) assertLogo(image, logo.file.slice(5) as 'svg' | 'jpg' | 'png');
    const { files } = await readFontBundle(template, (file, limit) => read('fonts/' + file, limit));
    const digest = fingerprint(template, image, files);
    return { source: { ...location, id, slug, name, revision, digest }, logoFile: logo.file, fontFiles };
  } catch {
    throw new Error('Invalid template ZIP. Use a Docamole export with its original template.json, logo and font files.');
  }
}

const conflict = 'The name or ID belongs to another template. Use a unique template or disconnect its previous source.';
const changed = 'The local template has changed. Its files are safe. Keep a separate copy before reconnecting.';

function hideCatalogPaths(error: unknown): never {
  if (error instanceof Error && ('path' in error || 'dest' in error || 'syscall' in error)) {
    throw new Error('Cannot access the local template catalog. Check the folder permissions and available space.');
  }
  throw error;
}

/** Desktop only. The main process serializes apply/forget with other catalog writes. */
export class TeamSources {
  private readonly pending = new Map<string, Preview>();

  constructor(
    private readonly catalog = Catalog.default(),
    private readonly path = join(docamoleHome(), 'team-sources.json'),
    private readonly download = downloadTemplate,
  ) {}

  private async subscriptions(): Promise<Subscription[]> {
    try {
      return sourcesSchema.parse(JSON.parse(await readFile(this.path, 'utf8')));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw new Error('Cannot read team-sources.json. Repair the file before changing team links.');
    }
  }

  private async save(next: Subscription[], install?: () => Promise<unknown>) {
    const temp = this.path + '.' + randomUUID();
    await mkdir(dirname(this.path), { recursive: true });
    try {
      await writeFile(temp, JSON.stringify(next, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
      await install?.();
      await rename(temp, this.path);
    } finally {
      await rm(temp, { force: true });
    }
  }

  async list(): Promise<TeamSource[]> {
    return (await this.subscriptions()).map(summary);
  }

  private async check({ source, logoFile, fontFiles }: Downloaded, subscriptions: Subscription[]) {
    const { id, slug, revision, digest } = source;
    const matches = (entry: { id: string; slug: string }) =>
      entry.id === id || entry.slug === slug || entry.id === slug || entry.slug === id;
    const prior = subscriptions.find((item) => sameLocation(item, source));
    if (subscriptions.some((item) => item !== prior && matches(item))) throw new Error(conflict);
    if (prior) {
      if (prior.id !== id || prior.slug !== slug) throw new Error('The link now points to a different template.');
      if (revision < prior.revision) throw new Error('An older revision cannot replace this template.');
      if (revision === prior.revision && digest !== prior.digest) {
        throw new Error('The published content changed without a new revision. Ask the owner for a new export.');
      }
    }

    const entries = (await this.catalog.list()).filter((e) => matches(e.template));
    const local = entries[0];
    const currentRevision = local?.template.revision ?? null;
    if (!local) {
      // A broken template or an unrelated directory must never cause the
      // importer to choose an alternate slug silently.
      try {
        const names = await readdir(this.catalog.opts.userDir);
        if (names.some((name) => name.toLowerCase() === slug)) throw new Error(conflict);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    } else {
      if (entries.length !== 1 || local.builtin || local.template.id !== id || local.template.slug !== slug) {
        throw new Error(conflict);
      }
      let localDigest: string;
      try {
        localDigest = await localFingerprint(local);
        await assertNoFontConflicts(local.dir, local.template.fonts.files ?? [], fontFiles);
      } catch {
        throw new Error(changed);
      }
      if (localDigest !== digest && localDigest !== prior?.digest) throw new Error(changed);
      if (logoFile && logoFile !== local.template.logo.file) {
        // The new logo must not overwrite an unrelated file in this folder.
        if ((await readdir(local.dir)).some((name) => name.toLowerCase() === logoFile)) throw new Error(changed);
      }
    }
    const action: TeamPreview['action'] = !prior || !local ? 'install' : prior.digest === digest ? 'current' : 'update';
    return { action, currentRevision };
  }

  async inspect(value: string): Promise<TeamPreview> {
    return this.preview({ url: teamURL(value).href });
  }

  /** Called by the main process only, with the result of its native file picker. */
  async inspectFile(absolutePath: string): Promise<TeamPreview> {
    return this.preview({ filePath: absolutePath });
  }

  async refresh(id: string): Promise<TeamPreview> {
    const saved = (await this.subscriptions()).find((item) => item.id === id);
    if (!saved) throw new Error('This template is no longer connected.');
    return this.preview('url' in saved ? { url: saved.url } : { filePath: saved.filePath }, id);
  }

  private async preview(location: Location, refreshId?: string): Promise<TeamPreview> {
    const archive = 'url' in location ? await this.download(location.url) : await readPickedFile(location.filePath);
    const downloaded = await describe(archive, location);
    const stored = await this.subscriptions();
    if (refreshId && !stored.some((s) => s.id === refreshId && sameLocation(s, location))) {
      throw new Error('This template is no longer connected.');
    }
    const state = await this.check(downloaded, stored).catch(hideCatalogPaths);
    const token = randomUUID();
    const info = { ...summary(downloaded.source), ...state, token };
    // Keep a bounded number of exact downloads in memory for approval. There
    // are no background requests and apply never fetches a moving URL again.
    for (const [key, pending] of this.pending) {
      if (pending.expires <= Date.now() || sameLocation(pending.source, location)) this.pending.delete(key);
    }
    if (this.pending.size >= 4) this.pending.delete(this.pending.keys().next().value!);
    this.pending.set(token, { ...downloaded, archive, info, expires: Date.now() + 10 * 60_000 });
    return { ...info };
  }

  async apply(token: string): Promise<TeamSource> {
    const preview = this.pending.get(token);
    this.pending.delete(token);
    if (!preview || preview.expires <= Date.now()) throw new Error('Preview expired. Check the link again.');
    const { source, archive, info } = preview;
    const subscriptions = await this.subscriptions();
    const state = await this.check(preview, subscriptions).catch(hideCatalogPaths);
    if (state.action !== info.action || state.currentRevision !== info.currentRevision) {
      throw new Error('The catalog has changed. Check the link again.');
    }
    if (state.action !== 'current') {
      const next = subscriptions.filter((item) => item.id !== source.id);
      next.push(source);
      await this.save(next, () => this.catalog.importZip(archive, { update: state.currentRevision !== null }))
        .catch(hideCatalogPaths);
    }
    return summary(source);
  }

  /** Unlink only. Existing documents, defaults and catalog files stay usable. */
  async forget(id: string): Promise<void> {
    const stored = await this.subscriptions();
    for (const [key, pending] of this.pending) {
      if (pending.source.id === id) this.pending.delete(key);
    }
    const next = stored.filter((item) => item.id !== id);
    if (next.length !== stored.length) await this.save(next).catch(hideCatalogPaths);
  }
}
