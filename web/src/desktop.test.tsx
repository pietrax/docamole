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
  expect(markup).not.toContain('>MCP<');
  expect(markup).not.toContain('app-updates');
  expect(markup).not.toContain('<svg');
});

it('opens desktop on the file drop zone with both formats selected', () => {
  vi.stubGlobal('window', { docamoleDesktop: { team: {}, updates: {} } });
  const markup = renderToStaticMarkup(createElement(App));
  expect(markup).toMatch(/aria-pressed="true"><svg[^>]*aria-hidden="true">.*?<\/svg>Files<\/button>/);
  const nav = markup.match(/<nav>(.*?)<\/nav>/)?.[1] ?? '';
  expect(nav.match(/<svg /g)).toHaveLength(5);
  for (const label of ['Files', 'Paste text', 'Templates', 'Team', 'MCP']) {
    expect(nav).toContain('</svg>' + label + '</button>');
  }
  expect(markup).toContain('aria-controls="app-updates"');
  expect(markup).toContain('aria-label="Updates"');
  expect(markup).toContain('<dialog id="app-updates"');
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
