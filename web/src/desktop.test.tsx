import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { App } from './App';
import { TeamPage } from './pages/TeamPage';

afterEach(() => vi.unstubAllGlobals());

it('keeps the existing browser editor independent of desktop integration', () => {
  vi.stubGlobal('window', {});
  const markup = renderToStaticMarkup(createElement(App));
  expect(markup).toContain('aria-pressed="true">Convert');
  expect(markup).not.toContain('files-drop');
  expect(markup).not.toContain('>Team<');
});

it('opens desktop on the file drop zone with both formats selected', () => {
  vi.stubGlobal('window', { docamoleDesktop: { team: {} } });
  const markup = renderToStaticMarkup(createElement(App));
  expect(markup).toContain('aria-pressed="true">Files');
  expect(markup).toContain('Drop Markdown files here');
  expect(markup).toContain('Choose files');
  expect(markup).toContain('>Team<');
  expect(markup.match(/type="checkbox" checked=""/g)?.length).toBeGreaterThanOrEqual(2);
  expect(markup).toContain('Next to each source file');
  expect(markup).toContain('files-submit" disabled=""');
  const team = renderToStaticMarkup(createElement(TeamPage));
  expect(team).toContain('type="url"');
  expect(team).toContain('OneDrive');
});
