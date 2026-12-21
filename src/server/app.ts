import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import open from 'open';
import { z } from 'zod';
import { Catalog, type CatalogEntry } from '../core/catalog.js';
import { defaultTemplateRef, readConfig, writeConfig, type Config } from '../core/config.js';
import { checkDeps } from '../core/deps.js';
import { desktopMessage, desktopWarnings } from '../core/desktop-render.js';
import { MdpressError, localizeIssue, type ErrorCode } from '../core/errors.js';
import { listFonts } from '../core/fonts.js';
import { readFontAssets } from '../core/font-assets.js';
import { webDistDir } from '../core/paths.js';
import { renderSample } from '../core/preview.js';
import { localizeWarning, render } from '../core/render.js';
import { fontFileList, parseTemplate } from '../core/theme.js';
import { detectLanguage } from '../i18n/detect.js';
import { LANGUAGES, isLanguage, normalizeLanguage, t, type Language } from '../i18n/index.js';

const STATUS: Record<ErrorCode, number> = {
  TEMPLATE_INVALID: 400,
  BAD_INPUT: 400,
  TEMPLATE_NOT_FOUND: 404,
  TEMPLATE_READONLY: 403,
  SLUG_TAKEN: 409,
  DEPENDENCY_MISSING: 503,
  RENDER_FAILED: 500,
};

const ALLOWED_HOSTS = ['127.0.0.1', 'localhost'];

const summary = (e: CatalogEntry) => ({ ...e.template, builtin: e.builtin, hasLogo: Boolean(e.logoPath) });
const fontUpload = z.strictObject({
  files: z.array(z.strictObject({ file: z.string(), data: z.base64().min(1) })).max(24),
});

function contentDisposition(filename: string): string {
  const ascii = filename.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

interface RenderBody {
  markdown?: unknown;
  filename?: unknown;
  template?: unknown;
  format?: unknown;
  toc?: unknown;
  offline?: unknown;
  cover?: unknown;
}

export async function buildServer(opts: { catalog?: Catalog; language?: Language; offline?: boolean; desktop?: boolean } = {}): Promise<FastifyInstance> {
  const catalog = opts.catalog ?? Catalog.default();
  let serverLanguage: Language =
    opts.language ?? detectLanguage({ config: (await readConfig().catch(() => ({}) as Config)).language, env: process.env });
  const requestLanguage = (req: FastifyRequest): Language =>
    normalizeLanguage(String(req.headers['x-docamole-lang'] ?? req.headers['x-mdpress-lang'] ?? '')) ?? serverLanguage;
  const app = Fastify({ bodyLimit: 6 * 1024 * 1024 });
  const thumbnails = new Map<string, Buffer>();
  let fonts: Promise<string[]> | null = null;

  app.addContentTypeParser(
    ['image/png', 'image/jpeg', 'image/svg+xml', 'application/zip', 'application/octet-stream'],
    { parseAs: 'buffer' },
    (_req, body, done) => done(null, body),
  );

  app.addHook('onRequest', async (req, reply) => {
    const host = (req.headers.host ?? '').replace(/:\d+$/, '');
    if (!ALLOWED_HOSTS.includes(host)) return reply.code(403).send({ error: t('errors.hostNotAllowed', {}, requestLanguage(req)) });
    const marker = req.headers['x-docamole'] ?? req.headers['x-mdpress'];
    if (req.method !== 'GET' && req.method !== 'HEAD' && marker !== '1') {
      return reply.code(403).send({ error: t('errors.headerMissing', {}, requestLanguage(req)) });
    }
  });

  app.setErrorHandler((err, req, reply) => {
    const lang = requestLanguage(req);
    if (err instanceof MdpressError) {
      const desktopRender = opts.desktop && (req.routeOptions.url === '/api/render' || req.routeOptions.url === '/api/preview');
      return reply.code(STATUS[err.code]).send({
        error: desktopRender ? desktopMessage(err, lang) : err.localize(lang),
        code: err.code,
        key: err.key,
        params: desktopRender ? {} : err.params,
        errors: err.issues.map((issue) => ({ ...issue, message: localizeIssue(issue, lang) })),
      });
    }
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) {
      app.log.error(err);
      return reply.code(status).send({ error: t('errors.internal', {}, lang), key: 'errors.internal', params: {} });
    }
    return reply.code(status).send({ error: (err as Error).message });
  });

  app.get('/api/settings', async () => ({ language: serverLanguage }));

  app.put<{ Body: { language?: unknown } | undefined }>('/api/settings', async (req) => {
    const language = req.body?.language;
    if (language === undefined || language === null || language === '') {
      throw new MdpressError('errors.languageMissing', 'BAD_INPUT', { supported: LANGUAGES.join(', ') });
    }
    if (!isLanguage(language)) {
      throw new MdpressError('errors.unsupportedLanguage', 'BAD_INPUT', { lang: String(language), supported: LANGUAGES.join(', ') });
    }
    await writeConfig({ ...(await readConfig()), language });
    serverLanguage = language;
    return { language };
  });

  app.get('/api/preferences', async () => ({
    defaultTemplate: await defaultTemplateRef(),
    offlineRequired: Boolean(opts.desktop || opts.offline),
  }));

  app.put<{ Body: { ref?: unknown } | undefined }>('/api/default-template', async (req) => {
    const ref = String(req.body?.ref ?? '');
    const { template } = await catalog.resolve(ref);
    const defaultTemplate = ref.includes('@') ? `${template.id}@${template.revision}` : template.id;
    await writeConfig({ ...(await readConfig()), defaultTemplate });
    return { defaultTemplate };
  });

  app.get('/api/templates', async () => (await catalog.list()).map(summary));

  app.get<{ Params: { ref: string } }>('/api/templates/:ref', async (req) => summary(await catalog.resolve(req.params.ref)));

  app.post<{ Body: Record<string, unknown> | undefined }>('/api/templates', async (req, reply) => {
    const { from, ...rest } = req.body ?? {};
    const entry =
      typeof from === 'string'
        ? await catalog.duplicate(from, String(rest.slug ?? ''), typeof rest.name === 'string' ? rest.name : undefined)
        : await catalog.create(rest);
    return reply.code(201).send(summary(entry));
  });

  app.put<{ Params: { ref: string }; Body: Record<string, unknown> | undefined }>('/api/templates/:ref', async (req) =>
    summary(await catalog.update(req.params.ref, req.body ?? {})),
  );

  app.delete<{ Params: { ref: string } }>('/api/templates/:ref', async (req, reply) => {
    const { template } = await catalog.resolve(req.params.ref);
    const config = await readConfig();
    await catalog.remove(req.params.ref);
    const key = config.defaultTemplate?.split('@')[0];
    if (key === template.id || key === template.slug) {
      delete config.defaultTemplate;
      await writeConfig(config);
    }
    return reply.code(204).send();
  });

  app.get<{ Params: { ref: string } }>('/api/templates/:ref/fonts', async (req) => {
    const entry = await catalog.resolve(req.params.ref);
    const faces = await readFontAssets(entry.dir, entry.template);
    return [...new Set(faces.map((face) => face.family))];
  });

  app.put<{ Params: { ref: string } }>('/api/templates/:ref/fonts', { bodyLimit: 5 * 1024 * 1024 }, async (req) => {
    const body = fontUpload.safeParse(req.body);
    if (!body.success || !fontFileList.safeParse(body.data.files.map(({ file }) => file)).success) {
      throw new MdpressError('errors.fontInvalid', 'BAD_INPUT', { file: 'fonts' });
    }
    const files = new Map(body.data.files.map(({ file, data }) => [file, Buffer.from(data, 'base64')]));
    return summary(await catalog.setFonts(req.params.ref, files));
  });

  app.put<{ Params: { ref: string } }>('/api/templates/:ref/logo', { bodyLimit: 2 * 1024 * 1024 }, async (req) => {
    const type = req.headers['content-type'] ?? '';
    const ext = type.startsWith('image/png') ? 'png' : type.startsWith('image/jpeg') ? 'jpg' : type.startsWith('image/svg+xml') ? 'svg' : null;
    if (!ext || !Buffer.isBuffer(req.body)) throw new MdpressError('errors.logoUpload', 'BAD_INPUT');
    return summary(await catalog.setLogo(req.params.ref, req.body, ext));
  });

  app.get<{ Params: { ref: string } }>('/api/templates/:ref/logo', async (req, reply) => {
    const entry = await catalog.resolve(req.params.ref);
    if (!entry.logoPath) throw new MdpressError('errors.noLogo', 'TEMPLATE_NOT_FOUND');
    const type = entry.logoPath.endsWith('.png') ? 'image/png' : entry.logoPath.endsWith('.svg') ? 'image/svg+xml' : 'image/jpeg';
    // An SVG can carry scripts: opened directly, it must not run anything on this origin.
    if (type === 'image/svg+xml') reply.header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    return reply.type(type).send(await readFile(entry.logoPath));
  });

  app.get<{ Params: { ref: string } }>('/api/templates/:ref/thumbnail.png', async (req, reply) => {
    const entry = await catalog.resolve(req.params.ref);
    const logoStamp = entry.logoPath ? String((await stat(entry.logoPath)).mtimeMs) : '';
    const fontAssets = await readFontAssets(entry.dir, entry.template);
    const hash = createHash('sha256').update(JSON.stringify(entry.template)).update(logoStamp);
    for (const face of fontAssets) hash.update(face.data);
    const key = hash.digest('hex');
    let png = thumbnails.get(key);
    if (!png) {
      png = await renderSample(entry.template, entry.logoPath, 'png', fontAssets);
      thumbnails.set(key, png);
    }
    return reply.type('image/png').header('cache-control', 'no-cache').send(png);
  });

  app.get<{ Params: { ref: string } }>('/api/templates/:ref/export', async (req, reply) => {
    const entry = await catalog.resolve(req.params.ref);
    return reply
      .type('application/zip')
      .header('content-disposition', contentDisposition(`${entry.template.slug}.zip`))
      .send(await catalog.exportZip(req.params.ref));
  });

  app.post<{ Querystring: { update?: string } }>('/api/templates/import', { bodyLimit: 5 * 1024 * 1024 }, async (req, reply) => {
    if (!Buffer.isBuffer(req.body)) throw new MdpressError('errors.zipUpload', 'BAD_INPUT');
    const update = req.query.update === 'true';
    return reply.code(update ? 200 : 201).send(summary(await catalog.importZip(req.body, { update })));
  });

  app.post<{ Body: { template?: unknown; ref?: unknown } | undefined }>('/api/preview', async (req, reply) => {
    const template = parseTemplate(req.body?.template);
    const entry = typeof req.body?.ref === 'string' && (template.logo.file || template.fonts.files?.length)
      ? await catalog.resolve(req.body.ref) : null;
    const logoPath = template.logo.file && entry ? entry.logoPath : null;
    // A draft may change family selections, but cannot select arbitrary files on disk.
    const faces = entry && template.fonts.files?.length ? await readFontAssets(entry.dir, entry.template) : [];
    return reply.type('application/pdf').send(await renderSample(template, logoPath, 'pdf', faces));
  });

  app.post<{ Body: RenderBody | undefined }>('/api/render', async (req, reply) => {
    const b = req.body ?? {};
    if (typeof b.markdown !== 'string' || !b.markdown.trim()) throw new MdpressError('errors.markdownMissing', 'BAD_INPUT');
    const format = b.format === undefined ? 'pdf' : b.format;
    if (format !== 'pdf' && format !== 'docx') throw new MdpressError('errors.formatUnsupported', 'BAD_INPUT', { format: String(format) });
    const entry = await catalog.resolve(typeof b.template === 'string' ? b.template : await defaultTemplateRef());
    const rawName = typeof b.filename === 'string' ? b.filename : 'document.md';
    const stem = rawName.replace(/\.(md|markdown)$/i, '').replace(/[^\p{L}\p{N}._ -]/gu, '_').trim() || 'document';
    const result = await render({
      markdown: b.markdown,
      baseDir: tmpdir(),
      fallbackTitle: stem,
      template: entry.template,
      fontAssets: await readFontAssets(entry.dir, entry.template),
      logoPath: entry.logoPath,
      kind: format,
      offline: Boolean(opts.desktop || opts.offline) || b.offline === true,
      desktop: opts.desktop,
      pasted: true,
      overrides: {
        toc: typeof b.toc === 'boolean' ? b.toc : undefined,
        cover: typeof b.cover === 'boolean' ? b.cover : undefined,
      },
    });
    // Reply in the client's protocol without duplicating long warning lists.
    const warningHeader = req.headers['x-docamole'] === '1' ? 'x-docamole-warnings' : 'x-mdpress-warnings';
    const lang = requestLanguage(req);
    const warnings = opts.desktop ? desktopWarnings(result.warnings, lang) : result.warnings.map((w) => localizeWarning(w, lang));
    return reply
      .type(format === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
      .header('content-disposition', contentDisposition(`${stem}.${format}`))
      .header(warningHeader, encodeURIComponent(JSON.stringify(warnings)))
      .send(result.data);
  });

  app.get('/api/fonts', async () => {
    fonts ??= listFonts().catch((err: unknown) => {
      fonts = null;
      throw err;
    });
    return fonts;
  });

  app.get('/api/doctor', async () => checkDeps(true));

  if (existsSync(webDistDir)) {
    await app.register(fastifyStatic, { root: webDistDir });
    app.setNotFoundHandler((req, reply) =>
      req.method !== 'GET' || req.url.startsWith('/api/') ? reply.code(404).send({ error: t('errors.notFound', {}, requestLanguage(req)) }) : reply.sendFile('index.html'),
    );
  }

  return app;
}

export async function startServer(opts: { port: number; open: boolean; catalog?: Catalog; language?: Language; offline?: boolean }) {
  const app = await buildServer({ catalog: opts.catalog, language: opts.language, offline: opts.offline });
  await app.listen({ host: '127.0.0.1', port: opts.port });
  const url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  if (opts.open) await open(url);
  return { url, close: () => app.close() };
}
