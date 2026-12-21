import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { parseTemplate } from '../../src/core/theme.js';
import { api } from './api';
import { TemplateEditor } from './pages/TemplateEditor';

afterEach(() => vi.unstubAllGlobals());

const ref = 'font1234';
const files = ['Book.ttf', 'License.txt'];

function editor(builtin: boolean, bundled: boolean) {
  const template = parseTemplate({
    id: ref, name: 'Report', slug: 'report',
    fonts: bundled ? { files } : {},
    blocks: { justify: bundled },
  });
  return renderToStaticMarkup(createElement(TemplateEditor, {
    initial: { ...template, builtin, hasLogo: false }, onClose: vi.fn(), onDuplicate: vi.fn(),
  }));
}

it('shows attached fonts and licenses, preserves justified text and respects read-only templates', () => {
  const markup = editor(false, true);
  expect(markup).toContain('accept=".ttf,.txt"');
  expect(markup).toContain('Replace font files');
  expect(markup).toContain('Remove font files');
  for (const file of files) expect(markup).toContain(file);
  expect(markup).toContain('checked=""/> Justify body text');
  expect(editor(false, false)).toContain('Add font files');
  const builtin = editor(true, true);
  expect(builtin).toContain('Book.ttf');
  expect(builtin).not.toContain('accept=".ttf,.txt"');
  expect(builtin).not.toContain('Remove font files');
});

it('sends the full set of font files without changing binary data, then removes the set', async () => {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json({}));
  vi.stubGlobal('fetch', fetch);
  const bytes = Uint8Array.from({ length: 8201 }, (_, index) => index % 256);
  await api.setTemplateFonts(ref, [new File([bytes], files[0]), new File(['License'], files[1])]);
  const [url, init] = fetch.mock.calls[0];
  expect(url).toBe(`/api/templates/${ref}/fonts`);
  expect(init.method).toBe('PUT');
  expect(JSON.parse(String(init.body))).toEqual({ files: [
    { file: files[0], data: btoa(String.fromCharCode(...bytes)) },
    { file: files[1], data: btoa('License') },
  ] });
  await api.setTemplateFonts(ref, []);
  expect(JSON.parse(String(fetch.mock.calls[1][1].body))).toEqual({ files: [] });
});

it('rejects excessive bundle sizes before reading files and never sends licenses alone', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const font = new File([new Uint8Array(2 * 1024 * 1024)], files[0]);
  const read = vi.spyOn(font, 'arrayBuffer');
  await expect(api.setTemplateFonts(ref, [font, font])).rejects.toMatchObject({ status: 413 });
  await expect(api.setTemplateFonts(ref, [new File(['License'], files[1])])).rejects.toMatchObject({ status: 400 });
  expect(read).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});
