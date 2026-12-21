import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderDesktopFile, type DesktopRenderInput } from '../src/core/desktop-render.js';
import { MdpressError } from '../src/core/errors.js';
import * as engine from '../src/core/render.js';
import { t } from '../src/i18n/index.js';
import { buildServer } from '../src/server/app.js';
import { tempDir } from './helpers.js';

let root: string;
let input: DesktopRenderInput;
const unavailable = new MdpressError('errors.dependenciesMissing', 'DEPENDENCY_MISSING', { list: 'pandoc, typst' });
const warnings: engine.Warning[] = [
  { key: 'warnings.desktopMarkup', params: {} },
  { key: 'warnings.fontMissing', params: { font: 'Example' } },
  { key: 'warnings.tool', params: { details: 'Internal warning' } },
  { key: 'warnings.tool', params: { details: 'Other warning' } },
];
const translated = [
  t('warnings.desktopMarkup', {}, 'it'),
  t('warnings.fontMissing', { font: 'Example' }, 'it'),
  t('desktop.conversion.review', {}, 'it'),
];

beforeEach(async () => {
  root = await tempDir();
  vi.stubEnv('DOCAMOLE_HOME', root);
  vi.stubEnv('DOCAMOLE_TEMPLATES_DIR', join(root, 'templates'));
  input = { file: join(root, 'notes.md'), template: 'standard', formats: ['pdf'], lang: 'it' };
  await writeFile(input.file, '# Notes');
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

it('gives local recovery actions without displaying commands, paths or tool logs', async () => {
  const render = vi.spyOn(engine, 'renderFile');
  for (const [error, key] of [
    [unavailable, 'desktop.conversion.unavailable'],
    [new MdpressError('errors.renderFailed', 'RENDER_FAILED', { details: 'Internal error' }), 'desktop.conversion.failed'],
    [new MdpressError('errors.offlineRaw', 'BAD_INPUT'), 'errors.offlineRaw'],
    [Object.assign(new Error(input.file), { code: 'ENOSPC' }), 'desktop.conversion.space'],
    [new Error(input.file), 'desktop.conversion.failed'],
  ] as const) {
    render.mockRejectedValueOnce(error);
    await expect(renderDesktopFile(input)).rejects.toThrow(new Error(t(key, {}, 'it')));
  }
  await expect(renderDesktopFile({ ...input, formats: [] })).rejects.toThrow(t('desktop.conversion.options', {}, 'it'));
  await expect(renderDesktopFile({ ...input, template: 'absent' })).rejects.toThrow(t('desktop.missing', {}, 'it'));
});

it('uses the UI language for file warnings and collapses opaque tool warnings', async () => {
  vi.spyOn(engine, 'renderFile').mockImplementationOnce(async (_, opts) => {
    const pdf = opts.output + '.pdf';
    await writeFile(pdf, 'PDF');
    return { outputs: [pdf], warnings, workDirs: [] };
  });
  expect((await renderDesktopFile(input)).warnings).toEqual(translated);
});

it.each([true, false])('localizes previews and pasted text with desktop=%s', async (desktop) => {
  const app = await buildServer({ language: 'en', offline: true, desktop });
  const headers = { 'x-docamole': '1', 'x-docamole-lang': 'it' };
  const payload = { markdown: '# Notes', template: 'standard' };
  const render = vi.spyOn(engine, 'render').mockRejectedValue(unavailable);
  try {
    const template = (await app.inject({ method: 'GET', url: '/api/templates/standard' })).json();
    const paste = () => app.inject({ method: 'POST', url: '/api/render', headers, payload });
    const preview = await app.inject({ method: 'POST', url: '/api/preview', headers, payload: { template } });
    for (const res of [preview, await paste()]) {
      expect(res.statusCode).toBe(503);
      expect(res.json().error).toBe(desktop ? t('desktop.conversion.unavailable', {}, 'it') : unavailable.localize('it'));
      if (desktop) expect(res.body).not.toMatch(/pandoc|typst|#installation/);
    }
    render.mockResolvedValueOnce({ data: Buffer.from('PDF'), warnings, workDir: null });
    const header = (await paste()).headers['x-docamole-warnings'];
    expect(JSON.parse(decodeURIComponent(String(header)))).toEqual(desktop ? translated : warnings.map((w) => engine.localizeWarning(w, 'it')));
  } finally {
    await app.close();
  }
});
