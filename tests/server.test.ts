import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { buildServer, startServer } from '../src/server/app.js';
import { Catalog } from '../src/core/catalog.js';
import { readConfig, writeConfig } from '../src/core/config.js';
import { builtinTemplatesDir } from '../src/core/paths.js';
import { t } from '../src/i18n/index.js';
import { testFont } from './font-fixture.js';
import { hasTools, makePng, SVG_LOGO, tempDir } from './helpers.js';

let app: FastifyInstance;
const H = { 'x-mdpress': '1' };

const savedHome = process.env.DOCAMOLE_HOME;

beforeEach(async () => {
  process.env.DOCAMOLE_HOME = await tempDir();
  const catalog = new Catalog({ builtinDir: builtinTemplatesDir, userDir: join(await tempDir(), 'templates') });
  app = await buildServer({ catalog, language: 'en' });
});

afterEach(() => {
  if (savedHome === undefined) delete process.env.DOCAMOLE_HOME;
  else process.env.DOCAMOLE_HOME = savedHome;
});

describe('protections', () => {
  it('rejects foreign Hosts', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/templates', headers: { host: 'evil.example:4321' } });
    expect(r.statusCode).toBe(403);
  });
  it('rejects non-GET requests without the client marker', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/templates', payload: { slug: 'a', name: 'A' } });
    expect(r.statusCode).toBe(403);
  });
  it('accepts Docamole headers and rejects an invalid marker even with a legacy header', async () => {
    const request = (marker: string) => app.inject({
      method: 'POST', url: '/api/render', payload: {},
      headers: { ...H, 'x-docamole': marker, 'x-mdpress-lang': 'en', 'x-docamole-lang': 'it' },
    });
    const ok = await request('1');
    expect(ok.statusCode).toBe(400);
    expect(ok.json().error).toBe(t('errors.markdownMissing', {}, 'it'));
    expect((await request('0')).statusCode).toBe(403);
  });
});

describe('protections (regressions)', () => {
  it('percent-encoded URL does not bypass the Host check', async () => {
    const r = await app.inject({ method: 'GET', url: '/%61pi/templates', headers: { host: 'evil.example' } });
    expect(r.statusCode).toBe(403);
  });
  it('percent-encoded POST requires x-mdpress', async () => {
    const r = await app.inject({ method: 'POST', url: '/%61pi/templates', headers: { host: 'localhost' }, payload: { slug: 'a', name: 'A' } });
    expect(r.statusCode).toBe(403);
  });
  it('non-API paths with a foreign Host → 403', async () => {
    const r = await app.inject({ method: 'GET', url: '/', headers: { host: 'evil.example' } });
    expect(r.statusCode).toBe(403);
  });
  it('logo and import over the limit → 413', async () => {
    const logo = await app.inject({ method: 'PUT', url: '/api/templates/standard/logo', headers: { ...H, 'content-type': 'image/png' }, payload: Buffer.alloc(2 * 1024 * 1024 + 10) });
    expect(logo.statusCode).toBe(413);
    const imp = await app.inject({ method: 'POST', url: '/api/templates/import', headers: { ...H, 'content-type': 'application/zip' }, payload: Buffer.alloc(5 * 1024 * 1024 + 10) });
    expect(imp.statusCode).toBe(413);
  });
  it('startServer with port 0 returns the real port', async () => {
    const catalog = new Catalog({ builtinDir: builtinTemplatesDir, userDir: join(await tempDir(), 'templates') });
    const s = await startServer({ port: 0, open: false, catalog });
    expect(Number(new URL(s.url).port)).toBeGreaterThan(0);
    await s.close();
  });
});

describe('templates', () => {
  it('updates font bundles atomically, exposing family names only to the matching editor', async () => {
    const url = '/api/templates/portable/fonts';
    const put = (files: { file: string; data: string }[]) => app.inject({ method: 'PUT', url, headers: H, payload: { files } });
    const created = await app.inject({ method: 'POST', url: '/api/templates', headers: H, payload: { slug: 'portable', name: 'Portable' } });
    expect(created.statusCode).toBe(201);
    const face = { file: 'Example.ttf', data: testFont('Example').toString('base64') };
    const bold = { file: 'Example-Bold.ttf', data: testFont('Example', 32).toString('base64') };
    const license = { file: 'OFL.txt', data: Buffer.from('License').toString('base64') };
    const result = await put([face, bold, license]);
    expect(result.json()).toMatchObject({ revision: 2, fonts: { files: ['Example.ttf', 'Example-Bold.ttf', 'OFL.txt'] } });
    expect((await app.inject({ method: 'GET', url })).json()).toEqual(['Example']);
    expect((await app.inject({ method: 'GET', url: '/api/templates/standard/fonts' })).json()).toEqual([]);
    for (const files of [[face, face], [face, { ...bold, file: 'EXAMPLE.TTF' }], [{ ...face, file: '../a.ttf' }],
      [{ ...face, data: '!' }], [license], [{ ...face, data: license.data }]]) {
      expect((await put(files)).statusCode).toBe(400);
    }
    expect((await app.inject({ method: 'GET', url })).json()).toEqual(['Example']);
    expect((await put([])).json().revision).toBe(3);
    expect((await app.inject({ method: 'GET', url })).json()).toEqual([]);
    expect((await app.inject({ method: 'PUT', url: '/api/templates/standard/fonts', headers: H, payload: { files: [face] } })).statusCode).toBe(403);
  });

  it('lists the built-ins', async () => {
    const list = (await app.inject({ method: 'GET', url: '/api/templates' })).json();
    expect(list.find((x: { slug: string }) => x.slug === 'standard')).toMatchObject({ builtin: true, hasLogo: false });
  });

  it('creates, updates, rejects invalid data and deletes', async () => {
    const created = await app.inject({ method: 'POST', url: '/api/templates', headers: H, payload: { slug: 'fresh', name: 'Fresh' } });
    expect(created.statusCode).toBe(201);
    const tpl = created.json();

    const bad = await app.inject({ method: 'PUT', url: `/api/templates/${tpl.id}`, headers: H, payload: { ...tpl, colors: { ...tpl.colors, accent: 'blue' } } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().errors[0].path).toBe('colors.accent');

    const ok = await app.inject({ method: 'PUT', url: `/api/templates/${tpl.id}`, headers: H, payload: { ...tpl, name: 'Renamed' } });
    expect(ok.json().name).toBe('Renamed');

    expect((await app.inject({ method: 'DELETE', url: `/api/templates/${tpl.id}`, headers: H })).statusCode).toBe(204);
    expect((await app.inject({ method: 'GET', url: `/api/templates/${tpl.id}` })).statusCode).toBe(404);
  });

  it('duplicate slug → 409, built-in → 403', async () => {
    const dup = await app.inject({ method: 'POST', url: '/api/templates', headers: H, payload: { slug: 'standard', name: 'X' } });
    expect(dup.statusCode).toBe(409);
    const std = (await app.inject({ method: 'GET', url: '/api/templates/standard' })).json();
    expect((await app.inject({ method: 'PUT', url: '/api/templates/standard', headers: H, payload: std })).statusCode).toBe(403);
  });

  it('duplicates with from', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/templates', headers: H, payload: { from: 'standard', slug: 'my-copy', name: 'My copy' } });
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ slug: 'my-copy', builtin: false });
  });

  it('logo: PNG upload, read and rejection of invalid data', async () => {
    await app.inject({ method: 'POST', url: '/api/templates', headers: H, payload: { slug: 'l', name: 'L' } });
    const up = await app.inject({ method: 'PUT', url: '/api/templates/l/logo', headers: { ...H, 'content-type': 'image/png' }, payload: makePng(8, 8) });
    expect(up.json()).toMatchObject({ hasLogo: true, logo: { file: 'logo.png' } });
    const img = await app.inject({ method: 'GET', url: '/api/templates/l/logo' });
    expect(img.headers['content-type']).toBe('image/png');
    const bad = await app.inject({ method: 'PUT', url: '/api/templates/l/logo', headers: { ...H, 'content-type': 'image/png' }, payload: Buffer.from('no') });
    expect(bad.statusCode).toBe(400);
  });

  it('logo: SVG upload, served with a restrictive content security policy', async () => {
    await app.inject({ method: 'POST', url: '/api/templates', headers: H, payload: { slug: 's', name: 'S' } });
    const up = await app.inject({ method: 'PUT', url: '/api/templates/s/logo', headers: { ...H, 'content-type': 'image/svg+xml' }, payload: SVG_LOGO });
    expect(up.json()).toMatchObject({ hasLogo: true, logo: { file: 'logo.svg' } });
    const img = await app.inject({ method: 'GET', url: '/api/templates/s/logo' });
    expect(img.headers['content-type']).toBe('image/svg+xml');
    expect(img.headers['content-security-policy']).toContain("default-src 'none'");
    expect(img.body).toContain('<svg');
  });

  it('export → import', async () => {
    const zip = await app.inject({ method: 'GET', url: '/api/templates/standard/export' });
    expect(zip.headers['content-disposition']).toContain('standard.zip');
    const imp = await app.inject({ method: 'POST', url: '/api/templates/import', headers: { ...H, 'content-type': 'application/zip' }, payload: zip.rawPayload });
    expect(imp.statusCode).toBe(201);
    expect(imp.json().slug).toBe('standard-2');
  });

  it('render without markdown → 400', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/render', headers: H, payload: { markdown: '  ' } });
    expect(r.statusCode).toBe(400);
  });
});

describe.runIf(hasTools)('rendering via API', () => {
  it('preview returns a PDF', async () => {
    const std = (await app.inject({ method: 'GET', url: '/api/templates/standard' })).json();
    const r = await app.inject({ method: 'POST', url: '/api/preview', headers: H, payload: { template: { ...std, colors: { ...std.colors, accent: '#ff0000' } }, ref: std.id } });
    expect(r.headers['content-type']).toBe('application/pdf');
    expect(r.rawPayload.subarray(0, 4).toString()).toBe('%PDF');
  });

  it.each(['x-docamole', 'x-mdpress'])('renders DOCX with file name and %s warnings', async (marker) => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/render',
      headers: { [marker]: '1' },
      payload: { markdown: '# Hello\n\n![missing](x.png)\n', filename: 'Report ü.md', format: 'docx' },
    });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-disposition']).toContain("filename*=UTF-8''Report%20%C3%BC.docx");
    expect(JSON.parse(decodeURIComponent(String(r.headers[`${marker}-warnings`]))).length).toBeGreaterThan(0);
  });

  it('PNG thumbnail and fonts', async () => {
    const png = await app.inject({ method: 'GET', url: '/api/templates/standard/thumbnail.png' });
    expect(png.rawPayload.subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    expect((await app.inject({ method: 'GET', url: '/api/fonts' })).json().length).toBeGreaterThan(0);
  });
});

describe('language', () => {
  it('localizes error bodies with x-mdpress-lang', async () => {
    const en = await app.inject({ method: 'GET', url: '/api/templates/nope' });
    expect(en.json()).toMatchObject({ key: 'errors.templateNotFound', error: t('errors.templateNotFound', { ref: 'nope' }, 'en') });
    const it = await app.inject({ method: 'GET', url: '/api/templates/nope', headers: { 'x-mdpress-lang': 'it' } });
    expect(it.json().error).toBe(t('errors.templateNotFound', { ref: 'nope' }, 'it'));
  });

  it('localizes field issues', async () => {
    const created = (await app.inject({ method: 'POST', url: '/api/templates', headers: H, payload: { slug: 'x', name: 'X' } })).json();
    const r = await app.inject({
      method: 'PUT',
      url: `/api/templates/${created.id}`,
      headers: { ...H, 'x-mdpress-lang': 'it' },
      payload: { ...created, fonts: { ...created.fonts, size: 40 } },
    });
    expect(r.json().errors[0]).toMatchObject({ path: 'fonts.size', key: 'validation.tooBig', message: t('validation.tooBig', { max: 16 }, 'it') });
  });

  it('ignores an unsupported x-mdpress-lang', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/templates/nope', headers: { 'x-mdpress-lang': 'fr' } });
    expect(r.json().error).toBe(t('errors.templateNotFound', { ref: 'nope' }, 'en'));
  });

  it('localizes host and header rejections', async () => {
    const host = await app.inject({ method: 'GET', url: '/api/templates', headers: { host: 'evil.example', 'x-mdpress-lang': 'it' } });
    expect(host.json().error).toBe(t('errors.hostNotAllowed', {}, 'it'));
    const header = await app.inject({ method: 'POST', url: '/api/templates', headers: { 'x-mdpress-lang': 'it' }, payload: {} });
    expect(header.json().error).toBe(t('errors.headerMissing', {}, 'it'));
  });

  it('GET/PUT /api/settings reads and persists the language', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/settings' })).json()).toEqual({ language: 'en' });
    const put = await app.inject({ method: 'PUT', url: '/api/settings', headers: H, payload: { language: 'it' } });
    expect(put.json()).toEqual({ language: 'it' });
    expect((await readConfig()).language).toBe('it');
    expect((await app.inject({ method: 'GET', url: '/api/templates/nope' })).json().error).toBe(t('errors.templateNotFound', { ref: 'nope' }, 'it'));
    const bad = await app.inject({ method: 'PUT', url: '/api/settings', headers: H, payload: { language: 'fr' } });
    expect(bad.statusCode).toBe(400);
  });

  it('PUT /api/settings preserves other config keys', async () => {
    await writeConfig({ defaultTemplate: 'standard' });
    const put = await app.inject({ method: 'PUT', url: '/api/settings', headers: H, payload: { language: 'it' } });
    expect(put.statusCode).toBe(200);
    expect(await readConfig()).toMatchObject({ defaultTemplate: 'standard', language: 'it' });
  });

  it('PUT /api/settings without a language reports it is missing', async () => {
    const r = await app.inject({ method: 'PUT', url: '/api/settings', headers: H, payload: {} });
    expect(r.statusCode).toBe(400);
    expect(r.json().error).toBe(t('errors.languageMissing', { supported: 'en, it' }, 'en'));
  });

  it('PUT /api/settings requires x-mdpress', async () => {
    const r = await app.inject({ method: 'PUT', url: '/api/settings', payload: { language: 'it' } });
    expect(r.statusCode).toBe(403);
  });
});

describe('web and CLI share template preferences', () => {
  it('resolves a pinned default, refuses an unknown selection and resets it on deletion', async () => {
    const created = (await app.inject({ method: 'POST', url: '/api/templates', headers: H, payload: { slug: 'alpha', name: 'Alpha' } })).json();
    const set = (ref: string) => app.inject({ method: 'PUT', url: '/api/default-template', headers: H, payload: { ref } });
    expect((await set('alpha@1')).statusCode).toBe(200);
    expect((await set('missing')).statusCode).toBe(404);
    const prefs = (await app.inject({ method: 'GET', url: '/api/preferences' })).json();
    expect(prefs).toEqual({ defaultTemplate: created.id + '@1', offlineRequired: false });
    expect(await readConfig()).toMatchObject({ defaultTemplate: prefs.defaultTemplate });
    await app.inject({ method: 'DELETE', url: '/api/templates/alpha', headers: H });
    expect((await readConfig()).defaultTemplate).toBeUndefined();
  });

  it('updates from a ZIP only when explicitly requested', async () => {
    const created = (await app.inject({ method: 'POST', url: '/api/templates', headers: H, payload: { slug: 'team', name: 'Team' } })).json();
    const zip = await app.inject({ method: 'GET', url: '/api/templates/team/export' });
    const send = (update: boolean) => app.inject({ method: 'POST', url: '/api/templates/import?update=' + update,
      headers: { ...H, 'content-type': 'application/zip' }, payload: zip.rawPayload });
    expect((await send(false)).json().slug).toBe('team-2');
    expect((await send(true)).json()).toMatchObject({ id: created.id, slug: 'team', revision: 1 });
  });
});
